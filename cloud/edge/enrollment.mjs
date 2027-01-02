// Test onboarding is scoped to one project. The review never grants payments,
// changes the project switch, updates a provider binding or moves buyer funds.
import { check, fields, missing, projectSnapshot, random, stateOp } from './api.mjs';
import { containsCredential, createBook, EdgeError } from './book.mjs';

const categories = ['ai', 'tools', 'content', 'games', 'other'];
const reasons = ['category', 'product', 'delivery', 'refund'];
const stale = () => {
  throw new EdgeError(409, 'enrollment_changed', '申请状态已变化，请刷新后核对。');
};
const denied = () => {
  throw new EdgeError(403, 'enrollment_forbidden', '当前身份不能执行这项操作。');
};
const paused = () => {
  throw new EdgeError(403, 'paused', '项目暂停期间只能查看、撤回或退回申请。');
};

function productName(value) {
  const text = typeof value === 'string' ? value.normalize('NFKC').trim() : '';
  check(
    text.length >= 2 &&
      text.length <= 40 &&
      /^[\p{L}\p{N} ()·+\-]+$/u.test(text) &&
      /\p{L}/u.test(text) &&
      !containsCredential(text) &&
      text.replace(/[^\p{N}]/gu, '').length < 7 &&
      !/(?:https?|www|bearer|private key|api key)/i.test(text),
    '请用 2 至 40 字填写示例商品名称，仅用文字、数字、空格、括号、加号、中点和短横线。请勿填写联系方式或密钥。',
  );
  return text;
}

function snapshot(state, enabled) {
  const record = state.enrollment;
  // The operator principal is internal even to other operator sessions.
  const view = ({
    id,
    category,
    product,
    delivery,
    refund,
    submittedAt,
    updatedAt,
    status,
    reason,
  }) => ({
    id,
    category,
    product,
    delivery,
    refund,
    submittedAt,
    updatedAt,
    status,
    ...(reason && { reason }),
  });
  return {
    revision: record?.revision ?? 0,
    status: record?.status ?? 'none',
    enabled,
    current: record ? view(record.current) : null,
    history: (record?.history ?? []).map(view),
  };
}

export async function enrollment(db, origin, projectId, identity, data) {
  const { owner, principal, actor } = identity;
  const operator = typeof principal === 'string' && !!principal;
  if (operator === !!owner) denied();
  const where = operator ? 'id=?' : 'id=? AND owner=?';
  const params = operator ? [projectId] : [projectId, owner];
  return stateOp(db, where, params, (state, row) => {
    // Initialize a blank project on the first write only. Existing orders,
    // holds and subscription dates are independent of the review.
    const empty = !Object.keys(state).length;
    if (!empty && state.projectId !== projectId) missing();
    const enabled = !!row.enabled && !state.operatorBlocked;
    if (data === undefined) return snapshot(state, enabled);
    if (empty) createBook(projectSnapshot(row, state), state, origin);
    fields(data, [
      'action',
      'id',
      'revision',
      'category',
      'product',
      'delivery',
      'refund',
      'confirm',
      'reason',
    ]);
    const { action, revision } = data;
    check(Number.isSafeInteger(revision) && revision >= 0);
    check(['submit', 'withdraw', 'approve', 'reject'].includes(action));
    if (operator !== (action === 'approve' || action === 'reject')) denied();
    if (operator && row.owner === actor)
      throw new EdgeError(403, 'self_review', '请使用独立运营员身份审核其他商户的申请。');
    const record = state.enrollment;
    if (revision !== (record?.revision ?? 0)) stale();
    const now = Date.now();
    if (action === 'submit') {
      fields(data, ['action', 'revision', 'category', 'product', 'delivery', 'refund']);
      if (record && !['withdrawn', 'rejected'].includes(record.status)) stale();
      if (!enabled) paused();
      check(categories.includes(data.category), '请选择业务类目。');
      check(data.delivery === true && data.refund === true, '请确认测试交付与模拟退款承诺。');
      const current = {
        id: 'enr_' + random(16),
        status: 'pending',
        submittedAt: now,
        updatedAt: now,
        category: data.category,
        product: productName(data.product),
        delivery: true,
        refund: true,
      };
      state.enrollment = {
        revision: revision + 1,
        status: current.status,
        current,
        history: record ? [record.current, ...record.history].slice(0, 12) : [],
      };
    } else {
      fields(data, ['action', 'revision', 'id', 'confirm', ...(action === 'reject' ? ['reason'] : [])]);
      check(data.confirm === true && typeof data.id === 'string' && /^enr_[a-f0-9]{32}$/.test(data.id));
      if (record?.status !== 'pending' || data.id !== record.current.id) stale();
      if (action === 'approve' && !enabled) paused();
      if (action === 'reject') check(reasons.includes(data.reason), '请选择退回原因。');
      record.revision++;
      record.status = { approve: 'approved', reject: 'rejected', withdraw: 'withdrawn' }[action];
      record.current = {
        ...record.current,
        status: record.status,
        updatedAt: now,
        ...(operator && { reviewer: principal }),
        ...(action === 'reject' && { reason: data.reason }),
      };
    }
    return snapshot(state, enabled);
  });
}
