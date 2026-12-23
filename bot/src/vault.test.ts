import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { TokenVault } from "./vault.ts";

test("vault persists replacements and revocations, isolates identities, and retains key check when empty", () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "meme-vault-"));
  const path = join(dir, "tokens.sqlite");
  const key = randomBytes(32);
  try {
    let vault = new TokenVault(path, key);
    vault.set("T1", "U1", "test-token-original");
    vault.set("T1", "U2", "test-token-other-user");
    vault.set("T2", "U1", "test-token-other-team");
    vault.set("T1", "U1", "test-token-replaced");
    vault.close();
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(readFileSync(path).includes(Buffer.from("test-token")), false);
    assert.throws(() => new TokenVault(path, randomBytes(32)));
    vault = new TokenVault(path, key);
    assert.equal(vault.get("T1", "U1"), "test-token-replaced");
    assert.equal(vault.get("T1", "U2"), "test-token-other-user");
    assert.equal(vault.get("T2", "U1"), "test-token-other-team");
    assert.equal(vault.get("T2", "U2"), null);
    vault.delete("T1", "U1"); vault.delete("T1", "U2"); vault.delete("T2", "U1"); vault.close();
    assert.throws(() => new TokenVault(path, randomBytes(32)));
    vault = new TokenVault(path, key);
    assert.equal(vault.get("T1", "U1"), null);
    vault.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("vault rejects transplanted and corrupt records without discarding storage", () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "meme-vault-"));
  const path = join(dir, "tokens.sqlite"); const key = randomBytes(32);
  try {
    let vault = new TokenVault(path, key);
    vault.set("T", "U", "test-credential"); vault.close();
    const db = new DatabaseSync(path);
    db.exec("UPDATE tokens SET user_id='OTHER'"); db.close();
    vault = new TokenVault(path, key);
    assert.equal(vault.get("T", "U"), null);
    assert.throws(() => vault.get("T", "OTHER")); vault.close();
    const corrupt = new DatabaseSync(path);
    corrupt.exec("UPDATE tokens SET user_id='U', tag=zeroblob(16)"); corrupt.close();
    vault = new TokenVault(path, key);
    assert.throws(() => vault.get("T", "U")); vault.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("vault refuses database and parent symlinks", () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "meme-vault-"));
  try {
    const path = join(dir, "real.sqlite"); const key = randomBytes(32);
    new TokenVault(path, key).close();
    symlinkSync(path, join(dir, "link.sqlite"));
    assert.throws(() => new TokenVault(join(dir, "link.sqlite"), key));
    symlinkSync(dir, join(dir, "linked-dir"));
    assert.throws(() => new TokenVault(join(dir, "linked-dir", "new.sqlite"), key));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
