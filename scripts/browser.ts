import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import next from "next";
import path from "node:path";
import fs from "node:fs";
const db = "data/browser-" + process.pid + ".db";
const env: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_PROVIDER: "sqlite",
  DATABASE_URL: "file:./" + db,
  NODE_ENV: "development",
  PORT: "4000",
  ENABLE_WORKER: "true",
  ALLOW_LOCAL_WEBHOOK_DESTINATIONS: "true",
};
const children = ["api/main", "playground/index"].map((s) =>
  spawn(process.execPath, ["apps/" + s + ".ts"], { env, stdio: "inherit" }),
);
const web = next({
  dev: true,
  webpack: true,
  dir: path.resolve("apps/web"),
  hostname: "localhost",
  port: 3000,
});
try {
  await web.prepare();
  const server = http.createServer(web.getRequestHandler());
  server.listen(3000, "localhost");
  await once(server, "listening");
  if (children.some((c) => c.exitCode !== null))
    throw Error("Start tests with local services stopped");
  const runner = spawn(
    process.execPath,
    ["node_modules/@playwright/test/cli.js", "test"],
    { stdio: "inherit" },
  );
  const [code] = await once(runner, "exit");
  process.exitCode = code ?? 1;
  server.close();
  server.closeAllConnections();
} finally {
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null || child.signalCode) return;
      const done = once(child, "exit");
      child.kill();
      await done;
    }),
  );
  for (const ext of ["", "-shm", "-wal"])
    if (fs.existsSync(db + ext)) fs.unlinkSync(db + ext);
  await web.close();
}
process.exit(process.exitCode || 0);
