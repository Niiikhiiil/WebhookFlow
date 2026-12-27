import { test, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import http from "node:http";
import fs from "node:fs";
import { mac, sign, valid } from "../packages/signature-engine/index.ts";
import { WebhookFlow } from "@webhookflow/node";
const file = "./data/test-" + process.pid + ".db";
const pgTest = process.env.WEBHOOKFLOW_TEST_POSTGRES_URL;
if (pgTest && !/^\/wf_test_[a-z0-9]+$/.test(new URL(pgTest).pathname))
  throw Error("Use a disposable database named wf_test_<suffix>");
Object.assign(process.env, {
  DATABASE_PROVIDER: pgTest ? "postgresql" : "sqlite",
  DATABASE_URL: pgTest || "file:" + file,
  NODE_ENV: "test",
  ALLOW_LOCAL_WEBHOOK_DESTINATIONS: "true",
});
const { app } = await import("../apps/api/app.ts");
const { migrate, close, query, sql } =
  await import("../packages/database/index.ts");
const { claim, processOne } = await import("../packages/queue-engine/index.ts");
const { allowed, resolveTarget, delay } =
  await import("../packages/delivery-engine/index.ts");
const { transform, matches } =
  await import("../packages/transformation-engine/index.ts");
const a = request.agent(app),
  v = "/api/v1/";
let mode = 500;
const received: any[] = [];
const server = http.createServer(async (r, res) => {
  let body = "";
  for await (const chunk of r) body += chunk;
  received.push({ body, key: r.headers["idempotency-key"] });
  if (mode === 429) res.setHeader("Retry-After", "10");
  res.writeHead(r.url?.startsWith("/ok") ? 200 : mode);
  res.end();
});
beforeAll(async () => {
  await migrate();
  await new Promise<void>((resolve) =>
    server.listen(4001, "127.0.0.1", resolve),
  );
});
afterAll(async () => {
  server.close();
  await close();
  if (!pgTest) {
    if (process.env.KEEP_TEST_DB) console.log("Fixture", file);
    else fs.unlinkSync(file);
  }
});
test("timestamp, raw bytes and fail closed", () => {
  const b = Buffer.from('{ "a":1}'),
    h = sign("key", b);
  expect(valid("generic", "key", b, h)).toBe(true);
  expect(valid("generic", "key", Buffer.from("{}"), h)).toBe(false);
  expect(valid("generic", "key", b, sign("key", b, 1))).toBe(false);
  expect(valid("unknown", "key", b, h)).toBe(false);
});
test("provider fixtures and tamper rejection", () => {
  const key = "0123456789abcdef",
    b = Buffer.from('{"id":"evt"}'),
    t = String(Math.floor(Date.now() / 1000));
  const fixtures: Record<string, Record<string, string>> = {
    stripe: { "stripe-signature": "t=" + t + ",v1=" + mac(key, b, t + ".") },
    slack: {
      "x-slack-request-timestamp": t,
      "x-slack-signature": "v0=" + mac(key, b, "v0:" + t + ":"),
    },
    shopify: { "x-shopify-hmac-sha256": mac(key, b, "", "sha256", "base64") },
    github: { "x-hub-signature-256": "sha256=" + mac(key, b) },
    meta: { "x-hub-signature-256": "sha256=" + mac(key, b) },
    razorpay: { "x-razorpay-signature": mac(key, b) },
  };
  for (const [provider, h] of Object.entries(fixtures)) {
    expect(valid(provider, key, b, h)).toBe(true);
    expect(valid(provider, key, Buffer.from("tampered"), h)).toBe(false);
  }
  for (const provider of ["twilio", "mailchimp"]) {
    const url = "https://example.org/hook",
      header =
        provider === "twilio" ? "x-twilio-signature" : "x-mandrill-signature";
    expect(
      valid(
        provider,
        key,
        Buffer.from("b=2&a=1"),
        {
          "content-type": "application/x-www-form-urlencoded",
          [header]: mac(key, url + "a1b2", "", "sha1", "base64"),
        },
        { url },
      ),
    ).toBe(true);
  }
  expect(valid("paypal", key, b, {})).toBe(false);
});
test("restricted destinations and retry-after", async () => {
  for (const x of [
    "127.0.0.1",
    "169.254.169.254",
    "10.0.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
  ])
    expect(allowed(x)).toBe(false);
  await expect(resolveTarget("https://127.0.0.1")).rejects.toThrow();
  expect(delay({ policy: "fixed", delay: 50 }, 1, "10")).toBe(10000);
});
test("declarative processing", () => {
  expect(
    matches({ and: [{ op: "regex", path: "a", value: "^a+" }] }, { a: "aaa" }),
  ).toBe(true);
  expect(() =>
    transform({}, [{ op: "set", path: "__proto__.evil", value: 1 }]),
  ).toThrow();
});
test("signed delivery lifecycle", async () => {
  await a
    .post(v + "auth/register")
    .send({ email: "test@example.com", password: "testing12345" })
    .expect(200);
  await a
    .post(v + "orgs")
    .send({ name: "Test" })
    .expect(200);
  const org = (await a.get(v + "me")).body.orgs[0].id;
  const p = (
    await a
      .post(v + "orgs/" + org + "/projects")
      .send({ name: "Test" })
      .expect(200)
  ).body.id;
  const path = v + "projects/" + p + "/";
  const post = async (op: string, data: any) =>
    (
      await a
        .post(path + op)
        .send(data)
        .expect(200)
    ).body;
  const state = async () => (await a.get(path + "state").expect(200)).body;
  const env = (await state()).environments[0].id;
  const s = await post("sources", { env, name: "Orders" });
  for (const endpoint of ["ok", "fail"]) {
    const d = await post("destinations", {
      env,
      headers: { authorization: "Bearer never-expose" },
      query: { token: "private-query" },
      name: endpoint,
      url: "http://127.0.0.1:4001/" + endpoint,
      attempts: 2,
      rpm: 60000,
      intervals: [1000],
    });
    await post("routes", {
      source: s.id,
      dest: d.id,
      filter: { path: "payload.amount", op: "gt", value: 0 },
      steps: [{ op: "rename", from: "amount", path: "order.amount" }],
    });
  }
  const raw = '{ "amount":42 }';
  const send = (key: string, secret = s.secret) =>
    request(app)
      .post("/webhooks/in/" + s.id)
      .set(sign(secret, raw))
      .set("idempotency-key", key)
      .type("json")
      .send(raw);
  await send("x", "wrong").expect(401);
  await send("x").expect(202);
  expect((await send("x")).body.duplicate).toBe(true);
  await Promise.all([processOne(), processOne()]);
  expect(received).toHaveLength(2);
  expect(JSON.parse(received[0].body)).toEqual({ order: { amount: 42 } });
  expect((await state()).jobs.map((j: any) => j.status).sort()).toEqual([
    "delivered",
    "retry",
  ]);
  mode = 200;
  await query(sql`update jobs set due=0 where status='retry'`);
  const stale = await claim();
  expect(stale).toBeTruthy();
  expect(await claim()).toBeUndefined();
  await query(sql`update jobs set lease=0`);
  await processOne();
  expect((await state()).jobs.every((j: any) => j.status === "delivered")).toBe(
    true,
  );
  mode = 500;
  await send("y").expect(202);
  await processOne();
  await processOne();
  await query(sql`update jobs set due=0 where status='retry'`);
  await processOne();
  const dead = (await state()).jobs.find((j: any) => j.status === "dead");
  expect(dead.tries).toBe(2);
  mode = 200;
  await post("replay", { id: dead.id });
  await processOne();
  expect(
    (await state()).jobs.find((j: any) => j.parent === dead.id).status,
  ).toBe("delivered");
  const other = request.agent(app);
  await other
    .post(v + "auth/register")
    .send({ email: "other@example.com", password: "testing12345" })
    .expect(200);
  await other.get(path + "state").expect(403);
  const key = await post("keys", { scope: "publish" });
  const api = app.listen(0, "127.0.0.1");
  await new Promise((r) => api.once("listening", r));
  try {
    const client = new WebhookFlow({
      apiKey: key.secret,
      baseUrl: "http://127.0.0.1:" + (api.address() as any).port,
    });
    expect(
      (
        await client.events.publish({
          projectId: p,
          eventType: "ping",
          payload: { amount: 0 },
        })
      ).jobs,
    ).toEqual([]);
    await expect(client.source(p)).rejects.toThrow();
    const snapshot = JSON.stringify(await state());
    for (const secret of [
      s.secret,
      "never-expose",
      "private-query",
      key.secret,
    ])
      expect(snapshot).not.toContain(secret);
    expect((await state()).usage.used).toBe(3);
    const analytics = (await a.get(path + "analytics").expect(200)).body;
    expect(analytics.latency.p95).toBeGreaterThanOrEqual(0);
    expect(analytics.codes.length).toBe(2);
    await query(sql`update plans set volume=3 where name='Free'`);
    await send("quota").expect(429);
    await a
      .post(path + "sources")
      .send({ name: "source2", env })
      .expect(200);
    await a
      .post(path + "sources")
      .send({ name: "source3", env })
      .expect(200);
    await a
      .post(path + "sources")
      .send({ name: "source4", env })
      .expect(429);
    const [k] = await query(sql`select * from keys_api where id=${key.id}`);
    expect(k.digest).not.toContain(key.secret);
    await request(app)
      .post(v + "projects/wrong/publish")
      .set("Authorization", "Bearer " + key.secret)
      .send({})
      .expect(401);
  } finally {
    api.close();
  }
}, 20000);
test("429 scheduling, circuit, failover, retention, replay and stream", async () => {
  const agent = request.agent(app);
  await agent
    .post(v + "auth/register")
    .send({ email: "circuit@example.org", password: "testpassword" })
    .expect(200);
  await agent
    .post(v + "orgs")
    .send({ name: "Other" })
    .expect(200);
  const org = (await agent.get(v + "me")).body.orgs[0].id;
  const p = (
    await agent.post(v + "orgs/" + org + "/projects").send({ name: "Primary" })
  ).body.id;
  const path = v + "projects/" + p + "/";
  const post = async (op: string, b: any) =>
    (
      await agent
        .post(path + op)
        .send(b)
        .expect(200)
    ).body;
  const state = async () => (await agent.get(path + "state")).body;
  const env = (await state()).environments[0].id;
  const s = await post("sources", { env, name: "Tests", rpm: 2 });
  const dest = async (name: string) =>
    post("destinations", {
      env,
      name,
      url: "http://127.0.0.1:4001/" + name,
      attempts: 2,
      threshold: 1,
      cooldown: 60000,
      policy: "fixed",
      delay: 1,
      rpm: 60,
    });
  const d = await dest("bad"),
    backup = await dest("ok");
  await post("routes", { source: s.id, dest: d.id, backup: backup.id });
  const first = await post("publish", {
    payload: { test: 1 },
    eventType: "invoice",
  });
  mode = 429;
  const start = Date.now();
  await processOne();
  const st = await state();
  expect(st.jobs[0].due).toBeGreaterThanOrEqual(start + 10000);
  expect(st.destinations.find((x: any) => x.id === d.id).until).toBeGreaterThan(
    start,
  );
  await query(sql`update jobs set due=0 where project=${p}`);
  expect(await claim()).toBeUndefined();
  await query(sql`update events set created=0 where project=${p}`);
  const { cleanup } = await import("../packages/queue-engine/index.ts");
  await cleanup();
  expect((await state()).events.length).toBe(1);
  await post("reset", { id: d.id });
  await query(sql`update destinations set available=0 where id=${d.id}`);
  mode = 400;
  await processOne();
  await processOne();
  const jobs = (await state()).jobs;
  expect(jobs.find((j: any) => j.parent === first.jobs[0]).status).toBe(
    "delivered",
  );
  expect(
    (await post("replay", { ids: jobs.map((j: any) => j.id) })).jobs.length,
  ).toBe(2);
  await post("publish", { payload: {}, eventType: "invoice" });
  await agent
    .post(path + "publish")
    .send({ eventType: "invoice", payload: {} })
    .expect(429);
  const api = app.listen(0, "127.0.0.1");
  await onceListening(api);
  try {
    const base = "http://127.0.0.1:" + (api.address() as any).port;
    const login = await fetch(base + v + "auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "circuit@example.org",
        password: "testpassword",
      }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const stream = await fetch(base + path + "stream", {
      headers: { cookie },
      signal: AbortSignal.timeout(5000),
    });
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(
      "data:",
    );
    await reader.cancel();
  } finally {
    api.closeAllConnections();
    api.close();
  }
}, 15000);
async function onceListening(api: http.Server) {
  if (!api.listening) await new Promise((r) => api.once("listening", r));
}
