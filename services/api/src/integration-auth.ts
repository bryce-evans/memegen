import { createHash, randomBytes } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { apiAccessNameSchema, type ApiAccessIssued, type ApiAccessStatus } from "@memegen/shared";
import { HttpError, idParam, parse, parseJson, toUser, type AuthProvider, type Env, type Sql, type UserRow } from "@memegen/server-kit";
import { portFromEnv } from "@memegen/server-kit/ports";
import { requireUser, type ApiApp } from "./access.ts";

const integrationMethods: Record<string, string> = { "/api/search": "GET", "/api/format": "GET", "/api/post": "POST" };
const integrationPaths = Object.keys(integrationMethods);
const integrationRoute = (c: Context) => integrationMethods[c.req.path] === c.req.method;
/** Bearer credentials never become browser identities, even when a cookie accompanies them. */
export function integrationAuth(sql: Sql, auth: AuthProvider): AuthProvider {
  return {
    name: auth.name,
    mode: auth.mode,
    protectRequest(c) {
      const reservedPath = integrationPaths.some((path) => c.req.path === path || c.req.path.startsWith(`${path}/`));
      if (c.req.path === "/api/me/api-access" || c.req.path.startsWith("/api/me/api-access/") || reservedPath) c.header("Cache-Control", "no-store");
      if (integrationRoute(c)) return;
      if (c.req.header("authorization") !== undefined || reservedPath) {
        throw new HttpError(401, "integration credential is not authorized for this route");
      }
      auth.protectRequest?.(c);
    },
    async resolve(c) {
      if (!integrationRoute(c)) return auth.resolve(c);
      const match = /^Bearer (mg_[A-Za-z0-9_-]{43})$/i.exec(c.req.header("authorization") ?? "");
      if (!match) throw new HttpError(401, "valid integration bearer token required");
      const [row] = await sql<UserRow[]>`
        select u.id, u.username, u.created_at, u.is_admin from api_access a
        join users u on u.id = a.user_id where a.token_hash = ${createHash("sha256").update(match[1]!).digest("hex")}`;
      if (!row) throw new HttpError(401, "valid integration bearer token required");
      return toUser(row);
    },
  };
}

/** Browser-only management. No secret retrieval endpoint and no session lifetime coupling. */
export function register(app: ApiApp, sql: Sql): void {
  const origin = new URL(process.env.PUBLIC_ORIGIN || `http://localhost:${portFromEnv(process.env, "WEB_PORT", 5173)}`).origin;
  const management: MiddlewareHandler<Env> = async (c, next) => {
    c.header("Cache-Control", "no-store");
    requireUser(c);
    if (c.req.method !== "GET" && c.req.header("origin") !== origin) throw new HttpError(403, "same-origin request required");
    await next();
  };
  app.use("/api/me/api-access", management);
  app.use("/api/me/api-access/:id", management);
  app.get("/api/me/api-access", async (c) => {
    const user = requireUser(c);
    const rows = await sql<{ id: string; name: string; created_at: Date }[]>`
      select id, name, created_at from api_access where user_id = ${user.id} order by created_at desc, id`;
    return c.json({ items: rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at.toISOString() })) } satisfies ApiAccessStatus);
  });
  app.post("/api/me/api-access", async (c) => {
    const user = requireUser(c);
    const { name } = await parseJson(c, apiAccessNameSchema);
    const token = `mg_${randomBytes(32).toString("base64url")}`;
    const [row] = await sql<{ id: string; name: string; created_at: Date }[]>`
      insert into api_access (user_id, name, token_hash)
      values (${user.id}, ${name}, ${createHash("sha256").update(token).digest("hex")})
      returning id, name, created_at`;
    return c.json({ id: row!.id, name: row!.name, createdAt: row!.created_at.toISOString(), token } satisfies ApiAccessIssued, 201);
  });
  app.delete("/api/me/api-access/:id", async (c) => {
    const { id } = parse(idParam, c.req.param());
    const rows = await sql`delete from api_access where id = ${id} and user_id = ${requireUser(c).id} returning id`;
    if (!rows.length) throw new HttpError(404, "API token not found");
    return c.body(null, 204);
  });
}
