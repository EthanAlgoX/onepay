import { EdgeError } from './book.mjs';

const defaults = Object.freeze({ feeBps: 100, referralBps: 2000 });
const cols = 'fee_bps AS feeBps, referral_bps AS referralBps';
const latest = ' FROM commercial_rates ORDER BY revision DESC';

// The anonymous landing pages must never receive the revision log or operator identity.
export async function publicRates(db) {
  const row = await db.prepare('SELECT ' + cols + latest + ' LIMIT 1').first();
  return row ? { feeBps: row.feeBps, referralBps: row.referralBps } : defaults;
}

export async function manageRates(db, principal, data) {
  if (data !== undefined) {
    const { revision, feeBps, referralBps, confirm } = data;
    if (
      confirm !== true ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !Number.isSafeInteger(revision + 1) ||
      !Number.isInteger(feeBps) ||
      feeBps < 0 ||
      feeBps > 1000 ||
      !Number.isInteger(referralBps) ||
      referralBps < 100 ||
      referralBps > 5000
    )
      throw new EdgeError(400, 'invalid_rates', '请确认变更，并检查费率及版本。');
    // Compare-and-insert prevents competing operator sessions from overwriting a newer decision.
    const write = await db
      .prepare(
        `
      INSERT INTO commercial_rates (revision,fee_bps,referral_bps,created,operator)
      SELECT ?,?,?,?,? WHERE COALESCE((SELECT max(revision) FROM commercial_rates),0)=?
      ON CONFLICT DO NOTHING`,
      )
      .bind(revision + 1, feeBps, referralBps, Date.now(), principal, revision)
      .run();
    if (!write.meta.changes)
      throw new EdgeError(409, 'stale_rates', '费率已更新，请重新读取并核对后再提交。');
  }
  const { results } = await db.prepare('SELECT revision,created,' + cols + latest + ' LIMIT 10').all();
  const history = results.map(({ revision, created, feeBps, referralBps }) => ({
    revision,
    createdAt: new Date(created).toISOString(),
    feeBps,
    referralBps,
  }));
  history.push({ revision: 0, createdAt: null, ...defaults });
  return { mode: 'test', current: history[0], history };
}
