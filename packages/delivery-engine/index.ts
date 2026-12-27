import { lookup } from "node:dns/promises";
import { Agent, request } from "undici";
import ip from "ipaddr.js";
import { env, prod, check, open } from "../config/index.ts";
import { sign } from "../signature-engine/index.ts";
export function allowed(address: string) {
  const a = ip.parse(address);
  return (
    a.range() === "unicast" &&
    (a.kind() === "ipv4" || a.match(ip.parse("2000::") as any, 3)) &&
    !address.startsWith("2001:db8:")
  );
}
export async function resolveTarget(value: string) {
  const u = new URL(value),
    host = u.hostname.replace(/^\[|\]$/g, "");
  check(
    !u.username && !u.password && !u.hash && !u.search,
    400,
    "Use headers for credentials",
  );
  if (
    !prod &&
    env.ALLOW_LOCAL_WEBHOOK_DESTINATIONS === "true" &&
    u.origin === "http://127.0.0.1:4001"
  )
    return { address: "127.0.0.1", family: 4 };
  check(
    u.protocol === "https:" && (!u.port || u.port === "443"),
    400,
    "HTTPS required",
  );
  const list = await lookup(host, { all: true });
  check(
    list.length && list.every((x) => allowed(x.address)),
    400,
    "Restricted address",
  );
  return list[0];
}
export async function send(j: any) {
  const cfg = JSON.parse(j.settings),
    credentials = open(j.secret),
    body = open(j.body),
    bytes = Buffer.from(body.raw, "base64");
  const target = await resolveTarget(j.url);
  const agent = new Agent({
    connect: {
      lookup: (_host, opts, cb: any) =>
        opts.all ? cb(null, [target]) : cb(null, target.address, target.family),
    },
    autoSelectFamily: false,
    maxHeaderSize: 16384,
  });
  try {
    const url = new URL(j.url);
    url.search = new URLSearchParams(credentials.query || {}).toString();
    const response = await request(url, {
      dispatcher: agent,
      method: cfg.method,
      signal: AbortSignal.timeout(
        Math.min(cfg.timeout, +env.WEBHOOK_REQUEST_TIMEOUT_MS!),
      ),
      headers: {
        ...credentials.headers,
        "content-type": body.type,
        "idempotency-key": j.id,
        "x-webhook-event": j.event,
        ...(credentials.secret ? sign(credentials.secret, bytes) : {}),
      },
      body: bytes,
    });
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 65536) throw Error("Response limit");
    }
    return {
      size,
      code: response.statusCode,
      after: String(response.headers["retry-after"] || ""),
    };
  } finally {
    await agent.destroy();
  }
}
export function delay(c: any, n: number, after: string) {
  const retry = /^\d+$/.test(after)
    ? Number(after) * 1000
    : Date.parse(after) - Date.now();
  const wait =
    c.policy === "custom"
      ? c.intervals[Math.min(n - 1, c.intervals.length - 1)]
      : c.delay *
        (c.policy === "linear" ? n : c.policy === "fixed" ? 1 : 2 ** (n - 1));
  return Math.ceil(
    Math.max(retry || 0, wait * (c.jitter ? 0.5 + Math.random() : 1)),
  );
}
