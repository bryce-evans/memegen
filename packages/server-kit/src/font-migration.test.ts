import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { newTextLayer } from "@memegen/shared";
import { freshTestDb } from "./testing.ts";

test("font consolidation preserves saved layers and reference integrity", async () => {
  const sql = await freshTestDb();
  try {
    const migration = await readFile(new URL("../../../db/migrations/022_consolidate_fonts.sql", import.meta.url), "utf8");
    const font = async (filename: string, name: string) => {
      const [row] = await sql<{ id: string }[]>`
        insert into assets (kind, mime, name, filename, size_bytes, sha256, provider, storage_key)
        values ('font', 'font/ttf', ${name}, ${filename}, 1, ${filename}, 'local', ${filename}) returning id`;
      return row!.id;
    };
    const sans = await font("NotoSans-Bold.ttf", "Noto Sans Bold");
    const hebrew = await font("NotoSansHebrew-Bold.ttf", "Noto Sans Hebrew Bold");
    const thin = await font("TitilliumWeb-SemiBold.ttf", "Titillium Web SemiBold");
    const black = await font("TitilliumWeb-Black.ttf", "Titillium Web Black");
    const [media] = await sql<{ id: string }[]>`
      insert into assets (kind, mime, name, filename, size_bytes, sha256, provider, storage_key)
      values ('image', 'image/png', 'media', 'media.png', 1, 'media', 'local', 'media') returning id`;
    const layers = [
      newTextLayer({ text: "Keep placement and styling", fontAssetId: hebrew, x: 0.3, color: "#123456" }),
      newTextLayer({ text: "Keep Black", fontAssetId: black }),
      newTextLayer({ text: "Keep sans", fontAssetId: sans }),
    ];
    const [template] = await sql<{ id: string }[]>`
      insert into templates (name, asset_id, default_layers)
      values ('font migration', ${media!.id}, ${sql.json(layers)}) returning id`;
    const [meme] = await sql<{ id: string }[]>`
      insert into memes (owner_id, template_id, source_asset_id, output_asset_id, layers)
      values (memegen_user_id(), ${template!.id}, ${media!.id}, ${media!.id}, ${sql.json(layers)}) returning id`;

    await sql.begin(async (tx) => { await tx.unsafe(migration); });

    const expected = layers.map((layer) => ({ ...layer, fontAssetId: layer.fontAssetId === hebrew ? sans : layer.fontAssetId }));
    const [savedTemplate] = await sql`select default_layers from templates where id = ${template!.id}`;
    const [savedMeme] = await sql`select layers from memes where id = ${meme!.id}`;
    assert.deepEqual(savedTemplate!.default_layers, expected);
    assert.deepEqual(savedMeme!.layers, expected);
    assert.equal((await sql`select id from assets where id = ${hebrew}`).length, 0);
    const names = await sql`select id, name from assets where id in (${thin}, ${black}) order by name`;
    assert.deepEqual(names.map((row) => [row.id, row.name]), [[thin, "Titillium Web"], [black, "Titillium Web Black"]]);
    for (const table of ["template_asset_references", "meme_asset_references"]) {
      const references = await sql`select asset_id from ${sql(table)} order by asset_id`;
      assert.deepEqual(references.map((row) => row.asset_id).sort(), [sans, black].sort());
    }
  } finally {
    await sql.end();
  }
});
