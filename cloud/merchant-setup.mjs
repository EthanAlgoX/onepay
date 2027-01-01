// Merchant onboarding only touches the Creem test product endpoint. The portal
// authenticates owners/operators. Only bindings() crosses into the direct service.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { fail, fields } from './ledger.mjs';

const keyOK = (s) => typeof s === 'string' && /^creem_test_[A-Za-z0-9_-]{1,500}$/.test(s);
const productOK = (s) => typeof s === 'string' && /^prod_[A-Za-z0-9_-]{1,120}$/.test(s);
const directKey = () => 'op_direct_' + randomBytes(32).toString('hex');
const configError = () => fail(503, 'merchant_config', '请运营者检查商户密钥保管配置和已有绑定。');
const conflict = () => fail(409, 'merchant_conflict', '已有申请或商户配置冲突，请核对后重试。');
const publicFields = 'id,project,product,status,created';
function view(row) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project,
    productId: row.product,
    status: row.status,
    createdAt: new Date(row.created).toISOString(),
  };
}

async function verifyProduct(fetchImpl, apiKey, productId, amount) {
  let p;
  try {
    const response = await fetchImpl('https://test-api.creem.io/v1/products/' + productId, {
      method: 'GET',
      headers: { 'x-api-key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    });
    if (!response.ok || response.redirected) throw Error();
    p = await response.json();
  } catch {
    // Upstream errors can include echoed request credentials and private store data.
    fail(502, 'product_check_failed', '无法核对 Creem 测试商品，请检查权限、商品编号和网络。');
  }
  if (
    p?.object !== 'product' ||
    p.id !== productId ||
    !['test', 'sandbox'].includes(p.mode) ||
    p.status !== 'active' ||
    p.billing_type !== 'onetime' ||
    p.pay_what_you_want ||
    p.currency !== 'USD' ||
    p.price !== amount
  )
    fail(400, 'product_mismatch', '请使用已启用的固定美元价格一次性测试商品，金额须与项目一致。');
}

export function createMerchantSetup(
  ledger,
  {
    vaultKey,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    staticMerchants = [],
    billing,
    feeTest,
  } = {},
) {
  const { db } = ledger;
  const enabled = vaultKey !== undefined && vaultKey !== null && vaultKey !== '';
  if (enabled && (typeof vaultKey !== 'string' || !/^[a-f0-9]{64}$/.test(vaultKey))) configError();
  const vault = enabled ? Buffer.from(vaultKey, 'hex') : null;
  const indexKey = enabled
    ? hkdfSync('sha256', vault, '', 'OnePay merchant equality index v1', 32)
    : null;
  const fingerprint = (secret) => createHmac('sha256', indexKey).update(secret).digest('hex');
  const staticProjects = new Set(staticMerchants.map((m) => m?.projectId));
  const reserved = new Set(
    [...staticMerchants, billing, feeTest]
      .flatMap((m) => [m?.apiKey, m?.webhookSecret, m?.key])
      .filter(Boolean),
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS merchant_requests (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id),
      product TEXT NOT NULL, amount INTEGER NOT NULL, created INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
      fingerprint TEXT UNIQUE, sealed BLOB,
      CHECK ((status='rejected' AND fingerprint IS NULL AND sealed IS NULL)
        OR (status!='rejected' AND fingerprint IS NOT NULL AND sealed IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS merchant_open_project ON merchant_requests(project)
      WHERE status!='rejected';
    CREATE INDEX IF NOT EXISTS merchant_project ON merchant_requests(project);
  `);
  const requireVault = () => {
    if (!enabled) fail(403, 'merchant_disabled', '当前实例未启用商户自助申请。');
  };
  const aad = (r) =>
    Buffer.from(JSON.stringify(['onepay-merchant/v1', r.project, r.id, r.product, r.amount, r.status]));
  function seal(row, credentials) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', vault, nonce);
    cipher.setAAD(aad(row));
    const body = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]);
  }
  function unseal(row) {
    if (!enabled || staticProjects.has(row.project)) configError();
    let credentials;
    try {
      const packet = Buffer.from(row.sealed);
      const decipher = createDecipheriv('aes-256-gcm', vault, packet.subarray(0, 12), {
        authTagLength: 16,
      });
      decipher.setAAD(aad(row));
      decipher.setAuthTag(packet.subarray(12, 28));
      credentials = JSON.parse(
        Buffer.concat([decipher.update(packet.subarray(28)), decipher.final()]).toString('utf8'),
      );
    } catch {
      configError();
    }
    const { apiKey, key } = credentials;
    if (
      !keyOK(apiKey) ||
      fingerprint(apiKey) !== row.fingerprint ||
      reserved.has(apiKey) ||
      reserved.has(key) ||
      (row.status === 'approved' && !/^op_direct_[0-9a-f]{64}$/.test(key))
    )
      configError();
    return credentials;
  }
  // Never silently ignore an existing binding after a lost vault key or a
  // conflicting change to the operator's static merchant file.
  for (const row of db.prepare("SELECT * FROM merchant_requests WHERE status!='rejected'").iterate())
    unseal(row);

  const describe = (id) =>
    view(
      db
        .prepare(
          'SELECT ' +
            publicFields +
            ' FROM merchant_requests WHERE project=? ORDER BY rowid DESC LIMIT 1',
        )
        .get(id),
    );
  const list = () =>
    db
      .prepare('SELECT ' + publicFields + ' FROM merchant_requests ORDER BY rowid DESC')
      .all()
      .map(view);
  function active(id) {
    const p = ledger.project(id);
    if (!p.enabled) fail(403, 'project_paused', '项目已暂停。');
    if (!p.channels.includes('creem') || staticProjects.has(id)) conflict();
    return p;
  }
  function available(projectId, apiKey) {
    const p = active(projectId);
    if (
      reserved.has(apiKey) ||
      db
        .prepare(
          "SELECT 1 FROM merchant_requests WHERE status!='rejected' AND (project=? OR fingerprint=?)",
        )
        .get(projectId, fingerprint(apiKey))
    )
      conflict();
    return p;
  }
  async function submit(projectId, input, ensureSession = () => {}) {
    requireVault();
    fields(input, ['apiKey', 'productId']);
    const { apiKey, productId } = input;
    if (!keyOK(apiKey) || !productOK(productId))
      fail(400, 'invalid_merchant', '请填写 Creem 测试密钥和商品编号。');
    const amount = available(projectId, apiKey).offer.usd;
    await verifyProduct(fetchImpl, apiKey, productId, amount);
    // No transaction spans the network request. Recheck after acquiring the lock.
    return ledger.transact(() => {
      ensureSession();
      if (available(projectId, apiKey).offer.usd !== amount) conflict();
      const row = {
        id: 'msr_' + randomBytes(16).toString('hex'),
        project: projectId,
        product: productId,
        amount,
        status: 'pending',
        created: now(),
      };
      db.prepare(
        "INSERT INTO merchant_requests(id,project,product,amount,created,status,fingerprint,sealed) VALUES(?,?,?,?,?,'pending',?,?)",
      ).run(
        row.id,
        projectId,
        productId,
        amount,
        row.created,
        fingerprint(apiKey),
        seal(row, { apiKey }),
      );
      return view(row);
    });
  }

  // The caller wraps review/rotate and reloading the direct service together.
  function review(projectId, requestId, decision) {
    requireVault();
    if (
      typeof requestId !== 'string' ||
      !/^msr_[a-f0-9]{32}$/.test(requestId) ||
      !['approve', 'reject'].includes(decision)
    )
      fail(400, 'invalid_review', '请选择通过或拒绝。');
    const row = db
      .prepare("SELECT * FROM merchant_requests WHERE project=? AND id=? AND status='pending'")
      .get(projectId, requestId);
    if (!row) conflict();
    let packet = null;
    if (decision === 'approve') {
      if (active(projectId).offer.usd !== row.amount) conflict();
      const { apiKey } = unseal(row);
      row.status = 'approved';
      packet = seal(row, { apiKey, key: directKey() });
    } else row.status = 'rejected';
    const result = db
      .prepare(
        "UPDATE merchant_requests SET status=?,sealed=?,fingerprint=? WHERE id=? AND status='pending'",
      )
      .run(row.status, packet, packet ? row.fingerprint : null, row.id);
    if (!result.changes) conflict();
    return view(row);
  }
  function rotate(projectId) {
    requireVault();
    active(projectId);
    const row = db
      .prepare("SELECT * FROM merchant_requests WHERE project=? AND status='approved'")
      .get(projectId);
    if (!row) conflict();
    const key = directKey();
    const packet = seal(row, { apiKey: unseal(row).apiKey, key });
    const result = db
      .prepare('UPDATE merchant_requests SET sealed=? WHERE id=? AND sealed=?')
      .run(packet, row.id, row.sealed);
    if (!result.changes) conflict();
    return { key };
  }
  function bindings() {
    return db
      .prepare("SELECT * FROM merchant_requests WHERE status='approved'")
      .all()
      .map((r) => {
        if (ledger.project(r.project).offer.usd !== r.amount) configError();
        return { projectId: r.project, mode: 'test', productId: r.product, ...unseal(r) };
      });
  }
  return { enabled, describe, list, submit, review, rotate, bindings };
}
