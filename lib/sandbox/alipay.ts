import { createPrivateKey, createPublicKey } from 'node:crypto';
import { AlipaySdk } from 'alipay-sdk';
import type { AlipayConfig, Payment, SandboxOrder } from './types';

const gateway = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';
const referenceFormat = /^[A-Za-z0-9]{32}$/;

// Alipay timestamps have no time-zone offset, including on machines outside China.
function timestamp() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
}

function keyBytes(value: string, kind: 'private' | 'public') {
  const input = value.replaceAll('\\n', '\n').trim();
  const pem =
    kind === 'private'
      ? /^-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]+)-----END \1-----$/
      : /^-----BEGIN (PUBLIC KEY)-----([\s\S]+)-----END \1-----$/;
  const body = (pem.exec(input)?.[2] ?? input).replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw new Error();
  return Buffer.from(body, 'base64');
}

function client(config: AlipayConfig) {
  if (!/^\d{16,32}$/.test(config.appId) || !/^\d{16}$/.test(config.sellerId))
    throw new Error('请核对沙箱 AppID 和商家 PID（16 位数字的卖家用户 ID）。');
  try {
    const key = keyBytes(config.privateKey, 'private');
    let merchant;
    try {
      merchant = createPrivateKey({ key, format: 'der', type: 'pkcs8' });
    } catch {
      merchant = createPrivateKey({ key, format: 'der', type: 'pkcs1' });
    }
    const platform = createPublicKey({
      key: keyBytes(config.alipayPublicKey, 'public'),
      format: 'der',
      type: 'spki',
    });
    if (
      [merchant, platform].some(
        (k) => k.asymmetricKeyType !== 'rsa' || (k.asymmetricKeyDetails?.modulusLength ?? 0) < 2048,
      ) ||
      createPublicKey(merchant).equals(platform)
    )
      throw new Error();
    return new AlipaySdk({
      appId: config.appId,
      privateKey: merchant.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      alipayPublicKey: platform.export({ format: 'der', type: 'spki' }).toString('base64'),
      gateway,
      endpoint: new URL(gateway).origin,
      keyType: 'PKCS8',
      signType: 'RSA2',
      camelcase: false,
    });
  } catch {
    throw new Error('请使用沙箱 RSA2 应用私钥和支付宝公钥，检查是否误填了应用公钥。');
  }
}

export function validateAlipay(config: AlipayConfig): void {
  client(config);
}

function checkOrder(order: SandboxOrder) {
  if (
    !referenceFormat.test(order.reference) ||
    !Number.isSafeInteger(order.amount) ||
    order.amount < 1 ||
    order.amount > 10_000_000_000 ||
    !Number.isSafeInteger(order.pack) ||
    order.pack < 1
  )
    throw new Error('支付宝沙箱订单号、金额或次数无效。');
}

export async function createAlipay(config: AlipayConfig, order: SandboxOrder): Promise<{ url: string }> {
  checkOrder(order);
  const sdk = client(config);
  try {
    const url = sdk.pageExecute('alipay.trade.page.pay', 'GET', {
      timestamp: timestamp(),
      ...(config.notifyUrl && { notifyUrl: config.notifyUrl }),
      ...(config.returnUrl && { returnUrl: config.returnUrl }),
      bizContent: {
        product_code: 'FAST_INSTANT_TRADE_PAY',
        out_trade_no: order.reference,
        seller_id: config.sellerId,
        total_amount: (order.amount / 100).toFixed(2),
        subject: `Briefly 报告 ${order.pack} 次包`,
      },
    });
    if (!url.startsWith(gateway + '?')) throw new Error();
    return { url };
  } catch {
    throw new Error('无法签发支付宝沙箱收银台链接，请检查应用配置。');
  }
}

function cents(value: unknown) {
  const parts = typeof value === 'string' && /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value);
  if (!parts) return NaN;
  return Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0'));
}

const paid = (status: unknown) => status === 'TRADE_SUCCESS' || status === 'TRADE_FINISHED';

export async function queryAlipay(config: AlipayConfig, order: SandboxOrder): Promise<Payment | null> {
  checkOrder(order);
  const sdk = client(config);
  let data: Record<string, unknown>;
  try {
    // Keep the official SDK's signing/verification, but disallow HTTP redirects.
    // Send the signed parameters in the form body to keep them out of URL logs.
    const body = sdk.sdkExecute('alipay.trade.query', {
      timestamp: timestamp(),
      bizContent: { out_trade_no: order.reference },
    });
    const response = await fetch(gateway, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        Accept: 'application/json',
      },
      body,
    });
    if (response.status !== 200) throw new Error();
    const raw = await response.text();
    const envelope = JSON.parse(raw);
    const field = 'alipay_trade_query_response';
    if (!envelope[field] || typeof envelope.sign !== 'string' || !envelope.sign) throw new Error();
    sdk.checkResponseSign(raw, field, envelope.sign, '');
    // Read exactly the signed bytes, not an independently reserialized payload.
    data = JSON.parse(sdk.getSignStr(raw, field));
  } catch {
    throw new Error('支付宝沙箱查单或验签失败，请检查网络、沙箱应用与密钥后重试。');
  }
  if (data.code === '40004' && data.sub_code === 'ACQ.TRADE_NOT_EXIST') return null;
  if (data.code !== '10000') throw new Error('支付宝沙箱拒绝查单，请检查应用配置和接口权限。');
  if (
    data.out_trade_no !== order.reference ||
    cents(data.total_amount) !== order.amount ||
    (data.app_id !== undefined && data.app_id !== config.appId) ||
    (data.seller_id !== undefined && data.seller_id !== config.sellerId) ||
    (data.trans_currency !== undefined && data.trans_currency !== 'CNY')
  )
    throw new Error('支付宝沙箱查单结果与原订单不匹配。');
  if (!paid(data.trade_status) || data.additional_status === 'SELLER_NOT_RECEIVED') return null;
  if (typeof data.trade_no !== 'string' || !/^\d{1,64}$/.test(data.trade_no))
    throw new Error('支付宝沙箱交易号缺失或无效。');
  return { transactionId: data.trade_no };
}

// A notification is only a hint to query the provider. Never grant on callback
// fields alone, and never treat the browser return URL as a payment receipt.
export async function parseAlipay(config: AlipayConfig, raw: string): Promise<string | null> {
  const sdk = client(config);
  try {
    const fields: Record<string, string> = Object.create(null);
    for (const [key, value] of new URLSearchParams(raw)) {
      if (!key || Object.hasOwn(fields, key)) throw new Error();
      fields[key] = value;
    }
    if (
      fields.sign_type !== 'RSA2' ||
      !sdk.checkNotifySignV2(fields) ||
      fields.notify_type !== 'trade_status_sync' ||
      fields.app_id !== config.appId ||
      fields.seller_id !== config.sellerId ||
      !referenceFormat.test(fields.out_trade_no)
    )
      throw new Error();
    if (!paid(fields.trade_status)) return null;
    if (!/^\d{1,64}$/.test(fields.trade_no) || !(cents(fields.total_amount) > 0)) throw new Error();
    return fields.out_trade_no;
  } catch {
    throw new Error('支付宝沙箱通知验签或订单信息校验失败。');
  }
}
