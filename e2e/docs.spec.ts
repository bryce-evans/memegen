import { fixture, signIn } from "./helpers.ts";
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
  await page.getByTestId("docs-contents-menu").click();
  await page.getByTestId("docs-link-legal").click();
  await expect(page.getByTestId("docs-legal")).toBeInViewport();
  await expect(page.getByTestId("docs-settings")).toHaveCount(0);
  await page.getByTestId("docs-contents-menu").click();
  await page.getByTestId("docs-link-legal-privacy").click();
  await expect(page.getByTestId("docs-contents-menu")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("docs-section-legal-privacy")).toBeInViewport();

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
  await page.getByTestId("docs-setup-library-guide").click();
  await expect(page).toHaveURL(/\/docs\?source=welcome#library$/);
  await expect(page.getByTestId("docs-library")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("docs-setup")).toBeVisible();
  const panels = ["overview", "interfaces", "library", "architecture", "requirements", "setup", "commands", "settings", "production", "section-feedback", "legal"];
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
  await page.getByTestId("docs-link-library").click();
  await expect(page.getByTestId("docs-section-library-catalog")).toBeInViewport();
  await expect(page.getByTestId("docs-link-library")).toHaveAttribute("aria-expanded", "true");
  await page.getByTestId("docs-link-library-ratings").click();
  await expect(page).toHaveURL(/\/docs\?source=planning#library-ratings$/);
  await expect(page.getByTestId("docs-section-library-ratings")).toBeInViewport();
  await page.getByTestId("docs-link-library-filtering").click();
  await page.reload();
  await expect(page.getByTestId("docs-section-library-filtering")).toBeInViewport();
  await expect(page.getByTestId("docs-link-library-filtering")).toHaveAttribute("aria-current", "location");
  await page.getByTestId("docs-link-overview").click();
  await expect(page.getByTestId("docs-library")).toHaveCount(0);
  await expect(page.getByTestId("docs-subsections-library")).toHaveCount(0);
  await page.goto("/docs?source=planning#legal-privacy");
  await expect(page.getByTestId("docs-section-legal-privacy")).toBeInViewport();
  await expect(page.getByTestId("docs-link-legal")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("docs-link-legal-privacy")).toHaveAttribute("aria-current", "location");
  await page.getByTestId("docs-link-legal-retention").click();
  await expect(page).toHaveURL(/\/docs\?source=planning#legal-retention$/);
  await expect(page.getByTestId("docs-section-legal-retention")).toBeInViewport();
  await page.goBack();
  await page.reload();
  await expect(page.getByTestId("docs-section-legal-privacy")).toBeInViewport();
  await page.getByTestId("docs-link-legal-rights").click();
  await expect(page.getByTestId("docs-section-legal-rights")).toBeInViewport();
  await page.getByTestId("docs-link-overview").click();
  await expect(page.getByTestId("docs-legal")).toHaveCount(0);
  await expect(page.getByTestId("docs-subsections-legal")).toHaveCount(0);
});

test("rating examples keep restricted media pixelated, including while loading and on failure", async ({ page }) => {
  let releaseImage!: () => void;
  const imageGate = new Promise<void>((resolve) => { releaseImage = resolve; });
  let rejectRestricted = false;
  await page.context().route("https://i.imgflip.com/**", (route) => route.fulfill({ path: fixture("still.png"), contentType: "image/png" }));
  await page.context().route("https://raw.githubusercontent.com/jacebrowning/memegen/**", (route) => route.fulfill({ path: fixture("still.png"), contentType: "image/png" }));
  await page.context().route("https://cdn.magicmeme.com/templates/adonitology.jpg", async (route) => {
    await imageGate;
    if (rejectRestricted) return route.abort();
    await route.fulfill({ path: fixture("still.png"), contentType: "image/png" });
  });
  await page.goto("/docs#library-ratings", { waitUntil: "domcontentloaded" });
  const restricted = page.getByTestId("docs-risk-example-5");
  const canvas = page.getByTestId("docs-risk-pixelated");
  const originalImages = () => restricted.evaluate((element) => element.querySelectorAll("img").length);
  await expect(restricted).toBeVisible();
  expect(await originalImages()).toBe(0);
  await expect(canvas).toBeHidden();
  releaseImage();
  await expect(canvas).toHaveAttribute("data-ready", "true");
  await expect(canvas).toBeVisible();
  const protection = () => canvas.evaluate((element) => {
    const image = element as HTMLCanvasElement;
    return {
      lowResolution: Math.max(image.width, image.height) <= 24,
      enlarged: image.getBoundingClientRect().width > image.width * 4,
      pixelated: getComputedStyle(image).imageRendering === "pixelated",
    };
  });
  expect(await protection()).toEqual({ lowResolution: true, enlarged: true, pixelated: true });
  await page.getByTestId("docs-risk-link-5").hover();
  await page.getByTestId("docs-risk-link-5").focus();
  expect(await originalImages()).toBe(0);
  expect(await protection()).toEqual({ lowResolution: true, enlarged: true, pixelated: true });
  for (let rating = 1; rating <= 4; rating++) {
    const image = page.getByTestId(`docs-risk-image-${rating}`);
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(640);
    await expect(page.getByTestId(`docs-risk-link-${rating}`)).toHaveAttribute("target", "_blank");
  }
  const [ordinaryOriginal] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByTestId("docs-risk-image-1").click(),
  ]);
  await expect(ordinaryOriginal).toHaveURL("https://i.imgflip.com/t2sg.jpg");
  await ordinaryOriginal.close();
  await page.setViewportSize({ width: 390, height: 844 });
  await restricted.scrollIntoViewIfNeeded();
  expect(await protection()).toEqual({ lowResolution: true, enlarged: true, pixelated: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const [restrictedOriginal] = await Promise.all([
    page.waitForEvent("popup"),
    canvas.click(),
  ]);
  await expect(restrictedOriginal).toHaveURL("https://cdn.magicmeme.com/templates/adonitology.jpg");
  await restrictedOriginal.close();
  expect(await originalImages()).toBe(0);

  rejectRestricted = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(restricted).toContainText("Preview unavailable");
  await expect(canvas).toBeHidden();
  expect(await originalImages()).toBe(0);
  await expect(page.getByTestId("docs-risk-link-5")).toBeVisible();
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
