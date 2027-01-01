import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { parsePrompt } from '../lib/prompt.ts';
import { validateProject } from './ledger.mjs';

// A local convenience command. Never forward the operator key off this machine.
async function main() {
  const [name, prompt, ...extra] = process.argv.slice(2);
  if (!name || !prompt || extra.length)
    throw Error(
      '用法 npm run cloud:project -- 项目名 "每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。"',
    );
  const project = validateProject({ name, offer: parsePrompt(prompt) });
  if (existsSync('.data/cloud.env')) process.loadEnvFile('.data/cloud.env');
  const base = 'http://127.0.0.1:8787';
  if (process.env.ONEPAY_BASE_URL && process.env.ONEPAY_BASE_URL !== base)
    throw Error('该命令仅适用于本机 127.0.0.1:8787 的测试服务。');
  const adminKey = process.env.ONEPAY_ADMIN_KEY;
  if (!/^op_admin_[a-f0-9]{64}$/.test(adminKey || ''))
    throw Error('请先运行 npm run cloud:init 和 npm run cloud。');
  mkdirSync('.data', { recursive: true, mode: 0o700 });
  const res = await fetch(base + '/v1/admin/projects', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + adminKey, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(project),
  });
  if (!res.ok) throw Error('创建失败，HTTP ' + res.status + '。请检查本机服务与管理密钥。');
  const { data } = await res.json();
  const id = data?.project?.id;
  if (
    data?.project?.mode !== 'test' ||
    !/^prj_[0-9a-f]{32}$/.test(id) ||
    !/^op_test_[a-f0-9]{64}$/.test(data.apiKey)
  )
    throw Error('本机服务响应无效。');
  const file = '.data/' + id + '.env';
  try {
    writeFileSync(file, 'ONEPAY_CLOUD_KEY=' + data.apiKey + '\nONEPAY_CLOUD_URL=' + base + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
  } catch {
    throw Error('项目 ' + id + ' 已创建，但配置写入失败。请用管理 API 轮换项目密钥。');
  }
  console.log('已创建模拟项目', project.name, id, project.offer);
  console.log('私有配置已保存至', file, '。仅在生成副本的服务端使用，请勿提交或粘贴到聊天中。');
}

main().catch((error) => {
  console.error(
    error.message === 'fetch failed' ? '无法连接本机服务，请先运行 npm run cloud。' : error.message,
  );
  process.exitCode = 1;
});
