import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { closeSync, constants, chmodSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { dirname, resolve, parse, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

const CHECK = "Memegen Slack token vault v1";
interface EncryptedRecord { nonce: Uint8Array; ciphertext: Uint8Array; tag: Uint8Array }

/** Local storage only: callers must never log plaintext tokens or database records. */
export class TokenVault {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  constructor(path: string, key: Buffer) {
    if (key.length !== 32) throw new Error("Vault encryption key must be exactly 32 bytes.");
    this.key = Buffer.from(key);
    const full = resolve(path);
    const directory = dirname(full);
    // Reject symlinks in every existing component, not just the final database.
    let component = parse(full).root;
    for (const part of full.slice(component.length).split(sep)) {
      component = resolve(component, part);
      try { if (lstatSync(component).isSymbolicLink()) throw new Error("Vault paths must not contain symlinks."); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    // realpath guards against accidentally resolving a different directory.
    if (realpathSync(directory) !== directory) throw new Error("Vault directory must not be a symlink.");
    chmodSync(directory, 0o700);
    const fd = openSync(full, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
    closeSync(fd);
    if (!lstatSync(full).isFile()) throw new Error("Vault must be a regular database file.");
    chmodSync(full, 0o600);
    for (const suffix of ["-journal", "-wal", "-shm"]) {
      try { if (lstatSync(full + suffix).isSymbolicLink()) throw new Error("Vault sidecars must not be symlinks."); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    this.db = new DatabaseSync(full);
    try {
      this.db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;");
      this.db.exec("BEGIN IMMEDIATE");
      const tables = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
      if (tables.length === 0) {
        this.db.exec("CREATE TABLE vault_meta (id INTEGER PRIMARY KEY CHECK(id=1), nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL); CREATE TABLE tokens (team_id TEXT NOT NULL, user_id TEXT NOT NULL, nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL, PRIMARY KEY(team_id,user_id));");
        const check = this.encrypt(CHECK, "vault:key-check:v1");
        this.db.prepare("INSERT INTO vault_meta VALUES (1, ?, ?, ?)").run(check.nonce, check.ciphertext, check.tag);
      } else {
        const check = this.db.prepare("SELECT nonce,ciphertext,tag FROM vault_meta WHERE id=1").get() as unknown as EncryptedRecord | undefined;
        if (!check || this.decrypt(check, "vault:key-check:v1") !== CHECK) throw new Error("Invalid vault key check.");
        this.db.prepare("SELECT team_id,user_id,nonce,ciphertext,tag FROM tokens LIMIT 0").all();
      }
      this.db.exec("COMMIT");
    } catch {
      try { this.db.exec("ROLLBACK"); } catch { /* May fail before the transaction starts. */ }
      this.db.close(); this.key.fill(0);
      throw new Error("Cannot open token vault: encryption key is incorrect or storage is corrupt. Restore the original key and database; storage was not reset.");
    }
  }
  private encrypt(value: string, identity: string): EncryptedRecord {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(identity));
    return { nonce, ciphertext: Buffer.concat([cipher.update(value, "utf8"), cipher.final()]), tag: cipher.getAuthTag() };
  }
  private decrypt(record: EncryptedRecord, identity: string): string {
    try {
      if (record.nonce.length !== 12 || record.tag.length !== 16) throw new Error("Invalid record.");
      const cipher = createDecipheriv("aes-256-gcm", this.key, record.nonce);
      cipher.setAAD(Buffer.from(identity)); cipher.setAuthTag(record.tag);
      return Buffer.concat([cipher.update(record.ciphertext), cipher.final()]).toString("utf8");
    } catch { throw new Error("Cannot read token vault: encryption key is incorrect or the stored entry is corrupt."); }
  }
  get(teamId: string, userId: string): string | null {
    const row = this.db.prepare("SELECT nonce,ciphertext,tag FROM tokens WHERE team_id=? AND user_id=?").get(teamId, userId) as unknown as EncryptedRecord | undefined;
    return row ? this.decrypt(row, JSON.stringify(["token:v1", teamId, userId])) : null;
  }
  set(teamId: string, userId: string, token: string): void {
    if (!teamId || !userId || !token) throw new Error("Vault identity and token must be nonempty.");
    const record = this.encrypt(token, JSON.stringify(["token:v1", teamId, userId]));
    this.db.prepare("INSERT INTO tokens(team_id,user_id,nonce,ciphertext,tag) VALUES(?,?,?,?,?) ON CONFLICT(team_id,user_id) DO UPDATE SET nonce=excluded.nonce,ciphertext=excluded.ciphertext,tag=excluded.tag").run(teamId, userId, record.nonce, record.ciphertext, record.tag);
  }
  delete(teamId: string, userId: string): void { this.db.prepare("DELETE FROM tokens WHERE team_id=? AND user_id=?").run(teamId, userId); }
  close(): void { this.db.close(); this.key.fill(0); }
}
