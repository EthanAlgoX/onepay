import { fields, check } from './api.mjs';
import { EdgeError } from './book.mjs';
import { FREE_LIMIT, TERM_MS, PLAN_PRICE, TERM_PRICE } from './tiers.mjs';

const day = 86400000;
const week = 7 * day;
const pageSize = 12;
const reasons = ['pending', 'due', 'lapsed', 'capacity', 'active', 'first'];
const near = Math.ceil(FREE_LIMIT * 0.8);

// The same projection checks each write and computes the operating report.
// Each merchant appears once. Read the clock for 30-day entitlements even
// before plan checkout has reclaimed the expired order's active slot.
const funnelSQL = `WITH
  clock AS (SELECT ? AS now),
  activity AS (
    SELECT owner, count(*) AS projects, min(rowid) AS firstProject,
      max(EXISTS(SELECT 1 FROM json_each(p.state,'$.orders') o
        WHERE json_extract(o.value,'$.status') IN ('paid','refunded'))) AS sold
    FROM projects p WHERE p.state='{}' OR json_extract(p.state,'$.projectId')=p.id GROUP BY owner
  ), plans AS (
    SELECT owner, max(rowid) AS latest,
      max(status IN ('paid','expired','refunded')) AS opened,
      min(CASE WHEN id NOT GLOB 'pln_30d_*' AND status IN ('paid','refunded') THEN rowid END) AS permanent,
      max(CASE WHEN id GLOB 'pln_30d_*' AND status IN ('paid','expired') THEN updated+${TERM_MS} END) AS expires,
      max(status='paid' AND id NOT GLOB 'pln_30d_*') AS lifetime
    FROM merchant_plan_orders GROUP BY owner
  ), owners AS (
    SELECT owner FROM activity UNION SELECT owner FROM plans
  ), base AS (
    SELECT owners.owner, COALESCE(a.projects,0) AS projects, COALESCE(a.sold,0) AS sold,
      COALESCE(p.opened,0) AS opened, COALESCE(p.lifetime,0) AS lifetime,
      r.bps, p.permanent, p.expires, o.id AS planId, o.amount AS price, clock.now,
      COALESCE(o.id,first_project.id) AS anchor,
      CASE
        WHEN o.status='pending' THEN 'pending'
        WHEN p.lifetime=1 THEN NULL
        WHEN p.expires>now+${week} THEN NULL
        WHEN p.expires>now THEN 'due'
        WHEN p.expires>now-${30 * day} THEN 'lapsed'
        WHEN a.projects>=${near} THEN 'capacity'
        WHEN a.sold=1 THEN 'active'
        WHEN a.projects>0 THEN 'first' END AS reason
    FROM owners CROSS JOIN clock
    LEFT JOIN activity a ON a.owner=owners.owner
    LEFT JOIN projects first_project ON first_project.rowid=a.firstProject
    LEFT JOIN plans p ON p.owner=owners.owner
    LEFT JOIN merchant_plan_orders o ON o.rowid=p.latest
    LEFT JOIN merchant_referrals r ON r.invitee=owners.owner
  ), offers AS (
    SELECT reason || '_' || substr(anchor,-24) AS task, reason, owner, projects,
      CASE WHEN reason IN ('due','lapsed') THEN expires END AS deadline,
      CASE WHEN reason='pending' THEN price
           WHEN reason IN ('due','lapsed') THEN ${TERM_PRICE}
           WHEN reason IN ('active','capacity') THEN ${PLAN_PRICE} ELSE 0 END AS gross,
      CASE WHEN permanent IS NULL AND (reason IN ('active','capacity')
            OR (reason='pending' AND planId NOT GLOB 'pln_30d_*')) THEN COALESCE(bps,0)
           ELSE 0 END AS rate
    FROM base WHERE reason IS NOT NULL
  ), queue AS (
    SELECT o.*, CAST((gross*rate+5000)/10000 AS INTEGER) AS reward,
      COALESCE(g.reviewed,0) AS reviewed, COALESCE(g.revision,0) AS revision,
      g.updated AS lastReview
    FROM offers o LEFT JOIN growth_reviews g ON g.task=o.task
  )`;

const reportSQL =
  funnelSQL +
  `,
  funnel AS (
    SELECT COUNT(CASE WHEN projects>0 THEN 1 END) AS merchants,
      COUNT(CASE WHEN sold=1 THEN 1 END) AS activated,
      COUNT(CASE WHEN sold=1 AND opened=1 THEN 1 END) AS converted,
      COUNT(CASE WHEN lifetime=1 THEN 1 END) AS permanentPro,
      COUNT(CASE WHEN expires>now THEN 1 END) AS termPro
    FROM base
  ), retention AS (
    SELECT count(*) AS matured,
      count(CASE WHEN EXISTS (
        SELECT 1 FROM merchant_plan_orders n WHERE n.owner=o.owner AND n.rowid<>o.rowid
          AND n.status IN ('paid','expired')
          AND n.updated BETWEEN o.updated+${TERM_MS} AND o.updated+${TERM_MS + week}
      ) THEN 1 END) AS renewed
    FROM merchant_plan_orders o CROSS JOIN clock
    WHERE o.id GLOB 'pln_30d_*' AND o.status IN ('paid','expired')
      AND o.updated+${TERM_MS}>now-${37 * day} AND o.updated+${TERM_MS}<=now-${week}
  ), counts AS (
    SELECT count(*) AS total, count(CASE WHEN reviewed=1 THEN 1 END) AS done,
      count(CASE WHEN reason='due' THEN 1 END) AS due,
      count(CASE WHEN reason='lapsed' THEN 1 END) AS lapsed,
      count(CASE WHEN reason='pending' THEN 1 END) AS pending,
      count(CASE WHEN reason='capacity' THEN 1 END) AS capacity
    FROM queue
  ), matching AS (
    SELECT * FROM queue WHERE (?='all' OR reason=?) AND (?=-1 OR reviewed=?)
  ), sums AS (
    SELECT count(*) AS matches, coalesce(sum(gross),0) AS revenue,
       coalesce(sum(reward),0) AS rewards FROM matching
  ), page AS (
    SELECT * FROM matching
    ORDER BY reviewed, CASE reason WHEN 'pending' THEN 0 WHEN 'due' THEN 1 WHEN 'lapsed' THEN 2
      WHEN 'capacity' THEN 3 WHEN 'active' THEN 4 ELSE 5 END, deadline, task
    LIMIT ${pageSize} OFFSET ?
  )
  SELECT funnel.*, retention.*, counts.*, sums.*, p.task,p.reason,p.projects,p.deadline,
      'm_'||substr(p.owner,1,16) AS merchantId, p.gross,p.reward,p.reviewed,p.revision,p.lastReview
    FROM funnel CROSS JOIN retention CROSS JOIN counts CROSS JOIN sums LEFT JOIN page p ON 1
    ORDER BY p.reviewed, CASE p.reason WHEN 'pending' THEN 0 WHEN 'due' THEN 1 WHEN 'lapsed' THEN 2
      WHEN 'capacity' THEN 3 WHEN 'active' THEN 4 ELSE 5 END, p.deadline, p.task`;

const updateSQL =
  funnelSQL +
  `
  INSERT INTO growth_reviews(task,revision,reviewed,updated,operator)
  SELECT task,revision+1,?,?,? FROM queue WHERE task=? AND revision=? AND reviewed<>?
  ON CONFLICT(task) DO UPDATE SET revision=excluded.revision, reviewed=excluded.reviewed,
  updated=excluded.updated, operator=excluded.operator`;

export async function growth(db, principal, url, data, now = Date.now()) {
  if (data !== undefined) {
    fields(data, ['confirm', 'task', 'revision', 'reviewed']);
    const { task, revision, reviewed } = data;
    check(
      !url.search &&
        data.confirm === true &&
        typeof reviewed === 'boolean' &&
        typeof task === 'string' &&
        /^(?:pending|due|lapsed|capacity|active|first)_[a-f0-9]{24}$/.test(task) &&
        Number.isSafeInteger(revision) &&
        revision >= 0 &&
        Number.isSafeInteger(revision + 1),
    );
    const { meta } = await db
      .prepare(updateSQL)
      .bind(now, Number(reviewed), now, principal, task, revision, Number(reviewed))
      .run();
    if (!meta.changes)
      throw new EdgeError(409, 'growth_changed', '任务或套餐状态已变化，请刷新后重新核对。');
    return { mode: 'test', updated: true };
  }
  const params = Object.fromEntries(url.searchParams);
  fields(params, ['page', 'reason', 'state']);
  const { page = '1', reason = 'all', state = 'all' } = params;
  check(
    Object.keys(params).length === url.searchParams.size &&
      /^[1-9]\d{0,5}$/.test(page) &&
      ['all', ...reasons].includes(reason) &&
      ['all', 'open', 'reviewed'].includes(state),
  );
  const reviewed = state === 'all' ? -1 : Number(state === 'reviewed');
  const { results } = await db
    .prepare(reportSQL)
    .bind(now, reason, reason, reviewed, reviewed, (Number(page) - 1) * pageSize)
    .all();
  const {
    merchants,
    activated,
    converted,
    termPro,
    permanentPro,
    matured,
    renewed,
    total,
    done,
    due,
    lapsed,
    pending,
    capacity,
    matches,
    revenue,
    rewards,
  } = results[0];
  return {
    mode: 'test',
    asOf: new Date(now).toISOString(),
    funnel: { merchants, activated, converted, termPro, permanentPro, matured, renewed },
    counts: { total, done, due, lapsed, pending, capacity },
    view: { page: Number(page), pageSize, reason, state, matches, revenue, rewards },
    items: results
      .filter((r) => r.task)
      .map((r) => ({
        task: r.task,
        merchantId: r.merchantId,
        reason: r.reason,
        projects: r.projects,
        deadline: r.deadline === null ? null : new Date(r.deadline).toISOString(),
        gross: r.gross,
        reward: r.reward,
        reviewed: Boolean(r.reviewed),
        revision: r.revision,
        updatedAt: r.lastReview === null ? null : new Date(r.lastReview).toISOString(),
      })),
  };
}
