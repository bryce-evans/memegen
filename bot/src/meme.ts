import { randomUUID } from "node:crypto";
import type { App, BlockAction, ButtonAction, ViewSubmitAction, ViewClosedAction } from "@slack/bolt";
import type { WebClient } from "@slack/web-api";
import type { ModalView } from "@slack/types";
import type { IntegrationFormat, IntegrationTemplate, IntegrationPostInput } from "@memegen/shared";
import { MemegenError, type MemegenClient, type GeneratedMeme } from "./memegen.ts";
import type { TokenVault } from "./vault.ts";
import { TemplatePreviews } from "./previews.ts";
import { captionAction, captionBlock, connectView, editView, escapeMrkdwn, ids, searchPageSize, searchView, statusView, type SearchCard } from "./views.ts";

type Phase = "connect" | "verifying" | "searching" | "search" | "loading" | "editing" | "posting" | "done";
interface SearchResult { template: IntegrationTemplate; parent?: string }
interface Session {
  id: string;
  user: string;
  channel: string;
  expires: number;
  phase: Phase;
  viewId?: string;
  closed: boolean;
  query: string;
  results: SearchResult[];
  choices: Map<string, { id: string; name: string }>;
  pages: Map<string, { action: string; index: number }>;
  previews?: TemplatePreviews;
  format?: IntegrationFormat;
}
export interface MemeOptions {
  teamId: string;
  memegenUrl: string;
  client: Pick<MemegenClient, "verify" | "search" | "format" | "post" | "download" | "preview">;
  vault: Pick<TokenVault, "get" | "set" | "delete">;
}
const ttl = 15 * 60_000;
const maxSessions = 1000;
const expired = "This interaction is expired or already used. Run /meme again.";
const tokenInText = /mg_[A-Za-z0-9_-]+|\bbearer\s+/i;

function imageProcessingPending(error: unknown): boolean {
  const data = (error as { data?: { error?: unknown; response_metadata?: { messages?: unknown } } } | null)?.data;
  const messages = data?.response_metadata?.messages;
  return data?.error === "invalid_arguments" && Array.isArray(messages) && messages.length > 0
    && messages.every(message => typeof message === "string"
      && /^\[ERROR\] invalid file type \[json-pointer:view\/blocks\/\d+\/accessory\/slack_file\.id\/slack_file\]$/.test(message));
}

/** All mutable choices, ownership and publication claims live here, never in Slack metadata. */
export function registerMeme(app: App, options: MemeOptions): { close(): Promise<void> } {
  const { teamId, client: memegen, vault } = options;
  const sessions = new Map<string, Session>();
  const cleanups = new Set<Promise<void>>();
  const guidance = `Sign in at ${escapeMrkdwn(options.memegenUrl)}, open Profile → API Keys, then use /meme connect. Enter the token only in its private modal. Browser logout does not disconnect an existing connection.`;
  const releasePreviews = (session: Session): void => {
    const previews = session.previews;
    session.previews = undefined;
    if (!previews) return;
    const cleanup = (async () => { try { await previews.close(); } catch { /* Never log raw media or Slack errors. */ } })();
    cleanups.add(cleanup);
    void cleanup.then(() => { cleanups.delete(cleanup); });
  };
  const discard = (session: Session): void => {
    session.closed = true;
    sessions.delete(session.id);
    releasePreviews(session);
  };
  const prune = (): void => {
    const now = Date.now();
    for (const session of sessions.values()) if (session.expires <= now && session.phase !== "posting") discard(session);
  };
  const timer = setInterval(prune, 60_000);
  timer.unref();
  const authorized = (team: string | undefined, user: string, userTeam?: string): boolean => team === teamId && /^[UW][A-Z0-9]+$/.test(user) && (!userTeam || userTeam === teamId);
  const own = (id: string | undefined, team: string | undefined, user: string, userTeam?: string): Session | undefined => {
    if (!authorized(team, user, userTeam)) return;
    const session = id ? sessions.get(id) : undefined;
    if (!session || session.user !== user) return;
    if (session.expires <= Date.now()) {
      if (session.phase !== "posting") discard(session);
      return;
    }
    return session;
  };
  const current = (session: Session): boolean => sessions.get(session.id) === session && session.expires > Date.now() && !session.closed;
  const invalidateEditable = (user: string, except?: Session): void => {
    for (const session of sessions.values()) if (session.user === user && session !== except && session.phase !== "posting") discard(session);
  };
  const ephemeral = async (slack: WebClient, user: string, channel: string, text: string): Promise<void> => {
    try { await slack.chat.postEphemeral({ user, channel, text }); } catch { /* No raw Slack errors or response payloads leave the handler. */ }
  };
  const update = async (slack: WebClient, session: Session, view: ModalView): Promise<boolean> => {
    for (let attempt = 0; ; attempt++) {
      if (session.closed || !session.viewId) return false;
      if (view.callback_id === ids.search && (!current(session) || session.phase !== "searching")) return false;
      try { await slack.views.update({ view_id: session.viewId, view }); return true; }
      catch (error) {
        // Slack finishes uploads before image metadata is ready. Never retry uploads or publication.
        if (view.callback_id !== ids.search || attempt >= 5 || !imageProcessingPending(error)) return false;
        await new Promise<void>(resolve => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
  };
  const finish = async (slack: WebClient, session: Session, text: string): Promise<void> => {
    session.phase = "done";
    sessions.delete(session.id);
    releasePreviews(session);
    // Always notify the original user/channel: closing the progress view never cancels accepted work.
    await Promise.all([update(slack, session, statusView(session.id, text)), ephemeral(slack, session.user, session.channel, text)]);
  };
  const failure = (error: unknown): string => error instanceof MemegenError && (error.status === 401 || error.status === 403)
    ? `Your Memegen connection is missing, revoked, or no longer authorized. ${guidance}`
    : "Memegen could not complete this request. No automatic retry was made. Run /meme again when the service is available.";
  const linkedToken = (session: Session): string | null => vault.get(teamId, session.user);

  const showPage = async (slack: WebClient, session: Session, page: number): Promise<void> => {
    const previews = session.previews;
    if (!previews || !current(session) || session.phase !== "searching") return;
    const cards: SearchCard[] = [];
    // Sequential loading bounds downloads/uploads to one per session; unseen pages are never loaded.
    for (const result of session.results.slice(page * searchPageSize, (page + 1) * searchPageSize)) {
      let fileId: string | null = null;
      try { fileId = await previews.load(result.template); } catch { /* An unavailable image must not hide its selectable template. */ }
      if (!current(session) || session.phase !== "searching") return;
      const value = randomUUID();
      session.choices.set(value, { id: result.template.id, name: result.template.name });
      cards.push({ value, name: result.template.name, variationOf: result.parent, fileId });
    }
    const handle = (index: number, action: string): string => {
      const value = randomUUID();
      session.pages.set(value, { index, action });
      return value;
    };
    const previous = page > 0 ? handle(page - 1, ids.previous) : undefined;
    const next = (page + 1) * searchPageSize < session.results.length ? handle(page + 1, ids.next) : undefined;
    if (!current(session)) return;
    const shown = await update(slack, session, searchView(session.id, session.channel, session.query, cards, page, session.results.length, previous, next));
    if (!current(session)) return;
    if (!shown) {
      await finish(slack, session, "Slack could not show the search results. Run /meme again; nothing was published.");
      return;
    }
    // Only accept buttons after the page update completes, so an older update cannot overwrite a later transition.
    if (current(session) && session.phase === "searching") session.phase = "search";
  };

  app.command("/meme", async ({ command, ack, client }) => {
    await ack();
    if (!authorized(command.team_id, command.user_id) || !/^[CDG][A-Z0-9]+$/.test(command.channel_id)) return;
    const say = (text: string): Promise<void> => ephemeral(client, command.user_id, command.channel_id, text);
    try {
      const text = command.text.trim();
      if (tokenInText.test(text) || /^connect\s/i.test(text)) {
        await say("Never put a token in slash-command text. If you already did, revoke it in Profile → API Keys. Use /meme connect with no arguments and enter a replacement only in the private modal.");
        return;
      }
      if (text === "help") {
        await say("/meme — get started, with private token setup if needed. /meme <search> — choose an image template and publish a public Memegen post to this channel. /meme connect — link or replace your API token. /meme disconnect — forget your local connection. Invite the bot to the target channel first. " + guidance);
        return;
      }
      if (text === "disconnect") {
        vault.delete(teamId, command.user_id);
        invalidateEditable(command.user_id);
        await say("Your local Memegen connection and pending editable sessions were removed. This does not revoke your Memegen token or cancel already accepted posts. Revoke the token in Profile → API Keys if needed.");
        return;
      }
      if (text.length > 200) { await say("Template searches must be 200 characters or fewer."); return; }
      const needsConnection = text === "connect" || !vault.get(teamId, command.user_id);
      if (!text && !needsConnection) { await say("Use /meme <search> to see image templates, for example /meme cat. Use /meme help for connection and publishing help."); return; }
      prune();
      if (sessions.size >= maxSessions) { await say("The bot has too many open sessions. Close an unused modal or try again later."); return; }
      const session: Session = {
        id: randomUUID(), user: command.user_id, channel: command.channel_id, phase: needsConnection ? "connect" : "searching",
        expires: Date.now() + ttl, closed: false, query: text, results: [], choices: new Map(), pages: new Map(),
      };
      sessions.set(session.id, session);
      try {
        const result = await client.views.open({ trigger_id: command.trigger_id, view: session.phase === "connect" ? connectView(session.id, options.memegenUrl) : statusView(session.id, "Finding image templates…") });
        session.viewId = result.view?.id;
      } catch {
        discard(session);
        await say("Slack could not open the modal. Run /meme again.");
        return;
      }
      if (!current(session) || session.phase !== "searching") return;
      if (!session.viewId) { discard(session); return; }
      try {
        session.previews = new TemplatePreviews(memegen, client);
        const token = linkedToken(session);
        if (!token) { await finish(client, session, guidance); return; }
        const results = await memegen.search(token, text, 10);
        if (!current(session)) return;
        const seen = new Set<string>();
        const add = (template: IntegrationTemplate, parent?: string): void => {
          if (seen.has(template.id) || session.results.length >= 100) return;
          seen.add(template.id);
          session.results.push({ template, parent });
          for (const variation of template.variations) add(variation, template.name);
        };
        for (const template of results.slice(0, 10)) add(template);
        await showPage(client, session, 0);
      } catch (error) { if (current(session)) await finish(client, session, failure(error)); }
    } catch { await say("The bot could not access your local connection. Contact its operator; no token was changed or published."); }
  });

  app.action<BlockAction<ButtonAction>>(/^meme_page_(previous|next)$/, async ({ body, action, ack, client }) => {
    const session = own(body.view?.private_metadata, body.team?.id, body.user.id, body.user.team_id);
    const page = session?.pages.get(action.value ?? "");
    if (!session || session.phase !== "search" || !page || page.action !== action.action_id || body.view?.id !== session.viewId) { await ack(); return; }
    // Consume all visible handles synchronously: stale buttons cannot select or navigate another page.
    session.phase = "searching";
    session.choices.clear();
    session.pages.clear();
    await ack();
    await showPage(client, session, page.index);
  });

  app.action<BlockAction<ButtonAction>>(ids.template, async ({ body, action, ack, client }) => {
    const session = own(body.view?.private_metadata, body.team?.id, body.user.id, body.user.team_id);
    const selected = session?.choices.get(action.value ?? "");
    if (!session || session.phase !== "search" || !selected || body.view?.id !== session.viewId) { await ack(); return; }
    session.phase = "loading";
    session.choices.clear();
    session.pages.clear();
    session.results = [];
    releasePreviews(session);
    await ack();
    if (!current(session)) return;
    try {
      const token = linkedToken(session);
      if (!token) { await finish(client, session, guidance); return; }
      const format = await memegen.format(token, selected);
      if (!current(session)) return;
      if (format.boxes.length > 50 || format.boxes.some((box, index) => box.index !== index)) {
        await finish(client, session, "This template has an unsupported caption layout. Choose another template with at most 50 text boxes.");
        return;
      }
      session.format = format;
      session.phase = "editing";
      if (!await update(client, session, editView(session.id, session.channel, format))) {
        discard(session);
        await ephemeral(client, session.user, session.channel, "Slack could not load the caption form. Run /meme again; nothing was published.");
      }
    } catch (error) { if (current(session)) await finish(client, session, failure(error)); }
  });

  app.view<ViewSubmitAction>(ids.connect, async ({ body, view, ack, client }) => {
    const session = own(view.private_metadata, body.team?.id, body.user.id, body.user.team_id);
    if (!session || session.phase !== "connect" || view.id !== session.viewId) { await ack({ response_action: "update", view: statusView("", expired) }); return; }
    const token = view.state.values[ids.tokenBlock]?.[ids.token]?.value?.trim() ?? "";
    if (!/^mg_[A-Za-z0-9_-]{43}$/.test(token)) { await ack({ response_action: "errors", errors: { [ids.tokenBlock]: "Enter a complete Memegen API token from Profile → API Keys." } }); return; }
    session.phase = "verifying";
    await ack({ response_action: "update", view: statusView(session.id, "Verifying your connection…") });
    try {
      await memegen.verify(token);
      // A concurrent disconnect or modal close wins over an in-flight verification.
      if (!current(session)) return;
      vault.set(teamId, session.user, token);
      invalidateEditable(session.user, session);
      await finish(client, session, "Your Memegen account is connected. Try /meme cat to choose a template, or replace cat with your own search. You do not need to paste your token again; browser logout will not disconnect this account.");
    } catch (error) { if (current(session)) await finish(client, session, failure(error)); }
  });

  app.view<ViewSubmitAction>(ids.edit, async ({ body, view, ack, client }) => {
    const session = own(view.private_metadata, body.team?.id, body.user.id, body.user.team_id);
    if (!session || session.phase !== "editing" || !session.format || view.id !== session.viewId) { await ack({ response_action: "update", view: statusView("", expired) }); return; }
    // Claim synchronously, before ack or any network work. Replayed submissions cannot publish twice.
    session.phase = "posting";
    let token: string | null;
    try { token = linkedToken(session); } catch { token = null; }
    if (!token) {
      sessions.delete(session.id);
      await ack({ response_action: "update", view: statusView("", guidance) });
      return;
    }
    const title = view.state.values[ids.titleBlock]?.[ids.title]?.value?.trim();
    const input: IntegrationPostInput = {
      template: session.format.template.name, templateId: session.format.template.id,
      texts: session.format.boxes.map((box) => view.state.values[captionBlock(box.index)]?.[captionAction(box.index)]?.value ?? ""),
      ...(title ? { title } : {}),
    };
    await ack({ response_action: "update", view: statusView(session.id, `Generating your *public* Memegen post and uploading to <#${session.channel}>… You may close this window. Do not submit again.`) });
    let published: GeneratedMeme | undefined;
    try {
      published = await memegen.post(token, input);
      const media = await memegen.download(published);
      await client.files.uploadV2({ channel_id: session.channel, file: media.data, filename: media.filename, title: published.title, initial_comment: `Created with Memegen: ${published.url}` });
      await finish(client, session, `Published and uploaded to <#${session.channel}>. View your public meme: ${escapeMrkdwn(published.url)}`);
    } catch (error) {
      const message = published
        ? `Your *public Memegen post exists*, but Slack delivery failed. View it here: ${escapeMrkdwn(published.url)}\nNo automatic retry was made. Check that the bot is invited to <#${session.channel}>. Do not generate again just to recover delivery.`
        : `${failure(error)} If the request reached Memegen, a public post may already exist; check your Memegen profile before publishing again.`;
      await finish(client, session, message);
    }
  });

  app.view<ViewClosedAction>({ callback_id: /^meme_(connect|search|edit|status)$/, type: "view_closed" }, async ({ body, view, ack }) => {
    const session = own(view.private_metadata, body.team?.id, body.user.id, body.user.team_id);
    if (session && view.id === session.viewId) {
      session.closed = true;
      if (session.phase !== "posting") discard(session);
    }
    await ack();
  });

  return {
    async close() {
      clearInterval(timer);
      for (const session of sessions.values()) discard(session);
      await Promise.all(cleanups);
    },
  };
}
