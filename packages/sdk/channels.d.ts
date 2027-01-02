export type Channel = 'alipay' | 'wechat' | 'creem' | 'stripe';
export type Currency = 'CNY' | 'USD';

export interface ChannelProject {
  mode: 'test';
  enabled: boolean;
  channels: readonly Channel[];
  offer: { cny: number; usd: number };
}

export interface ChannelRequest {
  currency: Currency;
  /** An explicit preference is required to match. It cannot be replaced by auto. */
  preferred?: Channel;
  /** Break ties in project order only when explicitly authorized. */
  auto?: boolean;
}

export type ChannelSelection = {
  currency: Currency;
  candidates: Channel[];
} & (
  | {
      status: 'selected';
      channel: Channel;
      /** Base price in fen (CNY) or cents (USD). */
      amount: number;
      reason: 'preferred' | 'only_match' | 'project_order';
    }
  | { status: 'choose'; channel: null; amount: number; reason: 'choose_channel' }
  | {
      status: 'unavailable';
      channel: null;
      amount: null;
      reason: 'project_paused' | 'no_channel' | 'currency_mismatch' | 'preference_unavailable';
    }
);

/** Preview only. Throws TypeError for invalid requests or project snapshots. */
export function selectChannel(project: ChannelProject, request: ChannelRequest): ChannelSelection;
