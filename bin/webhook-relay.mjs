// Run by the merchant. No URL or signing secret is stored on the public Worker.
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { verifyWebhook } from '../packages/sdk/webhook.js';

function endpoint(text, originOnly = false) {
  if (
    typeof text !== 'string' ||
    text.length > 2048 ||
    !/^https?:\/\//.test(text) ||
    /[\s\\?#@]/.test(text)
  )
    return;
  const url = URL.parse(text);
  if (!url || (originOnly && url.origin !== text.replace(/\/$/, ''))) return;
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return;
  return originOnly ? url.origin : url.href;
}
export function settings(env) {
  const token = env.ONEPAY_WEBHOOK_TOKEN;
  const match = typeof token === 'string' && token.match(/^op_hook_([a-f0-9]{32})_[a-f0-9]{64}$/);
  const source = endpoint(env.ONEPAY_WEBHOOK_SOURCE ?? 'https://onepay.runs-at.dev', true);
  const target = endpoint(env.ONEPAY_WEBHOOK_URL);
  const secret = env.ONEPAY_WEBHOOK_SECRET;
  if (!source || !target || !match || typeof secret !== 'string' || !/^whsec_[a-f0-9]{64}$/.test(secret))
    throw Error('请检查通知令牌、目标地址和签名密钥。');
  return { source, target, token, secret, projectId: 'prj_' + match[1] };
}

export async function relayOnce(config, transport = fetch) {
  const { source, target, token, secret, projectId } = config;
  async function post(action, data) {
    const r = await transport(source + '/v1/webhooks/' + action, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!r.ok) {
      await r.body?.cancel();
      throw Object.assign(Error('转发服务请求失败'), { status: r.status });
    }
    return (await r.json()).data;
  }
  const claim = await post('claim', config.testOnly ? { testOnly: true } : {});
  if (claim.event === null)
    return { waitMs: Math.max(1000, Math.min(Number(claim.waitMs) || 5000, 30000)) };
  const { event, lease } = claim;
  if (config.testOnly && event?.type !== 'webhook.test') throw Error('仅接收测试事件。');
  const body = Buffer.from(JSON.stringify(event));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature =
    'v1=' +
    createHmac('sha256', secret)
      .update(timestamp + '.')
      .update(body)
      .digest('hex');
  if (!/^[0-9a-f]{32}$/.test(lease) || !verifyWebhook({ body, timestamp, signature, secret, projectId }))
    throw Error('转发服务返回了无效事件。');
  let statusCode = 0;
  try {
    const r = await transport(target, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        'X-OnePay-Timestamp': timestamp,
        'X-OnePay-Signature': signature,
        'X-OnePay-Event-Id': event.id,
      },
      body,
    });
    statusCode = r.status;
    await r.body?.cancel();
  } catch {
    /* Report a network failure without leaking the configured address. */
  }
  const result = await post('result', { eventId: event.id, lease, statusCode });
  return { id: event.id, type: event.type, status: result.status, statusCode };
}

// A real loopback POST with a one-run signing secret and no external receiver.
async function demoServer(env) {
  const secret = 'whsec_' + randomBytes(32).toString('hex');
  const projectId = 'prj_' + env.ONEPAY_WEBHOOK_TOKEN.slice(8, 40);
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/onepay') throw Error();
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 16384) throw Error();
        chunks.push(chunk);
      }
      const event = verifyWebhook({
        body: Buffer.concat(chunks),
        secret,
        projectId,
        timestamp: req.headers['x-onepay-timestamp'],
        signature: req.headers['x-onepay-signature'],
      });
      if (!event) throw Error();
      console.log('验签通过', event.id, event.type);
      res.writeHead(204).end();
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  env.ONEPAY_WEBHOOK_SECRET = secret;
  env.ONEPAY_WEBHOOK_URL = 'http://127.0.0.1:' + server.address().port + '/onepay';
  return server;
}
export async function runRelay(args) {
  if (args.includes('--help')) {
    console.log(
      'onepay webhook [--demo] [--once]\n需要 ONEPAY_WEBHOOK_TOKEN。非演示模式还需 ONEPAY_WEBHOOK_URL 和 ONEPAY_WEBHOOK_SECRET。',
    );
    return;
  }
  if (args.some((arg) => !['--demo', '--once'].includes(arg))) throw Error();
  const env = { ...process.env };
  if (!env.ONEPAY_WEBHOOK_TOKEN && process.stdin.isTTY) {
    const ui = createInterface({
      input: process.stdin,
      output: new Writable({
        write(_, __, done) {
          done();
        },
      }),
      terminal: true,
      historySize: 0,
    });
    try {
      process.stderr.write('粘贴项目的转发令牌并回车（输入隐藏） ');
      env.ONEPAY_WEBHOOK_TOKEN = (await ui.question('')).trim();
    } finally {
      ui.close();
      process.stderr.write('\n');
    }
  }
  if (!/^op_hook_[a-f0-9]{32}_[a-f0-9]{64}$/.test(env.ONEPAY_WEBHOOK_TOKEN)) throw Error();
  const demo = args.includes('--demo') ? await demoServer(env) : undefined;
  try {
    const config = { ...settings(env), testOnly: !!demo };
    console.log('事件来源', config.source);
    console.log(demo ? '本机演示接收端已启动，等待测试事件。' : '转发器已启动，仅发送模拟事件。');
    for (;;) {
      try {
        const result = await relayOnce(config);
        if (result.id)
          console.log(result.id, result.type, result.status, result.statusCode || 'network');
        else if (args.includes('--once')) console.log('暂无到期事件。');
        if (args.includes('--once')) {
          if (result.id && result.status !== 'delivered') process.exitCode = 1;
          return;
        }
        if (result.waitMs) await sleep(result.waitMs);
      } catch (error) {
        if ([401, 403, 404].includes(error?.status) || args.includes('--once')) throw error;
        console.error('暂时无法处理通知，10 秒后重试。');
        await sleep(10000);
      }
    }
  } finally {
    demo?.close();
  }
}
if (
  !import.meta.onepayBundled &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  runRelay(process.argv.slice(2)).catch(() => {
    console.error('转发器未完成。请核对项目通知是否开启、令牌、地址、签名密钥和连接。');
    process.exitCode = 1;
  });
}
