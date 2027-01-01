// Only the authenticated portal may reach these endpoints. No API key, product
// name or registration order can grant an operator role.
import { ApiError, fail, fields } from './ledger.mjs';
import { createInvites } from './invites.mjs';
import { merchantPage, operationsPage } from './business-pages.mjs';

const missing = () => fail(404, 'not_found', '未找到该项目或页面。');
const forbidden = () => fail(403, 'forbidden', '当前账号无权执行此操作。');
const projectId = /^prj_(?:default|[a-f0-9]{32})$/;
const invoice = /^fee_[a-f0-9]{32}$/;
const messages = {
  invalid_request: '请检查输入内容和确认选项。',
  fees_changed: '出账明细有变动，请核对最新预览再提交。',
  collection_conflict: '账单或外部流水已登记，请先核对。',
  no_balance: '账单已抵扣，无需缴费。',
};

export function createBusiness(ledger, options, accounts, projectFor) {
  const { db } = ledger;
  const { operatorId, setup, fees, feeCheckout, registration, now = Date.now } = options;
  if (setup?.enabled && !operatorId)
    throw Error('Set ONEPAY_OPERATOR_ID before enabling merchant applications');
  if (
    operatorId &&
    (!/^dev_[a-f0-9]{32}$/.test(operatorId) ||
      !db.prepare('SELECT 1 FROM developers WHERE id=?').get(operatorId))
  )
    throw Error('ONEPAY_OPERATOR_ID must identify an existing developer');
  const invites = createInvites({ db, now });
  db.exec(`CREATE TABLE IF NOT EXISTS operator_log(
    actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, created INTEGER NOT NULL,
    UNIQUE(action,target)
  )`);
  const owner = db.prepare('SELECT developer FROM owned_projects WHERE project=?');
  const projectInfo = (project, operator = false) => {
    const binding = options.direct?.describe(project.id);
    const report = binding ? fees.report(project.id, binding) : null;
    const payments = new Map();
    if (binding?.mode === 'test' && feeCheckout) {
      for (const bill of report.invoices) {
        if (!bill.amount) continue;
        const item = feeCheckout.describe(project.id, binding, bill.id);
        if (item) payments.set(bill.id, operator ? { status: item.status } : item);
      }
    }
    return {
      project,
      payments,
      online: !!feeCheckout?.enabled,
      binding,
      application: setup?.describe(project.id),
      report,
    };
  };
  const overview = () => ({
    projects: db
      .prepare(
        `SELECT p.id,d.username,d.id developer FROM projects p
      LEFT JOIN owned_projects op ON op.project=p.id
      LEFT JOIN developers d ON d.id=op.developer ORDER BY p.rowid DESC`,
      )
      .all()
      .map((row) => ({ ...row, ...projectInfo(ledger.project(row.id), true) }))
      .filter((row) => row.username || row.binding),
    invites: registration === 'invite' ? invites.list() : null,
    activity: db
      .prepare('SELECT action,target,created FROM operator_log ORDER BY rowid DESC LIMIT 10')
      .all(),
    enabled: setup?.enabled,
  });
  return async function business({
    path,
    user,
    post,
    data,
    html,
    res,
    redirect,
    ensureSession,
    address,
  }) {
    const ops = path === '/portal/ops' || path.startsWith('/portal/ops/');
    const operator = user.id === operatorId;
    if (ops && !operator) forbidden();
    const route = path.match(
      /^\/portal\/merchant\/(prj_[a-f0-9]{32})(?:\/(submit|rotate|pay|checkout|sync|fee_[a-f0-9]{32}\.csv))?$/,
    );
    if (!ops && !route) missing();
    const id = route?.[1];
    const project = id ? projectFor(user.id, id) : null;
    const render = (status = 200, extra = {}) =>
      html(
        status,
        ops
          ? operationsPage({ user, ...overview(), ...extra })
          : merchantPage({
              user,
              ...projectInfo(project),
              origin: options.origin,
              enabled: !!operatorId && setup?.enabled && !operator,
              ...extra,
            }),
      );
    const password = async () => {
      await accounts.verifyPassword(user.id, data.password, address);
      ensureSession();
    };
    function record(action, target) {
      // Store only server-generated IDs. Retries of a payment are idempotent.
      db.prepare('INSERT OR IGNORE INTO operator_log VALUES(?,?,?,?)').run(
        user.id,
        action,
        target,
        now(),
      );
    }
    try {
      if (!post) {
        if (path === '/portal/ops' || (route && !route[2])) return render();
        if (!route?.[2].endsWith('.csv')) missing();
        const bill = route[2].slice(0, -4);
        const csv = fees.csv(id, options.direct.describe(id), bill);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="onepay-' + bill + '.csv"',
        });
        return res.end(csv);
      }
      if (!ops) {
        if (route[2] === 'submit') {
          fields(data, ['apiKey', 'productId', 'password']);
          if (operator || !operatorId || !setup?.enabled) forbidden();
          await password();
          await setup.submit(id, { apiKey: data.apiKey, productId: data.productId }, ensureSession);
          return redirect('/portal/merchant/' + id);
        }
        if (route[2] === 'rotate') {
          fields(data, ['password', 'confirm']);
          if (data.confirm !== 'rotate') forbidden();
          await password();
          const { key } = options.reconfigure(() => setup.rotate(id));
          return render(200, { key });
        }
        if (route[2] === 'checkout' || route[2] === 'sync') {
          const start = route[2] === 'checkout';
          fields(data, start ? ['bill', 'confirm'] : ['bill']);
          if (!invoice.test(data.bill) || (start && data.confirm !== 'test')) forbidden();
          if (!feeCheckout?.enabled) fail(403, 'fee_disabled', '当前未配置在线测试缴费。');
          const binding = options.direct.describe(id);
          if (binding?.mode !== 'test') forbidden();
          const guard = () => {
            ensureSession();
            const current = projectFor(user.id, id);
            const actual = options.direct.describe(id);
            if (actual?.mode !== 'test' || actual.productId !== binding.productId) forbidden();
            if (start && !current.enabled) fail(403, 'project_paused', '当前项目已暂停。');
          };
          guard();
          const result = await (start ? feeCheckout.start : feeCheckout.sync)(
            id,
            binding,
            data.bill,
            guard,
          );
          guard();
          const event = {
            pending: 'fee_start',
            paid: 'fee_paid',
            refunded: 'fee_refund',
            cancelled: 'fee_cancel',
          }[result.status];
          if (event) record(event, data.bill);
          return redirect('/portal/merchant/' + id + '#fees');
        }
        if (route[2] === 'pay') {
          fields(data, ['bill', 'confirm']);
          if (data.confirm !== 'simulate' || !invoice.test(data.bill)) forbidden();
          ledger.transact(() => {
            const binding = options.direct.describe(id);
            if (
              binding?.mode !== 'test' ||
              feeCheckout?.enabled ||
              feeCheckout?.describe(id, binding, data.bill)
            )
              forbidden();
            fees.collect(id, binding, data.bill);
            record('simulate', data.bill);
          });
          return redirect('/portal/merchant/' + id + '#fees');
        }
        missing();
      }
      if (path === '/portal/ops/invite' && registration === 'invite') {
        fields(data, ['hours']);
        const ticket = ledger.transact(() => {
          const item = invites.issue(Number(data.hours));
          record('invite', item.id);
          return item;
        });
        return render(200, { ticket });
      }
      if (path === '/portal/ops/revoke' && registration === 'invite') {
        fields(data, ['id']);
        ledger.transact(() => record('revoke', invites.revoke(data.id).id));
      } else if (path === '/portal/ops/review') {
        fields(data, ['project', 'request', 'decision']);
        if (!projectId.test(data.project) || !/^msr_[0-9a-f]{32}$/.test(data.request)) missing();
        options.reconfigure(() => {
          const merchant = owner.get(data.project);
          if (!merchant || merchant.developer === user.id) forbidden();
          const item = setup.review(data.project, data.request, data.decision);
          record(data.decision, item.id);
        });
      } else if (path === '/portal/ops/issue') {
        fields(data, ['project', 'revision']);
        if (!projectId.test(data.project)) missing();
        ledger.transact(() => {
          const item = fees.issue(data.project, options.direct.describe(data.project), data.revision);
          record('issue', item.id);
        });
      } else if (path === '/portal/ops/collect') {
        fields(data, ['project', 'bill', 'reference', 'confirm', 'password']);
        if (!projectId.test(data.project) || !invoice.test(data.bill) || data.confirm !== 'received')
          forbidden();
        await password();
        ledger.transact(() => {
          const binding = options.direct.describe(data.project);
          if (binding?.mode !== 'live' || owner.get(data.project)?.developer === user.id) forbidden();
          fees.collect(data.project, binding, data.bill, data.reference);
          record('collect', data.bill);
        });
      } else missing();
      return redirect('/portal/ops');
    } catch (e) {
      if (!(e instanceof ApiError) || e.status === 401 || e.status === 404) throw e;
      ensureSession();
      return render(e.status, { error: messages[e.code] ?? e.message });
    }
  };
}
