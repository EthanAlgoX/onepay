import { NextRequest, NextResponse } from 'next/server';
import JSZip from 'jszip';
import { run } from '../../../lib/ledger';
import { input, identity, onError } from '../../../lib/http';
import { buildSources, integrate, original } from '../../../lib/project';
export const runtime = 'nodejs';
export async function POST(req: NextRequest) {
  try {
    const account = identity(
      req,
      req.headers.get('x-onepay-mode') === 'sandbox' && process.env.ONEPAY_ALLOW_SANDBOX === '1'
        ? 'sandbox'
        : 'mock',
    );
    const { text } = await input(req);
    const { offer, changes } = integrate(text);
    return account.stamp(NextResponse.json({ offer, changes }));
  } catch (e) {
    return onError(e);
  }
}
export async function GET(req: NextRequest) {
  try {
    const mode =
      req.nextUrl.searchParams.get('mode') === 'sandbox' && process.env.ONEPAY_ALLOW_SANDBOX === '1'
        ? 'sandbox'
        : 'mock';
    const account = identity(req, mode);
    const before = req.nextUrl.searchParams.get('version') === 'before';
    const state = await run(account.sid, 'state', {}, mode);
    if (!before && !state.offer) throw new Error('接入之后才能下载收费版本。');
    const files = before ? original() : buildSources(state.offer!).after;
    const folder = before ? 'briefly-original' : 'briefly-onepay';
    const zip = new JSZip();
    for (const [path, source] of Object.entries(files)) zip.file(folder + '/' + path, source);
    const body = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
    return account.stamp(
      new NextResponse(body, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="' + folder + '.zip"',
        },
      }),
    );
  } catch (e) {
    return onError(e);
  }
}
