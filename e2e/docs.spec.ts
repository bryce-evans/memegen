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
  await page.getByTestId("docs-sidebar").getByTestId("docs-link-production").click();
  await expect(page).toHaveURL(/\/docs\/\?source=setup#production$/);
  await expect(page.getByTestId("docs-production")).toBeInViewport();
  await expect(page.getByTestId("docs-link-production")).toHaveAttribute("aria-current", "location");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByTestId("docs-production")).not.toBeInViewport();
  await page.getByTestId("docs-link-production").click();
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
  await expect(page.getByTestId("nav-create")).toHaveCount(0);
  await expect(page.getByTestId("meme-search")).toHaveCount(0);
  await page.getByTestId("docs-sidebar").getByTestId("docs-link-requirements").focus();
  await page.getByTestId("docs-link-requirements").press("Enter");
  await expect(page.getByTestId("docs-requirements")).toBeInViewport();
  await expect(page.getByTestId("docs-link-requirements")).toHaveAttribute("aria-current", "location");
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

  await page.getByTestId("account-button").click();
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("docs-page")).toBeVisible();
  await expect(page.getByTestId("docs-sidebar")).toBeVisible();
  await expect(page.getByTestId("meme-search")).toHaveCount(0);
  await expect(page.getByTestId("sign-in-page")).toHaveCount(0);
  await page.getByTestId("docs-home").click();
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
});
