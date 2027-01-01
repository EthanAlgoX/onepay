import type { OnePay, ReserveInput } from './index.js';

type MaybePromise<T> = T | Promise<T>;
export interface TaskClaim extends ReserveInput {
  reservationId: string;
  expiresAt: string;
}
export interface BillingOptions<R> {
  client: Pick<OnePay, 'reserve' | 'commit' | 'release'>;
  /** Authenticate the request, authorize its task and bind it to stable IDs. Return null to deny. */
  identify(request: R): MaybePromise<ReserveInput | null>;
  /** For multiple processes, atomically insert a unique application task. Return true only to the winner. */
  claim?(task: TaskClaim): MaybePromise<boolean>;
}
export type BilledTask<R> = (request: R, task: Readonly<ReserveInput>) => MaybePromise<Response>;

/** Return a Web Response containing UTF-8 JSON or text, at most 1 MiB. */
export function billFetch<R extends Request = Request>(
  options: BillingOptions<R>,
  run: BilledTask<R>,
): (request: R) => Promise<Response>;

export interface ResponseWriter {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body: Uint8Array): void;
}
/** POST route handler for Express or Node. Return Web Responses from run. Never call res.send inside run. */
export function billExpress<R extends { method?: string } = { method?: string }>(
  options: BillingOptions<R>,
  run: BilledTask<R>,
): (request: R, response: ResponseWriter, next?: (error: unknown) => void) => Promise<void>;
