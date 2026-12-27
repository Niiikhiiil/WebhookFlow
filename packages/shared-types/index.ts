export type Publish = {
  projectId: string;
  eventType: string;
  payload: unknown;
  source?: string;
  idempotencyKey?: string;
  scheduledAt?: number;
  metadata?: Record<string, unknown>;
  version?: string;
};
export type Receipt = { id: string; jobs?: string[]; duplicate?: boolean };
