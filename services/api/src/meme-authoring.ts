import type { MemeAuthoringInput, Meme, PostChannel, Template, User } from "@memegen/shared";
import type { Sql, TransactionSql } from "@memegen/server-kit";
import { loadMeme, requireLayerAssets, requireMemePanels, requireOwnOutput } from "./access.ts";
import { memeListed, toMeme } from "./rows.ts";
import { replaceMemeTags } from "./tags.ts";

/** Posting casts the author's upvote once listed; unlisted posts receive none. */
export async function authorUpvote(sql: TransactionSql, memeId: string, authorId: string): Promise<void> {
  await sql`
    insert into votes (user_id, meme_id, value)
    select ${authorId}, m.id, 1 from memes m where m.id = ${memeId} and ${memeListed(sql)}
    on conflict (user_id, meme_id) do nothing`;
}

/** Browser and integration publication share validation and one authoring transaction. */
export async function createMeme(
  sql: Sql, user: User, template: Template, body: Omit<MemeAuthoringInput, "templateId">,
  source: PostChannel,
): Promise<Meme> {
  const output = await requireOwnOutput(sql, body.outputAssetId, user);
  const panels = requireMemePanels(template.panels?.pack.map((asset) => asset.id) ?? null, body.panels);
  await requireLayerAssets(sql, body.layers);
  const id = await sql.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into memes ${tx({
        owner_id: user.id,
        template_id: template.id,
        source_asset_id: template.asset.id,
        output_asset_id: output.id,
        title: body.title,
        layers: tx.json(body.layers as never),
        panels: panels ? tx.json(panels as never) : null,
        visibility: body.visibility,
        posted_at: body.post ? new Date() : null,
        posted_via: body.post ? source : null,
      })} returning id`;
    if (body.tags.length) await replaceMemeTags(tx, row!.id, body.tags, user.id);
    if (body.post) await authorUpvote(tx, row!.id, user.id);
    if (body.post && source === "api") {
      await tx`insert into api_analytics_events (kind) values ('post')`;
    }
    return row!.id;
  });
  return toMeme(await loadMeme(sql, id, user));
}
