// Invites are available to both identity types. Only a newly inserted email
// account can join. No order IDs, recipient identities or balances leave D1.
import { check, fields, random, ownerHash } from './api.mjs';
import { EdgeError } from './book.mjs';
import { fail as accountFail } from './account-common.mjs';

const signupRateSQL =
  'COALESCE((SELECT referral_bps FROM commercial_rates ORDER BY revision DESC LIMIT 1),2000)';
const PAGE_SIZE = 50;

export async function invitation(db, code, invitedId, current, hosted, now) {
  const invalid = () => accountFail(400, 'invalid_referral', '邀请码无效，请核对或清空后注册。');
  if (typeof code !== 'string' || !/^[a-fA-F0-9]{16}$/.test(code)) invalid();
  const row = await db
    .prepare('SELECT owner FROM referral_codes WHERE code=?')
    .bind(code.toUpperCase())
    .first();
  if (!row) invalid();
  const inviter = row.owner;
  const invitee = await ownerHash('email-account/' + invitedId);
  if (
    inviter === invitee ||
    (current && inviter === (await ownerHash('email-account/' + current.userId))) ||
    (hosted && inviter === (await ownerHash(hosted)))
  )
    accountFail(403, 'self_invitation', '不能使用自己的邀请码注册。');
  // Run after the session INSERT in the same batch. No attribution on a
  // duplicate email, and no account/session if this insert fails.
  return db
    .prepare(
      `INSERT INTO merchant_referrals(id,inviter,invitee,bps,created) SELECT ?,?,?,${signupRateSQL},? FROM merchant_accounts WHERE id=?`,
    )
    .bind('ref_' + random(16), inviter, invitee, now, invitedId);
}

// An owner may only have one pending/paid plan order. Once paid, an order
// can only become refunded. The first conversion therefore never moves to a
// repurchase. This same projection drives reports and conditional writes.
const conversions = (scope) => `WITH conversions AS (
  SELECT r.id, r.rowid AS seq, r.inviter, r.invitee, r.bps, r.created, p.id AS plan_order,
    COALESCE(s.amount, CAST((p.amount * r.bps + 5000) / 10000 AS INTEGER), 0) AS amount,
    MAX(r.created, COALESCE(p.updated,0), COALESCE(s.settled,0), COALESCE(s.recovered,0)) AS updated,
    CASE WHEN p.id IS NULL THEN 'registered'
         WHEN s.recovered IS NOT NULL THEN 'recovered'
         WHEN p.status='refunded' THEN CASE WHEN s.settled IS NULL THEN 'reversed' ELSE 'clawback' END
         WHEN s.settled IS NOT NULL THEN 'settled'
         ELSE 'pending' END AS status
  FROM merchant_referrals r
  LEFT JOIN merchant_plan_orders p ON p.rowid=(
    SELECT min(o.rowid) FROM merchant_plan_orders o WHERE o.owner=r.invitee AND o.id NOT GLOB 'pln_30d_*' AND o.status IN ('paid','refunded')
  )
  LEFT JOIN referral_settlements s ON s.referral=r.id
  WHERE ${scope}
)`;

const buckets = ['pending', 'settled', 'reversed', 'clawback', 'recovered'];
const sums = buckets
  .map((status) => `COALESCE(SUM(CASE WHEN status='${status}' THEN amount ELSE 0 END),0) AS ${status}`)
  .join(', ');

async function report(db, owner, cursor) {
  const scoped = owner !== null;
  const { results } = await db
    .prepare(
      `${conversions(scoped ? 'r.inviter=?' : '1')}
    , summary AS (
      SELECT count(*) AS invited,count(plan_order) AS converted, ${sums}
      FROM conversions
    ), page AS (
      SELECT * FROM conversions
      WHERE (?='' OR seq < (SELECT seq FROM conversions WHERE id=?))
      ORDER BY seq DESC LIMIT ${PAGE_SIZE + 1}
    )
    SELECT summary.*, ${signupRateSQL} AS referralBps, page.bps, page.id, page.inviter, page.status, page.amount, page.created, page.updated
    FROM summary LEFT JOIN page ON 1 ORDER BY page.seq DESC`,
    )
    .bind(...(scoped ? [owner] : []), cursor, cursor)
    .all();
  const totals = Object.fromEntries(['invited', 'converted', ...buckets].map((k) => [k, results[0][k]]));
  const items = results
    .slice(0, PAGE_SIZE)
    .filter((r) => r.id)
    .map((r) => ({
      id: r.id,
      status: r.status,
      amount: r.amount,
      bps: r.bps,
      createdAt: new Date(r.created).toISOString(),
      updatedAt: new Date(r.updated).toISOString(),
      ...(scoped ? {} : { merchantId: 'm_' + r.inviter.slice(0, 16) }),
    }));
  return {
    referralBps: results[0].referralBps,
    totals,
    items,
    nextCursor: results.length > PAGE_SIZE ? items.at(-1).id : null,
  };
}

function pageCursor(url) {
  const cursor = url.searchParams.get('cursor') || '';
  check(!url.search || (url.searchParams.size === 1 && /^ref_[0-9a-f]{32}$/.test(cursor)));
  return cursor;
}

export async function merchantReferrals(db, owner, url, data) {
  const cursor = pageCursor(url);
  if (data !== undefined) {
    fields(data, []);
    await db
      .prepare(
        'INSERT INTO referral_codes(owner,code,created) VALUES(?,?,?) ON CONFLICT(owner) DO NOTHING',
      )
      .bind(owner, random(8).toUpperCase(), Date.now())
      .run();
  }
  const code =
    (await db.prepare('SELECT code FROM referral_codes WHERE owner=?').bind(owner).first())?.code ??
    null;
  return { code, ...(await report(db, owner, cursor)) };
}

export async function operatorReferrals(db, url, principal, actor, route, data) {
  if (!route) return report(db, null, pageCursor(url));
  const [, id, action] = route;
  fields(data, ['confirm', 'amount']);
  check(data.confirm === true && Number.isSafeInteger(data.amount) && data.amount > 0);
  // The plan state, original amount and independent operator check are
  // evaluated by the same SQL statement that records a simulated transfer.
  const auth = conversions('r.id=? AND r.inviter<>? AND r.invitee<>?');
  const settle = action === 'settle';
  const statement = settle
    ? `INSERT INTO referral_settlements(referral,plan_order,amount,settled,operator)
       SELECT id,plan_order,amount,?,? FROM conversions WHERE status='pending' AND amount=? ON CONFLICT DO NOTHING`
    : `UPDATE referral_settlements SET recovered=?,recovered_by=? WHERE recovered IS NULL AND
       referral IN (SELECT id FROM conversions WHERE status='clawback' AND amount=?)`;
  const { meta } = await db
    .prepare(auth + ' ' + statement)
    .bind(id, actor || '', actor || '', Date.now(), principal, data.amount)
    .run();
  if (!meta.changes)
    throw new EdgeError(
      409,
      'referral_changed',
      '返佣状态已更新或当前账号不能处理此记录，请用独立运营身份刷新核对。',
    );
  return report(db, null, '');
}
