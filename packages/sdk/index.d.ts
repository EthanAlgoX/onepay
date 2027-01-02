export interface OnePayOptions {
  /** Server origin only, e.g. https://billing.example.com. HTTP is allowed for loopback. */
  baseUrl: string;
  /** Secret project test key, never a browser credential. */
  apiKey: string;
  /** Raw server token for a private https://<slug>.<unique>.chatgpt.site origin only. */
  sitesToken?: string;
  fetch?: typeof globalThis.fetch;
  /** Per-request deadline, in milliseconds. Defaults to 10000. */
  timeoutMs?: number;
}

export type Channel = 'alipay' | 'creem' | 'wechat' | 'stripe';
export interface Subscription {
  status: 'none' | 'active' | 'cancelled' | 'expired';
  periodStart: string | null;
  periodEnd: string | null;
  remaining: number;
  orderId: string | null;
  channel: Channel | null;
}
export interface UsageCounters {
  committed: number;
  customers: number;
  free: number;
  paid: number;
  alipay: number;
  wechat: number;
  stripe?: number;
  creem: number;
  monthly: number;
  reserved: number;
  released: number;
  expired: number;
}
export interface MeterMonth {
  month: string;
  checkouts: number;
  reservations: number;
  units: number;
  overage: number;
  /** Simulated estimate in CNY fen. */
  estimate: number;
}

export interface ApiMeter {
  mode: 'test';
  revision: number;
  month: string;
  resetsAt: string;
  limit: number | null;
  remaining: number | null;
  included: number;
  unitPrice: number;
  currency: 'CNY';
  current: MeterMonth;
  history: MeterMonth[];
}

export interface UsageReport {
  asOf: string;
  totals: Record<7 | 30, UsageCounters>;
  days: (UsageCounters & { date: string })[];
}
export interface Project {
  id: string;
  name: string;
  /** Prices in fen (CNY) and cents (USD). */
  offer: { free: number; pack: number; cny: number; usd: number };
  channels: Channel[];
  billing?: 'monthly';
  /** Rate for the next checkout, including any applicable volume tier. */
  feeBps: number;
  feePlan?: { base: number; count: number; steps: { after: number; bps: number }[] };
  enabled: boolean;
  mode: 'test';
}

export interface Balance {
  customerId: string;
  free: number;
  alipay: number;
  creem: number;
  wechat?: number;
  stripe?: number;
  subscription?: Subscription;
  available: number;
  reserved: number;
}

export interface CreateCheckoutInput {
  customerId: string;
  channel: Channel;
  /** Reuse only for retries of the same purchase. */
  idempotencyKey: string;
}

export interface Order {
  billing?: 'monthly';
  periodStart?: string | null;
  periodEnd?: string | null;
  id: string;
  customerId: string;
  channel: Channel;
  /** Present on hosted payment-link orders. Amount is already discounted. */
  linkId?: string;
  listAmount?: number;
  couponId?: string;
  discount?: number;
  /** Amount, fee and net are denominated in the currency's minor units. */
  amount: number;
  currency: 'CNY' | 'USD';
  pack: number;
  remaining: number;
  status: 'pending' | 'paid' | 'refunded' | 'cancelled';
  checkoutUrl: string;
  createdAt: string;
  /** Commission rate in basis points, recorded at order creation. */
  feeBps?: number;
  fee: number;
  net: number;
}

export interface OrderQuery {
  customerId?: string;
  /** Page size, from 1 to 100. Defaults to 20. */
  limit?: number;
  cursor?: string | null;
}

export interface OrderPage {
  items: Order[];
  nextCursor: string | null;
}

/** Simulated amounts in fen (CNY) or cents (USD). */
export interface SettlementBucket {
  sales: number;
  refunds: number;
  gross: number;
  reversed: number;
  /** A refund can reverse fees and produce a negative fee or net amount. */
  fee: number;
  net: number;
}
export type SettlementTotals = Record<'CNY' | 'USD', SettlementBucket>;
export interface SettlementBatch {
  id: string;
  createdAt: string;
  totals: SettlementTotals;
}
export interface SettlementReport {
  pending: SettlementTotals;
  /** Up to 20 recent batches. */
  batches: SettlementBatch[];
}

export interface ReserveInput {
  customerId: string;
  /** An application-defined ID for one logical task. */
  taskId: string;
}

export interface Reservation {
  id: string;
  customerId: string;
  taskId: string;
  status: 'reserved' | 'committed' | 'released' | 'expired';
  source: 'free' | Channel;
  expiresAt: string;
  createdAt: string;
}

export class OnePayError extends Error {
  constructor(status: number, code: string, message: string, requestId?: string);
  /** HTTP status or zero for transport failures. */
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
}

export class OnePay {
  constructor(options: OnePayOptions);
  project(): Promise<Project>;
  balance(customerId: string): Promise<Balance>;
  usage(): Promise<UsageReport>;
  /** Sites only. Read the project's simulated developer API meter. */
  apiMeter(): Promise<ApiMeter>;
  subscription(customerId: string): Promise<Subscription>;
  cancelSubscription(customerId: string, orderId: string): Promise<Subscription>;
  createCheckout(input: CreateCheckoutInput): Promise<Order>;
  getOrder(orderId: string): Promise<Order>;
  listOrders(query?: OrderQuery): Promise<OrderPage>;
  settlements(): Promise<SettlementReport>;
  refund(orderId: string): Promise<Order>;
  reserve(input: ReserveInput): Promise<Reservation>;
  getReservation(id: string): Promise<Reservation>;
  commit(id: string): Promise<Reservation>;
  release(id: string): Promise<Reservation>;
}

/** Self-hosted sites only. Keep the merchant authentication key on your server. */
export interface OnePayDirectOptions extends Pick<OnePayOptions, 'baseUrl' | 'timeoutMs' | 'fetch'> {
  /** op_direct_ merchant key issued by the operator. Never use a Creem secret here. */
  apiKey: string;
  sitesToken?: never;
}

export interface DirectOrder {
  id: string;
  customerId: string;
  /** Product price in USD cents. */
  amount: number;
  currency: 'USD';
  createdAt: string;
  mode: 'test' | 'live';
  status: 'creating' | 'pending' | 'paid' | 'cancelled' | 'refunded';
  /** Only available for pending orders when checkout is enabled. */
  checkoutUrl?: string;
}

/** Direct Creem fees only. All monetary values are integer USD cents. */
export interface DirectFeeTotals {
  sales: number;
  refunds: number;
  gross: number;
  /** Positive original sale value for reversals, including partial refunds and disputes. */
  reversed: number;
  /** Signed commission before applying a carried credit. */
  fee: number;
}

export interface DirectFeeInvoice extends DirectFeeTotals {
  id: string;
  createdAt: string;
  /** Invoice amount at issuance, unchanged by collection. */
  amount: number;
  status: 'open' | 'paid' | 'credited';
  paidAt: string | null;
}

export interface DirectFeeReport {
  pending: DirectFeeTotals;
  /** Opaque preview identifier, or null if no entries are pending. */
  revision: string | null;
  /** Nonnegative credit available for future invoices. */
  credit: number;
  /** All open invoices plus up to 20 recent paid or credited invoices. */
  invoices: DirectFeeInvoice[];
}

export interface DirectEvent {
  sequence: number;
  orderId: string;
  status: 'paid' | 'refunded' | 'cancelled';
  /** Original order amount in USD cents, including on a reversal. */
  amount: number;
  currency: 'USD';
  recordedAt: string;
}
export interface DirectEventPage {
  mode: 'test' | 'live';
  items: DirectEvent[];
  hasMore: boolean;
  /** Last delivered sequence. An empty page preserves the input cursor. */
  cursor: number;
}
export interface DirectRecoveryItem {
  id: string;
  event: 'checkout.completed' | 'refund.created' | 'dispute.created';
  state: 'waiting' | 'running' | 'failed';
  attempts: number;
  reason: 'receipt_conflict' | 'verification_failed' | 'offer_changed' | 'not_ready' | null;
  createdAt: string;
  updatedAt: string;
  nextAttemptAt: string | null;
}
export interface DirectRecoveryReport {
  mode: 'test' | 'live';
  counts: { waiting: number; running: number; failed: number; done: number };
  /** Up to 50 unresolved jobs, with failures first. */
  items: DirectRecoveryItem[];
}

export class OnePayDirect {
  constructor(options: OnePayDirectOptions);
  createCheckout(
    input: Pick<CreateCheckoutInput, 'customerId' | 'idempotencyKey'>,
  ): Promise<DirectOrder>;
  getOrder(id: string): Promise<DirectOrder>;
  /** Ask the self-hosted server to verify the latest status with Creem. */
  sync(id: string): Promise<DirectOrder>;
  /** Read up to 50 order transitions strictly after a persisted cursor. */
  events(after?: number): Promise<DirectEventPage>;
  /** Read unresolved provider callbacks. No write or provider call. */
  recovery(): Promise<DirectRecoveryReport>;
  /** Manually recheck one provider observation. Does not create a checkout. */
  retryRecovery(jobId: string): Promise<DirectRecoveryReport>;
  /** Read the current direct merchant fee report without issuing or collecting an invoice. */
  fees(): Promise<DirectFeeReport>;
}
