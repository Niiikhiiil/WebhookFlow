import type { Publish, Receipt } from "../shared-types/index.ts";
export type Options = { baseUrl: string; timeout?: number; retries?: number };
export class WebhookError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export class Client {
  options: Options;
  constructor(options: Options) {
    this.options = options;
  }
  protected headers(): Record<string, string> {
    return {};
  }
  async request<T = unknown>(
    project: string,
    path: string,
    data?: unknown,
  ): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(
          this.options.baseUrl +
            "/api/v1/projects/" +
            encodeURIComponent(project) +
            "/" +
            path,
          {
            credentials: "include",
            headers: { "content-type": "application/json", ...this.headers() },
            method: data ? "POST" : "GET",
            body: data ? JSON.stringify(data) : undefined,
            signal: AbortSignal.timeout(this.options.timeout || 10000),
            redirect: "error",
          },
        );
        if (!r.ok) throw new WebhookError(r.status, (await r.json()).message);
        return await r.json();
      } catch (e) {
        if (
          i >= (this.options.retries ?? 1) ||
          (data && !(path === "publish" && (data as Publish).idempotencyKey)) ||
          (e instanceof WebhookError && e.status < 500)
        )
          throw e;
        await new Promise((r) => setTimeout(r, 500 * 2 ** i));
      }
    }
  }
  events = {
    publish: (event: Publish) =>
      this.request<Receipt>(event.projectId, "publish", event),
    bulk: (project: string, events: Publish[]) =>
      this.request<Receipt[]>(project, "publish", { events }),
    inspect: (p: string, id: string) =>
      this.request(p, "events/" + encodeURIComponent(id)),
  };
  delivery = (p: string, id: string) =>
    this.request(p, "jobs/" + encodeURIComponent(id));
  replay = (p: string, id: string) => this.request(p, "replay", { id });
  source = (p: string, data?: Record<string, unknown>) =>
    this.request(p, "sources", data);
  destination = (p: string, data?: Record<string, unknown>) =>
    this.request(p, "destinations", data);
}
