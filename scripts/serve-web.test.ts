import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const docsPaths = [
  "/docs",
  "/docs/",
  "/docs?section=setup",
  "/docs/?section=setup",
  "/%64ocs",
  "/d%6fcs%2F?section=setup",
  "/DOCS",
  "/docs//",
  "/%2Fdocs",
  "/unused/%2e%2e/docs",
  "/unused%2f..%2fdocs",
];

for (const mode of ["prod", "dev"] as const) {
  test(`built web HTTP boundary ${mode === "prod" ? "rejects" : "allows"} development documentation without changing other SPA routes`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "memegen-web-docs-"));
    const html = "<!doctype html><title>Isolated SPA</title>";
    try {
      await writeFile(join(directory, "index.html"), html);
      // A fresh process uses the real MODE guard. No deployment env file, services, or database is opened.
      const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
        import { once } from 'node:events';
        import { request } from 'node:http';
        import { createWebServer } from './scripts/serve-web.ts';
        const server = createWebServer(${JSON.stringify(`${directory}/`)});
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const paths = ${JSON.stringify([...docsPaths, "/", "/recent", "/docsmith"])};
        const results = [];
        try {
          for (const path of paths) {
            const { promise, resolve, reject } = Promise.withResolvers();
            const req = request({ hostname: '127.0.0.1', port: server.address().port, path }, (res) => {
              let body = '';
              res.setEncoding('utf8');
              res.on('data', (chunk) => { body += chunk; });
              res.on('end', () => resolve({ path, status: res.statusCode, body }));
              res.on('error', reject);
            });
            req.on('error', reject);
            req.end();
            results.push(await promise);
          }
          const head = await fetch('http://127.0.0.1:' + server.address().port + '/docs', { method: 'HEAD' });
          results.push({ path: 'HEAD /docs', status: head.status, body: await head.text() });
          console.log(JSON.stringify(results));
        } finally {
          const { promise, resolve, reject } = Promise.withResolvers();
          server.close((error) => error ? reject(error) : resolve());
          await promise;
        }
      `], {
        encoding: "utf8",
        env: { ...process.env, MODE: mode },
      });
      const results = JSON.parse(output) as { path: string; status: number; body: string }[];
      for (const result of results) {
        const isDocs = docsPaths.includes(result.path) || result.path === "HEAD /docs";
        const blocked = mode === "prod" && isDocs;
        assert.equal(result.status, blocked ? 404 : 200, result.path);
        assert.equal(result.body, result.path === "HEAD /docs" ? "" : blocked ? "not found" : html, result.path);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}
