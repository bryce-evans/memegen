import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { MAX_PACK_IMAGES, type Asset, type Template } from "@memegen/shared";
import { expect, scoped, test } from "./test.ts";
import { apiGet, fixture, signIn } from "./helpers.ts";

async function dropFiles(page: Page, files: { name: string; type: string }[]): Promise<void> {
  const dataTransfer = await page.evaluateHandle((inputs) => {
    const transfer = new DataTransfer();
    for (const { name, type, bytes } of inputs) transfer.items.add(new File([new Uint8Array(bytes)], name, { type }));
    return transfer;
  }, files.map((file) => ({ ...file, bytes: [...readFileSync(fixture(file.name))] })));
  try {
    const zone = page.getByTestId("upload-dropzone");
    await zone.dispatchEvent("dragenter", { dataTransfer });
    await expect(zone).toHaveAttribute("data-dragging", "true");
    await zone.dispatchEvent("drop", { dataTransfer });
  } finally {
    await dataTransfer.dispose();
  }
}

test("template upload: keyboard-opened modal pastes a clipboard image and saves an editable template", async ({ page, context, request }) => {
  await page.goto("/");
  await signIn(page, scoped("clipboard-template"));
  await page.getByTestId("nav-create").click();
  const dialog = page.getByTestId("upload-dialog");
  const uploads: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && ["/storage/assets", "/api/stickers"].includes(new URL(req.url()).pathname)) uploads.push(req.url());
  });
  for (const [cardId, key] of [["add-template", "Escape"], ["add-panels", "Delete"], ["add-sticker", "Backspace"]] as const) {
    const card = page.getByTestId(cardId);
    await card.focus();
    await card.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("upload-confirm")).toBeDisabled();
    const inputId = cardId === "add-template" ? "new-template-file" : cardId === "add-panels" ? "new-panels-file" : "new-sticker-file";
    await page.getByTestId(inputId).setInputFiles(fixture("sticker.png"));
    await expect(page.getByTestId("upload-confirm")).toBeEnabled();
    await expect(page.getByTestId("upload-preview-media")).toHaveAttribute("src", /^blob:/);
    await dialog.getByTestId("dialog-close").press(key);
    await expect(dialog).toBeHidden();
    await expect(card).toBeFocused();
    await expect(page).toHaveURL(/\/create$/);
    expect(uploads).toEqual([]);
  }
  await page.getByTestId("add-template").press("Space");
  await expect(page.getByTestId("new-template-file")).toBeEnabled();

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async (bytes) => {
    const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  }, [...readFileSync(fixture("still.png"))]);
  await dialog.getByTestId("dialog-close").press("ControlOrMeta+v");
  await expect(page.getByTestId("upload-confirm")).toBeEnabled();
  await expect(page.getByTestId("upload-preview")).toHaveCount(1);
  await expect(page.getByTestId("upload-preview-media")).toHaveAttribute("src", /^blob:/);
  await expect(page).toHaveURL(/\/create$/);
  expect(uploads).toEqual([]);
  await page.getByTestId("upload-confirm").click();
  await expect(page).toHaveURL(/\/create\?newTemplate=[0-9a-f-]{36}$/);
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  const asset = await apiGet<Asset>(request, `/storage/assets/${new URL(page.url()).searchParams.get("newTemplate")}`);
  expect(asset).toMatchObject({ kind: "image", width: 640, height: 480 });
  await page.getByTestId("layer-text").first().fill("Pasted from clipboard");
  await page.getByTestId("template-name").fill(scoped("Clipboard template"));
  await page.getByTestId("template-save").click();
  await page.getByTestId("template-confirm").click();
  await expect(page).toHaveURL(/\/create\?template=[0-9a-f-]{36}$/);
  const template = await apiGet<Template>(request, `/api/templates/${new URL(page.url()).searchParams.get("template")}`);
  expect(template.asset.id).toBe(asset.id);
  expect(template.defaultLayers[0]).toMatchObject({ type: "text", text: "Pasted from clipboard" });
});

test("template drop: rejected media stays in the modal and a subsequent GIF opens the animated editor", async ({ page, request }) => {
  await page.goto("/create");
  await signIn(page, scoped("drop-template"));
  await page.getByTestId("add-template").click();
  await expect(page.getByTestId("new-template-file")).toBeEnabled();
  const uploads: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/storage/assets") uploads.push(req.url());
  });
  await dropFiles(page, [{ name: "too-wide.gif", type: "image/gif" }]);
  await expect(page.getByTestId("new-template-error")).toContainText("1100x60");
  await expect(page.getByTestId("upload-dropzone")).toHaveAttribute("data-dragging", "false");
  expect(uploads).toEqual([]);
  await page.getByTestId("new-template-file").setInputFiles(fixture("still.png"));
  await expect(page.getByTestId("upload-confirm")).toBeEnabled();
  await expect(page.getByTestId("upload-preview")).toHaveAttribute("data-filename", "still.png");
  await dropFiles(page, [{ name: "anim.gif", type: "image/gif" }]);
  await expect(page.getByTestId("upload-dialog")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("upload-preview")).toHaveCount(1);
  await expect(page.getByTestId("upload-preview")).toHaveAttribute("data-filename", "anim.gif");
  await expect(page.getByTestId("upload-preview-media")).toHaveAttribute("src", /^blob:/);
  expect(uploads).toEqual([]);
  await page.getByTestId("upload-confirm").click();
  await expect(page).toHaveURL(/\/create\?newTemplate=/);
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("timeline-frame")).toHaveCount(12);
  const asset = await apiGet<Asset>(request, `/storage/assets/${new URL(page.url()).searchParams.get("newTemplate")}`);
  expect(asset).toMatchObject({ kind: "gif", filename: "anim.gif", width: 160, height: 120 });
  expect(uploads).toHaveLength(1);
});

test("panel upload: sequential paste, file and drop selections preserve only the remaining order after confirmation and reload", async ({ page, context, request }) => {
  await page.goto("/create");
  await signIn(page, scoped("drop-panels"));
  await page.getByTestId("add-panels").click();
  await expect(page.getByTestId("new-panels-file")).toBeEnabled();
  const uploads: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/storage/assets") uploads.push(req.url());
  });
  const dialog = page.getByTestId("upload-dialog");
  const previews = page.getByTestId("upload-preview");
  const input = page.getByTestId("new-panels-file");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async (bytes) => {
    const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  }, [...readFileSync(fixture("still.png"))]);
  await dialog.getByTestId("dialog-close").press("ControlOrMeta+v");
  await expect(page.getByTestId("upload-confirm")).toBeEnabled();
  await expect(previews).toHaveCount(1);
  const pastedName = await previews.first().getAttribute("data-filename");
  await input.setInputFiles(fixture("panel-a.jpg"));
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await expect(previews).toHaveCount(2);
  // The file input resets so selecting the same file again is another addition.
  await expect(input).toHaveValue("");
  await input.setInputFiles(fixture("panel-a.jpg"));
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await expect(previews).toHaveCount(3);
  await dropFiles(page, [{ name: "panel-b.jpg", type: "image/jpeg" }]);
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await expect(previews).toHaveCount(4);
  await dropFiles(page, [{ name: "panel-a.jpg", type: "image/jpeg" }, { name: "anim.gif", type: "image/gif" }]);
  await expect(page.getByTestId("new-template-error")).toContainText("only still images");
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await expect(previews).toHaveCount(4);
  await previews.nth(1).getByTestId("upload-remove").click();
  await previews.nth(1).getByTestId("upload-remove").click();
  expect(await previews.evaluateAll((items) => items.map((item) => item.getAttribute("data-filename")))).toEqual([pastedName, "panel-b.jpg"]);
  await expect(page).toHaveURL(/\/create$/);
  expect(uploads).toEqual([]);
  await page.getByTestId("upload-confirm").click();
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  const ids = new URL(page.url()).searchParams.get("newPanels")!.split(",");
  const assets = await Promise.all(ids.map((id) => apiGet<Asset>(request, `/storage/assets/${id}`)));
  expect(assets.map((asset) => asset.filename)).toEqual([pastedName, "panel-b.jpg"]);
  expect(uploads).toHaveLength(2);
  await page.reload();
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("panel-item")).toHaveCount(2);
  for (const [i, id] of ids.entries()) await expect(page.getByTestId("pack-item").nth(i)).toHaveAttribute("data-asset-id", id);
});

test("panel upload: accumulated capacity rejects the whole addition without losing staged files", async ({ page }) => {
  await page.goto("/create");
  await signIn(page, scoped("panel-capacity"));
  await page.getByTestId("add-panels").click();
  const input = page.getByTestId("new-panels-file");
  const dialog = page.getByTestId("upload-dialog");
  const previews = page.getByTestId("upload-preview");
  const confirm = page.getByTestId("upload-confirm");
  const uploads: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/storage/assets") uploads.push(req.url());
  });
  await input.setInputFiles(fixture("panel-a.jpg"));
  await expect(confirm).toBeEnabled();
  const additions = Array.from({ length: MAX_PACK_IMAGES - 1 }, (_, index) => ({
    name: `panel-${index}.jpg`,
    mimeType: "image/jpeg",
    buffer: readFileSync(fixture("panel-b.jpg")),
  }));
  await input.setInputFiles(additions);
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await expect(previews).toHaveCount(MAX_PACK_IMAGES);
  const expectedNames = ["panel-a.jpg", ...additions.map((file) => file.name)];
  await input.setInputFiles(fixture("panel-b.jpg"));
  await expect(page.getByTestId("new-template-error")).toContainText(`at most ${MAX_PACK_IMAGES}`);
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  expect(await previews.evaluateAll((items) => items.map((item) => item.getAttribute("data-filename")))).toEqual(expectedNames);
  await previews.last().getByTestId("upload-remove").click();
  await input.setInputFiles(fixture("panel-b.jpg"));
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await expect(previews).toHaveCount(MAX_PACK_IMAGES);
  await expect(previews.last()).toHaveAttribute("data-filename", "panel-b.jpg");
  for (let count = MAX_PACK_IMAGES; count > 0; count--) {
    await previews.last().getByTestId("upload-remove").click();
    await expect(previews).toHaveCount(count - 1);
  }
  await expect(confirm).toBeDisabled();
  await dialog.getByTestId("dialog-close").click();
  await expect(dialog).toBeHidden();
  expect(uploads).toEqual([]);
  await expect(page).toHaveURL(/\/create$/);
});
