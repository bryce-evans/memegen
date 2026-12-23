import assert from "node:assert/strict";
import test from "node:test";
import { botConfig } from "./config.ts";

const credentials = {
  SLACK_APP_TOKEN: "xapp-test",
  SLACK_BOT_TOKEN: "xoxb-test",
  BOT_TOKEN_KEY: "ab".repeat(32),
};

test("bot permits cleartext credentials only over development loopback", () => {
  for (const origin of ["http://localhost:5173", "http://127.0.0.1:5173", "http://[::1]:5173"]) {
    assert.equal(botConfig({ ...credentials, MODE: "dev", MEMEGEN_URL: origin }).memegenUrl, origin);
    assert.throws(() => botConfig({ ...credentials, MODE: "prod", MEMEGEN_URL: origin }));
    assert.throws(() => botConfig({ ...credentials, MEMEGEN_URL: origin }));
  }
  assert.throws(() => botConfig({ ...credentials, MODE: "dev", MEMEGEN_URL: "http://memes.example.com" }));
  assert.equal(botConfig({ ...credentials, MODE: "prod", MEMEGEN_URL: "https://memes.example.com" }).memegenUrl, "https://memes.example.com");
});

test("bot rejects ambiguous origins and invalid vault keys", () => {
  for (const origin of ["https://user:password@memes.example.com", "https://memes.example.com/api", "https://memes.example.com?token=secret", "https://memes.example.com#secret"]) {
    assert.throws(() => botConfig({ ...credentials, MODE: "dev", MEMEGEN_URL: origin }));
  }
  for (const key of ["", "ab".repeat(31), "zz".repeat(32)]) {
    assert.throws(() => botConfig({ ...credentials, MODE: "dev", BOT_TOKEN_KEY: key }));
  }
});
