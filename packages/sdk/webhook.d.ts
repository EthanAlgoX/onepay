export type TestEvent = {
  id: string;
  projectId: string;
  type: string;
  mode: 'test';
  createdAt: string;
  data: Record<string, unknown>;
};
/** Verify raw HTTP bytes, freshness and project scope. Persist event.id for deduplication. */
export declare function verifyWebhook(input: {
  body: Uint8Array;
  timestamp: string | null;
  signature: string | null;
  secret: string;
  projectId: string;
}): TestEvent | null;
