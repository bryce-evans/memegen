import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { layersSchema, newImageLayer, newTextLayer } from "@memegen/shared";
import { freshTestDb } from "./testing.ts";

test("compact seeded captions preserve user layouts, saved memes, and unrelated layer data", async () => {
  const sql = await freshTestDb();
  try {
    const migration = await readFile(new URL("../../../db/migrations/023_compact_seeded_top_sections.sql", import.meta.url), "utf8");
    const [media] = await sql<{ id: string }[]>`
      insert into assets (kind, mime, name, filename, size_bytes, sha256, provider, storage_key)
      values ('image', 'image/png', 'media', 'media.png', 1, 'media', 'local', 'media') returning id`;
    const [font] = await sql<{ id: string }[]>`
      insert into assets (kind, mime, name, filename, size_bytes, sha256, provider, storage_key)
      values ('font', 'font/ttf', 'caption font', 'caption.ttf', 1, 'font', 'local', 'font') returning id`;
    const [builtin] = await sql<{ id: string }[]>`select memegen_user_id() as id`;
    const [user] = await sql<{ id: string }[]>`insert into users (username) values ('caption-author') returning id`;
    const [deletedUser] = await sql<{ id: string }[]>`insert into users (username) values ('deleted-caption-author') returning id`;
    const ordinary = newTextLayer({ id: "ordinary", text: "Keep my overlay", x: 0.23, y: 0.81, align: "right", fontSize: 0.19 });
    const image = newImageLayer(media!.id, { id: "image", x: 0.72, width: 0.3, opacity: 0.7 });
    const legacy = {
      ...newTextLayer({
        id: "caption", text: "Keep these words", systemFont: "arial", color: "#123456",
        strokeColor: "#654321", strokeWidth: 0, textStyle: "none", angle: 3,
        fontSize: 0.15, align: "center", x: 0.4, y: 0.6, maxWidth: 0.85, maxHeight: 0.8,
        start: 0.25, end: 3, keyframes: [{ t: 1, x: 0.3, y: 0.4, opacity: 1 }],
      }),
      topSection: { height: 0.2, metadata: { source: "keep this metadata" } },
      customMetadata: { original: true },
    };
    const dark = { ...legacy, fontAssetId: font!.id, color: "#ffffff", topSection: { height: 0.3, fontHeight: 0.2, dark: true } };
    const light = { ...legacy, topSection: { height: 0.2, dark: false } };
    const mixed = [ordinary, legacy, image];
    const compact = (layer: typeof legacy | typeof dark | typeof light) => ({
      ...layer, fontSize: 0.384, align: "left", x: 0.5, y: 0.5, maxWidth: 0.92, maxHeight: 1,
      topSection: { ...layer.topSection, height: 0.12, fontHeight: 0.1 },
    });
    const panels = { layout: "vertical", grid: false, mirror: true, fontSize: 0.12, defaultPanels: [{ id: "panel", assetId: media!.id, text: "Keep this panel" }] };
    const insert = async (name: string, slug: string | null, owner: string, layers: Parameters<typeof sql.json>[0] = mixed, parent: string | null = null, withPanels = false) => {
      const [row] = await sql<{ id: string }[]>`
        insert into templates (name, slug, owner_id, asset_id, default_layers, parent_id, panels)
        values (${name}, ${slug}, ${owner}, ${media!.id}, ${sql.json(layers)}, ${parent}, ${withPanels ? sql.json(panels) : null}) returning id`;
      return row!.id;
    };
    const root = await insert("seed root", "jb/caption", builtin!.id);
    const variation = await insert("seed variation", "jb/caption/alternate.png", builtin!.id, [dark, image, ordinary], root);
    const online = await insert("online seed", "online/caption", builtin!.id, [light, ordinary], null, true);
    await insert("user template", "custom/caption", user!.id);
    await insert("user seed-looking slug", "online/user-caption", user!.id);
    await insert("user seed-looking variation", "jb/caption/user.png", user!.id, mixed, root);
    await insert("orphan without slug", null, deletedUser!.id);
    await insert("orphan custom slug", "custom/orphan", deletedUser!.id);
    await insert("orphan variation without provenance", null, deletedUser!.id, mixed, root);
    await sql`delete from users where id = ${deletedUser!.id}`;
    await insert("prefix is not provenance", "jb-not-a-seed", builtin!.id);
    await insert("no top section", "online/ordinary", builtin!.id, [ordinary, image]);
    await insert("empty layers", "online/empty", builtin!.id, []);
    // Even malformed/non-text topSection values are not captions to rewrite.
    await insert("non-caption markers", "online/markers", builtin!.id, [
      { ...ordinary, topSection: null }, { ...image, topSection: { height: 0.2, dark: true } },
    ]);
    for (const templateId of [root, variation, online]) {
      await sql`
        insert into memes (owner_id, template_id, source_asset_id, output_asset_id, layers, panels)
        values (${user!.id}, ${templateId}, ${media!.id}, ${media!.id}, ${sql.json(mixed)},
          ${sql.json({ ...panels, panels: panels.defaultPanels })})`;
    }
    const beforeTemplates = await sql`select * from templates order by id`;
    const beforeMemes = await sql`select * from memes order by id`;
    const beforeReferences = await sql`select * from template_asset_references order by template_id, asset_id`;
    const expectedLayers: Record<string, object[]> = {
      [root]: [ordinary, compact(legacy), image],
      [variation]: [compact(dark), image, ordinary],
      [online]: [compact(light), ordinary],
    };
    const expectedTemplates = beforeTemplates.map((row) => expectedLayers[row.id]
      ? { ...row, default_layers: expectedLayers[row.id] }
      : row);

    await sql.begin(async (tx) => { await tx.unsafe(migration); });

    const migrated = await sql`select * from templates order by id`;
    assert.deepEqual([...migrated], expectedTemplates);
    assert.deepEqual(await sql`select * from memes order by id`, beforeMemes);
    assert.deepEqual(await sql`select * from template_asset_references order by template_id, asset_id`, beforeReferences);
    for (const row of migrated.filter((row) => expectedLayers[row.id])) {
      assert.equal(layersSchema.safeParse(row.default_layers).success, true, `${row.slug} remains a valid layer layout`);
    }

    await sql.begin(async (tx) => { await tx.unsafe(migration); });

    assert.deepEqual(await sql`select * from templates order by id`, migrated);
    assert.deepEqual(await sql`select * from memes order by id`, beforeMemes);
  } finally {
    await sql.end();
  }
});
