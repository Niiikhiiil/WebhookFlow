import { crc32 } from "node:zlib";
import {
  X509Certificate,
  createHash,
  createHmac,
  timingSafeEqual,
  verify,
} from "node:crypto";
export const mac = (
  secret: string,
  body: Buffer | string,
  prefix = "",
  algorithm = "sha256",
  encoding: "hex" | "base64" = "hex",
) => createHmac(algorithm, secret).update(prefix).update(body).digest(encoding);
export function equal(a: string, b: string) {
  return (
    !!a &&
    !!b &&
    Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}
export function sign(
  secret: string,
  body: Buffer | string,
  t = Math.floor(Date.now() / 1000),
) {
  return {
    "x-webhook-timestamp": String(t),
    "x-webhook-signature": mac(secret, body, t + "."),
  };
}
export function valid(
  provider: string,
  key: string,
  b: Buffer,
  h: Record<string, any>,
  cfg: any = {},
) {
  const fresh = (t: string) =>
    /^\d+$/.test(t) &&
    Math.abs(Date.now() / 1000 - Number(t)) <= (cfg.tolerance ?? 300);
  try {
    switch (provider) {
      case "paypal": {
        if (
          !cfg.webhookId ||
          h["paypal-auth-algo"] !== "SHA256withRSA" ||
          !h["paypal-transmission-id"]
        )
          return false;
        const cert = new X509Certificate(key),
          stamp = h["paypal-transmission-time"];
        if (
          Date.parse(cert.validFrom) > Date.now() ||
          Date.parse(cert.validTo) < Date.now() ||
          !fresh(String(Math.floor(Date.parse(stamp) / 1000)))
        )
          return false;
        const message = [
          h["paypal-transmission-id"],
          stamp,
          cfg.webhookId,
          crc32(b),
        ].join("|");
        return verify(
          "sha256",
          Buffer.from(message),
          cert.publicKey,
          Buffer.from(h["paypal-transmission-sig"], "base64"),
        );
      }
      case "mailchimp":
      case "twilio": {
        if (!cfg.url) return false;
        const twilio = provider === "twilio";
        let text = cfg.url;
        if (twilio && h["content-type"]?.includes("application/json")) {
          if (
            !equal(
              new URL(text).searchParams.get("bodySHA256") || "",
              createHash("sha256").update(b).digest("hex"),
            )
          )
            return false;
        } else {
          if (!h["content-type"]?.includes("application/x-www-form-urlencoded"))
            return false;
          const form = new URLSearchParams(b.toString()),
            keys = [...new Set(form.keys())].sort();
          if (keys.length > 500) return false;
          for (const k of keys) {
            const vals = form.getAll(k);
            if (vals.length !== 1) return false;
            text += k + vals[0];
          }
        }
        return equal(
          h[twilio ? "x-twilio-signature" : "x-mandrill-signature"],
          mac(key, text, "", "sha1", "base64"),
        );
      }
      case "stripe": {
        const fields = String(h["stripe-signature"]).split(","),
          t = fields.find((x) => x.startsWith("t="))?.slice(2) || "";
        return (
          fresh(t) && fields.some((x) => equal(x, "v1=" + mac(key, b, t + ".")))
        );
      }
      case "github":
      case "meta":
        return equal(h["x-hub-signature-256"], "sha256=" + mac(key, b));
      case "razorpay":
        return equal(h["x-razorpay-signature"], mac(key, b));
      case "shopify":
        return equal(
          h["x-shopify-hmac-sha256"],
          mac(key, b, "", "sha256", "base64"),
        );
      case "gitlab":
        return equal(h["x-gitlab-token"], key);
      case "slack": {
        const t = h["x-slack-request-timestamp"];
        return (
          fresh(t) &&
          equal(h["x-slack-signature"], "v0=" + mac(key, b, "v0:" + t + ":"))
        );
      }
      case "discord": {
        const t = h["x-signature-timestamp"];
        return (
          fresh(t) &&
          verify(
            null,
            Buffer.concat([Buffer.from(t), b]),
            {
              key: Buffer.from("302a300506032b6570032100" + key, "hex"),
              format: "der",
              type: "spki",
            },
            Buffer.from(h["x-signature-ed25519"], "hex"),
          )
        );
      }
      case "sendgrid": {
        const t = h["x-twilio-email-event-webhook-timestamp"];
        return (
          fresh(t) &&
          verify(
            "sha256",
            Buffer.concat([Buffer.from(t), b]),
            { key: Buffer.from(key, "base64"), format: "der", type: "spki" },
            Buffer.from(h["x-twilio-email-event-webhook-signature"], "base64"),
          )
        );
      }
      case "bearer":
        return equal(h.authorization, "Bearer " + key);
      case "custom":
        return equal(h[cfg.header], mac(key, b, "", cfg.algorithm));
      case "generic": {
        const t = h["x-webhook-timestamp"];
        return (
          fresh(t) && equal(h["x-webhook-signature"], mac(key, b, t + "."))
        );
      }
      default:
        return false;
    }
  } catch {
    return false;
  }
}
