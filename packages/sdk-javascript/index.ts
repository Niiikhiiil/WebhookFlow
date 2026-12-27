import { Client } from "../sdk-core/index.ts";
export class WebhookFlow extends Client {
  subscribe(project: string, refresh: () => void) {
    const stream = new EventSource(
      this.options.baseUrl +
        "/api/v1/projects/" +
        encodeURIComponent(project) +
        "/stream",
      { withCredentials: true },
    );
    stream.onmessage = refresh;
    return () => stream.close();
  }
}
