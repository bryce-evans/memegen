import { signIn } from "./helpers.ts";
import { expect, scoped, test } from "./test.ts";

test("unknown URLs show sign-in, then the illustrated 404 in the app shell without losing the destination", async ({ page }) => {
  const destination = "/missing/deep-link?source=shared%20link&next=%2Frecent#details";
  await page.goto(destination);
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
  await expect(page.getByTestId("not-found-page")).toHaveCount(0);
  await expect(page.getByTestId("nav-create")).toHaveCount(0);

  await signIn(page, scoped("lost-reader"));
  await expect(page).toHaveURL(destination);
  await expect(page.getByTestId("not-found-page")).toBeVisible();
  await expect(page.getByTestId("nav-create")).toBeVisible();
  await expect(page.getByTestId("meme-search")).toBeVisible();
  const image = page.getByTestId("not-found-image");
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0)).toBe(true);
  const imageBox = (await image.boundingBox())!;
  const titleBox = (await page.getByTestId("not-found-title").boundingBox())!;
  expect(titleBox.y).toBeGreaterThanOrEqual(imageBox.y + imageBox.height);

  await page.reload();
  await expect(page).toHaveURL(destination);
  await expect(page.getByTestId("not-found-page")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(image).toBeVisible();
  const mobileImage = (await image.boundingBox())!;
  expect(mobileImage.x).toBeGreaterThanOrEqual(0);
  expect(mobileImage.x + mobileImage.width).toBeLessThanOrEqual(390);
  expect(mobileImage.height / mobileImage.width).toBeCloseTo(906 / 1568, 2);

  await page.getByTestId("gallery-menu").click();
  await page.getByTestId("nav-leaderboard").click();
  await expect(page).toHaveURL("/leaderboard");
  await expect(page.getByTestId("not-found-page")).toHaveCount(0);
});
