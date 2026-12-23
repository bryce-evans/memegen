import timers from "node:timers/promises";
import type { SocketModeReceiver } from "@slack/bolt";
import { ErrorCode } from "@slack/web-api";

type SocketClient = Pick<SocketModeReceiver["client"], "start" | "disconnect" | "on" | "off">;

function retryable(error: unknown): boolean {
  // The SDK rejects start() without an error when a socket closes before hello.
  if (error === undefined) return true;
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return error.code === ErrorCode.RequestError || error.code === ErrorCode.HTTPError;
}

/** Own reconnection with SDK autoReconnectEnabled=false; never replay an interaction. */
export async function runSocketMode(client: SocketClient, signal: AbortSignal, retrying: () => void): Promise<void> {
  let shutdown: Promise<void> | undefined;
  const abort = (): void => {
    shutdown = client.disconnect();
    // Observe immediately while start() settles; finally still propagates cleanup failures.
    void shutdown.catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    let backoff = 1000;
    while (!signal.aborted) {
      let disconnected!: () => void;
      const closed = new Promise<void>(resolve => { disconnected = resolve; });
      client.on("disconnected", disconnected);
      try {
        await client.start();
        backoff = 1000;
        await closed;
      } catch (error) {
        if (!signal.aborted && !retryable(error)) throw error;
      } finally {
        client.off("disconnected", disconnected);
      }
      if (signal.aborted) break;
      retrying();
      try { await timers.setTimeout(backoff, undefined, { signal }); }
      catch (error) { if (!signal.aborted) throw error; }
      backoff = Math.min(backoff * 2, 30_000);
    }
  } finally {
    signal.removeEventListener("abort", abort);
    await (shutdown ?? client.disconnect());
  }
}
