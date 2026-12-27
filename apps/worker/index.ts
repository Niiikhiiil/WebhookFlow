import { run } from "../../packages/queue-engine/index.ts";
import { close } from "../../packages/database/index.ts";
const stop = run();
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    await stop();
    await close();
  });
