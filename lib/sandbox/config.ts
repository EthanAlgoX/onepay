// Server-only. Configuration is read afresh so the terminal wizard can configure a running app.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Channel, ChannelHealth, SandboxStatus } from '../types';
import type { AlipayConfig, CreemConfig, SandboxOrder } from './types';
import { validateAlipay, createAlipay, queryAlipay, parseAlipay } from './alipay';
import { checkCreem, createCreem, queryCreem, parseCreem } from './creem';

function settings() {
  const directory = resolve('.data');
  const file = resolve(directory, 'sandbox.json');
  const pem = resolve(directory, 'alipay-app-private.pem');
  try {
    const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const value = (key: string): string => process.env[key]?.trim() || saved[key]?.trim() || '';
    const origin = value('ONEPAY_WEBHOOK_ORIGIN');
    const url = origin && URL.parse(origin);
    const notifyUrl =
      url && url.protocol === 'https:' && url.origin === origin.replace(/\/$/, '')
        ? url.origin + '/api/webhooks/alipay'
        : undefined;
    const alipay: AlipayConfig = {
      appId: value('ALIPAY_SANDBOX_APP_ID'),
      sellerId: value('ALIPAY_SANDBOX_SELLER_ID'),
      privateKey:
        value('ALIPAY_SANDBOX_PRIVATE_KEY') || (existsSync(pem) ? readFileSync(pem, 'utf8') : ''),
      alipayPublicKey: value('ALIPAY_SANDBOX_PUBLIC_KEY'),
      notifyUrl,
    };
    const creem: CreemConfig = {
      apiKey: value('CREEM_TEST_API_KEY'),
      productId: value('CREEM_TEST_PRODUCT_ID'),
      webhookSecret: value('CREEM_TEST_WEBHOOK_SECRET') || undefined,
    };
    const creemPack = Number(value('CREEM_TEST_PACK') || 20);
    return { alipay, creem, creemPack, invalidOrigin: !!origin && !notifyUrl };
  } catch {
    throw new Error('无法读取本地沙箱配置，请检查 .data 下的文件。');
  }
}
type Config = ReturnType<typeof settings>;
function health(config: Config, c: Channel): ChannelHealth {
  if (c === 'alipay') {
    if (config.invalidOrigin)
      return { ready: false, message: '通知地址须为完整 HTTPS 源站，不含路径。' };
    const a = config.alipay;
    if (!a.appId || !a.sellerId || !a.privateKey || !a.alipayPublicKey)
      return { ready: false, message: '待配置沙箱 AppID、商家 PID、应用私钥和支付宝公钥' };
    try {
      validateAlipay(a);
    } catch {
      return { ready: false, message: '请检查 AppID、商家 PID 及两把 RSA2 密钥。' };
    }
    return { ready: true, message: '已配置电脑网站支付，付款时使用沙箱买家。' };
  }
  const b = config.creem;
  if (!/^creem_test_[a-zA-Z0-9_-]+$/.test(b.apiKey) || !/^prod_[a-zA-Z0-9_-]+$/.test(b.productId))
    return { ready: false, message: '待配置 Creem Test API Key 和测试商品 ID' };
  if (!Number.isSafeInteger(config.creemPack) || config.creemPack < 1 || config.creemPack > 100000)
    return { ready: false, message: '请设置测试商品的每包次数。' };
  return {
    ready: true,
    message: `已配置 Test Mode，商品每包 ${config.creemPack} 次，下单前将核对美元定价。`,
  };
}
function requireReady(config: Config, c: Channel) {
  const h = health(config, c);
  if (!h.ready) throw Error(h.message);
}
export function status(): SandboxStatus {
  try {
    const config = settings();
    return {
      alipay: health(config, 'alipay'),
      creem: health(config, 'creem'),
      webhooks: !!(config.alipay.notifyUrl || config.creem.webhookSecret),
    };
  } catch {
    const failed = { ready: false, message: '本地沙箱配置文件无法读取。' };
    return { alipay: failed, creem: failed, webhooks: false };
  }
}
function checkPack(config: Config, pack: number) {
  if (config.creemPack !== pack)
    throw Error(`此 Creem 测试商品绑定每包 ${config.creemPack} 次，请调整收费指令或重新配置商品。`);
}
export async function checkSandbox(c: Channel, amount: number, pack: number) {
  const config = settings();
  requireReady(config, c);
  if (c === 'alipay') {
    // Query a fresh unused reference. A signed ACQ.TRADE_NOT_EXIST confirms
    // that the application can reach and authenticate the sandbox without a purchase.
    const probe = { reference: randomUUID().replaceAll('-', ''), amount: 1, pack: 1 };
    await createAlipay(config.alipay, probe);
    const found = await queryAlipay(config.alipay, probe);
    if (found) throw Error('沙箱连接检查异常，请重试。');
  } else {
    checkPack(config, pack);
    await checkCreem(config.creem, amount);
  }
}
// Configuration changes must not redirect an old lookup to another app/product.
function binding(s: Config, c: Channel) {
  return c === 'alipay' ? s.alipay.appId + '-' + s.alipay.sellerId : s.creem.productId;
}
export async function startCheckout(
  c: Channel,
  order: SandboxOrder,
): Promise<{ url: string; checkoutId?: string; binding: string }> {
  const config = settings();
  requireReady(config, c);
  if (c === 'creem') checkPack(config, order.pack);
  const result =
    c === 'alipay' ? await createAlipay(config.alipay, order) : await createCreem(config.creem, order);
  return { ...result, binding: binding(config, c) };
}
export async function lookup(c: Channel, order: SandboxOrder, originalBinding: string) {
  const config = settings();
  requireReady(config, c);
  if (binding(config, c) !== originalBinding)
    throw Error('此订单绑定的应用或商品已更换，请恢复下单时的沙箱配置。');
  return c === 'alipay' ? queryAlipay(config.alipay, order) : queryCreem(config.creem, order);
}
export async function verifiedReference(c: Channel, raw: string, signature: string) {
  const config = settings();
  requireReady(config, c);
  return c === 'alipay' ? parseAlipay(config.alipay, raw) : parseCreem(config.creem, raw, signature);
}
