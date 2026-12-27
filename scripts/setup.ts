import fs from "node:fs";
import { randomBytes } from "node:crypto";
let env = fs.readFileSync(
  fs.existsSync(".env") ? ".env" : ".env.example",
  "utf8",
);
for (const k of ["SESSION_SECRET", "ENCRYPTION_KEY"]) {
  if (!env.includes(k + "=")) env += "\n" + k + "=";
  env = env.replace(
    new RegExp("^" + k + "=[ \\t]*\\r?$", "m"),
    k + "=" + randomBytes(32).toString("hex"),
  );
}
fs.writeFileSync(".env", env, { mode: 0o600 });
const db = await import("../packages/database/index.ts");
await db.migrate();
await db.close();
console.log("Database ready");
