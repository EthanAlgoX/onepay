export type AlipayConfig = {
  appId: string;
  privateKey: string;
  alipayPublicKey: string;
  sellerId: string;
  notifyUrl?: string;
  returnUrl?: string;
};
export type CreemConfig = {
  apiKey: string;
  productId: string;
  webhookSecret?: string;
  returnUrl?: string;
};
export type SandboxOrder = { reference: string; amount: number; pack: number; checkoutId?: string };
export type Payment = { transactionId: string };
