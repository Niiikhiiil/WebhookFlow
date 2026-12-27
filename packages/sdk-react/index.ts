"use client";
import { useEffect } from "react";
import { WebhookFlow } from "../sdk-javascript/index.ts";
export function useWebhookFlow(
  baseUrl: string,
  project: string,
  refresh: () => void,
) {
  useEffect(
    () => new WebhookFlow({ baseUrl }).subscribe(project, refresh),
    [baseUrl, project, refresh],
  );
}
