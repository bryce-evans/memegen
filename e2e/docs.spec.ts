import { signIn } from "./helpers.ts";
import { expect, scoped, test } from "./test.ts";

test("development documentation is directly readable before sign-in, including section navigation", async ({ page }) => {
  await page.goto("/docs/?source=setup#authentication");
  await expect(page.getByTestId("docs-page")).toBeVisible();
  await expect(page.getByTestId("sign-in-page")).toHaveCount(0);
  await expect(page.getByTestId("nav-create")).toHaveCount(0);
  await expect(page.getByTestId("meme-search")).toHaveCount(0);
  await expect.poll(async () => {
    const title = await page.getByTestId("docs-header-title").boundingBox();
    const content = await page.getByTestId("docs-page").boundingBox();
    return title && content ? Math.abs(title.x - content.x) : Infinity;
  }).toBeLessThan(1);
  await expect(page.getByTestId("docs-section-authentication")).toBeInViewport();
  await expect(page.getByTestId("docs-architecture")).toHaveCount(0);
  await expect(page.getByTestId("docs-link-settings")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("docs-link-authentication")).toHaveAttribute("aria-current", "location");
  await page.getByTestId("docs-link-storage").click();
  await expect(page).toHaveURL(/\/docs\/\?source=setup#storage$/);
  await expect(page.getByTestId("docs-section-storage")).toBeInViewport();
  await page.getByTestId("docs-sidebar").getByTestId("docs-link-production").click();
  await expect(page).toHaveURL(/\/docs\/\?source=setup#production$/);
  await expect(page.getByTestId("docs-production")).toBeInViewport();
  await expect(page.getByTestId("docs-link-production")).toHaveAttribute("aria-current", "location");
  await expect(page.getByTestId("docs-settings")).toHaveCount(0);
  await expect(page.getByTestId("docs-link-settings")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("docs-subsections-settings")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId("docs-section-storage")).toBeInViewport();
  await expect(page.getByTestId("docs-link-settings")).toHaveAttribute("aria-expanded", "true");
  await page.goForward();
  await expect(page.getByTestId("docs-production")).toBeInViewport();
  await page.reload();
  await expect(page.getByTestId("docs-page")).toBeVisible();
  await page.getByTestId("docs-home").click();
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
});

test("documentation has its own desktop and mobile navigation and Home restores the app shell", async ({ page }) => {
  await page.goto("/");
  await signIn(page, scoped("docs-reader"));
  await page.goto("/docs");
  await expect(page).toHaveURL(/\/docs$/);
  await expect(page.getByTestId("docs-page")).toBeVisible();
  await expect(page.getByTestId("docs-link-overview")).toHaveAttribute("aria-current", "location");
  await expect(page.getByTestId("docs-settings")).toHaveCount(0);
  await expect(page.getByTestId("nav-create")).toHaveCount(0);
  await expect(page.getByTestId("meme-search")).toHaveCount(0);
  await page.getByTestId("docs-sidebar").getByTestId("docs-link-requirements").focus();
  await page.getByTestId("docs-link-requirements").press("Enter");
  await expect(page.getByTestId("docs-requirements")).toBeInViewport();
  await expect(page.getByTestId("docs-link-requirements")).toHaveAttribute("aria-current", "location");
  await expect(page.getByTestId("docs-overview")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("current-user")).toBeVisible();
  await expect(page.getByTestId("docs-requirements")).toBeInViewport();
  await page.getByTestId("docs-home").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("nav-create")).toBeVisible();
  await expect(page.getByTestId("meme-search")).toBeVisible();
  await expect(page.getByTestId("docs-sidebar")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/docs");
  await expect(page.getByTestId("docs-page")).toBeVisible();
  await expect(page.getByTestId("gallery-menu")).toHaveCount(0);
  await expect(page.getByTestId("docs-contents-menu")).toHaveAttribute("aria-expanded", "false");
  await page.getByTestId("docs-contents-menu").click();
  await page.getByTestId("docs-sidebar").getByTestId("docs-link-setup").click();
  await expect(page.getByTestId("docs-contents-menu")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("docs-setup")).toBeInViewport();
  expect(await page.getByTestId("docs-page").evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= window.innerWidth && document.documentElement.scrollWidth <= window.innerWidth;
  })).toBe(true);
  await page.getByTestId("docs-contents-menu").click();
  await page.getByTestId("docs-link-settings").click();
  await expect(page.getByTestId("docs-setup")).toHaveCount(0);
  await page.getByTestId("docs-contents-menu").click();
  await expect(page.getByTestId("docs-link-settings")).toHaveAttribute("aria-expanded", "true");
  await page.getByTestId("docs-link-authentication").click();
  await expect(page.getByTestId("docs-contents-menu")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("docs-section-authentication")).toBeInViewport();

  await page.getByTestId("account-button").click();
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("docs-page")).toBeVisible();
  await expect(page.getByTestId("docs-sidebar")).toBeVisible();
  await expect(page.getByTestId("meme-search")).toHaveCount(0);
  await expect(page.getByTestId("sign-in-page")).toHaveCount(0);
  await page.getByTestId("docs-home").click();
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
});

test("documentation tabs render only their section and unknown anchors fall back to Overview", async ({ page }) => {
  await page.goto("/docs?source=welcome#unknown");
  await expect(page.getByTestId("docs-overview")).toBeVisible();
  await page.getByTestId("docs-overview-setup").click();
  await expect(page).toHaveURL(/\/docs\?source=welcome#setup$/);
  await expect(page.getByTestId("docs-setup")).toBeVisible();
  await expect(page.getByTestId("docs-overview")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("docs-setup")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const panels = ["overview", "interfaces", "architecture", "requirements", "setup", "commands", "settings", "production", "section-feedback"];
  for (const selected of panels) {
    const id = selected === "section-feedback" ? "feedback" : selected;
    await page.getByTestId(`docs-link-${id}`).click();
    await expect(page.getByTestId(`docs-${selected}`)).toBeVisible();
    for (const other of panels) {
      if (other !== selected) await expect(page.getByTestId(`docs-${other}`)).toHaveCount(0);
    }
  }
});

test("documentation subsection links expand matching navigation and survive reloads", async ({ page }) => {
  await page.goto("/docs?source=planning#requirements-costs");
  await expect(page.getByTestId("docs-section-requirements-costs")).toBeInViewport();
  await expect(page.getByTestId("docs-link-requirements")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("docs-link-requirements-costs")).toHaveAttribute("aria-current", "location");
  await expect(page.getByTestId("docs-settings")).toHaveCount(0);
  await page.getByTestId("docs-link-requirements-server").click();
  await expect(page).toHaveURL(/\/docs\?source=planning#requirements-server$/);
  await expect(page.getByTestId("docs-section-requirements-server")).toBeInViewport();
  await page.getByTestId("docs-link-settings").click();
  await expect(page.getByTestId("docs-requirements")).toHaveCount(0);
  await expect(page.getByTestId("docs-link-requirements")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("docs-link-requirements-server")).toHaveCount(0);
  await page.goBack();
  await page.reload();
  await expect(page.getByTestId("docs-section-requirements-server")).toBeInViewport();
  await expect(page.getByTestId("docs-link-requirements-server")).toHaveAttribute("aria-current", "location");
  await page.getByTestId("docs-link-interfaces").click();
  await expect(page.getByTestId("docs-section-interfaces-web")).toBeInViewport();
  await expect(page.getByTestId("docs-link-interfaces")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("docs-requirements")).toHaveCount(0);
  await page.getByTestId("docs-link-interfaces-api").click();
  await expect(page).toHaveURL(/\/docs\?source=planning#interfaces-api$/);
  await page.reload();
  await expect(page.getByTestId("docs-section-interfaces-api")).toBeInViewport();
  await expect(page.getByTestId("docs-link-interfaces-api")).toHaveAttribute("aria-current", "location");
  await page.getByTestId("docs-link-interfaces-slack").click();
  await expect(page).toHaveURL(/\/docs\?source=planning#interfaces-slack$/);
  await expect(page.getByTestId("docs-section-interfaces-slack")).toBeInViewport();
  await page.getByTestId("docs-link-settings").click();
  await expect(page.getByTestId("docs-interfaces")).toHaveCount(0);
  await expect(page.getByTestId("docs-link-interfaces")).toHaveAttribute("aria-expanded", "false");
});

for (const width of [1280, 390]) {
  test(`expanded docs navigation scrolls below Home at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 480 });
    await page.goto("/docs#settings");
    if (width < 761) await page.getByTestId("docs-contents-menu").click();
    const contents = page.getByTestId("docs-contents");
    const home = page.getByTestId("docs-home");
    await expect(contents).toBeVisible();
    expect(await contents.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    const homeBefore = await home.boundingBox();
    await expect(page.getByTestId("docs-link-feedback")).not.toBeInViewport();
    await contents.hover();
    await page.mouse.wheel(0, 800);
    await expect(page.getByTestId("docs-link-feedback")).toBeInViewport();
    await expect(home).toBeInViewport();
    expect((await home.boundingBox())!.y).toBeCloseTo(homeBefore!.y, 0);
    expect(await contents.evaluate((element) => element.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    await page.getByTestId("docs-link-feedback").click();
    await expect(page.getByTestId("docs-section-feedback")).toBeVisible();
    await expect(page.getByTestId("docs-settings")).toHaveCount(0);
  });
}
