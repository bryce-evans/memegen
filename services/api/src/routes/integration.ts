import { bodyLimit } from "hono/body-limit";
import {
  createMemeSchema,
  integrationPostSchema,
  integrationSearchSchema,
  integrationTemplateSchema,
  layersSchema,
  MEME_TITLE_MAX_LENGTH,
  panelSetSchema,
  replaceTemplateTexts,
  templateTextBoxes,
  type IntegrationFormat,
  type IntegrationPostResult,
  type IntegrationSearchResult,
  type IntegrationTemplate,
  type Template,
  type User,
} from "@memegen/shared";
import { HttpError, parse, parseJson, type Sql } from "@memegen/server-kit";
import { portFromEnv } from "@memegen/server-kit/ports";
import { loadTemplate, requireUser, type ApiApp } from "../access.ts";
import { createMeme } from "../meme-authoring.ts";
import type { MemeRenderer } from "../render.ts";
import { templateVisibleTo } from "../rows.ts";
import type { TemplateSearch } from "../search.ts";
import { browseTemplates } from "../template-queries.ts";

/** Name lookup has search visibility, including the caller's own unlisted templates. */
async function namedTemplate(sql: Sql, user: User, name: string, id?: string): Promise<Template> {
  const rows = await sql<{ id: string }[]>`
    select t.id from templates t where lower(t.name) = lower(${name})
      and ${templateVisibleTo(sql, user.id)} ${id ? sql`and t.id = ${id}` : sql``}
    order by t.id limit 2`;
  if (!rows.length) throw new HttpError(404, "template not found");
  if (rows.length > 1) throw new HttpError(409, "template name is ambiguous; include templateId from search");
  return loadTemplate(sql, rows[0]!.id, user);
}

export function register(app: ApiApp, sql: Sql, search: TemplateSearch | null, render: MemeRenderer): void {
  const origin = new URL(process.env.PUBLIC_ORIGIN || `http://localhost:${portFromEnv(process.env, "WEB_PORT", 5173)}`).origin;
  const summary = (template: Template): IntegrationTemplate => ({
    id: template.id, name: template.name, kind: template.kind,
    imageUrl: `${origin}/storage${template.asset.contentPath}`,
    variations: template.variations.map(summary),
  });
  for (const path of ["/api/search", "/api/format", "/api/post"]) {
    app.use(path, async (c, next) => {
      c.header("Cache-Control", "no-store");
      await next();
    });
  }

  app.get("/api/search", async (c) => {
    const user = requireUser(c);
    const { q, k } = parse(integrationSearchSchema, c.req.query());
    const page = await browseTemplates(sql, search, user.id, { q, limit: k, offset: 0 });
    await sql`insert into api_analytics_events (kind) values ('search')`;
    return c.json({ items: page.items.map(summary) } satisfies IntegrationSearchResult);
  });

  app.get("/api/format", async (c) => {
    const user = requireUser(c);
    const { template: name, templateId } = parse(integrationTemplateSchema, c.req.query());
    const template = await namedTemplate(sql, user, name, templateId);
    return c.json({ template: summary(template), boxes: templateTextBoxes(template) } satisfies IntegrationFormat);
  });

  app.post("/api/post", bodyLimit({
    maxSize: 512 * 1024,
    onError: () => { throw new HttpError(413, "meme request is too large"); },
  }), async (c) => {
    const user = requireUser(c);
    const body = await parseJson(c, integrationPostSchema);
    const template = await namedTemplate(sql, user, body.template, body.templateId);
    const replaced = replaceTemplateTexts(template, body.texts);
    const content = {
      layers: parse(layersSchema, replaced.layers),
      panels: replaced.panels ? parse(panelSetSchema, replaced.panels) : null,
    };
    const captions = content.panels ? content.panels.panels.map((panel) => panel.text)
      : content.layers.flatMap((layer) => layer.type === "text" ? [layer.text] : []);
    const title = body.title ?? (captions.map((text) => text.trim()).filter(Boolean).join(" / ") || template.name).slice(0, MEME_TITLE_MAX_LENGTH);
    const output = await render(template, content, user.id);
    const input = parse(createMemeSchema, {
      templateId: template.id, title, ...content, outputAssetId: output.id, post: true,
    });
    const meme = await createMeme(sql, user, template, input, "api");
    return c.json({
      meme, url: `${origin}/m/${meme.id}`, imageUrl: `${origin}/storage${meme.outputAsset.contentPath}`,
    } satisfies IntegrationPostResult, 201);
  });
}
