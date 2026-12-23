import { createSql } from "@memegen/server-kit";
import type { AdminAnalytics, ApiAccessIssued, Comment, DeploymentStats, IntegrationPostResult } from "@memegen/shared";
import { E2E_ENV } from "./environment.ts";
import { apiGet, apiMeme, apiPost, apiTemplate, apiUser, signIn } from "./helpers.ts";
import { expect, scoped, test } from "./test.ts";

test("admin analytics keeps 90-day charts fixed while switching summary periods", async ({ page, request }) => {
  const admin = await apiUser(request, scoped("analytics-admin"));
  const owner = await apiUser(request, scoped("analytics-owner"));
  const roleSql = createSql(E2E_ENV.DATABASE_URL);
  try { await roleSql`update users set is_admin = true where id = ${admin.id}`; } finally { await roleSql.end(); }
  const before = await apiGet<AdminAnalytics>(request, "/api/admin/analytics", admin);
  const template = await apiTemplate(request, owner, { name: scoped("Analytics base") });
  const variation = await apiTemplate(request, owner, { name: scoped("Analytics variation"), parentId: template.id, isPublic: false });
  const posted = await apiMeme(request, owner, { title: "Analytics public", templateId: template.id });
  const unlisted = await apiMeme(request, owner, { title: "Analytics unlisted", templateId: template.id, visibility: "unlisted" });
  const draft = await apiMeme(request, owner, { title: "Analytics draft", templateId: template.id, post: false });
  const comment = await apiPost<Comment>(request, `/api/memes/${posted.id}/comments`, owner, { body: "Analytics retained comment" });
  const historical = new Date();
  historical.setUTCDate(historical.getUTCDate() - 17);
  const historicalDate = historical.toISOString().slice(0, 10);
  const sql = createSql(E2E_ENV.DATABASE_URL);
  try {
    await sql`update users set created_at = ${historical} where id = ${owner.id}`;
    await sql`update templates set created_at = ${historical} where id in (${template.id}, ${variation.id})`;
    await sql`update memes set created_at = ${historical}, posted_at = ${historical} where id in (${posted.id}, ${unlisted.id})`;
    await sql`update memes set created_at = ${historical} where id = ${draft.id}`;
    await sql`update comments set created_at = ${historical} where id = ${comment.id}`;
  } finally { await sql.end(); }

  await page.goto(`/u/${admin.username}`);
  await signIn(page, admin.username);
  await page.getByTestId("profile-tab-admin").click();
  await expect(page).toHaveURL(new RegExp(`/u/${admin.username}\\?tab=admin$`));
  await expect(page.getByTestId("analytics-panel")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("analytics-summary")).toBeVisible();
  await page.getByTestId("nav-analytics").click();
  await expect(page).toHaveURL(new RegExp(`/u/${admin.username}\\?tab=admin$`));
  await expect(page.getByTestId("profile-tab-settings")).toBeVisible();
  await expect(page.getByTestId("nav-docs")).toBeVisible();
  await expect(page.getByTestId("nav-status")).toBeVisible();
  const chart = page.getByTestId("analytics-web-chart");
  const apiChart = page.getByTestId("analytics-api-chart");
  await expect(apiChart.getByTestId("line-chart-inspect-posts")).toHaveCount(0);
  await expect(chart.getByTestId("line-chart-inspect-apiSearches")).toHaveCount(0);
  const historicalPost = chart.locator(`[data-series="posts"] [data-date="${historicalDate}"]`);
  await expect(historicalPost).toHaveAttribute("data-value", "2");
  await expect(chart.locator(`[data-series="templates"] [data-date="${historicalDate}"]`)).toHaveAttribute("data-value", "2");
  await expect(chart.locator(`[data-series="newUsers"] [data-date="${historicalDate}"]`)).toHaveAttribute("data-value", "1");
  await expect(chart.locator(`[data-series="comments"] [data-date="${historicalDate}"]`)).toHaveAttribute("data-value", "1");
  const analytics = await apiGet<AdminAnalytics>(request, "/api/admin/analytics?days=90", admin);
  expect(historicalDate < analytics.loginTrackingStartedAt.slice(0, 10)).toBe(true);
  await expect(chart.locator(`[data-series="uniqueLogins"] [data-date="${historicalDate}"]`)).toHaveCount(0);
  expect(historicalDate < analytics.apiTrackingStartedAt.slice(0, 10)).toBe(true);
  for (const key of ["apiTokensCreated", "apiSearches", "apiPosts"]) {
    await expect(apiChart.locator(`[data-series="${key}"] [data-date="${historicalDate}"]`)).toHaveCount(0);
  }
  const historicalIndex = analytics.daily.findIndex((day) => day.date === historicalDate);
  for (const [key, value] of [["posts", "Posts: 2"], ["templates", "Templates: 2"], ["newUsers", "New users: 1"],
    ["comments", "Comments: 1"], ["uniqueLogins", "Unique sign-ins: Not tracked"]]) {
    const plot = chart.getByTestId(`line-chart-inspect-${key}`);
    const width = (await plot.boundingBox())!.width;
    await plot.hover({ position: { x: width * historicalIndex / (analytics.daily.length - 1), y: 20 } });
    const tooltip = chart.getByTestId(`line-chart-hover-${key}`);
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(historicalDate);
    await expect(tooltip).toContainText(value!);
  }
  const postsPlot = chart.getByTestId("line-chart-inspect-posts");
  const postsTooltip = chart.getByTestId("line-chart-hover-posts");
  for (const position of [{ x: 30, y: 20 }, { x: 230, y: 50 }]) {
    await postsPlot.hover({ position });
    const plotBounds = (await postsPlot.boundingBox())!;
    const tipBounds = (await postsTooltip.boundingBox())!;
    const pointer = { x: plotBounds.x + position.x, y: plotBounds.y + position.y };
    expect(tipBounds.x - pointer.x).toBeGreaterThan(0);
    expect(tipBounds.x - pointer.x).toBeLessThan(40);
    const verticalGap = tipBounds.y > pointer.y ? tipBounds.y - pointer.y : pointer.y - tipBounds.y - tipBounds.height;
    expect(verticalGap).toBeGreaterThan(0);
    expect(verticalGap).toBeLessThan(40);
  }
  const plotWidth = (await postsPlot.boundingBox())!.width;
  await postsPlot.hover({ position: { x: plotWidth - 1, y: 20 } });
  const edgePlot = (await postsPlot.boundingBox())!;
  const edgeTip = (await postsTooltip.boundingBox())!;
  expect(edgeTip.x + edgeTip.width).toBeLessThan(edgePlot.x + edgePlot.width);
  expect(edgeTip.x).toBeGreaterThanOrEqual(0);
  await page.getByTestId("analytics-date-range").hover();
  await expect(chart.getByTestId("line-chart-hover-uniqueLogins")).toBeHidden();
  const loginPlot = chart.getByTestId("line-chart-inspect-uniqueLogins");
  await loginPlot.focus();
  await loginPlot.press("Home");
  const loginTooltip = chart.getByTestId("line-chart-hover-uniqueLogins");
  await expect(loginTooltip).toBeVisible();
  await expect(loginTooltip).toContainText(analytics.from);
  const keyboardPlot = (await loginPlot.boundingBox())!;
  const keyboardTip = (await loginTooltip.boundingBox())!;
  expect(Math.abs(keyboardTip.x + keyboardTip.width / 2 - keyboardPlot.x - keyboardPlot.width / 2)).toBeLessThan(5);
  await loginPlot.press("ArrowLeft");
  await expect(loginTooltip).toContainText(analytics.from);
  await loginPlot.press("End");
  await expect(loginTooltip).toContainText(analytics.to);
  await expect(loginTooltip).toContainText(`Unique sign-ins: ${analytics.daily.at(-1)!.uniqueLogins.toLocaleString()}`);
  await loginPlot.press("ArrowRight");
  await expect(loginTooltip).toContainText(analytics.to);
  await loginPlot.press("ArrowLeft");
  await expect(loginTooltip).toContainText(analytics.daily.at(-2)!.date);
  for (const key of ["apiTokensCreated", "apiSearches", "apiPosts"]) {
    const plot = apiChart.getByTestId(`line-chart-inspect-${key}`);
    await plot.focus();
    await plot.press("Home");
    const tooltip = apiChart.getByTestId(`line-chart-hover-${key}`);
    await expect(tooltip).toContainText(analytics.from);
    await expect(tooltip).toContainText("Not tracked");
  }
  const today = analytics.daily.find((day) => day.date === analytics.to)!;
  await expect(chart.locator(`[data-series="uniqueLogins"] [data-date="${analytics.to}"]`)).toHaveAttribute("data-value", String(today.uniqueLogins));
  const summary = await apiGet<DeploymentStats>(request, "/api/admin/analytics/summary", admin);
  for (const [days, periodId] of [[7, "week"], [90, "quarter"], [30, "month"]] as const) {
    await page.getByTestId("analytics-summary").getByTestId(`analytics-range-${days}`).click();
    const period = summary.periods.find((entry) => entry.id === periodId)!;
    await expect(page.getByTestId(`stats-${periodId}-posts`)).toHaveText(String(period.posts));
    await expect(page.getByTestId(`stats-${periodId}-uniqueLogins`)).toHaveText(String(period.uniqueLogins));
    await expect(page.getByTestId("analytics-summary").getByTestId(/^stats-period-/)).toHaveCount(1);
    for (const other of ["week", "month", "quarter"]) {
      if (other !== periodId) await expect(page.getByTestId(`stats-period-${other}`)).toHaveCount(0);
    }
    await expect(page.getByTestId("analytics-date-range")).toContainText(`${analytics.from} – ${analytics.to}`);
    const posts = chart.locator('[data-series="posts"] [data-date]');
    await expect(posts).toHaveCount(90);
    await expect(posts.first()).toHaveAttribute("data-date", analytics.from);
    await expect(posts.last()).toHaveAttribute("data-date", analytics.to);
    await expect(historicalPost).toHaveAttribute("data-value", "2");
    const trackedApiDays = analytics.daily.filter((day) => day.date >= analytics.apiTrackingStartedAt.slice(0, 10));
    await expect(apiChart.getByTestId("line-chart-inspect-apiSearches").getByTestId("line-chart-point")).toHaveCount(trackedApiDays.length);
    await expect(apiChart.getByTestId("line-chart-inspect-apiSearches").getByTestId("line-chart-point").last()).toHaveAttribute("data-date", analytics.to);
  }
  await expect(page.getByTestId("analytics-total-users")).toHaveText(String(before.totals.users));
  await expect(page.getByTestId("analytics-total-posts")).toHaveText(String(before.totals.posts + 2));
  await expect(page.getByTestId("analytics-total-templates")).toHaveText(String(before.totals.templates + 2));
  await expect(page.getByTestId("analytics-total-drafts")).toHaveText(String(before.totals.drafts + 1));
  await expect(page.getByTestId("analytics-total-comments")).toHaveText(String(before.totals.comments + 1));
  const totals = await apiGet<AdminAnalytics>(request, "/api/admin/analytics", admin);
  expect(totals.totals.storageBytes).toBeGreaterThan(before.totals.storageBytes);
  await expect(page.getByTestId("analytics-total-storageBytes")).toHaveAttribute("title", `${totals.totals.storageBytes.toLocaleString()} bytes`);
  await expect(page.getByTestId("analytics-total-storageBytes")).toHaveText(/^[\d.]+ (KB|MB|GB)$/);
  await page.getByTestId("profile-tab-settings").click();
  await expect(page.getByTestId("profile-settings")).toBeVisible();
  await page.getByTestId("profile-tab-admin").click();
  await expect(page.getByTestId("analytics-summary")).toBeVisible();
  await page.goto("/analytics");
  await expect(page).toHaveURL(/\/analytics$/);
  await expect(page.getByTestId("analytics-panel")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("analytics-total-posts")).toHaveText(String(before.totals.posts + 2));
  await expect(page.getByTestId("analytics-summary")).toBeVisible();
  await expect(page.getByTestId("profile-tab-admin")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("analytics-range-90")).toBeVisible();
  await page.getByTestId("account-button").click();
  await expect(page.getByTestId("nav-profile")).toBeVisible();
  await page.getByTestId("nav-profile").click();
  await page.getByTestId("profile-tab-admin").click();
  await page.getByTestId("nav-analytics").click();
  await expect(page).toHaveURL(new RegExp(`/u/${admin.username}\\?tab=admin$`));
  await expect(page.getByTestId("profile-tab-settings")).toBeVisible();
  await expect(page.getByTestId("analytics-summary")).toBeVisible();
  await expect(page.getByTestId("analytics-panel")).toHaveAttribute("aria-busy", "false");
  for (const group of [chart, apiChart]) {
    for (const plot of await group.getByTestId("line-chart-plot").all()) {
      const bounds = await plot.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.width).toBeGreaterThan(200);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
    }
  }
  await expect(historicalPost).toHaveAttribute("data-value", "2");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("analytics shows loading and recovers from a real authorization error", async ({ page, request }) => {
  const admin = await apiUser(request, scoped("analytics-retry-admin"));
  const sql = createSql(E2E_ENV.DATABASE_URL);
  let releaseRequest!: () => void;
  const requestGate = new Promise<void>((resolve) => { releaseRequest = resolve; });
  try {
    await sql`update users set is_admin = true where id = ${admin.id}`;
    await page.goto(`/u/${admin.username}`);
    await signIn(page, admin.username);
    await sql`update users set is_admin = false where id = ${admin.id}`;
    await page.route("**/api/admin/analytics**", async (route) => {
      await requestGate;
      await route.continue();
    });
    await page.getByTestId("profile-tab-admin").click();
    await expect(page.getByTestId("analytics-loading")).toBeVisible();
    await expect(page.getByTestId("analytics-panel")).toHaveAttribute("aria-busy", "true");
    const forbidden = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/admin/analytics" && response.status() === 403);
    releaseRequest();
    await forbidden;
    await expect(page.getByTestId("analytics-error")).toBeVisible();
    await expect(page.getByTestId("analytics-web-chart")).toHaveCount(0);
    await expect(page.getByTestId("analytics-api-chart")).toHaveCount(0);
    await sql`update users set is_admin = true where id = ${admin.id}`;
    await page.getByTestId("analytics-retry").click();
    await expect(page.getByTestId("analytics-web-chart")).toBeVisible();
    await expect(page.getByTestId("analytics-api-chart")).toBeVisible();
    await expect(page.getByTestId("analytics-error")).toHaveCount(0);
    await expect(page.getByTestId("analytics-panel")).toHaveAttribute("aria-busy", "false");
  } finally {
    releaseRequest();
    await sql.end();
  }
});

test("admin analytics is limited to the admin's own profile and old analytics links fall back", async ({ page, request }) => {
  const admin = await apiUser(request, scoped("analytics-access-admin"));
  const ordinary = await apiUser(request, scoped("analytics-access-user"));
  const sql = createSql(E2E_ENV.DATABASE_URL);
  try { await sql`update users set is_admin = true where id = ${admin.id}`; } finally { await sql.end(); }
  let analyticsRequests = 0;
  page.on("request", (req) => { if (/^\/api\/admin\/analytics(?:\/summary)?$/.test(new URL(req.url()).pathname)) analyticsRequests++; });
  await page.goto(`/u/${ordinary.username}?tab=admin`);
  await signIn(page, admin.username);
  await expect(page.getByTestId("profile-overview")).toBeVisible();
  await expect(page.getByTestId("profile-tab-admin")).toHaveCount(0);
  await expect(page.getByTestId("analytics-panel")).toHaveCount(0);
  await page.goto(`/u/${admin.username}?tab=analytics`);
  await expect(page.getByTestId("profile-overview")).toBeVisible();
  await expect(page.getByTestId("analytics-panel")).toHaveCount(0);
  await page.getByTestId("sign-out").click();
  await signIn(page, ordinary.username);
  await page.goto(`/u/${ordinary.username}?tab=admin`);
  await expect(page.getByTestId("profile-overview")).toBeVisible();
  await expect(page.getByTestId("profile-tab-admin")).toHaveCount(0);
  await expect(page.getByTestId("analytics-panel")).toHaveCount(0);
  await page.goto(`/u/${admin.username}?tab=admin`);
  await expect(page.getByTestId("profile-overview")).toBeVisible();
  await expect(page.getByTestId("profile-tab-admin")).toHaveCount(0);
  expect(analyticsRequests).toBe(0);
  expect((await request.get("/api/admin/analytics", { headers: { "x-user-id": ordinary.id } })).status()).toBe(403);
});

test("Web and API charts scale independently and preserve zero activity across a UTC year boundary", async ({ page, request }) => {
  const admin = await apiUser(request, scoped("analytics-zero-admin"));
  const sql = createSql(E2E_ENV.DATABASE_URL);
  try { await sql`update users set is_admin = true where id = ${admin.id}`; } finally { await sql.end(); }
  await page.goto(`/u/${admin.username}`);
  await signIn(page, admin.username);
  await page.route("**/api/admin/analytics?days=*", async (route) => {
    const days = Number(new URL(route.request().url()).searchParams.get("days"));
    const daily = Array.from({ length: days }, (_, index) => ({
      date: new Date(Date.UTC(2027, 0, 1 - days + 1 + index)).toISOString().slice(0, 10),
      uniqueLogins: 0, posts: index === days - 1 ? 3 : 0, templates: 0, newUsers: 0, comments: 0,
      apiTokensCreated: 0, apiSearches: index === days - 1 ? 100 : 0, apiPosts: 0,
    }));
    const payload: AdminAnalytics = {
      timezone: "UTC", from: daily[0]!.date, to: daily[daily.length - 1]!.date,
      loginTrackingStartedAt: "2026-01-01T00:00:00.000Z",
      apiTrackingStartedAt: "2026-01-01T00:00:00.000Z",
      totals: { users: 0, posts: 3, templates: 0, drafts: 0, comments: 0, apiTokensCreated: 0, activeApiTokenUsers: 0, apiSearches: 100, apiPosts: 0, storageBytes: 1.5 * 1024 ** 3 },
      daily,
    };
    await route.fulfill({ json: payload });
  });
  await page.getByTestId("profile-tab-admin").click();
  const chart = page.getByTestId("analytics-web-chart");
  const apiChart = page.getByTestId("analytics-api-chart");
  await expect(page.getByTestId("analytics-total-storageBytes")).toHaveText("1.5 GB");
  await expect(chart.getByTestId("line-chart-scale-posts").getByTestId("line-chart-tick").first()).toHaveText("3");
  await expect(apiChart.getByTestId("line-chart-scale-apiSearches").getByTestId("line-chart-tick").first()).toHaveText("100");
  await page.getByTestId("analytics-range-7").click();
  await expect(page.getByTestId("analytics-date-range")).toContainText("2026-10-04 – 2027-01-01");
  await expect(page.getByTestId("analytics-total-storageBytes")).toHaveText("1.5 GB");
  for (const key of ["uniqueLogins", "templates", "newUsers", "comments", "apiTokensCreated", "apiPosts"]) {
    const series = (key.startsWith("api") ? apiChart : chart).locator(`.ui-line-chart-series [data-series="${key}"]`);
    await expect(series.getByTestId("line-chart-plot")).toBeVisible();
    await expect(series.locator('[data-value="0"]')).toHaveCount(90);
    const line = series.locator(".ui-line-chart-line");
    const geometry = await line.evaluate((element) => {
      const bounds = (element as SVGGraphicsElement).getBBox();
      return { width: bounds.width, height: bounds.height };
    });
    expect(geometry.width).toBeGreaterThan(0);
    expect(geometry.height).toBe(0);
  }
  const scale = chart.getByTestId("line-chart-scale-posts");
  const ticks = scale.getByTestId("line-chart-tick");
  const tickValues = (await ticks.allTextContents()).map(Number);
  expect(tickValues[0]).toBeGreaterThan(0);
  expect(tickValues[1]).toBeGreaterThan(0);
  expect(tickValues[1]).toBeLessThan(tickValues[0]!);
  expect(tickValues[2]).toBe(0);
  const scaleBox = (await scale.boundingBox())!;
  const zeroTick = (await ticks.last().boundingBox())!;
  const zeroPoint = (await chart.getByTestId("line-chart-inspect-posts").getByTestId("line-chart-point").first().boundingBox())!;
  const plotBox = (await chart.getByTestId("line-chart-inspect-posts").boundingBox())!;
  expect(scaleBox.x).toBeGreaterThan(plotBox.x + plotBox.width);
  expect(Math.abs(zeroTick.y + zeroTick.height / 2 - (zeroPoint.y + zeroPoint.height / 2))).toBeLessThan(1);
  const zeroPlot = chart.getByTestId("line-chart-inspect-posts");
  await zeroPlot.hover({ position: { x: 1, y: 20 } });
  const zeroTooltip = chart.getByTestId("line-chart-hover-posts");
  await expect(zeroTooltip).toBeVisible();
  await expect(zeroTooltip).toContainText("2026-10-04");
  await expect(zeroTooltip).toContainText("Posts: 0");
  await zeroPlot.focus();
  await zeroPlot.press("End");
  await expect(zeroTooltip).toContainText("2027-01-01");
  await expect(zeroTooltip).toContainText("Posts: 3");
  await zeroPlot.press("Tab");
  await page.getByTestId("analytics-date-range").hover();
  await expect(zeroTooltip).toBeHidden();
  const apiPlot = apiChart.getByTestId("line-chart-inspect-apiSearches");
  await apiPlot.focus();
  await apiPlot.press("End");
  await expect(apiChart.getByTestId("line-chart-hover-apiSearches")).toContainText("2027-01-01");
  await expect(apiChart.getByTestId("line-chart-hover-apiSearches")).toContainText("API searches: 100");
  await page.getByTestId("analytics-range-90").click();
  await expect(page.getByTestId("analytics-total-storageBytes")).toHaveText("1.5 GB");
});

test("API analytics counts successful integration events and distinct current token owners", async ({ page, request }) => {
  test.setTimeout(180_000);
  const admin = await apiUser(request, scoped("analytics-api-admin"));
  const owner = await apiUser(request, scoped("analytics-api-owner"));
  const sql = createSql(E2E_ENV.DATABASE_URL);
  try { await sql`update users set is_admin = true where id = ${admin.id}`; } finally { await sql.end(); }
  const template = await apiTemplate(request, owner, { name: scoped("Analytics API template"), defaultLayers: [] });
  await page.goto(`/u/${admin.username}`);
  await signIn(page, admin.username);
  const origin = new URL(page.url()).origin;
  const before = await apiGet<AdminAnalytics>(request, "/api/admin/analytics", admin);
  const summaryBefore = await apiGet<DeploymentStats>(request, "/api/admin/analytics/summary", admin);
  const tokens: ApiAccessIssued[] = [];
  for (const name of ["First integration", "Second integration"]) {
    const response = await request.post("/api/me/api-access", { headers: { "x-user-id": owner.id, origin }, data: { name } });
    expect(response.status()).toBe(201);
    tokens.push(await response.json());
  }
  const headers = { authorization: `Bearer ${tokens[0]!.token}` };
  for (const query of [template.name, scoped("no-matching-api-template")]) {
    expect((await request.get(`/api/search?q=${encodeURIComponent(query)}`, { headers })).status()).toBe(200);
  }
  expect((await request.get(`/api/format?template=${encodeURIComponent(template.name)}`, { headers })).status()).toBe(200);
  expect((await request.get("/api/search?q=unauthorized")).status()).toBe(401);
  const posted = await request.post("/api/post", {
    headers, data: { template: template.name, templateId: template.id, texts: [] }, timeout: 120_000,
  });
  expect(posted.status(), await posted.text()).toBe(201);
  const result: IntegrationPostResult = await posted.json();
  expect(result.meme.postedAt).not.toBeNull();
  const expectedEvents = {
    apiTokensCreated: before.totals.apiTokensCreated + 2,
    apiSearches: before.totals.apiSearches + 2,
    apiPosts: before.totals.apiPosts + 1,
  };
  await page.getByTestId("profile-tab-admin").click();
  for (const [field, value] of Object.entries(expectedEvents)) {
    await expect(page.getByTestId(`analytics-total-${field}`)).toHaveText(String(value));
  }
  await expect(page.getByTestId("analytics-total-activeApiTokenUsers")).toHaveText(String(before.totals.activeApiTokenUsers + 1));
  const after = await apiGet<AdminAnalytics>(request, "/api/admin/analytics", admin);
  const todayBefore = before.daily.find((day) => day.date === after.to)!;
  const todayAfter = after.daily.find((day) => day.date === after.to)!;
  const eventChanges = [["apiTokensCreated", 2], ["apiSearches", 2], ["apiPosts", 1]] as const;
  for (const [field, delta] of eventChanges) {
    expect(todayAfter[field]).toBe(todayBefore[field] + delta);
    await expect(page.getByTestId("analytics-api-chart").locator(`[data-series="${field}"] [data-date="${after.to}"]`)).toHaveAttribute("data-value", String(todayAfter[field]));
  }
  for (const period of summaryBefore.periods) {
    const days = period.id === "week" ? 7 : period.id === "month" ? 30 : period.id === "quarter" ? 90 : null;
    if (!days) continue;
    await page.getByTestId(`analytics-range-${days}`).click();
    for (const [field, delta] of eventChanges) {
      await expect(page.getByTestId(`stats-${period.id}-${field}`)).toHaveText(String(period[field] + delta));
    }
  }
  for (const [index, token] of tokens.entries()) {
    expect((await request.delete(`/api/me/api-access/${token.id}`, { headers: { "x-user-id": owner.id, origin } })).ok()).toBe(true);
    await page.goto("/analytics");
    await expect(page.getByTestId("analytics-total-activeApiTokenUsers")).toHaveText(String(before.totals.activeApiTokenUsers + (index === 0 ? 1 : 0)));
    for (const [field, value] of Object.entries(expectedEvents)) {
      await expect(page.getByTestId(`analytics-total-${field}`)).toHaveText(String(value));
    }
    expect((await request.get("/api/search?q=revoked", { headers: { authorization: `Bearer ${token.token}` } })).status()).toBe(401);
  }
  const revoked = await apiGet<AdminAnalytics>(request, "/api/admin/analytics", admin);
  expect(revoked.totals.apiSearches).toBe(expectedEvents.apiSearches);
});
