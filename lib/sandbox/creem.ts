import { Creem } from 'creem';
import { HTTPClient } from 'creem/lib/http.js';
import type { CheckoutEntity, ProductEntity } from 'creem/models/components';
import { constructWebhookEvent } from 'creem/webhooks';
import type { CreemConfig, Payment, SandboxOrder } from './types';

const reference = /^[A-Za-z0-9]{32}$/;
const checkoutId = /^ch_[A-Za-z0-9_-]+$/;

function client({ apiKey, productId }: CreemConfig) {
  if (!/^creem_test_[A-Za-z0-9_-]+$/.test(apiKey) || !/^prod_[A-Za-z0-9_-]+$/.test(productId)) {
    throw new Error('请配置 Creem 测试密钥和测试商品 ID。');
  }
  return new Creem({
    apiKey,
    server: 'test',
    timeoutMs: 10000,
    // The SDK's CREEM_DEBUG setting otherwise logs credentials and buyer data.
    debugLogger: { group() {}, groupEnd() {}, log() {} },
    httpClient: new HTTPClient({
      fetcher: async (request) => {
        if (!(request instanceof Request) || new URL(request.url).origin !== 'https://test-api.creem.io')
          throw new Error('仅允许访问 Creem 测试环境。');
        const options = { redirect: 'error', cache: 'no-store' } as const;
        // Retry only idempotent reads. Never repeat the checkout creation POST.
        if (request.method !== 'GET') return fetch(request, options);
        try {
          const r = await fetch(request.clone(), options);
          if (![408, 502, 503, 504].includes(r.status) || r.headers.has('retry-after')) return r;
          await r.body?.cancel();
        } catch (err) {
          if (request.signal.aborted || !(err instanceof TypeError)) throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 450));
        return fetch(request, options);
      },
    }),
  });
}

// SDK errors can include the request, response and customer details.
async function safe<T>(operation: string, call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (err) {
    const status = err instanceof Error && 'statusCode' in err ? err.statusCode : undefined;
    if (status === 401 || status === 403)
      throw new Error('Creem 测试密钥无效或缺少商品读取、收银台读写权限。');
    if (status === 404) throw new Error('Creem 未找到测试商品或收银台，请核对店铺和测试环境。');
    if (status === 429) throw new Error('Creem 请求过于频繁，请稍后再试。');
    throw new Error(`Creem ${operation}失败，请检查网络、测试配置和接口响应。`);
  }
}

function validateProduct(product: ProductEntity, id: string, amount: number) {
  if (
    product.id !== id ||
    product.object !== 'product' ||
    product.mode !== 'test' ||
    product.billingType !== 'onetime' ||
    product.payWhatYouWant ||
    product.currency !== 'USD' ||
    product.price !== amount
  )
    throw new Error(`请选择 Creem 测试环境中定价为 $${(amount / 100).toFixed(2)} 的一次性美元商品。`);
}

export async function checkCreem(config: CreemConfig, amount: number): Promise<void> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Creem 金额无效。');
  const sdk = client(config);
  const { result } = await safe('读取测试商品', sdk.products.get({ id: config.productId }));
  validateProduct(result, config.productId, amount);
  if (result.status !== 'active') throw new Error('请先启用 Creem 测试商品。');
}

function validateCheckout(c: CheckoutEntity, config: CreemConfig, order: SandboxOrder) {
  if (
    c.mode !== 'test' ||
    c.object !== 'checkout' ||
    !checkoutId.test(c.id) ||
    c.requestId !== order.reference ||
    (c.units ?? 1) !== 1 ||
    c.customPrice != null ||
    c.subscription ||
    c.discount ||
    (typeof c.product === 'string' && c.product !== config.productId)
  )
    throw new Error('Creem 测试收银台与原订单不匹配。');
  if (typeof c.product !== 'string') validateProduct(c.product, config.productId, order.amount);
}

function hostedUrl(c: CheckoutEntity) {
  const url = c.checkoutUrl && URL.parse(c.checkoutUrl);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !['creem.io', 'www.creem.io'].includes(url.hostname) ||
    url.pathname !==
      '/test/checkout/' + (typeof c.product === 'string' ? c.product : c.product.id) + '/' + c.id
  )
    throw new Error('Creem 未返回有效的官方测试收银台链接。');
  return url.href;
}

export async function createCreem(config: CreemConfig, order: SandboxOrder) {
  if (!reference.test(order.reference)) throw new Error('Creem 订单编号无效。');
  await checkCreem(config, order.amount);
  const c = await safe(
    '创建收银台',
    client(config).checkouts.create({
      requestId: order.reference,
      productId: config.productId,
      units: 1,
      successUrl: config.returnUrl,
    }),
  );
  validateCheckout(c, config, order);
  if (c.status !== 'pending') throw new Error('Creem 收银台已不可用，请重新下单。');
  return { checkoutId: c.id, url: hostedUrl(c) };
}

export async function queryCreem(config: CreemConfig, order: SandboxOrder): Promise<Payment | null> {
  if (
    !reference.test(order.reference) ||
    !order.checkoutId ||
    !checkoutId.test(order.checkoutId) ||
    !Number.isSafeInteger(order.amount) ||
    order.amount <= 0
  )
    throw new Error('Creem 订单信息不完整。');
  const c = await safe('查单', client(config).checkouts.retrieve({ checkoutId: order.checkoutId }));
  validateCheckout(c, config, order);
  if (c.id !== order.checkoutId) throw new Error('Creem 收银台编号不匹配。');
  if (c.status === 'pending' || c.status === 'processing') return null;
  if (c.status === 'expired') throw new Error('Creem 收银台已过期，请重新下单。');
  const receipt = c.order;
  const tax = receipt?.taxAmount ?? 0;
  if (
    c.status !== 'completed' ||
    receipt?.object !== 'order' ||
    !receipt.id ||
    receipt.mode !== 'test' ||
    receipt.product !== config.productId ||
    receipt.type !== 'onetime' ||
    receipt.status !== 'paid' ||
    receipt.currency !== 'USD' ||
    receipt.discount ||
    receipt.discountAmount ||
    receipt.amount !== order.amount ||
    !Number.isSafeInteger(tax) ||
    tax < 0 ||
    receipt.amountPaid == null ||
    !Number.isSafeInteger(receipt.amountPaid) ||
    (receipt.amountDue ?? order.amount) !== receipt.amountPaid ||
    // Inclusive tax is already part of the list price. Exclusive tax is added.
    (receipt.amountPaid !== order.amount && receipt.amountPaid !== order.amount + tax)
  )
    throw new Error('Creem 测试付款的状态、金额或商品与原订单不符。');
  return { transactionId: receipt.transaction || receipt.id };
}

// A valid signature only triggers a fresh lookup. Never grant from a redirect
// or webhook body, and never trust a checkout ID supplied by the caller.
export async function parseCreem(
  config: CreemConfig,
  raw: string,
  signature: string,
): Promise<string | null> {
  if (!config.webhookSecret?.trim()) throw new Error('未配置 Creem 测试 Webhook 密钥。');
  try {
    const event = await constructWebhookEvent<{
      id: string;
      mode: string;
      request_id: string;
      status: string;
    }>(raw, { 'creem-signature': signature }, config.webhookSecret);
    if (event.type !== 'checkout.completed') return null;
    const c = event.data;
    if (
      !event.id ||
      c.mode !== 'test' ||
      c.status !== 'completed' ||
      !checkoutId.test(c.id) ||
      typeof c.request_id !== 'string' ||
      !reference.test(c.request_id)
    )
      throw new Error();
    return c.request_id;
  } catch {
    throw new Error('Creem 测试通知签名或内容无效。');
  }
}
