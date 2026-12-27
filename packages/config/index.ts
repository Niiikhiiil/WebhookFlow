import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
export const root = fileURLToPath(new URL("../../", import.meta.url));
dotenv.config({ path: root + ".env", quiet: true });
export const env = process.env,
  prod = env.NODE_ENV === "production",
  id = () => crypto.randomBytes(18).toString("hex"),
  hash = (v: string | Buffer) =>
    crypto.createHash("sha256").update(v).digest("hex");
if (
  !/^[a-f0-9]{64}$/.test(env.ENCRYPTION_KEY || "") ||
  !env.SESSION_SECRET ||
  env.SESSION_SECRET.length < 32
)
  throw Error("Run npm run setup");
const key = Buffer.from(env.ENCRYPTION_KEY!, "hex");
export function seal(value: unknown) {
  const iv = crypto.randomBytes(12),
    c = crypto.createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([
    iv,
    c.update(JSON.stringify(value)),
    c.final(),
    c.getAuthTag(),
  ]).toString("base64");
}
export function open(value: string) {
  const b = Buffer.from(value, "base64"),
    d = crypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return JSON.parse(
    Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString(),
  );
}
export function check(
  ok: unknown,
  status = 400,
  message = "Invalid request",
): asserts ok {
  if (!ok) throw Object.assign(Error(message), { status });
}
export function clean(x: any, depth = 0): any {
  if (depth > 20) return "[depth]";
  if (Array.isArray(x)) return x.map((v) => clean(v, depth + 1));
  if (x && typeof x === "object")
    return Object.fromEntries(
      Object.entries(x).map(([k, v]) => [
        k,
        /authorization|cookie|secret|password|token|key|signature|credential|x-hub|hmac|digest|auth|passwd/i.test(
          k,
        )
          ? "[redacted]"
          : clean(v, depth + 1),
      ]),
    );
  return x;
}
