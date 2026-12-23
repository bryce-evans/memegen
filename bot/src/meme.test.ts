import assert from "node:assert/strict";
import { test } from "node:test";
import type { App } from "@slack/bolt";
import type { ActionsBlock, Button, ModalView, SectionBlock } from "@slack/types";
import type { IntegrationFormat, IntegrationPostInput, IntegrationTemplate } from "@memegen/shared";
import { registerMeme, type MemeOptions } from "./meme.ts";
import { captionAction, captionBlock, ids } from "./views.ts";
import { MemegenError } from "./memegen.ts";

const template: IntegrationTemplate = { id: "01234567-89ab-4def-8123-456789abcdef", name: "A <template>", kind: "single", imageUrl: "http://localhost/image.png", variations: [] };
const format: IntegrationFormat = { template, boxes: [{ id: "text", index: 0, name: "Top <caption>", text: "Old placeholder" }] };
const secret = `mg_${"a".repeat(43)}`;
type Listener = (args: Record<string, unknown>) => Promise<void>;
type AckValue = { response_action?: string; view?: ModalView };
interface ViewState { [block: string]: { [action: string]: { value: string | null } } }

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function buttons(view: ModalView, action = ids.template as string): Button[] {
  return view.blocks.flatMap((block) => block.type === "actions"
    ? (block as ActionsBlock).elements.filter((element): element is Button => element.type === "button" && element.action_id === action)
    : []);
}

function imageFiles(view: ModalView): string[] {
  return view.blocks.flatMap((block) => {
    const accessory = block.type === "section" ? (block as SectionBlock).accessory : undefined;
    return accessory?.type === "image" && "slack_file" in accessory && "id" in accessory.slack_file ? [accessory.slack_file.id] : [];
  });
}

/** Captures only Bolt's registration boundary; invokes the real interaction handlers. */
function harness(overrides: Partial<MemeOptions["client"]> = {}, previewUpload?: () => Promise<void>) {
  const listeners: Record<string, Listener> = {};
  const actionListeners: { pattern: string | RegExp; listener: Listener }[] = [];
  const registrar = {
    command: (_id: string, handler: Listener) => { listeners.command = handler; },
    action: (pattern: string | RegExp, listener: Listener) => { actionListeners.push({ pattern, listener }); },
    view: (id: string | { type: string }, handler: Listener) => { listeners[typeof id === "string" ? id : "close"] = handler; },
  };
  const bindings = new Map<string, string>();
  const views: ModalView[] = [];
  const notifications: string[] = [];
  const acknowledgments: AckValue[] = [];
  const publications: IntegrationPostInput[] = [];
  const uploads: { file: Buffer; channel_id: string }[] = [];
  const previewLoads: string[] = [];
  const previewUploads: { file: Buffer; channel_id?: string; id: string }[] = [];
  const previewDeletes: string[] = [];
  const selected: { id: string; name: string }[] = [];
  let searches = 0;
  let uploadFails = false;
  const slack = {
    views: {
      open: async ({ view }: { view: ModalView }) => { views.push(view); return { view: { id: `V${views.length}` } }; },
      update: async ({ view }: { view: ModalView }) => { views.push(view); return {}; },
    },
    chat: { postEphemeral: async ({ text }: { text: string }) => { notifications.push(text); return {}; } },
    files: {
      uploadV2: async (upload: { file: Buffer; channel_id?: string }) => {
        if (upload.channel_id) {
          uploads.push({ ...upload, channel_id: upload.channel_id });
          if (uploadFails) throw new Error("private Slack payload");
          return {};
        }
        const id = `F${previewUploads.length + 1}`;
        previewUploads.push({ ...upload, id });
        if (previewUpload) await previewUpload();
        return { ok: true, files: [{ ok: true, files: [{ id }] }] };
      },
      delete: async ({ file }: { file: string }) => { previewDeletes.push(file); return { ok: true }; },
    },
  };
  const service: MemeOptions["client"] = {
    verify: async () => {},
    search: async () => { searches++; return [template]; },
    preview: async (choice) => { previewLoads.push(choice.id); return { data: Buffer.from(choice.id), filename: "preview.png", mime: "image/png" }; },
    format: async (_token, choice) => { selected.push(choice); return format; },
    post: async (_token, input) => {
      publications.push(input);
      return { id: "post", url: "http://localhost/m/post", imageUrl: "http://localhost/render.png", title: "Created meme", filename: "meme.png", mime: "image/png", sizeBytes: 4 };
    },
    download: async () => ({ data: Buffer.from([137, 80, 78, 71]), filename: "meme.png", mime: "image/png" }),
    ...overrides,
  };
  const lifecycle = registerMeme(registrar as unknown as App, {
    teamId: "T1", memegenUrl: "http://localhost", client: service,
    vault: { get: (team, user) => bindings.get(`${team}:${user}`) ?? null, set: (team, user, token) => { bindings.set(`${team}:${user}`, token); }, delete: (team, user) => { bindings.delete(`${team}:${user}`); } },
  });
  const invoke = async (name: string, payload: Record<string, unknown>, ack?: (value: AckValue) => Promise<void>): Promise<void> => {
    const listener = listeners[name] ?? actionListeners.find(({ pattern }) => typeof pattern === "string" ? pattern === name : pattern.test(name))?.listener;
    assert.ok(listener, `No listener registered for ${name}`);
    await listener({ ...payload, client: slack, ack: async (value: AckValue = {}) => { acknowledgments.push(value); if (ack) await ack(value); } });
  };
  const command = (text: string, user = "U1", team = "T1") => invoke("command", { command: { text, user_id: user, team_id: team, channel_id: "C1", trigger_id: "trigger" } });
  const envelope = (id: string, user = "U1", team = "T1", values: ViewState = {}, viewId = "V1") => {
    const view = { id: viewId, private_metadata: id, state: { values } };
    return { body: { team: { id: team }, user: { id: user, team_id: team }, view }, view };
  };
  const activate = (id: string, button: Button, user = "U1", team = "T1", viewId = "V1", ack?: (value: AckValue) => Promise<void>) => {
    assert.ok(button.action_id);
    return invoke(button.action_id, { ...envelope(id, user, team, {}, viewId), action: { type: "button", action_id: button.action_id, value: button.value } }, ack);
  };
  const begin = async () => {
    bindings.set("T1:U1", secret);
    await command("cats");
    const id = views[0]!.private_metadata!;
    await activate(id, buttons(views.at(-1)!)[0]!);
    return id;
  };
  return { ...lifecycle, slack, begin, invoke, command, activate, envelope, bindings, views, notifications, acknowledgments, publications, uploads, previewLoads, previewUploads, previewDeletes, selected, searches: () => searches, failUpload: () => { uploadFails = true; } };
}

test("a linked account can request usage without reopening token setup or searching", async (t) => {
  const h = harness(); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  await h.command("   ");
  assert.equal(h.views.length, 0);
  assert.equal(h.searches(), 0);
  assert.equal(h.publications.length, 0);
});

test("an unlinked search opens private token setup instead of searching or publishing", async (t) => {
  const h = harness(); t.after(h.close);
  await h.command("cats");
  assert.equal(h.views.length, 1);
  assert.equal(h.views[0]!.callback_id, ids.connect);
  assert.ok(h.views[0]!.blocks.some(block => block.type === "input" && block.block_id === ids.tokenBlock));
  assert.equal(h.bindings.size, 0);
  assert.equal(h.searches(), 0);
  assert.equal(h.previewUploads.length, 0);
  assert.equal(h.publications.length, 0);
});

test("a query opens a loading modal before searching and directly displays private image cards", async (t) => {
  const results = deferred<IntegrationTemplate[]>();
  const started = deferred<void>();
  let request: { token: string; query: string; limit: number | undefined } | undefined;
  const h = harness({ search: async (token, query, limit) => { request = { token, query, limit }; started.resolve(); return results.promise; } }); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  const loading = h.command("cat");
  await started.promise;
  assert.equal(h.views[0]!.callback_id, ids.status);
  assert.equal(h.views[0]!.submit, undefined);
  assert.deepEqual(request, { token: secret, query: "cat", limit: 10 });
  results.resolve([template]);
  await loading;
  const view = h.views.at(-1)!;
  assert.equal(view.callback_id, ids.search);
  assert.equal(view.submit, undefined);
  assert.deepEqual(imageFiles(view), [h.previewUploads[0]!.id]);
  assert.equal(h.previewUploads[0]!.channel_id, undefined);
  assert.ok(buttons(view)[0]!.accessibility_label?.includes(template.name));
  assert.ok(!JSON.stringify(view).includes("http://localhost"));
  assert.equal(h.publications.length, 0);
  assert.equal(h.uploads.length, 0);
});

for (const outcome of ["ready", "closed", "never-ready", "unrelated-error"] as const) {
  test(`Slack image processing ${outcome}: bounded readiness waits never reupload or publish`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = harness(); t.after(h.close);
    h.bindings.set("T1:U1", secret);
    let attempts = 0;
    const firstAttempt = deferred<void>();
    const original = h.slack.views.update;
    t.mock.method(h.slack.views, "update", async (args: { view: ModalView }) => {
      if (args.view.callback_id !== ids.search) return original(args);
      attempts++;
      firstAttempt.resolve();
      if (outcome === "ready" && attempts > 1) return original(args);
      throw Object.assign(new Error("Slack validation"), { data: {
        error: "invalid_arguments",
        response_metadata: { messages: [outcome === "unrelated-error"
          ? "[ERROR] invalid title"
          : "[ERROR] invalid file type [json-pointer:view/blocks/2/accessory/slack_file.id/slack_file]"] },
      } });
    });
    const loading = h.command("cats");
    await firstAttempt.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    if (outcome === "closed") await h.invoke("close", h.envelope(h.views[0]!.private_metadata!));
    for (let attempt = 0; attempt < 5; attempt++) {
      t.mock.timers.tick(500 * 2 ** attempt);
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    await loading;
    assert.equal(attempts, outcome === "ready" ? 2 : outcome === "never-ready" ? 6 : 1);
    assert.equal(h.previewUploads.length, 1);
    assert.equal(h.publications.length, 0);
    assert.equal(h.uploads.length, 0);
    if (outcome === "ready") {
      assert.equal(h.views.at(-1)!.callback_id, ids.search);
      assert.deepEqual(imageFiles(h.views.at(-1)!), [h.previewUploads[0]!.id]);
      assert.deepEqual(h.previewDeletes, []);
    } else {
      assert.equal(h.views.length, outcome === "closed" ? 1 : 2);
      assert.equal(h.views.at(-1)!.callback_id, ids.status);
      assert.deepEqual(h.previewDeletes, [h.previewUploads[0]!.id]);
      assert.equal(h.notifications.length, outcome === "closed" ? 0 : 1);
    }
  });
}

test("ordered roots and variations paginate five at a time, consume page handles, and reuse cached images", async (t) => {
  const templates: IntegrationTemplate[] = Array.from({ length: 8 }, (_, index) => ({
    ...template, id: `template-${index}`, name: `Template ${index}`, imageUrl: `http://localhost/${index}.png`,
  }));
  const h = harness({ search: async () => [
    { ...templates[0]!, variations: templates.slice(1, 6) },
    { ...templates[6]!, variations: [templates[7]!, templates[2]!] },
  ] }); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  await h.command("ordered");
  const id = h.views[0]!.private_metadata!;
  const first = h.views.at(-1)!;
  const firstFiles = imageFiles(first);
  const oldSelection = buttons(first)[0]!;
  const next = buttons(first, ids.next)[0]!;
  assert.deepEqual(h.previewLoads, templates.slice(0, 5).map(({ id }) => id));
  assert.deepEqual(firstFiles, h.previewUploads.map(({ id }) => id));
  assert.deepEqual(buttons(first).map((button) => templates.find(({ name }) => button.accessibility_label?.includes(name))?.id), templates.slice(0, 5).map(({ id }) => id));
  assert.equal(buttons(first, ids.previous).length, 0);
  assert.ok(first.blocks.some((block) => block.type === "section" && (block as SectionBlock).text?.text.includes(templates[0]!.name) && (block as SectionBlock).text?.text.includes(templates[1]!.name)));
  const ackGate = deferred<void>();
  const paging = h.activate(id, next, "U1", "T1", "V1", () => ackGate.promise);
  await h.activate(id, next);
  await h.activate(id, oldSelection);
  assert.deepEqual(h.selected, []);
  assert.deepEqual(h.previewLoads, templates.slice(0, 5).map(({ id }) => id));
  ackGate.resolve();
  await paging;
  const second = h.views.at(-1)!;
  assert.deepEqual(h.previewLoads, templates.map(({ id }) => id));
  assert.deepEqual(imageFiles(second), h.previewUploads.slice(5).map(({ id }) => id));
  assert.deepEqual(buttons(second).map((button) => templates.find(({ name }) => button.accessibility_label?.includes(name))?.id), templates.slice(5).map(({ id }) => id));
  assert.equal(buttons(second, ids.next).length, 0);
  await h.activate(id, oldSelection);
  await h.activate(id, next);
  assert.equal(h.views.at(-1), second);
  assert.deepEqual(h.selected, []);
  await h.activate(id, buttons(second, ids.previous)[0]!);
  assert.deepEqual(imageFiles(h.views.at(-1)!), firstFiles);
  assert.deepEqual(h.previewLoads, templates.map(({ id }) => id));
  assert.notEqual(buttons(h.views.at(-1)!)[0]!.value, oldSelection.value);
  assert.deepEqual(h.previewDeletes, []);
});

test("search result pagination stops at the existing hundred-template cap", async (t) => {
  const templates: IntegrationTemplate[] = Array.from({ length: 105 }, (_, index) => ({
    ...template, id: `template-${index}`, imageUrl: `http://localhost/${index}.png`,
  }));
  const h = harness({ search: async () => [{ ...templates[0]!, variations: templates.slice(1) }] }); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  await h.command("many");
  const id = h.views[0]!.private_metadata!;
  for (let page = 1; page < 20; page++) {
    const next = buttons(h.views.at(-1)!, ids.next)[0];
    assert.ok(next);
    await h.activate(id, next);
  }
  assert.equal(buttons(h.views.at(-1)!, ids.next).length, 0);
  assert.deepEqual(h.previewLoads, templates.slice(0, 100).map(({ id }) => id));
  assert.equal(buttons(h.views.at(-1)!).length, 5);
});

test("selection, paging and closing reject foreign identities and forged handles", async (t) => {
  const variations: IntegrationTemplate[] = Array.from({ length: 5 }, (_, index) => ({
    ...template, id: `variation-${index}`, imageUrl: `http://localhost/${index}.png`,
  }));
  const h = harness({ search: async () => [{ ...template, variations }] }); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  await h.command("cats");
  const id = h.views[0]!.private_metadata!;
  const view = h.views.at(-1)!;
  const choice = buttons(view)[0]!;
  const next = buttons(view, ids.next)[0]!;
  for (const [user, team, viewId] of [["U2", "T1", "V1"], ["U1", "T2", "V1"], ["U1", "T1", "Vwrong"]] as const) {
    await h.activate(id, choice, user, team, viewId);
    await h.activate(id, next, user, team, viewId);
    await h.invoke("close", h.envelope(id, user, team, {}, viewId));
  }
  const foreignUserTeam = h.envelope(id);
  foreignUserTeam.body.user.team_id = "T2";
  await h.invoke(ids.template, { ...foreignUserTeam, action: { action_id: ids.template, value: choice.value } });
  await h.activate(id, { ...choice, value: template.id });
  await h.activate(id, { ...next, value: "1" });
  await h.activate(id, { ...next, action_id: ids.previous });
  assert.equal(h.views.at(-1), view);
  assert.deepEqual(h.selected, []);
  assert.deepEqual(h.previewDeletes, []);
  assert.equal(h.previewLoads.length, 5);
  await h.activate(id, choice);
  assert.equal(h.views.at(-1)!.callback_id, ids.edit);
  assert.deepEqual(h.selected, [{ id: template.id, name: template.name }]);
});

for (const exit of ["close", "disconnect"] as const) {
  test(`${exit} during image upload deletes the late private file and cannot restore search results`, async (t) => {
    const uploading = deferred<void>();
    const uploaded = deferred<void>();
    const other: IntegrationTemplate = { ...template, id: "other", imageUrl: "http://localhost/other.png" };
    const h = harness({ search: async () => [template, other] }, async () => { uploading.resolve(); await uploaded.promise; }); t.after(h.close);
    h.bindings.set("T1:U1", secret);
    const loading = h.command("cats");
    await uploading.promise;
    const id = h.views[0]!.private_metadata!;
    if (exit === "close") await h.invoke("close", h.envelope(id));
    else await h.command("disconnect");
    uploaded.resolve();
    await loading;
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(h.previewDeletes, [h.previewUploads[0]!.id]);
    assert.deepEqual(h.previewLoads, [template.id]);
    assert.equal(h.views.length, 1);
    assert.equal(h.publications.length, 0);
    assert.equal(h.uploads.length, 0);
  });
}

test("expired search sessions remove private previews and reject visible selections", async (t) => {
  const h = harness(); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  await h.command("cats");
  const id = h.views[0]!.private_metadata!;
  const choice = buttons(h.views.at(-1)!)[0]!;
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 16 * 60_000);
  await h.activate(id, choice);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(h.previewDeletes, [h.previewUploads[0]!.id]);
  assert.deepEqual(h.selected, []);
});

for (const unsupported of [true, false]) {
  test(`${unsupported ? "unsupported" : "failed"} previews stay visibly unavailable and selectable`, async (t) => {
    const h = harness({ preview: async () => { if (unsupported) return null; throw new Error(secret); } }); t.after(h.close);
    h.bindings.set("T1:U1", secret);
    await h.command("cats");
    const id = h.views[0]!.private_metadata!;
    const view = h.views.at(-1)!;
    assert.deepEqual(imageFiles(view), []);
    assert.ok(view.blocks.some((block) => block.type === "section" && /preview unavailable/i.test((block as SectionBlock).text?.text ?? "")));
    assert.ok(!JSON.stringify([h.views, h.notifications]).includes(secret));
    await h.activate(id, buttons(view)[0]!);
    assert.equal(h.views.at(-1)!.callback_id, ids.edit);
    assert.equal(h.publications.length, 0);
  });
}

test("foreign requests cannot open setup or search; token slash text is never echoed", async (t) => {
  const h = harness(); t.after(h.close);
  await h.command("", "U2", "T2");
  await h.command("cats", "U2", "T2");
  await h.command("connect", "U2", "T2");
  await h.command(`connect ${secret}`);
  await h.command(secret);
  assert.equal(h.views.length, 0);
  assert.equal(h.searches(), 0);
  assert.equal(h.publications.length, 0);
  assert.ok(!JSON.stringify(h.notifications).includes(secret));
});

test("bare /meme links only its owner after verification, then subsequent queries search without setup", async (t) => {
  const verify = deferred<void>();
  const h = harness({ verify: () => verify.promise }); t.after(h.close);
  await h.command("");
  assert.equal(h.views[0]!.callback_id, ids.connect);
  assert.equal(h.searches(), 0);
  const id = h.views[0]!.private_metadata!;
  const values = { [ids.tokenBlock]: { [ids.token]: { value: secret } } };
  await h.invoke(ids.connect, h.envelope(id, "U2", "T1", values));
  assert.equal(h.bindings.size, 0);
  const pending = h.invoke(ids.connect, h.envelope(id, "U1", "T1", values));
  assert.equal(h.bindings.size, 0);
  verify.resolve();
  await pending;
  assert.equal(h.bindings.get("T1:U1"), secret);
  assert.equal(h.bindings.has("T1:U2"), false);
  assert.ok(!JSON.stringify([h.views, h.notifications, h.acknowledgments]).includes(secret));
  await h.command("cats");
  assert.equal(h.views.at(-1)!.callback_id, ids.search);
  assert.equal(h.searches(), 1);
  assert.equal(h.publications.length, 0);
});

test("disconnect wins over in-flight connection verification", async (t) => {
  const verify = deferred<void>();
  const h = harness({ verify: () => verify.promise }); t.after(h.close);
  await h.command("connect");
  const id = h.views[0]!.private_metadata!;
  const pending = h.invoke(ids.connect, h.envelope(id, "U1", "T1", { [ids.tokenBlock]: { [ids.token]: { value: secret } } }));
  await h.command("disconnect");
  verify.resolve();
  await pending;
  assert.equal(h.bindings.size, 0);
});

test("ownership and session lifetime gate caption publication", async (t) => {
  const h = harness(); t.after(h.close);
  const id = await h.begin();
  await h.invoke(ids.edit, h.envelope(id, "U2"));
  await h.invoke(ids.edit, h.envelope(id, "U1", "T2"));
  await h.invoke(ids.edit, h.envelope(id, "U1", "T1", {}, "Vwrong"));
  assert.equal(h.publications.length, 0);
  await h.command("disconnect");
  await h.invoke(ids.edit, h.envelope(id));
  assert.equal(h.publications.length, 0);
  assert.equal(h.searches(), 1);
});

test("publication is claimed before ack yields; replay cannot generate twice and omitted captions are empty", async (t) => {
  const h = harness(); t.after(h.close);
  const id = await h.begin();
  const ackGate = deferred<void>();
  const posting = h.invoke(ids.edit, h.envelope(id), () => ackGate.promise);
  await h.invoke(ids.edit, h.envelope(id));
  assert.equal(h.publications.length, 0);
  ackGate.resolve();
  await posting;
  assert.equal(h.publications.length, 1);
  assert.deepEqual(h.publications[0]!.texts, [""]);
  assert.equal(h.publications[0]!.templateId, template.id);
  assert.equal(h.uploads[0]!.channel_id, "C1");
  assert.deepEqual(h.uploads[0]!.file, Buffer.from([137, 80, 78, 71]));
  await h.invoke(ids.edit, h.envelope(id));
  assert.equal(h.publications.length, 1);
});

test("closing and disconnecting do not cancel accepted publication or its failure link", async (t) => {
  const download = deferred<{ data: Buffer; filename: string; mime: string }>();
  const h = harness({ download: () => download.promise }); t.after(h.close);
  const id = await h.begin();
  h.failUpload();
  const posting = h.invoke(ids.edit, h.envelope(id, "U1", "T1", { [captionBlock(0)]: { [captionAction(0)]: { value: "New caption" } } }));
  // Allow the acknowledged publication to enter the download stage.
  await Promise.resolve(); await Promise.resolve();
  await h.invoke("close", h.envelope(id));
  await h.command("disconnect");
  download.resolve({ data: Buffer.from("bytes"), filename: "meme.png", mime: "image/png" });
  await posting;
  assert.equal(h.publications.length, 1);
  assert.deepEqual(h.publications[0]!.texts, ["New caption"]);
  assert.equal(h.uploads.length, 1);
  assert.match(h.notifications.at(-1)!, /http:\/\/localhost\/m\/post/);
  assert.ok(!h.notifications.some((text) => text.includes("private Slack payload")));
  await h.invoke(ids.edit, h.envelope(id));
  assert.equal(h.publications.length, 1);
});

test("expired sessions cannot publish", async (t) => {
  const h = harness(); t.after(h.close);
  const id = await h.begin();
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 16 * 60_000);
  await h.invoke(ids.edit, h.envelope(id));
  assert.equal(h.publications.length, 0);
});


test("button activation opens captions without publishing and consumes selection before ack", async (t) => {
  const variation: IntegrationTemplate = { ...template, id: "11234567-89ab-4def-8123-456789abcdef", imageUrl: "http://localhost/variation.png", name: "Visible variation" };
  const selected: { id: string; name: string }[] = [];
  const h = harness({
    search: async () => [{ ...template, variations: [variation] }],
    format: async (_token, choice) => { selected.push(choice); return { template: variation, boxes: [] }; },
  }); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  await h.command("cats");
  const id = h.views[0]!.private_metadata!;
  const choice = buttons(h.views.at(-1)!)[1]!;
  const ackGate = deferred<void>();
  const selecting = h.activate(id, choice, "U1", "T1", "V1", () => ackGate.promise);
  await h.activate(id, choice);
  assert.deepEqual(selected, []);
  ackGate.resolve();
  await selecting;
  assert.deepEqual(selected, [{ id: variation.id, name: variation.name }]);
  assert.equal(h.views.at(-1)!.callback_id, ids.edit);
  assert.equal(h.publications.length, 0);
  assert.equal(h.uploads.length, 0);
  assert.deepEqual(h.previewDeletes, h.previewUploads.map(({ id }) => id));
  await h.invoke(ids.edit, h.envelope(id));
  assert.deepEqual(h.publications[0]!.texts, []);
  assert.equal(h.publications[0]!.templateId, variation.id);
});

test("revoked credentials report reconnection guidance without leaking the upstream error", async (t) => {
  const h = harness({ search: async () => { throw new MemegenError(401, secret); } }); t.after(h.close);
  h.bindings.set("T1:U1", secret);
  await h.command("cats");
  assert.ok(!JSON.stringify(h.notifications).includes(secret));
  assert.match(h.notifications.at(-1)!, /connect/i);
  assert.equal(h.publications.length, 0);
});
