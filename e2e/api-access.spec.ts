import { signIn } from "./helpers.ts";
import { expect, scoped, test } from "./test.ts";

test("named API tokens keep one-time secrets, survive logout, and delete independently", async ({ page, context, request }) => {
  const username = scoped("apiaccess");
  const names = ["Desktop automation", "Scheduled posts"];
  const rows = page.getByTestId("api-access-row");
  const row = (name: string) => rows.filter({ has: page.getByTestId("api-access-row-name").filter({ hasText: name }) });
  const secret = page.getByTestId("api-access-token");
  const create = page.getByTestId("api-access-create");
  const dialog = page.getByTestId("api-access-delete-dialog");
  const bearerStatus = async (token: string) => (await request.get("/api/search?q=api-access-test", {
    headers: { authorization: `Bearer ${token}` },
  })).status();

  await page.goto("/");
  await signIn(page, username);
  await page.goto(`/u/${username}?tab=ai`);
  await expect(page.getByTestId("api-access-empty")).toBeVisible();
  await page.getByTestId("api-access-name").fill(`  ${names[0]}  `);
  await create.click();
  await expect(secret).toBeVisible();
  await expect(row(names[0]!)).toBeVisible();
  await expect(row(names[0]!).getByTestId("api-access-row-name")).toHaveText(names[0]!);
  await expect(create).toBeDisabled();
  const first = await secret.inputValue();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByTestId("api-access-copy").click();
  await expect(page.getByTestId("api-access-copy")).toHaveText("Copied");
  expect(await page.evaluate(async (token) => (await navigator.clipboard.readText()) === token, first)).toBe(true);
  expect(await page.evaluate((token) => !JSON.stringify(localStorage).includes(token) && !JSON.stringify(sessionStorage).includes(token), first)).toBe(true);
  await page.getByTestId("api-access-done").click();
  await expect(secret).toHaveCount(0);
  await page.reload();
  await expect(row(names[0]!)).toBeVisible();
  await expect(secret).toHaveCount(0);

  await page.getByTestId("api-access-name").fill(names[1]!);
  await expect(create).toBeEnabled();
  await create.click();
  await expect(secret).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(create).toBeDisabled();
  const second = await secret.inputValue();
  expect(second).not.toBe(first);
  expect(await page.evaluate((token) => !JSON.stringify(localStorage).includes(token) && !JSON.stringify(sessionStorage).includes(token), second)).toBe(true);
  expect(await bearerStatus(first)).toBe(200);
  expect(await bearerStatus(second)).toBe(200);

  const listing = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/me/api-access" && response.request().method() === "GET");
  await page.reload();
  await expect(rows).toHaveCount(2);
  await expect(secret).toHaveCount(0);
  for (const name of names) await expect(row(name).getByTestId("api-access-row-name")).toHaveText(name);
  const listed = await listing;
  expect(listed.status()).toBe(200);
  const metadata = await listed.json();
  expect(metadata.items.map((item: { name: string }) => item.name).sort()).toEqual([...names].sort());
  expect(JSON.stringify(metadata)).not.toContain(first);
  expect(JSON.stringify(metadata)).not.toContain(second);
  for (const item of metadata.items) expect(item).not.toHaveProperty("token");

  await row(names[0]!).getByTestId("api-access-delete").click();
  await expect(dialog).toBeVisible();
  await page.getByTestId("api-access-delete-cancel").click();
  await expect(dialog).toBeHidden();
  await expect(rows).toHaveCount(2);
  expect(await bearerStatus(first)).toBe(200);
  expect(await bearerStatus(second)).toBe(200);

  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
  expect(await bearerStatus(first)).toBe(200);
  expect(await bearerStatus(second)).toBe(200);
  const other = scoped("otheraccess");
  await signIn(page, other);
  await page.goto(`/u/${username}?tab=ai`);
  await expect(page.getByTestId("profile-tab-ai")).toHaveCount(0);
  await expect(page.getByTestId("api-access")).toHaveCount(0);
  await page.goto(`/u/${other}?tab=ai`);
  await expect(page.getByTestId("api-access-empty")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
  await signIn(page, username);
  await page.goto(`/u/${username}?tab=ai`);
  await expect(rows).toHaveCount(2);
  await expect(secret).toHaveCount(0);
  for (const name of names) await expect(row(name).getByTestId("api-access-row-name")).toHaveText(name);

  await row(names[0]!).getByTestId("api-access-delete").click();
  await expect(dialog).toBeVisible();
  await page.getByTestId("api-access-delete-confirm").click();
  await expect(dialog).toBeHidden();
  await expect(row(names[0]!)).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await expect(row(names[1]!)).toBeVisible();
  expect(await bearerStatus(first)).toBe(401);
  expect(await bearerStatus(second)).toBe(200);
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(row(names[1]!)).toBeVisible();

  await row(names[1]!).getByTestId("api-access-delete").click();
  await expect(dialog).toBeVisible();
  await page.getByTestId("api-access-delete-confirm").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("api-access-empty")).toBeVisible();
  await expect(rows).toHaveCount(0);
  expect(await bearerStatus(first)).toBe(401);
  expect(await bearerStatus(second)).toBe(401);
  await page.reload();
  await expect(page.getByTestId("api-access-empty")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(secret).toHaveCount(0);
});
