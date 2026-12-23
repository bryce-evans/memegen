import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import type { Duplex } from "node:stream";
import { test, type TestContext } from "node:test";
import { LogLevel, SocketModeReceiver, type Logger } from "@slack/bolt";
import { runSocketMode } from "./connection.ts";

const logger: Logger = { debug() {}, info() {}, warn() {}, error() {}, getLevel: () => LogLevel.ERROR, setLevel() {}, setName() {} };
function receiver(fetch: () => Promise<Response>): SocketModeReceiver {
  return new SocketModeReceiver({ appToken: "xapp-test", logger, autoReconnectEnabled: false,
    installerOptions: { clientOptions: { fetch, timeout: 0, retryConfig: { retries: 0 } } } });
}
function frame(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(body.length < 126 ? 2 : 4);
  header[0] = 0x81;
  if (body.length < 126) header[1] = body.length;
  else { header[1] = 126; header.writeUInt16BE(body.length, 2); }
  return Buffer.concat([header, body]);
}
async function socketServer(t: TestContext, hello = true) {
  const sockets = new Set<Duplex>();
  const server = createServer();
  server.on("upgrade", (request, socket) => {
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    // These tests send no client messages except the WebSocket close handshake.
    socket.on("data", () => socket.end(Buffer.from([0x88, 0])));
    if (hello) socket.write(frame({ type: "hello" }));
    else socket.end(Buffer.from([0x88, 0]));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { sockets, response: () => Response.json({ ok: true, url: `ws://127.0.0.1:${address.port}` }) };
}
const dnsFailure = () => new TypeError("fetch failed", { cause: Object.assign(new Error("DNS unavailable"), { code: "ENOTFOUND" }) });

test("real Socket Mode reconnects after refresh plus DNS failure and receives another interaction", { timeout: 10_000 }, async t => {
  const server = await socketServer(t);
  let attempts = 0; let retries = 0;
  const { client } = receiver(async () => {
    if (++attempts === 2) throw dnsFailure();
    return server.response();
  });
  const stop = new AbortController();
  const connected = new Promise<void>(resolve => client.once("connected", resolve));
  const running = runSocketMode(client, stop.signal, () => { retries++; });
  t.after(async () => { stop.abort(); await running; });
  await connected;
  const recovered = new Promise<void>(resolve => client.once("connected", resolve));
  for (const socket of server.sockets) socket.write(frame({ type: "disconnect", reason: "refresh_requested" }));
  await recovered;
  assert.equal(attempts, 3);
  assert.equal(retries, 2);
  const received = new Promise<{ body: unknown }>(resolve => client.once("slack_event", resolve));
  for (const socket of server.sockets) socket.write(frame({ type: "slash_commands", envelope_id: "after-reconnect", payload: { command: "/meme", text: "cat" } }));
  const event = await received;
  assert.deepEqual(event.body, { command: "/meme", text: "cat" });
  stop.abort(); await running;
  assert.equal(client.listenerCount("disconnected"), 0);
});

test("a sustained outage backs off to 30 seconds and shutdown cancels the next attempt", { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const { client } = receiver(async () => { attempts++; throw dnsFailure(); });
  const notices = new EventEmitter();
  const firstRetry = once(notices, "retry");
  const stop = new AbortController();
  const running = runSocketMode(client, stop.signal, () => notices.emit("retry"));
  t.after(async () => { stop.abort(); await running; });
  await firstRetry;
  for (const milliseconds of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
    const previous = attempts;
    t.mock.timers.tick(milliseconds - 1);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(attempts, previous);
    const nextRetry = once(notices, "retry");
    t.mock.timers.tick(1);
    await nextRetry;
    assert.equal(attempts, previous + 1);
  }
  stop.abort(); await running;
  t.mock.timers.tick(120_000);
  assert.equal(attempts, 8);
  assert.equal(client.listenerCount("disconnected"), 0);
});

test("invalid credentials terminate rather than repeatedly connecting", async () => {
  let attempts = 0; let retries = 0;
  const { client } = receiver(async () => { attempts++; return Response.json({ ok: false, error: "invalid_auth" }); });
  await assert.rejects(runSocketMode(client, new AbortController().signal, () => { retries++; }), { code: "slack_webapi_platform_error" });
  assert.equal(attempts, 1);
  assert.equal(retries, 0);
});

test("shutdown during a pending connection request prevents a late socket from opening", async t => {
  const server = await socketServer(t);
  const requested = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const { client } = receiver(async () => { requested.resolve(); return response.promise; });
  const stop = new AbortController();
  let connections = 0;
  client.on("connected", () => { connections++; });
  const running = runSocketMode(client, stop.signal, () => assert.fail("Unexpected reconnect"));
  await requested.promise;
  stop.abort(); response.resolve(server.response());
  await running;
  assert.equal(connections, 0);
  assert.equal(server.sockets.size, 0);
});

test("a socket closed before hello remains retryable and can be stopped", { timeout: 5000 }, async t => {
  const server = await socketServer(t, false);
  const { client } = receiver(async () => server.response());
  const stop = new AbortController();
  let retries = 0;
  await runSocketMode(client, stop.signal, () => { retries++; stop.abort(); });
  assert.equal(retries, 1);
  assert.equal(client.listenerCount("disconnected"), 0);
});
