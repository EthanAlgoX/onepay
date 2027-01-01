// Read-only test-store verification. This module has no checkout or live API transport.
import { EdgeError, containsCredential } from './book.mjs';

function fail(status, code, message) {
  throw new EdgeError(status, code, message);
}
const invalid = () => fail(400, 'invalid_store', '请核对绑定参数，仅支持 Creem 测试密钥和测试商品。');
const conflict = () => fail(409, 'store_conflict', '申请状态已变化或店铺已被占用。请刷新后重试。');
const unavailable = () =>
  fail(502, 'store_unavailable', '无法读取 Creem 测试商品或店铺，请核对测试密钥、读取权限与商品编号。');
const forbidden = () => fail(403, 'store_forbidden', '无权执行此操作。');
function exact(data, keys) {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(data, k))
  )
    invalid();
}
function requestId(id) {
  if (typeof id !== 'string' || !/^msr_[a-f0-9]{32}$/.test(id)) invalid();
}
async function digest(kind, source, id) {
  const bytes = new TextEncoder().encode(JSON.stringify(['onepay-store-v1', kind, source, id]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

export function storeView(row) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    source: row.source,
    storeLabel: row.store_label,
    productLabel: row.product_label,
    amount: row.amount,
    status: row.status,
    created: row.created,
    updated: row.updated,
  };
}
export async function getStore(db, projectId) {
  return storeView(
    await db.prepare('SELECT * FROM merchant_stores WHERE project_id=?').bind(projectId).first(),
  );
}

async function readTest(fetchImpl, path, apiKey) {
  try {
    const response = await fetchImpl('https://test-api.creem.io/v1/' + path, {
      method: 'GET',
      headers: { 'x-api-key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
      credentials: 'omit',
      // Workers implements manual redirects. Reject every non-2xx below.
      redirect: 'manual',
      cache: 'no-store',
    });
    if (!response.ok || response.redirected) throw Error();
    return await response.json();
  } catch {
    // Neither provider errors nor diagnostic payloads are safe for the browser.
    unavailable();
  }
}
async function verify(data, amount, fetchImpl) {
  const { productId, apiKey } = data;
  if (
    typeof apiKey !== 'string' ||
    !/^creem_test_[A-Za-z0-9_-]{1,500}$/.test(apiKey) ||
    typeof productId !== 'string' ||
    !/^prod_[A-Za-z0-9_-]{1,120}$/.test(productId) ||
    containsCredential(productId) ||
    productId.includes(apiKey)
  )
    invalid();
  const product = await readTest(fetchImpl, 'products/' + productId, apiKey);
  if (
    product?.object !== 'product' ||
    product.id !== productId ||
    !['test', 'sandbox'].includes(product.mode) ||
    product.status !== 'active' ||
    product.billing_type !== 'onetime' ||
    product.currency !== 'USD' ||
    product.price !== amount ||
    ![false, undefined].includes(product.pay_what_you_want) ||
    (product.usage_prices !== undefined &&
      (!Array.isArray(product.usage_prices) || product.usage_prices.length))
  ) {
    fail(400, 'product_mismatch', '请使用启用中的一次性固定美元测试商品，售价须与项目一致。');
  }
  // Store identity is stable across key rotations. Never persist a key fingerprint,
  // product description, merchant-provided metadata or sales statistics.
  const storeId = (await readTest(fetchImpl, 'stats/summary', apiKey))?.store_id;
  if (
    typeof storeId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,160}$/.test(storeId) ||
    containsCredential(storeId) ||
    storeId.includes(apiKey) ||
    (product.store_id !== undefined && product.store_id !== storeId)
  )
    unavailable();
  return storeId;
}
function suffix(id) {
  return '••••' + id.slice(Math.max(id.length - 6, Math.ceil(id.length / 2)));
}

export async function bindStore(db, project, ownerHash, data, fetchImpl = fetch) {
  const source = data?.source;
  if (!['demo', 'creem'].includes(source)) invalid();
  exact(data, source === 'demo' ? ['source'] : ['source', 'apiKey', 'productId']);
  if (!project.enabled) fail(403, 'project_paused', '请先恢复项目再提交申请。');
  const amount = project.offer.usd;
  if (!Number.isSafeInteger(amount) || amount <= 0) invalid();
  const current = await db
    .prepare(
      "SELECT owner,enabled,json_extract(state,'$.operatorBlocked') AS blocked FROM projects WHERE id=?",
    )
    .bind(project.id)
    .first();
  if (!ownerHash || current?.owner !== ownerHash) forbidden();
  if (!current.enabled || current.blocked) fail(403, 'project_paused', '请先恢复项目再提交申请。');
  const prior = await getStore(db, project.id);
  if (prior && prior.status !== 'rejected') conflict();
  const demo = source === 'demo';
  const store = demo ? ownerHash : await verify(data, amount, fetchImpl);
  const product = demo ? project.id : data.productId;
  const storeHash = await digest('store', source, store);
  const productHash = await digest('product', source, product);
  const storeLabel = demo ? '模拟店铺 ' + suffix(storeHash) : 'Creem ' + suffix(store);
  const productLabel = demo ? '模拟商品 ' + suffix(productHash) : 'prod_' + suffix(product.slice(5));
  const id = 'msr_' + crypto.randomUUID().replaceAll('-', '');
  const now = Date.now();
  // The network call may interleave with a pause, rejection, competing claim
  // or replacement. Test those predicates in the same D1 write as admission.
  const row = await db
    .prepare(
      `
    INSERT INTO merchant_stores
      (project_id,id,owner,source,store_hash,product_hash,store_label,product_label,amount,status,created,updated)
    SELECT p.id,?,p.owner,?,?,?,?,?,?,'pending',?,?
    FROM projects AS p
    WHERE p.id=? AND p.owner=? AND p.enabled=1 AND COALESCE(json_extract(p.state,'$.operatorBlocked'),0)=0
      AND json_extract(p.offer,'$.usd')=?
      AND NOT EXISTS(SELECT 1 FROM merchant_stores
                     WHERE store_hash=? AND owner<>p.owner AND status<>'rejected')
      AND COALESCE((SELECT id FROM merchant_stores WHERE project_id=p.id),'')=?
    ON CONFLICT(project_id) DO UPDATE SET
      id=excluded.id,source=excluded.source,store_hash=excluded.store_hash,product_hash=excluded.product_hash,
      store_label=excluded.store_label,product_label=excluded.product_label,amount=excluded.amount,
      status=excluded.status,created=excluded.created,updated=excluded.updated
    WHERE merchant_stores.status='rejected' AND merchant_stores.owner=excluded.owner
    RETURNING *`,
    )
    .bind(
      id,
      source,
      storeHash,
      productHash,
      storeLabel,
      productLabel,
      amount,
      now,
      now,
      project.id,
      ownerHash,
      amount,
      storeHash,
      prior?.id ?? '',
    )
    .first();
  if (!row) conflict();
  return storeView(row);
}

export async function removeStore(db, project, ownerHash, data) {
  exact(data, ['id']);
  requestId(data.id);
  const result = await db
    .prepare('DELETE FROM merchant_stores WHERE project_id=? AND owner=? AND id=?')
    .bind(project.id, ownerHash, data.id)
    .run();
  if (!result.meta.changes) conflict();
  return null;
}

export async function reviewStore(db, project, operatorHash, data) {
  exact(data, ['id', 'action']);
  requestId(data.id);
  const next = { approve: 'approved', reject: 'rejected', suspend: 'suspended' };
  if (typeof data.action !== 'string' || !Object.hasOwn(next, data.action)) invalid();
  const current = await db.prepare('SELECT owner FROM projects WHERE id=?').bind(project.id).first();
  if (!operatorHash || !current || current.owner === operatorHash) forbidden();
  const expected = data.action === 'suspend' ? 'approved' : 'pending';
  const row = await db
    .prepare(
      `
    UPDATE merchant_stores SET status=?,updated=?
    WHERE project_id=? AND id=? AND status=? AND owner<>?
      AND EXISTS(SELECT 1 FROM projects AS p WHERE p.id=merchant_stores.project_id
        AND p.owner=merchant_stores.owner
        AND (?<>'approve' OR (p.enabled=1 AND COALESCE(json_extract(p.state,'$.operatorBlocked'),0)=0
      AND json_extract(p.offer,'$.usd')=merchant_stores.amount)))
    RETURNING *`,
    )
    .bind(next[data.action], Date.now(), project.id, data.id, expected, operatorHash, data.action)
    .first();
  if (!row) conflict();
  return storeView(row);
}
