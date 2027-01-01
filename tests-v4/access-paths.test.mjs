import assert from 'node:assert/strict';
import test from 'node:test';
import { accessPaths } from '../cloud/edge/access-paths.ts';

const project = 'prj_' + 'a'.repeat(32);

test('login, registration and the sign-in callback agree on the requested project', () => {
  for (const slug of ['merchant', 'usage', 'developer']) {
    const target = accessPaths(slug, project);
    assert.equal(target.returnTo, '/' + slug + '?project=' + project);
    assert.equal(target.login, '/login?next=' + slug + '&project=' + project);
    assert.equal(target.signup, '/signup?next=' + slug + '&project=' + project);
  }
  for (const slug of ['plans', 'analytics', 'referrals']) {
    assert.deepEqual(accessPaths(slug, project), accessPaths(slug));
    assert.equal(accessPaths(slug).returnTo, '/' + slug);
    assert.equal(accessPaths(slug).signup, '/signup?next=' + slug);
  }
});

test('ordinary sign-in keeps the original URLs and untrusted destinations default to the workspace', () => {
  const fallback = { login: '/login', signup: '/signup', returnTo: '/merchant', label: '工作台' };
  assert.deepEqual(accessPaths('merchant'), fallback);
  for (const next of [
    undefined,
    null,
    '',
    '__proto__',
    'constructor',
    'toString',
    'ops',
    'login',
    '/plans',
    'https://example.com',
    '//example.com',
    'plans?next=ops',
    ['developer', 'plans'],
  ])
    assert.deepEqual(accessPaths(next, project), fallback);
});

test('a repeated or malformed project parameter is never sent to a login provider', () => {
  for (const value of [
    undefined,
    '',
    project + '0',
    project.slice(0, -1),
    project + '#other',
    project + '&ref=test',
    project + '\n',
    project.toUpperCase(),
    [project, project],
  ]) {
    const dest = accessPaths('developer', value);
    assert.equal(dest.returnTo, '/developer');
    assert.equal(dest.login, '/login?next=developer');
    assert.equal(dest.signup, '/signup?next=developer');
  }
});
