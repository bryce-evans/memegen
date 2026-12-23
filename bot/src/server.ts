import { App, LogLevel, SocketModeReceiver, type Logger } from "@slack/bolt";
import { botConfig, type BotConfig } from "./config.ts";
import { runSocketMode } from "./connection.ts";
import { MemegenClient } from "./memegen.ts";
import { registerMeme } from "./meme.ts";
import { TokenVault } from "./vault.ts";

let config: BotConfig;
try {
  config = botConfig();
} catch (error) {
  // Configuration errors are our own static messages, never SDK payloads or environment values.
  console.error(error instanceof Error ? error.message : "Invalid bot configuration");
  process.exit(1);
}

// Slack SDK debug/error arguments can contain complete modal payloads, including API tokens.
// Deliberately discard those arguments at every log level, even if SDK logging changes.
let level = LogLevel.WARN;
const logger: Logger = {
  debug() {},
  info() {},
  warn() { if (level !== LogLevel.ERROR) console.warn("Slack connection warning; check connectivity and app permissions."); },
  error() { console.error("Slack request failed; check connectivity, app permissions and token validity."); },
  getLevel() { return level; },
  setLevel(value) { level = value; },
  setName() {},
};

const receiver = new SocketModeReceiver({
  appToken: config.appToken,
  logger,
  logLevel: LogLevel.WARN,
  // SDK reconnect callbacks rethrow exhausted transport errors outside app.error().
  // Own the connection lifecycle instead; request retries remain disabled.
  autoReconnectEnabled: false,
  installerOptions: { clientOptions: { timeout: 15_000, retryConfig: { retries: 0 } } },
});
const app = new App({
  token: config.botToken,
  receiver,
  socketMode: true,
  deferInitialization: true,
  logger,
  clientOptions: { timeout: 30_000, retryConfig: { retries: 0 }, rejectRateLimitedCalls: true },
});
app.error(async () => { logger.error(); });
receiver.client.on("connected", () => console.log("Slack Socket Mode connected. Invite @Memegen to a channel and run /meme."));
receiver.client.on("disconnected", () => console.log("Slack Socket Mode disconnected."));

let vault: TokenVault | undefined;
let interactions: ReturnType<typeof registerMeme> | undefined;
const shutdown = new AbortController();
const stop = (): void => { shutdown.abort(); };
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

try {
  await app.init();
  const identity = await app.client.auth.test();
  if (!identity.team_id) throw new Error("A workspace-installed bot token is required");
  vault = new TokenVault(config.vaultPath, config.tokenKey);
  interactions = registerMeme(app, {
    teamId: identity.team_id,
    memegenUrl: config.memegenUrl,
    client: new MemegenClient(config.memegenUrl, config.maxMediaBytes),
    vault,
  });
  await runSocketMode(receiver.client, shutdown.signal, () => {
    console.warn("Slack connection unavailable; retrying with backoff. Pending interactions are not replayed.");
  });
} catch {
  if (!shutdown.signal.aborted) {
    console.error("Bot stopped. Check connectivity, bot/.env, vault access, Slack installation and Socket Mode settings.");
    process.exitCode = 1;
  }
} finally {
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
  try { await interactions?.close(); }
  catch { logger.error(); process.exitCode = 1; }
  finally { vault?.close(); }
}
