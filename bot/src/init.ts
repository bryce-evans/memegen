import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const target = new URL("../.env", import.meta.url);
const example = await readFile(new URL("../.env.example", import.meta.url), "utf8");
try {
  await writeFile(target, example.replace("BOT_TOKEN_KEY=\n", `BOT_TOKEN_KEY=${randomBytes(32).toString("hex")}\n`), {
    flag: "wx",
    mode: 0o600,
  });
  console.log("Created bot/.env with a private vault key. Set SLACK_APP_TOKEN and SLACK_BOT_TOKEN in that file locally.");
} catch (error) {
  if (error instanceof Error && "code" in error && error.code === "EEXIST") {
    console.log("bot/.env already exists; left unchanged. Set the Slack tokens there, then run ./run.sh config/dev.env bot.");
  } else {
    console.error("Could not create bot/.env. Check directory permissions.");
    process.exitCode = 1;
  }
}
