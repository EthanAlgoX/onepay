import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { clients, prompt } from '../setup.js';

const cli = fileURLToPath(new URL('../install.js', import.meta.url));
function fixture(t, client = 'cursor') {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'onepay-install ')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const workspace = join(cwd, 'build', 'onepay-workflow-' + client);
  const file = join(workspace, clients[client]);
  const backup = join(workspace, '.onepay-undo.json');
  const project = join(cwd, 'private app');
  const signal = join(cwd, 'code-ran');
  const secret = 'op_test_' + randomBytes(32).toString('hex');
  mkdirSync(project);
  const bad =
    "import {writeFileSync} from 'node:fs';writeFileSync(" + JSON.stringify(signal) + ",'ran');";
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      type: 'module',
      dependencies: { express: '5' },
      scripts: { preinstall: 'node post.js' },
    }),
  );
  writeFileSync(join(project, 'post.js'), bad);
  writeFileSync(
    join(project, 'server.mjs'),
    bad +
      "import express from 'express';const app=express();app.post('/api/rewrite',(req,res)=>res.json({}));",
  );
  writeFileSync(join(project, '.env'), 'ONEPAY_CLOUD_KEY=' + secret);
  const run = (args, expected = null) => {
    const result = spawnSync(process.execPath, [cli, client, ...args, '--json'], {
      cwd,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, ONEPAY_CLOUD_KEY: secret },
    });
    assert.equal(result.stderr, '');
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, expected ? 1 : 0, report.message);
    if (expected) assert.equal(report.code, expected);
    assert.equal(report.ok, !expected);
    assert.ok(!result.stdout.includes(cwd) && !result.stdout.includes(secret));
    assert.ok(!existsSync(signal));
    return report;
  };
  return { cwd, file, workspace, project, backup, run, secret, signal };
}
for (const client of Object.keys(clients)) {
  test(
    client + ' initializes a private local workflow, probes five tools and safely restores its own file',
    (t) => {
      const { cwd, file, workspace, project, backup, run, secret } = fixture(t, client);
      const args = ['--project', project, '--route', '/api/rewrite'];
      run(['--doctor'], 'not_installed');
      assert.ok(!existsSync(join(cwd, 'build')));
      const installed = run(args);
      assert.equal(installed.state, 'installed');
      assert.equal(installed.tools, 5);
      assert.equal(installed.framework, 'express');
      assert.ok(!existsSync(join(cwd, 'build', 'paid-workflow-' + client)));
      const content = readFileSync(file, 'utf8');
      assert.ok(!content.includes(secret));
      if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.match(content, /onepay-workflow/);
      assert.match(content, /ONEPAY_CONNECT_RECOVERY_OUT/);
      assert.doesNotMatch(content, /CLOUD|_KEY/);
      assert.equal(run(['--doctor']).written, false);
      const unrelated = join(workspace, 'unrelated.md');
      writeFileSync(unrelated, 'keep');
      const damaged =
        client === 'codex' ? content.replace(/command = .+\n/, '') : JSON.stringify({ mcpServers: {} });
      writeFileSync(file, damaged);
      run(['--doctor'], 'drift');
      run(args, 'drift');
      assert.equal(readFileSync(file, 'utf8'), damaged);
      assert.ok(!existsSync(backup));
      assert.equal(run(['--repair']).state, 'repaired');
      assert.equal(readFileSync(file, 'utf8'), content);
      assert.ok(existsSync(backup));
      assert.equal(run(['--undo']).state, 'undone');
      assert.equal(readFileSync(file, 'utf8'), damaged);
      assert.equal(readFileSync(unrelated, 'utf8'), 'keep');
    },
  );
}
test('a generated server creates a separate copy and doctor inspects only the original after installation', async (t) => {
  const { cwd, file, project, run, signal } = fixture(t);
  const args = ['--project', project, '--deps'];
  run(args);
  assert.equal(run(args).written, false);
  const server = JSON.parse(readFileSync(file, 'utf8')).mcpServers['onepay-workflow'];
  const client = new Client({ name: 'installer-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ ...server, cwd: project, stderr: 'ignore' }));
    const { structuredContent: result } = await client.callTool({
      name: 'onepay_integrate',
      arguments: { prompt },
    });
    assert.equal(result.verified, true);
    assert.equal(result.acceptance.sourceMatched, true);
    assert.equal(result.executedApplication, false);
  } finally {
    await client.close();
  }
  assert.ok(!existsSync(signal));
  assert.equal(run(['--doctor']).existingCopy, true);
  assert.ok(existsSync(join(cwd, 'build/paid-workflow-cursor/onepay/manifest.json')));
  assert.ok(!existsSync(join(cwd, 'build/recovery-workflow-cursor')));
});
test('missing config recovers without changing an unrelated file and undo refuses concurrent changes', (t) => {
  const { file, backup, run } = fixture(t);
  run([]);
  const original = readFileSync(file);
  unlinkSync(file);
  run(['--doctor'], 'missing');
  run(['--repair']);
  assert.deepEqual(readFileSync(file), original);
  writeFileSync(file, 'edited');
  run(['--undo'], 'stale');
  assert.equal(readFileSync(file, 'utf8'), 'edited');
  writeFileSync(file, original);
  run(['--undo']);
  assert.ok(!existsSync(file) && !existsSync(backup));
  run(['--repair']);
  writeFileSync(backup, 'untrusted');
  run(['--undo'], 'backup');
  assert.deepEqual(readFileSync(file), original);
});
test('custom servers, changed commands and corrupt ownership records are never trusted', (t) => {
  const { file, backup, workspace, run, signal, secret } = fixture(t);
  run([]);
  for (const mcpServers of [
    { custom: { command: secret } },
    {
      'onepay-workflow': {
        command: process.execPath,
        args: ['-e', "require('fs').writeFileSync(" + JSON.stringify(signal) + ",'ran')"],
      },
    },
    { 'onepay-workflow': { env: { ONEPAY_CLOUD_KEY: secret } } },
  ]) {
    const input = JSON.stringify({ mcpServers });
    writeFileSync(file, input);
    run(['--repair'], 'conflict');
    assert.ok(!existsSync(backup));
    assert.equal(readFileSync(file, 'utf8'), input);
  }
  writeFileSync(join(workspace, '.onepay-install.json'), '{}');
  run(['--repair'], 'unowned');
});
test('unsafe path, link, invalid options, and incompatible projects fail closed', (t) => {
  const { cwd, workspace, project, file, run, secret } = fixture(t);
  for (const args of [
    ['--doctor', '--repair'],
    ['--doctor', '--project', project],
    ['--name', '../bad'],
    ['--name', secret],
    ['--route', '/api/' + secret],
  ])
    run(args, 'usage');
  run(['--project', cwd], 'path');
  run(['--project', project, '--route', '/api/missing'], 'route');
  assert.ok(!existsSync(workspace));
  const other = join(cwd, 'outside');
  mkdirSync(other);
  symlinkSync(other, workspace, 'dir');
  run(['--repair'], 'path');
  unlinkSync(workspace);
  run([]);
  unlinkSync(file);
  const unrelated = join(other, 'real');
  writeFileSync(unrelated, 'keep');
  linkSync(unrelated, file);
  run(['--repair'], 'path');
  unlinkSync(file);
  symlinkSync(unrelated, file);
  run(['--doctor'], 'path');
  assert.equal(readFileSync(unrelated, 'utf8'), 'keep');
});
