import { z } from "zod";
export const name = z.string().trim().min(1).max(100);
const num = (max: number) => z.number().int().min(1).max(max);
export const source = z.object({
  name,
  env: name,
  description: z.string().max(500).optional(),
  provider: z
    .enum([
      "generic",
      "bearer",
      "custom",
      "github",
      "stripe",
      "razorpay",
      "meta",
      "shopify",
      "gitlab",
      "slack",
      "discord",
      "sendgrid",
      "mailchimp",
      "twilio",
      "paypal",
    ])
    .default("generic"),
  secret: z.string().min(16).max(4096).optional(),
  webhookId: name.optional(),
  header: name.default("x-signature"),
  algorithm: z.enum(["sha256", "sha512"]).default("sha256"),
  tolerance: num(900).default(300),
  methods: z.array(name).default(["POST"]),
  types: z.array(name).default([]),
  ips: z.array(name).default([]),
  size: num(1048576).default(1048576),
  rpm: num(60000).default(600),
  dedup: num(2592000).default(86400),
  hashBody: z.boolean().default(false),
  identifier: name.optional(),
  response: z.string().max(500).optional(),
  status: z.number().int().min(200).max(299).default(202),
});
export const destination = z.object({
  name,
  env: name,
  url: z.string().url().max(2048),
  method: z.enum(["POST", "PUT", "PATCH", "DELETE"]).default("POST"),
  query: z.record(z.string().max(100), z.string().max(2000)).optional(),
  headers: z
    .record(
      z.string().regex(/^(?:x-[a-z0-9-]+|authorization|accept)$/i),
      z
        .string()
        .max(2000)
        .regex(/^[ -~]*$/),
    )
    .default({}),
  secret: z.string().min(16).optional(),
  success: z.array(num(299).min(200)).optional(),
  timeout: num(30000).default(10000),
  attempts: num(50).default(10),
  delay: num(86400000).default(10000),
  policy: z
    .enum(["fixed", "linear", "exponential", "custom"])
    .default("custom"),
  intervals: z
    .array(num(86400000))
    .min(1)
    .default([
      10000, 30000, 120000, 600000, 1800000, 3600000, 21600000, 43200000,
      86400000,
    ]),
  jitter: z.boolean().default(false),
  retry: z.array(num(599)).default([]),
  duration: num(2592000000).default(604800000),
  threshold: num(1000).default(5),
  cooldown: num(86400000).default(30000),
  rpm: num(60000).default(600),
  concurrency: num(100).default(5),
  priority: num(100).default(1),
});
export const rule = z.object({
  source: name,
  dest: name,
  filter: z.any().optional(),
  steps: z
    .array(
      z.object({
        op: z.enum([
          "set",
          "default",
          "remove",
          "rename",
          "copy",
          "number",
          "string",
          "date",
          "boolean",
          "flatten",
          "xml",
          "map",
        ]),
        path: name.default("value"),
        from: name.optional(),
        value: z.unknown().optional(),
      }),
    )
    .max(50)
    .default([]),
  delay: z.number().int().min(0).max(2592000000).default(0),
  backup: name.optional(),
  weight: num(1000).optional(),
  sequence: num(100).optional(),
});
