// Local simulation only. The ledger owns the durable orders and credit balances.
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  verify,
} from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { AlipaySdk } from 'alipay-sdk';
import { Creem } from 'creem';
import { HTTPClient } from 'creem/lib/http.js';
import { constructWebhookEvent } from 'creem/webhooks';
import type { Channel, GatewayOrder } from './types';

function checkOrder(o: GatewayOrder) {
  if (
    !o.id ||
    !o.user ||
    !Number.isSafeInteger(o.amount) ||
    o.amount <= 0 ||
    !Number.isSafeInteger(o.pack) ||
    o.pack <= 0
  )
    throw new Error('模拟订单信息不完整');
}

const digest = (...values: string[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');
const productId = (o: GatewayOrder) => `prod_report_${o.pack}_${o.amount}`;
const checkoutId = (o: GatewayOrder) => 'ch_' + digest(o.user, o.id);
const secret = randomBytes(32).toString('hex');

async function openCreem(o: GatewayOrder) {
  const product = productId(o);
  // The injected transport only examines the SDK's Request. No fetch or redirect.
  const httpClient = new HTTPClient({
    fetcher: async (input) => {
      if (
        !(input instanceof Request) ||
        input.method !== 'POST' ||
        input.url !== 'https://test-api.creem.io/v1/checkouts'
      )
        throw new Error('Creem 模拟请求地址异常');
      const body = await input.json();
      if (body.product_id !== product || body.request_id !== o.id || body.units !== 1) {
        throw new Error('Creem 下单参数不匹配');
      }
      return Response.json({
        id: checkoutId(o),
        object: 'checkout',
        mode: 'test',
        status: 'pending',
        request_id: body.request_id,
        product: body.product_id,
        units: body.units,
        checkout_url: `https://checkout.invalid/${checkoutId(o)}`,
      });
    },
  });
  const sdk = new Creem({ apiKey: 'local-test-only', server: 'test', httpClient });
  const checkout = await sdk.checkouts.create({ productId: product, requestId: o.id, units: 1 });
  if (checkout.id !== checkoutId(o) || checkout.mode !== 'test' || !checkout.checkoutUrl) {
    throw new Error('未取得有效的 Creem 模拟收银台');
  }
}

// The event ID is per delivery. The same paid order always keeps its business ID.
export function localCreemNotification(o: GatewayOrder) {
  const product = productId(o);
  const raw = JSON.stringify({
    id: 'evt_' + randomUUID(),
    eventType: 'checkout.completed',
    object: {
      id: checkoutId(o),
      mode: 'test',
      status: 'completed',
      request_id: o.id,
      units: 1,
      product: { id: product, billing_type: 'onetime' },
      order: {
        id: o.id,
        mode: 'test',
        product,
        type: 'onetime',
        status: 'paid',
        amount: o.amount,
        amount_paid: o.amount,
        currency: 'USD',
      },
    },
  });
  return { raw, signature: createHmac('sha256', secret).update(raw).digest('hex') };
}

type Notification = ReturnType<typeof localCreemNotification>;
type Checkout = {
  id: string;
  mode: string;
  status: string;
  request_id: string;
  units: number;
  product: { id: string; billing_type: string };
  order: {
    id: string;
    mode: string;
    product: string;
    type: string;
    status: string;
    amount: number;
    amount_paid: number;
    currency: string;
  };
};

export async function verifyCreemNotification(o: GatewayOrder, { raw, signature }: Notification) {
  const event = await constructWebhookEvent<Checkout>(raw, { 'creem-signature': signature }, secret);
  const c = event.data;
  const order = c?.order;
  // This fixture only sells one unit, with no tax, discounts or conversion.
  if (
    !event.id ||
    event.type !== 'checkout.completed' ||
    c?.mode !== 'test' ||
    c.id !== checkoutId(o) ||
    c.request_id !== o.id ||
    c.status !== 'completed' ||
    c.units !== 1 ||
    c.product?.id !== productId(o) ||
    c.product.billing_type !== 'onetime' ||
    order?.id !== o.id ||
    order.mode !== 'test' ||
    order.product !== productId(o) ||
    order.type !== 'onetime' ||
    order.status !== 'paid' ||
    order.currency !== 'USD' ||
    order.amount !== o.amount ||
    order.amount_paid !== o.amount
  )
    throw new Error('Creem 付款与订单不匹配');
}

const appId = '2027000000000001';
const prefix = 'alipay.aipay.nowpaydirect.';
function keyPair() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}
let keys: { merchant: ReturnType<typeof keyPair>; gateway: ReturnType<typeof keyPair> } | undefined;

type Fields = Record<string, unknown>;
type Call = (action: string, fields: Fields) => Promise<Fields>;
type Simulation = {
  fault?: 'timeout' | 'unknown' | 'bad-request' | 'bad-response';
  observed?: (action: string, fields: Fields) => void;
};

// Bind for one operation only. Verify the actual URL and form fields emitted by
// the SDK before the local provider can act on an order.
async function withAlipay(
  respond: (action: string, fields: Fields) => Fields,
  run: (call: Call) => Promise<void>,
  simulation: Simulation = {},
) {
  const { merchant, gateway } = (keys ??= { merchant: keyPair(), gateway: keyPair() });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, 'http://127.0.0.1');
      if (req.method !== 'POST' || url.pathname !== '/gateway.do') throw new Error();
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 16384) throw new Error();
      }
      const params = url.searchParams;
      for (const [name, value] of new URLSearchParams(body)) params.append(name, value);
      const signature = params.get('sign');
      params.delete('sign');
      if (simulation.fault === 'bad-request') params.set('biz_content', '{}');
      params.sort();
      const plain = Array.from(params, ([k, v]) => k + '=' + v).join('&');
      const method = params.get('method');
      if (
        !signature ||
        !method?.startsWith(prefix) ||
        params.get('app_id') !== appId ||
        params.get('sign_type') !== 'RSA2' ||
        !verify('RSA-SHA256', Buffer.from(plain), merchant.publicKey, Buffer.from(signature, 'base64'))
      ) {
        res.writeHead(403).end();
        return;
      }
      const action = method.slice(prefix.length);
      const fields = JSON.parse(params.get('biz_content')!);
      simulation.observed?.(action, fields);
      const payload = { code: '10000', msg: 'Success', ...respond(action, fields) };
      // Lose the acknowledgement *after* the simulated provider records the debit.
      if (simulation.fault === 'timeout' && action === 'quota.verify') return;
      const signed = sign('RSA-SHA256', Buffer.from(JSON.stringify(payload)), gateway.privateKey);
      if (simulation.fault === 'bad-response') payload.msg = 'tampered';
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          [method.replaceAll('.', '_') + '_response']: payload,
          sign: signed.toString('base64'),
        }),
      );
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('模拟网关启动失败');
    const sdk = new AlipaySdk({
      appId,
      privateKey: merchant.privateKey,
      alipayPublicKey: gateway.publicKey,
      signType: 'RSA2',
      keyType: 'PKCS8',
      camelcase: false,
      timeout: simulation.fault === 'timeout' ? 400 : 3000,
      gateway: `http://127.0.0.1:${address.port}/gateway.do`,
    });
    await run((action, bizContent) => sdk.exec(prefix + action, { bizContent }, { validateSign: true }));
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

const alipayProduct = 'np_d_local_report';
const buyer = (o: GatewayOrder) => ({
  out_product_id: alipayProduct,
  external_buyer_id: digest(o.user),
});

async function openAlipay(o: GatewayOrder) {
  const sku = `sku_${o.amount}_${o.pack}`;
  const price = (o.amount / 100).toFixed(2);
  await withAlipay(
    (action, fields) => {
      if (fields.out_product_id !== alipayProduct) throw new Error();
      if (action === 'charge.query')
        return {
          capability_status: 'ENABLED',
          billing_mode: 'QUANTITY',
          quota_unit: 'COUNT',
          charging_options: [
            { sku_id: sku, price, quota_amount: o.pack, display_name: `${o.pack} 次包` },
          ],
        };
      if (
        action !== 'purchase.create' ||
        fields.external_buyer_id !== buyer(o).external_buyer_id ||
        fields.sku_id !== sku ||
        fields.out_request_no !== o.id ||
        'price' in fields
      )
        throw new Error();
      return {
        purchase_url: 'https://mobile.invalid/' + sku,
        purchase_qr_code: 'https://qr.invalid/' + sku,
      };
    },
    async (call) => {
      const item = await call('charge.query', { out_product_id: alipayProduct });
      if (
        item.code !== '10000' ||
        item.capability_status !== 'ENABLED' ||
        item.billing_mode !== 'QUANTITY' ||
        item.quota_unit !== 'COUNT' ||
        !Array.isArray(item.charging_options) ||
        !item.charging_options.some(
          (s) => s.sku_id === sku && s.price === price && s.quota_amount === o.pack,
        )
      ) {
        throw new Error('即刻收商品或档位不匹配');
      }
      const entry = await call('purchase.create', { ...buyer(o), out_request_no: o.id, sku_id: sku });
      if (entry.code !== '10000' || !entry.purchase_url || !entry.purchase_qr_code)
        throw new Error('获取模拟购买入口失败');
    },
  );
}

export async function openCheckout(channel: Channel, o: GatewayOrder): Promise<void> {
  checkOrder(o);
  if (channel === 'creem') return openCreem(o);
  if (channel === 'alipay') return openAlipay(o);
  throw new Error('不支持的付款渠道');
}

export async function confirmPayment(channel: Channel, o: GatewayOrder): Promise<void> {
  checkOrder(o);
  if (channel === 'creem') return verifyCreemNotification(o, localCreemNotification(o));
  if (channel !== 'alipay') throw new Error('不支持的付款渠道');
  // One isolated fixture per pack. Real quota.query returns account-wide
  // balances for the product, not a payment receipt or a new local grant.
  await withAlipay(
    (action, fields) => {
      if (
        action !== 'quota.query' ||
        fields.out_product_id !== alipayProduct ||
        fields.external_buyer_id !== buyer(o).external_buyer_id
      )
        throw new Error();
      return { quota_unit: 'COUNT', total: o.pack, used: 0, remaining: o.pack };
    },
    async (call) => {
      const quota = await call('quota.query', buyer(o));
      if (quota.code !== '10000' || quota.quota_unit !== 'COUNT' || quota.remaining !== o.pack) {
        throw new Error('即刻收次数尚未确认');
      }
    },
  );
}

export async function consumeAlipay(
  o: GatewayOrder,
  taskId: string,
  remainingBefore: number,
  simulation: Simulation = {},
): Promise<void> {
  checkOrder(o);
  if (
    !taskId ||
    !Number.isSafeInteger(remainingBefore) ||
    remainingBefore < 1 ||
    remainingBefore > o.pack
  ) {
    throw new Error('任务或剩余次数无效');
  }
  const identity = { ...buyer(o), out_request_no: 'use_' + digest(o.user, o.id, taskId) };
  let debit: Fields | undefined;
  await withAlipay(
    (action, fields) => {
      if (
        fields.out_request_no !== identity.out_request_no ||
        fields.out_product_id !== identity.out_product_id ||
        fields.external_buyer_id !== identity.external_buyer_id
      )
        throw new Error();
      if (action === 'quota.verify' && fields.amount === 1 && fields.consume_reason) {
        debit ??= {
          consume_status: 'SUCCEEDED',
          quota_unit: 'COUNT',
          consumed: 1,
          remaining: remainingBefore - 1,
        };
        if (simulation.fault === 'unknown') return { consume_status: 'PROCESSING' };
        return debit;
      }
      if (action !== 'quota.refresh') throw new Error();
      if (!debit || simulation.fault === 'unknown')
        return { code: '40004', sub_code: 'CONSUME_REQUEST_NOT_FOUND' };
      return debit;
    },
    async (call) => {
      let result: Fields | undefined;
      try {
        result = await call('quota.verify', { ...identity, amount: 1, consume_reason: '生成报告' });
      } catch (error) {
        // The SDK wraps transport failures with a cause. Refuse invalid signatures.
        if (!(error instanceof Error && error.cause)) throw error;
      }
      if (!result || result.consume_status === 'PROCESSING' || result.sub_code === 'SYSTEM_ERROR') {
        result = await call('quota.refresh', identity);
      }
      if (
        result.code !== '10000' ||
        result.consume_status !== 'SUCCEEDED' ||
        result.quota_unit !== 'COUNT' ||
        result.consumed !== 1 ||
        result.remaining !== remainingBefore - 1
      ) {
        throw new Error('即刻收扣次尚未确认');
      }
    },
    simulation,
  );
}
