import { notifyProvider } from '../../../../lib/ledger';
export const runtime = 'nodejs';

async function body(req: Request) {
  const max = 256 * 1024;
  if (!req.body || Number(req.headers.get('content-length')) > max) throw Error();
  const reader = req.body.getReader(),
    parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((length += value.length) > max) {
      await reader.cancel();
      throw Error();
    }
    parts.push(value);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts));
}

// This is the only route intended for optional external POST forwarding.
// No browser session, no arbitrary URL or provider supplied in the body.
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  if (process.env.ONEPAY_ALLOW_SANDBOX !== '1') return new Response(null, { status: 404 });
  const { provider } = await params;
  if (provider !== 'alipay' && provider !== 'creem') return new Response(null, { status: 404 });
  const type = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== (provider === 'alipay' ? 'application/x-www-form-urlencoded' : 'application/json'))
    return new Response('failure', { status: 415 });
  try {
    await notifyProvider(provider, await body(req), req.headers.get('creem-signature') || '');
    return new Response('success', { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return new Response('failure', { status: 400 });
  }
}
