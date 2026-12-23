import type { Button, ModalView, PlainTextElement } from "@slack/types";
import type { IntegrationFormat } from "@memegen/shared";
import { MEME_TITLE_MAX_LENGTH, TEXT_MAX_LENGTH } from "@memegen/shared";

export const ids = {
  connect: "meme_connect", search: "meme_search", edit: "meme_edit", status: "meme_status",
  template: "meme_template", previous: "meme_page_previous", next: "meme_page_next",
  tokenBlock: "meme_token", token: "token", titleBlock: "meme_title", title: "title",
} as const;
export const captionBlock = (index: number): string => `meme_caption_${index}`;
export const captionAction = (index: number): string => `caption_${index}`;
export const plain = (text: string): PlainTextElement => ({ type: "plain_text", text, emoji: false });
export const escapeMrkdwn = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function base(id: string, callback: string, title: string): ModalView {
  return { type: "modal", callback_id: callback, private_metadata: id, title: plain(title), close: plain("Close"), notify_on_close: true, blocks: [] };
}

export function connectView(id: string, memegenUrl: string): ModalView {
  const view = base(id, ids.connect, "Connect Memegen");
  view.submit = plain("Connect");
  view.blocks = [
    { type: "section", text: { type: "mrkdwn", text: `*1. Sign in to Memegen*\n<${escapeMrkdwn(memegenUrl)}|Open Memegen> and sign in. Keep this Slack window open while you get your token.` } },
    { type: "section", text: { type: "mrkdwn", text: "*2. Create an API token*\nGo to *Profile → API Keys → API tokens*. Enter a name such as *Slack bot*, choose *Create token*, then *Copy token*. The token is shown only once." } },
    { type: "section", text: { type: "mrkdwn", text: "*3. Connect your account*\nPaste your token below, then choose *Connect*. You only need to do this once unless you replace or revoke the token." } },
    { type: "context", elements: [plain("This private modal sends your token through Slack to the bot, which stores it encrypted. Never paste it into a channel message or slash-command text.")] },
    { type: "input", block_id: ids.tokenBlock, label: plain("Memegen API token"), element: { type: "plain_text_input", action_id: ids.token, placeholder: plain("Paste your mg_… token here"), max_length: 256 } },
  ];
  return view;
}

export interface SearchCard {
  value: string;
  name: string;
  variationOf?: string;
  fileId: string | null;
}
export const searchPageSize = 5;

export function searchView(id: string, channel: string, query: string, cards: SearchCard[], page: number, total: number, previous?: string, next?: string): ModalView {
  const view = base(id, ids.search, "Choose a meme template");
  view.blocks = [
    { type: "section", text: { type: "mrkdwn", text: `Publishing creates a *public Memegen post* and uploads the rendered file to <#${channel}>. Invite the bot to that channel first.` } },
    { type: "section", text: plain(total ? `Results for “${query}” · ${page * searchPageSize + 1}–${page * searchPageSize + cards.length} of ${total}` : `No templates found for “${query}”. Try /meme with another search.`) },
  ];
  for (const card of cards) {
    const name = card.name || "Untitled template";
    const label = name.slice(0, 1500)
      + (card.variationOf ? `\nVariation of ${card.variationOf.slice(0, 1000)}` : "")
      + (card.fileId ? "" : "\nImage preview unavailable. You can still use this template.");
    view.blocks.push({
      type: "section", text: plain(label),
      ...(card.fileId ? { accessory: { type: "image" as const, slack_file: { id: card.fileId }, alt_text: name.slice(0, 2000) } } : {}),
    });
    view.blocks.push({
      type: "actions",
      elements: [{ type: "button", action_id: ids.template, text: plain("Use template"), accessibility_label: `Use template: ${name}`.slice(0, 75), value: card.value }],
    });
  }
  const navigation: Button[] = [];
  if (previous) navigation.push({ type: "button", action_id: ids.previous, text: plain("Previous"), value: previous });
  if (next) navigation.push({ type: "button", action_id: ids.next, text: plain("Next"), value: next });
  if (navigation.length) view.blocks.push({ type: "actions", elements: navigation });
  return view;
}

export function editView(id: string, channel: string, format: IntegrationFormat): ModalView {
  const view = base(id, ids.edit, "Caption your meme");
  view.submit = plain("Publish publicly");
  view.blocks = [
    { type: "section", text: plain(format.template.name) },
    { type: "section", text: { type: "mrkdwn", text: `This creates a *public Memegen post* and uploads it to <#${channel}>. Empty captions stay empty. Publication cannot be undone here.` } },
    ...format.boxes.map((box) => ({
      type: "input" as const, block_id: captionBlock(box.index), optional: true,
      label: plain(box.name.slice(0, 200) || `Caption ${box.index + 1}`),
      element: { type: "plain_text_input" as const, action_id: captionAction(box.index), multiline: true, max_length: TEXT_MAX_LENGTH },
    })),
    { type: "input", block_id: ids.titleBlock, optional: true, label: plain("Title"), element: { type: "plain_text_input", action_id: ids.title, max_length: MEME_TITLE_MAX_LENGTH } },
  ];
  return view;
}

export function statusView(id: string, text: string): ModalView {
  const view = base(id, ids.status, "Memegen");
  view.blocks = [{ type: "section", text: { type: "mrkdwn", text } }];
  return view;
}
