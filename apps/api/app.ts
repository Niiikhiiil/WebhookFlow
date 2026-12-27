import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cors from "cors";
import cookies from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import pino from "pino";
import { ZodError, z } from "zod";
import swagger from "swagger-ui-express";
import {
  id,
  env,
  prod,
  check,
  open,
  clean,
  hash,
} from "../../packages/config/index.ts";
import { sql, query, tx, lock, audit } from "../../packages/database/index.ts";
import { valid } from "../../packages/signature-engine/index.ts";
import { accept } from "../../packages/webhook-engine/index.ts";
import { auth } from "./auth.ts";
import { projects } from "./projects.ts";
import { destination, rule, source } from "../../packages/validation/index.ts";
export const app = express(),
  log = pino();
const origins = [env.FRONTEND_URL!, ...(prod ? [] : ["http://localhost:3001"])];
app.use(
  helmet({
    strictTransportSecurity: prod ? undefined : false,
    contentSecurityPolicy: {
      directives: { "upgrade-insecure-requests": prod ? [] : null },
    },
  }),
  cors({ origin: origins, credentials: true }),
  cookies(),
  (r, res, next) => {
    res.locals.trace = id();
    res.set("X-Request-ID", res.locals.trace);
    res.set("Cache-Control", "no-store");
    next();
  },
);
app.get(["/health", "/api/v1/health"], async (r, res) => {
  const [w] = await query(sql`select max(beat) beat from workers`);
  res.json({ database: true, worker: w.beat > Date.now() - 30000 });
});
app.get("/api/v1/plans", async (r, res) =>
  res.json(await query(sql`select * from plans order by projects`)),
);
app.all(
  "/webhooks/in/:source",
  rateLimit({ limit: 1200, windowMs: 60000 }),
  express.raw({
    type: () => true,
    inflate: false,
    limit: +env.MAX_WEBHOOK_PAYLOAD_BYTES!,
  }),
  async (r, res) => {
    const [s] = await query(
      sql`select * from sources where id=${r.params.source} and enabled=1`,
    );
    check(s, 404, "Unknown source");
    const c = JSON.parse(s.config),
      raw: Buffer = r.body || Buffer.alloc(0),
      type = r.get("content-type") || "application/octet-stream";
    check(c.methods.includes(r.method), 405);
    check(raw.length <= c.size, 413);
    check(!c.types.length || c.types.includes(type.split(";")[0]), 415);
    check(!c.ips.length || c.ips.includes(r.ip), 403);
    if (
      !valid(c.provider, open(s.secret), raw, r.headers, {
        ...c,
        url: env.PUBLIC_WEBHOOK_BASE_URL + r.originalUrl,
      })
    ) {
      await tx((q) => audit(q, s.project, "Invalid signature", s.id));
      check(false, 401, "Invalid signature");
    }
    const headers = clean(r.headers);
    if (c.provider === "custom") headers[c.header.toLowerCase()] = "[redacted]";
    const info = {
      method: r.method,
      type,
      headers,
      query: clean(r.query),
      ip: r.ip,
      verified: true,
      token:
        r.get("idempotency-key") ||
        r.get("x-github-delivery") ||
        r.get("x-razorpay-event-id") ||
        r.get("x-shopify-webhook-id"),
      trace: res.locals.trace,
    };
    const result = await tx(async (q) => {
      const [current] = await q(
        sql`select * from sources where id=${s.id} and enabled=1${lock}`,
      );
      check(
        current && current.secret === s.secret && current.config === s.config,
        409,
      );
      return accept(q, current, raw, info);
    });
    if (
      c.provider === "discord" &&
      type.includes("json") &&
      JSON.parse(raw.toString()).type === 1
    ) {
      res.json({ type: 1 });
      return;
    }
    if (c.provider === "slack" && type.includes("json")) {
      const body = JSON.parse(raw.toString());
      if (body.type === "url_verification") {
        res.json({ challenge: body.challenge });
        return;
      }
    }
    if (c.response) res.status(c.status).type("text").send(c.response);
    else res.status(c.status).json(result);
  },
);
const paths: Record<string, any> = {};
for (const pattern of [
  "GET health",
  "GET plans",
  "GET me",
  "GET projects/{project}/state",
  "GET projects/{project}/stream",
  "GET projects/{project}/{table}",
  "GET projects/{project}/{table}/{id}",
  "POST orgs",
  "POST orgs/{org}/projects",
  "POST orgs/{org}/invite",
  "POST account",
  ...["register", "login", "logout", "forgot", "reset"].map(
    (x) => "POST auth/" + x,
  ),
  ...[
    "sources",
    "destinations",
    "routes",
    "environments",
    "publish",
    "keys",
    "revoke",
    "control",
    "toggle",
    "reset",
    "preview",
    "replay",
    "test",
    "ack",
  ].map((x) => "POST projects/{project}/" + x),
]) {
  const [method, path] = pattern.split(" "),
    schema = (
      { sources: source, destinations: destination, routes: rule } as Record<
        string,
        z.ZodType
      >
    )[path.split("/").pop()!];
  paths["/api/v1/" + path] = {
    [method.toLowerCase()]: {
      summary: path,
      parameters: [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({
        name: m[1],
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
      requestBody:
        method === "POST"
          ? {
              content: {
                "application/json": {
                  schema: schema
                    ? z.toJSONSchema(schema, { io: "input" })
                    : { type: "object" },
                },
              },
            }
          : undefined,
      responses: {
        200: { description: "Success" },
        default: { description: "Error with message and trace" },
      },
    },
  };
}
const spec = {
  openapi: "3.1.0",
  info: { title: "WebhookFlow", version: "1.0.0" },
  paths,
  components: { securitySchemes: { key: { type: "http", scheme: "bearer" } } },
  security: [{ key: [] }],
};
app.get("/api/openapi.json", (r, res) => res.json(spec));
app.use("/api/docs", swagger.serve, swagger.setup(spec));
app.use(
  "/api/v1",
  (r, res, next) => {
    if (r.method !== "GET")
      check(
        (!r.get("origin") || origins.includes(r.get("origin")!)) &&
          r.is("application/json"),
        403,
        "Send JSON from an allowed origin",
      );
    next();
  },
  rateLimit({ limit: 600, windowMs: 60000 }),
  express.json({ limit: +env.MAX_WEBHOOK_PAYLOAD_BYTES! }),
  auth,
  projects,
);
app.use("/api/v1/admin", (r, res, next) => {
  check(env.ADMIN_USER_ID && res.locals.user?.id === env.ADMIN_USER_ID, 403);
  next();
});
app.get("/api/v1/admin", async (r, res) =>
  res.json({
    users: await query(sql`select id,email,suspended from users`),
    orgs: await query(sql`select * from orgs`),
    workers: await query(
      sql`select * from workers order by beat desc limit 10`,
    ),
    jobs: await query(sql`select status,count(*) n from jobs group by status`),
  }),
);
app.post("/api/v1/admin", async (r, res) => {
  const b = r.body;
  if (b.table === "plans") {
    const v = z.number().int().min(1).max(100000000);
    await query(
      sql`update plans set price=${z.number().int().parse(b.price)},projects=${v.parse(b.projects)},endpoints=${v.parse(b.endpoints)},volume=${v.parse(b.volume)},days=${v.parse(b.days)} where name=${z.string().parse(b.name)}`,
    );
  } else
    await query(
      sql`update ${sql.identifier(z.enum(["users", "orgs"]).parse(b.table))} set suspended=1-suspended where id=${z.string().parse(b.id)}`,
    );
  res.json({ ok: true });
});
const errors: ErrorRequestHandler = (e, r, res, next) => {
  const status = e instanceof ZodError ? 400 : e.status || 500;
  if (status >= 500)
    log.error({ trace: res.locals.trace, code: e.code }, "Request failed");
  res
    .status(status)
    .json({
      status,
      trace: res.locals.trace,
      message:
        e instanceof ZodError
          ? e.issues[0].path.join(".") + " " + e.issues[0].message
          : status >= 500
            ? "Service unavailable"
            : e.type
              ? "Invalid request body"
              : e.message,
    });
};
app.use(errors);
