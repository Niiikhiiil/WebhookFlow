import { app, log } from "./app.ts";
import { env, prod } from "../../packages/config/index.ts";
import { close, migrate } from "../../packages/database/index.ts";
import { run } from "../../packages/queue-engine/index.ts";
await migrate();
const server = app.listen(
  Number(env.PORT),
  prod ? "0.0.0.0" : "localhost",
  () => log.info("API ready"),
);
const stop = env.ENABLE_WORKER === "true" ? run() : async () => {};
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    server.close();
    await stop();
    server.closeAllConnections();
    await close();
  });
