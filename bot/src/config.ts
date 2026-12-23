import { resolve } from "node:path";
import { DEFAULT_LIMITS } from "@memegen/shared";

export interface BotConfig {
  appToken: string;
  botToken: string;
  memegenUrl: string;
  tokenKey: Buffer;
  vaultPath: string;
  maxMediaBytes: number;
}

/** Only operator configuration selects network destinations; Slack inputs never do. */
export function botConfig(env: NodeJS.ProcessEnv = process.env): BotConfig {
  const missing = ["SLACK_APP_TOKEN", "SLACK_BOT_TOKEN", "BOT_TOKEN_KEY"].filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`Configure ${missing.join(", ")} in bot/.env; run the bot init command first`);
  if (!env.SLACK_APP_TOKEN!.startsWith("xapp-") || !env.SLACK_BOT_TOKEN!.startsWith("xoxb-")) {
    throw new Error("SLACK_APP_TOKEN must be an app-level token and SLACK_BOT_TOKEN a bot-user token");
  }
  if (!/^[0-9a-f]{64}$/i.test(env.BOT_TOKEN_KEY!)) throw new Error("BOT_TOKEN_KEY must contain 32 random bytes encoded as 64 hexadecimal characters");
  let url: URL;
  try { url = new URL(env.MEMEGEN_URL || env.PUBLIC_ORIGIN || `http://localhost:${env.WEB_PORT || "5173"}`); }
  catch { throw new Error("MEMEGEN_URL must be an absolute URL"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(env.MODE === "dev" && local && url.protocol === "http:"))) {
    throw new Error("MEMEGEN_URL must be an HTTPS origin; HTTP loopback is allowed only with MODE=dev");
  }
  const maxMediaBytes = Number(env.MAX_UPLOAD_BYTES || DEFAULT_LIMITS.maxBytes);
  if (!Number.isSafeInteger(maxMediaBytes) || maxMediaBytes < 1) throw new Error("MAX_UPLOAD_BYTES must be a positive integer");
  return {
    appToken: env.SLACK_APP_TOKEN!, botToken: env.SLACK_BOT_TOKEN!, memegenUrl: url.origin,
    tokenKey: Buffer.from(env.BOT_TOKEN_KEY!, "hex"),
    vaultPath: resolve(env.BOT_DATA_DIR || ".data/slack-bot", "credentials.sqlite"), maxMediaBytes,
  };
}
