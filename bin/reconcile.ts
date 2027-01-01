// Read-only check, run by the local operator after a sandbox purchase. No user tokens needed.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { lookup, status } from '../lib/sandbox/config';
import type { Channel } from '../lib/types';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const copylab = process.argv.includes('--copylab');
const file = copylab ? '.data/copylab-creem.sqlite' : process.env.DEMO_DB || '.data/ledger.sqlite';
const db = existsSync(file) ? new DatabaseSync(file, { readOnly: true }) : undefined;
const channels: Channel[] = copylab ? ['creem'] : ['alipay', 'creem'];
try {
  const health = status();
  for (const c of channels) {
    const name = c === 'alipay' ? '支付宝' : 'Creem';
    if (!health[c].ready) {
      console.log(name, '待配置');
      continue;
    }
    const row =
      db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sandbox_orders'").get() &&
      db
        .prepare(
          `SELECT p.amount,p.pack,b.remaining,b.reference,b.binding,b.checkout_id,b.transaction_id,
      (SELECT count(*) FROM jobs j WHERE j.user=p.user AND j.purchase=p.id AND j.status='done') AS used
      FROM sandbox_orders b JOIN purchases p USING(user,id) WHERE p.channel=? AND p.status='paid'
      ORDER BY p.created DESC LIMIT 1`,
        )
        .get(c);
    if (!row) {
      console.log(name, '尚无已支付沙箱订单');
      continue;
    }
    const receipt = await lookup(
      c,
      {
        reference: String(row.reference),
        amount: Number(row.amount),
        pack: Number(row.pack),
        checkoutId: row.checkout_id ? String(row.checkout_id) : undefined,
      },
      String(row.binding),
    );
    if (
      !receipt ||
      receipt.transactionId !== row.transaction_id ||
      Number(row.pack) !== Number(row.remaining) + Number(row.used)
    )
      throw Error();
    console.log(
      name,
      '官方查单与本地账本一致',
      c === 'alipay' ? 'CNY' : 'USD',
      (Number(row.amount) / 100).toFixed(2),
      '到账',
      row.pack,
      '已用',
      row.used,
      '剩余',
      row.remaining,
    );
  }
} catch {
  console.error('复核失败，未修改订单。请检查网络、下单时的沙箱应用和商品配置、平台交易及本地额度。');
  process.exitCode = 1;
} finally {
  db?.close();
}
