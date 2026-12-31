import { NextRequest, NextResponse } from 'next/server';
import { tmpdir } from 'node:os';
import { resolve, dirname, sep } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import JSZip from 'jszip';
import { localOnly, onError } from '../../../lib/http';
import { inspectProject, prepareProject, verifyProject } from '../../../lib/integration';
import { readProject } from '../../../lib/integration/files';
export const runtime = 'nodejs';
const limit = 12 * 1024 * 1024;
async function formBody(req: NextRequest) {
  const type = req.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data;/i.test(type) || !req.body) throw Error('请选择项目目录。');
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit + 1024 * 1024) {
      await reader.cancel();
      throw Error('文件过大，请改用本地 CLI。');
    }
    parts.push(value);
  }
  return new Response(Buffer.concat(parts), { headers: { 'Content-Type': type } }).formData();
}
async function stage(form: FormData, project: string) {
  const files = form.getAll('file'),
    paths = form.getAll('path');
  if (!files.length || files.length > 600 || files.length !== paths.length)
    throw Error('请提交 1 到 600 个文件。');
  let size = 0;
  const used = new Set<string>();
  for (let i = 0; i < files.length; i++) {
    const f = files[i],
      name = paths[i];
    if (
      typeof f === 'string' ||
      typeof name !== 'string' ||
      name.length > 512 ||
      !name ||
      /[\\:\x00-\x1f\x7f]/.test(name) ||
      name
        .split('/')
        .some(
          (p) =>
            !p ||
            (p.startsWith('.') && name !== '.gitignore') ||
            p === '..' ||
            p.normalize('NFKC') === '..',
        ) ||
      name.split('/').length > 30
    )
      throw Error('工程包含不支持的路径。');
    const dest = resolve(project, name);
    const canonical = dest.normalize('NFC').toLowerCase();
    if (!dest.startsWith(project + sep) || used.has(canonical)) throw Error('项目路径重复或超出目录。');
    used.add(canonical);
    size += f.size;
    if (size > limit) throw Error('文件总量超出 12 MiB。');
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, Buffer.from(await f.arrayBuffer()), { flag: 'wx', mode: 0o600 });
  }
}
export async function POST(req: NextRequest) {
  let temp: string | undefined;
  try {
    localOnly(req);
    if (!req.headers.get('origin') && req.headers.get('sec-fetch-site') !== 'same-origin')
      throw Error('请从本地接入页操作。');
    const form = await formBody(req);
    const action = form.get('action');
    if (!['inspect', 'plan', 'download'].includes(String(action))) throw Error('不支持的操作。');
    const value = (k: string) => String(form.get(k) ?? '').trim();
    const sample = value('sample') === '1';
    temp = mkdtempSync(resolve(tmpdir(), 'op-connect-'));
    const project = sample ? resolve('example/copylab') : resolve(temp, 'src');
    if (!sample) await stage(form, project);
    const options = {
      project,
      route: value('route') || undefined,
      userModule: value('userModule') || undefined,
    };
    const json = (body: unknown) =>
      NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
    if (action === 'inspect') return json(inspectProject(options));
    const prompt = value('prompt');
    if (!prompt || prompt.length > 600) throw Error('请提供 600 字以内的收费说明。');
    if (action === 'plan') return json(prepareProject({ ...options, prompt }));
    const output = resolve(temp, 'output');
    prepareProject({ ...options, prompt, output });
    verifyProject(output);
    const zip = new JSZip();
    const { files } = readProject(output);
    for (const [file, content] of files) zip.file('onepay-app/' + file, content);
    const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
    return new NextResponse(bytes, {
      headers: {
        'Content-Type': 'application/zip',
        'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="onepay-app.zip"',
      },
    });
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e)
      return onError(Error('工程文件读取失败，请检查目录结构。'));
    return onError(e);
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}
