import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { strict as assert } from "node:assert";
import http from "node:http";
import { sign } from "../packages/signature-engine/index.ts";
import fs from "node:fs";
const port = "4010",
  base = "http://localhost:" + port,
  file = "data/restart-" + Date.now() + ".db";
let status = 500,
  session = "";
const mock = http.createServer((req, res) => {
  req.resume();
  res.writeHead(status);
  res.end();
});
mock.listen(4001, "127.0.0.1");
await once(mock, "listening");
async function wait(test: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await sleep(200);
  }
  throw Error("Timed out waiting for service or delivery");
}
function start() {
  return spawn(process.execPath, ["apps/api/main.ts"], {
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: port,
      DATABASE_PROVIDER: "sqlite",
      DATABASE_URL: "file:./" + file,
      NODE_ENV: "development",
      WORKER_POLL_INTERVAL_MS: "100",
    },
  });
}
let child = start();
const ready = () =>
  wait(async () =>
    fetch(base + "/health")
      .then((r) => r.ok)
      .catch(() => false),
  );
async function api(path: string, data?: any) {
  const r = await fetch(base + "/api/v1/" + path, {
    method: data ? "POST" : "GET",
    headers: { cookie: session, "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  if (r.headers.has("set-cookie"))
    session = r.headers.get("set-cookie")!.split(";")[0];
  assert.equal(r.status, 200);
  return r.json() as Promise<any>;
}
try {
  await ready();
  await api("auth/register", {
    email: "restart@example.org",
    password: "testing1234",
  });
  await api("orgs", { name: "Test" });
  const org = (await api("me")).orgs[0].id;
  const p =
    "projects/" +
    (await api("orgs/" + org + "/projects", { name: "Restart" })).id +
    "/";
  const env = (await api(p + "state")).environments[0].id;
  const s = await api(p + "sources", { name: "Input", env });
  const d = await api(p + "destinations", {
    name: "Output",
    env,
    url: "http://127.0.0.1:4001/live",
    intervals: [3000],
  });
  await api(p + "routes", { source: s.id, dest: d.id });
  const r = await fetch(base + "/webhooks/in/" + s.id, {
    method: "POST",
    headers: { ...sign(s.secret, "{}"), "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(r.status, 202);
  await wait(async () => (await api(p + "state")).jobs[0].status === "retry");
  const stopped = once(child, "exit");
  child.kill();
  await stopped;
  status = 200;
  child = start();
  await ready();
  await wait(
    async () => (await api(p + "state")).jobs[0].status === "delivered",
  );
  assert.equal((await api(p + "state")).jobs[0].tries, 2);
  console.log("Recovered retry after process restart");
} finally {
  mock.close();
  if (child.exitCode === null && !child.signalCode) {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
  for (const suffix of ["", "-shm", "-wal"])
    if (fs.existsSync(file + suffix)) fs.unlinkSync(file + suffix);
}
