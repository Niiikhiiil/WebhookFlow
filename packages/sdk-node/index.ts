import { Client, type Options } from "../sdk-core/index.ts";
import { valid } from "../signature-engine/index.ts";
export { sign } from "../signature-engine/index.ts";
export { WebhookError } from "../sdk-core/index.ts";
export const verify = (
  secret: string,
  raw: Buffer,
  headers: Record<string, unknown>,
) => valid("generic", secret, raw, headers);
export class WebhookFlow extends Client {
  #apiKey: string;
  constructor({ apiKey, ...options }: Options & { apiKey: string }) {
    super(options);
    this.#apiKey = apiKey;
  }
  protected headers() {
    return { Authorization: "Bearer " + this.#apiKey };
  }
}
