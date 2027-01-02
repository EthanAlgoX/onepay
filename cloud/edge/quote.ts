import { parsePrompt, type Offer as Pack } from '../../lib/prompt';
import { cloudPricing } from './pricing.mjs';

export type Offer = Pack & { monthly: boolean; wechat: boolean; stripe: boolean };

// The preview and project form must interpret the same price and billing period.
export function readOffer(text: string): Offer | string {
  try {
    const { pricing, monthly, wechat, stripe } = cloudPricing(text);
    return { ...parsePrompt(pricing), monthly, wechat, stripe };
  } catch (error) {
    return error instanceof Error ? error.message : '请检查免费次数、每包次数和两地价格。';
  }
}
