import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSql } from "@memegen/server-kit";
import { E2E_ENV } from "./environment.ts";
import { apiUser, signIn } from "./helpers.ts";
import { expect, scoped, test } from "./test.ts";

test("production web excludes docs and replaces status links with development guidance", async ({ page, request }) => {
  const directory = await mkdtemp(join(tmpdir(), "memegen-prod-web-"));
  const sql = createSql(E2E_ENV.DATABASE_URL);
  let server: ChildProcess | undefined;
  try {
    const admin = await apiUser(request, scoped("prod-docs-admin"));
    await sql`update users set is_admin = true where id = ${admin.id}`;
    // Only the web build/server uses production mode. The isolated e2e API keeps its real dev auth;
    // no production authentication guard or live deployment configuration is bypassed.
    const env = { ...process.env, ...E2E_ENV, MODE: "prod" };
    execFileSync("bun", ["run", "--cwd", "apps/web", "build", "--outDir", directory], { env, stdio: "pipe" });
    server = spawn(process.execPath, ["--input-type=module", "-e", `
      import { createWebServer } from './scripts/serve-web.ts';
      const server = createWebServer(${JSON.stringify(`${directory}/`)});
      server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));
      process.on('SIGTERM', () => server.close());
    `], { env, stdio: ["ignore", "pipe", "pipe"] });
    const child = server;
    const origin = await new Promise<string>((resolve, reject) => {
      let output = "";
      let errors = "";
      child.stderr!.on("data", (chunk) => { errors += chunk; });
      child.stdout!.on("data", (chunk) => {
        output += chunk;
        const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (address) resolve(address);
      });
      child.once("error", reject);
      child.once("exit", (code) => reject(new Error(`Web server exited (${code}): ${errors}`)));
    });
    for (const path of ["/docs", "/docs/?section=mode", "/%64ocs"]) {
      const response = await request.get(`${origin}${path}`);
      expect(response.status()).toBe(404);
    }
    await page.goto(`${origin}/status`);
    await signIn(page, admin.username);
    await expect(page.getByTestId("status-page")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("nav-docs")).toHaveCount(0);
    for (const id of ["mode", "authentication", "storage", "feedback", "flags", "search", "aiAgent", "aiImage"]) {
      const setting = page.getByTestId(`status-${id}`);
      await expect(setting).not.toHaveAttribute("href");
      await setting.hover();
      await expect(page.getByTestId(`status-help-${id}`)).toBeVisible();
      await expect(page.getByTestId(`status-help-${id}`)).toHaveText("run dev mode for more info");
      await setting.click();
      await expect(page).toHaveURL(`${origin}/status`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("account-button").click();
    await page.getByTestId("nav-profile").click();
    await page.getByTestId("profile-tab-admin").click();
    await expect(page.getByTestId("nav-analytics")).toBeVisible();
    await expect(page.getByTestId("nav-status")).toBeVisible();
    await expect(page.getByTestId("nav-docs")).toHaveCount(0);
    const directDocs = await page.goto(`${origin}/docs`);
    expect(directDocs!.status()).toBe(404);
    await expect(page.getByTestId("docs-page")).toHaveCount(0);
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill("SIGTERM");
      await exited;
    }
    await sql.end();
    await rm(directory, { recursive: true, force: true });
  }
});
