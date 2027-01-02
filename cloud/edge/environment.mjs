import { EdgeError } from './book.mjs';

// This Worker has no production adapter. Refuse a misconfigured deployment
// before identity, D1, request bodies, provider lookups or payment links.
const gatewayBindings = [
  'ONEPAY_CREEM_API_KEY',
  'ONEPAY_CREEM_WEBHOOK_SECRET',
  'ONEPAY_MERCHANTS_FILE',
  'ONEPAY_FEE_TEST_API_KEY',
  'CREEM_API_KEY',
  'CREEM_LIVE_API_KEY',
  'CREEM_TEST_API_KEY',
  'ALIPAY_PRIVATE_KEY',
  'ALIPAY_SANDBOX_PRIVATE_KEY',
  'STRIPE_SECRET_KEY',
  'WECHAT_PAY_PRIVATE_KEY',
];

export function environmentGuard(request, bindings) {
  const environment = request.headers.get('X-OnePay-Environment');
  const unsafe =
    bindings &&
    ((bindings.ONEPAY_PAYMENT_ENV ?? 'test') !== 'test' ||
      (bindings.ONEPAY_PLAN_MODE ?? 'mock') !== 'mock' ||
      (bindings.ONEPAY_ENABLE_LIVE ?? '0') !== '0' ||
      (bindings.ONEPAY_DIRECT_ENABLE_LIVE ?? '0') !== '0' ||
      gatewayBindings.some((name) => Boolean(bindings[name])));
  if (!unsafe && (environment === null || environment === 'test')) return null;
  return Response.json(
    {
      error: unsafe
        ? { code: 'environment_locked', message: '测试站支付环境配置冲突，服务已停止处理请求。' }
        : { code: 'environment_mismatch', message: '此站点仅支持 test 环境。' },
    },
    {
      status: unsafe ? 503 : 409,
      headers: {
        'Cache-Control': 'private, no-store',
        'X-OnePay-Environment': 'test',
        'X-Request-Id': crypto.randomUUID(),
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex,nofollow',
        'Referrer-Policy': 'no-referrer',
      },
    },
  );
}

// One read, including uninitialized projects. This is an operational summary,
// never a provider authorization, live readiness decision, or payment switch.
export async function paymentOverview(db, owner, id) {
  const row = await db
    .prepare(
      `SELECT enabled,
    json_extract(state,'$.operatorBlocked') AS blocked,
    json_extract(state,'$.enrollment.status') AS application,
    json_extract(state,'$.webhooks.active') AS hooks,
    json_extract(state,'$.settlement.automatic') AS automatic,
    json_extract(state,'$.apiWallet.enabled') AS prepaid,
    EXISTS(SELECT 1 FROM json_each(projects.state,'$.orders') o
      WHERE (json_extract(o.value,'$.status') IN ('paid','refunded') AND json_extract(o.value,'$.saleBatch') IS NULL)
         OR (json_extract(o.value,'$.status')='refunded' AND json_extract(o.value,'$.refundBatch') IS NULL)) AS unposted
    FROM projects WHERE owner=? AND id=? AND (state='{}' OR json_extract(state,'$.projectId')=id)`,
    )
    .bind(owner, id)
    .first();
  if (!row) throw new EdgeError(404, 'not_found', '项目或资源不存在。');
  return {
    environment: 'test',
    livePayments: false,
    checkout: 'mock',
    keyPrefix: 'op_test_',
    enabled: Boolean(row.enabled && !row.blocked),
    enrollment: row.application ?? 'none',
    webhooks: !!row.hooks,
    automatic: !!row.automatic,
    unposted: !!row.unposted,
    prepaid: !!row.prepaid,
  };
}
