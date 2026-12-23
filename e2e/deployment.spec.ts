import type { Locator } from "@playwright/test";
import { createSql } from "@memegen/server-kit";
import type { DeploymentStats } from "@memegen/shared";
import { E2E_ENV } from "./environment.ts";
import { apiGet, apiMeme, apiTemplate, apiUser, signIn } from "./helpers.ts";
import { expect, scoped, test } from "./test.ts";

const SETTING_IDS = ["mode", "authentication", "storage", "feedback", "flags", "search", "aiAgent", "aiImage"];

async function expectHelpLayout(help: Locator) {
  await expect(help).toBeVisible();
  const box = await help.evaluate((text) => {
    const popup = text.parentElement!;
    const rect = popup.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(text);
    const content = range.getBoundingClientRect();
    return {
      x: rect.x,
      right: rect.right,
      width: rect.width,
      height: rect.height,
      viewportWidth: innerWidth,
      contentFits: content.left >= rect.left && content.right <= rect.right
        && content.top >= rect.top && content.bottom <= rect.bottom,
    };
  });
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(box.viewportWidth);
  expect(box.contentFits).toBe(true);
  expect(box.width).toBeLessThanOrEqual(3 * box.height + 1);
}

test("deployment pages show connector availability and retained counts across UTC windows", async ({ page, request }) => {
  const admin = await apiUser(request, scoped("deployment-admin"));
  const sql = createSql(E2E_ENV.DATABASE_URL);
  try {
    await sql`update users set is_admin = true where id = ${admin.id}`;
    await page.goto(`/u/${admin.username}`);
    await signIn(page, admin.username);
    for (const id of ["nav-docs", "nav-analytics", "nav-status"]) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
    await page.getByTestId("profile-tab-admin").click();
    const links = page.getByTestId("profile-admin-links");
    const linksBox = (await links.boundingBox())!;
    const analyticsBox = (await page.getByTestId("analytics-panel").boundingBox())!;
    expect(linksBox.y + linksBox.height).toBeLessThanOrEqual(analyticsBox.y);
    await links.getByTestId("nav-docs").click();
    await expect(page.getByTestId("docs-page")).toBeVisible();
    await page.goBack();
    await page.getByTestId("nav-status").click();
    await expect(page.getByTestId("status-page")).toHaveAttribute("aria-busy", "false");
    for (const id of ["feedback", "flags"]) {
      await expect(page.getByTestId(`status-connection-${id}`)).toHaveAttribute("data-configured", "true");
    }
    for (const id of ["aiAgent", "aiImage"]) {
      await expect(page.getByTestId(`status-connection-${id}`)).toHaveAttribute("data-configured", "false");
    }
    // Each setting reveals concise hover/focus help and links to its documentation.
    for (const id of SETTING_IDS) {
      const setting = page.getByTestId(`status-${id}`);
      const help = page.getByTestId(`status-help-${id}`);
      await expect(setting).toHaveAttribute("href", `/docs#${id}`);
      await expect(help).toBeHidden();
      await setting.hover();
      await expectHelpLayout(help);
      await expect(help).toHaveText(/\S.* click for more$/);
      await page.getByTestId("nav-profile").hover();
      await expect(help).toBeHidden();
      await setting.focus();
      await expectHelpLayout(help);
      await setting.press("Tab");
      await expect(help).toBeHidden();
      await setting.focus();
      await setting.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/docs#${id}$`));
      await expect(page.getByTestId(`docs-section-${id}`)).toBeInViewport();
      await page.goBack();
      await expect(page.getByTestId("status-page")).toHaveAttribute("aria-busy", "false");
      await page.getByTestId("nav-profile").focus();
    }
    const before = await apiGet<DeploymentStats>(request, "/api/admin/analytics/summary", admin);
    const owner = await apiUser(request, scoped("deployment-owner"));
    const template = await apiTemplate(request, owner, { name: scoped("Deployment template"), isPublic: false });
    const post = await apiMeme(request, owner, { title: "Deployment post", templateId: template.id, visibility: "unlisted" });
    await apiMeme(request, owner, { title: "Deployment draft", templateId: template.id, post: false });
    await sql`update users set created_at = ((now() at time zone 'UTC')::date - 17)::timestamp at time zone 'UTC' where id = ${owner.id}`;
    await sql`update templates set created_at = ((now() at time zone 'UTC')::date - 17)::timestamp at time zone 'UTC' where id = ${template.id}`;
    await sql`update memes set posted_at = ((now() at time zone 'UTC')::date - 17)::timestamp at time zone 'UTC' where id = ${post.id}`;
    await sql`insert into daily_user_logins (date, user_id) values ((now() at time zone 'UTC')::date - 1, ${owner.id}) on conflict do nothing`;
    await page.getByTestId("nav-profile").click();
    await page.getByTestId("profile-tab-admin").click();
    await page.getByTestId("nav-analytics").click();
    await expect(page).toHaveURL(new RegExp(`/u/${admin.username}\\?tab=admin$`));
    await expect(page.getByTestId("analytics-panel")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("profile-tab-settings")).toBeVisible();
    for (const period of before.periods) {
      const days = period.id === "week" ? 7 : period.id === "month" ? 30 : period.id === "quarter" ? 90 : null;
      if (!days) continue;
      await page.getByTestId(`analytics-range-${days}`).click();
      const added = period.id === "week" ? 0 : 1;
      for (const metric of ["users", "posts", "templates"] as const) {
        await expect(page.getByTestId(`stats-${period.id}-${metric}`)).toHaveText(String(period[metric] + added));
      }
      // The owner's two login dates count once, not twice, in every applicable window.
      await expect(page.getByTestId(`stats-${period.id}-uniqueLogins`)).toHaveText(String(period.uniqueLogins + 1));
    }
    await page.goto("/analytics");
    await expect(page.getByTestId("stats-month-posts")).toHaveText(String(before.periods.find((period) => period.id === "month")!.posts + 1));
    await apiMeme(request, owner, { title: "New post after analytics loaded", templateId: template.id });
    await page.reload();
    await expect(page.getByTestId("stats-month-posts")).toHaveText(String(before.periods.find((period) => period.id === "month")!.posts + 2));
    await page.getByTestId("analytics-range-7").click();
    await expect(page.getByTestId("stats-week-posts")).toHaveText(String(before.periods.find((period) => period.id === "week")!.posts + 1));
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByTestId("gallery-menu").click();
    for (const id of ["nav-docs", "nav-analytics", "nav-status"]) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
    await page.getByTestId("gallery-menu").click();
    await page.getByTestId("account-button").click();
    await page.getByTestId("nav-profile").click();
    await page.getByTestId("profile-tab-admin").click();
    await page.getByTestId("nav-status").click();
    await expect(page.getByTestId("status-connection-flags")).toBeVisible();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const id of SETTING_IDS) {
        const setting = page.getByTestId(`status-${id}`);
        const help = page.getByTestId(`status-help-${id}`);
        await setting.scrollIntoViewIfNeeded();
        await setting.focus();
        await expectHelpLayout(help);
        await setting.click();
        await expect(page).toHaveURL(new RegExp(`/docs#${id}$`));
        await expect(page.getByTestId(`docs-section-${id}`)).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.goBack();
        await expect(page.getByTestId("status-page")).toHaveAttribute("aria-busy", "false");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  } finally {
    await sql.end();
  }
});

test("nonadmins cannot request deployment data through either deep link", async ({ page, request }) => {
  const user = await apiUser(request, scoped("deployment-ordinary"));
  const requests: string[] = [];
  page.on("request", (req) => {
    if (/\/api\/admin\/(status|analytics(?:\/summary)?)$/.test(new URL(req.url()).pathname)) requests.push(req.url());
  });
  await page.goto("/status");
  await signIn(page, user.username);
  await expect(page.getByTestId("status-forbidden")).toBeVisible();
  await expect(page.getByTestId("nav-status")).toHaveCount(0);
  await expect(page.getByTestId("nav-analytics")).toHaveCount(0);
  await page.goto("/analytics");
  await expect(page.getByTestId("analytics-forbidden")).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByTestId("nav-profile").click();
  await expect(page.getByTestId("profile-tab-admin")).toHaveCount(0);
  await expect(page.getByTestId("profile-admin-links")).toHaveCount(0);
  for (const endpoint of ["status", "analytics", "analytics/summary"]) {
    expect((await request.get(`/api/admin/${endpoint}`, { headers: { "x-user-id": user.id } })).status()).toBe(403);
  }
});

test("deployment pages recover from authorization changes without showing stale data", async ({ page, request }) => {
  const admin = await apiUser(request, scoped("deployment-retry-admin"));
  const sql = createSql(E2E_ENV.DATABASE_URL);
  try {
    await sql`update users set is_admin = true where id = ${admin.id}`;
    await page.goto("/status");
    await signIn(page, admin.username);
    await expect(page.getByTestId("status-connection-feedback")).toBeVisible();
    for (const endpoint of ["analytics", "status"]) {
      await page.getByTestId("nav-profile").click();
      await page.getByTestId("profile-tab-admin").click();
      await expect(page.getByTestId("analytics-panel")).toHaveAttribute("aria-busy", "false");
      await sql`update users set is_admin = false where id = ${admin.id}`;
      if (endpoint === "analytics") {
        await page.getByTestId("profile-tab-settings").click();
        await page.getByTestId("profile-tab-admin").click();
      } else {
        await page.getByTestId("nav-status").click();
      }
      await expect(page.getByTestId(`${endpoint}-error`)).toBeVisible();
      await expect(page.getByTestId(endpoint === "status" ? "status-connection-feedback" : "stats-month-users")).toHaveCount(0);
      await sql`update users set is_admin = true where id = ${admin.id}`;
      await page.getByTestId(`${endpoint}-retry`).click();
      await expect(page.getByTestId(endpoint === "status" ? "status-connection-feedback" : "stats-month-users")).toBeVisible();
      await expect(page.getByTestId(`${endpoint}-error`)).toHaveCount(0);
    }
  } finally {
    await sql.end();
  }
});
