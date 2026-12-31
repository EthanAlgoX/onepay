import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { run, type Mode } from './ledger';
import { generateReport } from './report';
import type { Offer } from './prompt';
import { createHash, randomBytes } from 'node:crypto';

export const localOnly = (req: NextRequest) => {
  const authority = req.headers.get('host') || '';
  const origin = req.headers.get('origin');
  if (
    !/^(?:localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(authority) ||
    (origin && !['http://' + authority, 'https://' + authority].includes(origin)) ||
    (req.headers.get('sec-fetch-site') === 'cross-site' && req.method !== 'GET')
  ) {
    throw new Error('仅允许本机演示站点访问。');
  }
};

export function identity(req: NextRequest, mode: Mode = 'mock', rotate = false) {
  localOnly(req);
  const name =
    (mode === 'mock' ? 'onepay_demo_' : 'onepay_sandbox_') +
    (req.headers.get('host')?.split(':').pop() || 'demo');
  const raw = req.cookies.get(name)?.value ?? '';
  const token = !rotate && /^[a-f0-9]{64}$/.test(raw) ? raw : randomBytes(32).toString('hex');
  const sid = createHash('sha256').update(token).digest('hex');
  return {
    sid,
    stamp(res: NextResponse) {
      res.headers.set('Cache-Control', 'no-store');
      if (token !== raw)
        res.cookies.set(name, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 604800 });
      return res;
    },
  };
}
export async function input(req: NextRequest) {
  if (req.method !== 'POST' || !req.headers.get('content-type')?.includes('application/json'))
    throw new Error('请用 JSON 提交。');
  const raw = await req.text();
  if (raw.length > 5000) throw new Error('请求过长。');
  const body = JSON.parse(raw);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('无效输入。');
  return body;
}
export function onError(e: unknown) {
  const msg =
    e instanceof Error &&
    /[\u4e00-\u9fff]/.test(e.message) &&
    e.message.length < 180 &&
    !/sign:|validateStr|stack|privateKey/i.test(e.message)
      ? e.message
      : '操作未完成，请刷新重试。';
  return NextResponse.json({ error: msg }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}

export async function handle(
  req: NextRequest,
  opts: { generate?: boolean; fixed?: Offer; apply?: (text: string) => Offer } = {},
) {
  try {
    localOnly(req);
    const body = req.method === 'GET' ? { action: 'state' } : await input(req);
    const mode = req.headers.get('x-onepay-mode') ?? 'mock';
    if (mode !== 'sandbox' && mode !== 'mock') throw Error('支付环境无效。');
    const sandboxAllowed = process.env.ONEPAY_ALLOW_SANDBOX === '1';
    if (mode === 'sandbox' && !sandboxAllowed) throw Error('当前仅允许本地模拟。官方沙箱已关闭。');
    const action = opts.generate ? 'generate' : body.action;
    const rotate = action === 'reset' && !opts.fixed && mode === 'sandbox';
    const { sid, stamp } = identity(req, mode, rotate);
    const execute = (op: string, data: unknown = {}) => run(sid, op, data, mode);

    const respond = (data: object) => stamp(NextResponse.json({ ...data, sandboxAllowed }));
    if (opts.fixed) await execute('apply', { offer: opts.fixed });
    if (action === 'mode' || rotate) return respond(await execute('state'));
    if (action === 'check' && mode === 'sandbox')
      return respond(
        await execute('check', { channel: body.channel, amount: body.amount, pack: body.pack }),
      );
    if (action === 'apply' && opts.apply)
      return respond(await execute('apply', { offer: opts.apply(body.text) }));
    if (action === 'reset' && !opts.fixed) return respond(await execute('reset', {}));
    if (opts.generate) {
      const state = await execute('state', {});
      if (typeof body.topic !== 'string' || !body.topic.trim() || body.topic.length > 160)
        throw new Error('请填写 1 到 160 字的报告主题。');
      if (!state.offer && !opts.fixed) {
        const topic = body.topic.trim();
        return respond({
          ...state,
          result: {
            id: 'preview',
            topic,
            source: 'free',
            created: Date.now(),
            result: generateReport(topic),
          },
        });
      }
      return respond(
        await execute(action, {
          topic: body.topic.trim(),
          id: body.id,
          source: body.source,
          fail: body.fail === true,
          freeOnly: body.freeOnly === true,
        }),
      );
    }
    if (!['state', 'checkout', 'sync', 'pay', 'refund', 'cancel', 'replay'].includes(action))
      throw new Error('不支持的演示操作。');
    return respond(await execute(action, { id: body.id, channel: body.channel, taskId: body.taskId }));
  } catch (e) {
    return onError(e);
  }
}
