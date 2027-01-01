import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mailEnabled, sendCode } from '../cloud/edge/mail.mjs';

// All requests use a test double. No network or delivery credentials are needed.
const mailKey = 're_' + randomBytes(20).toString('hex');
const mailFrom = 'security@onepay.example';
const config = { mailKey, mailFrom };
const input = { email: 'buyer+trial@example.test', code: '00123450', purpose: 'verify' };
const unavailable = { name: 'Error', message: '验证码暂时无法发送，请稍后再试。' };

test('mail stays disabled until a server key and one plain sender are configured', async () => {
  let calls = 0;
  assert.equal(mailEnabled(config), true);
  for (const invalid of [
    null,
    undefined,
    {},
    { mailKey },
    { mailFrom },
    ...['', 'unsafe', 're_short', mailKey + '\n', mailKey + ' header', [mailKey]].map((value) => ({
      ...config,
      mailKey: value,
    })),
    ...[
      'Name <security@example.com>',
      mailFrom + ',other@example.org',
      'sender@example',
      mailKey + '@example.test',
      mailFrom + '\r\nbcc:visitor@example.net',
    ].map((value) => ({ ...config, mailFrom: value })),
  ]) {
    assert.equal(mailEnabled(invalid), false);
    await assert.rejects(
      sendCode(invalid, input, async () => {
        calls++;
      }),
      unavailable,
    );
  }
  assert.equal(calls, 0);
});

test('only the intended recipient receives the fixed account security template', async () => {
  for (const [purpose, action] of [
    ['verify', '验证邮箱'],
    ['reset', '重置密码'],
  ]) {
    let calls = 0;
    const request = async (url, init) => {
      calls++;
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.cache, 'no-store');
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(init.headers.Authorization, 'Bearer ' + mailKey);
      assert.equal(init.headers['Content-Type'], 'application/json');
      assert.ok(init.headers['User-Agent']);
      const payload = JSON.parse(init.body);
      assert.deepEqual(Object.keys(payload).sort(), ['from', 'html', 'subject', 'text', 'to']);
      assert.equal(payload.from, mailFrom);
      assert.deepEqual(payload.to, [input.email]);
      assert.ok(payload.subject.includes(action));
      assert.ok(!payload.subject.includes(input.code));
      for (const content of [payload.text, payload.html]) {
        assert.ok(content.includes(action));
        assert.deepEqual(content.match(/\b\d{8}\b/g), [input.code]);
        assert.match(content, /15 分钟/);
        assert.ok(!content.includes(input.email));
        assert.doesNotMatch(content, /https?:|href=|src=|<script/i);
      }
      assert.ok(!init.body.includes(mailKey));
      assert.ok(!init.body.includes('attacker'));
      return Response.json({ id: 'test-message-id' });
    };
    const sent = await sendCode(
      { ...config, endpoint: 'https://attacker.invalid' },
      {
        ...input,
        purpose,
        from: 'attacker@example.test',
        bcc: 'attacker@example.test',
        subject: 'attacker',
        html: '<script>attacker</script>',
      },
      request,
    );
    assert.equal(sent, true);
    assert.equal(calls, 1);
  }
});

test('invalid recipients, code formats and unsupported purposes never reach the transport', async () => {
  let calls = 0;
  for (const override of [
    ...[
      'a@example.test,b@example.test',
      'a@example.test\nBcc:b@example.test',
      '<a@example.test>',
      ['a@example.test'],
      'a@b..com',
      'a..b@example.com',
      'a@-bad.com',
      'a@b.com\0',
      mailKey + '@example.test',
    ].map((email) => ({ email })),
    ...[12345678, '1234567', '123456789', '00234567\n', '🔥2345678', null, '<b>2</b>'].map((code) => ({
      code,
    })),
    ...['other', '__proto__', 'verify\nBCC:mailbox', null].map((purpose) => ({ purpose })),
  ]) {
    await assert.rejects(
      sendCode(config, { ...input, ...override }, async () => {
        calls++;
      }),
      unavailable,
    );
  }
  assert.equal(calls, 0);
});

test('provider errors and redirects fail closed without retries or echoed secrets', async () => {
  const secret = [mailKey, input.code, input.email].join(' ');
  for (const bad of [
    async () => Response.redirect('https://example.test', 307),
    async () => Response.json({ id: 'fake', message: secret }, { status: 429 }),
    async () => new Response(secret, { status: 503 }),
    async () => new Response(secret),
    async () => Response.json({ message: secret }),
    async () => Response.json({ id: ' ' }),
    async () => ({ ok: true, redirected: true, json: async () => ({ id: 'fake' }) }),
    async () => {
      throw new Error(secret);
    },
    async () => {
      throw new DOMException(secret, 'TimeoutError');
    },
  ]) {
    let calls = 0;
    await assert.rejects(
      sendCode(config, input, async () => {
        calls++;
        return bad();
      }),
      (error) => {
        assert.equal(error.message, unavailable.message);
        assert.equal(error.cause, undefined);
        assert.ok(!error.stack.includes(secret));
        return true;
      },
    );
    assert.equal(calls, 1);
  }
});
