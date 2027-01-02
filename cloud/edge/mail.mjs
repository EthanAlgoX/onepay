// The deployment controls the sender. The only variable in a security message is an
// eight-digit code, never the address, account name, request URL or project.
function mailbox(value) {
  if (typeof value !== 'string' || value.length > 254) return false;
  const [local, domain, extra] = value.split('@');
  return (
    extra === undefined &&
    /^[a-z0-9_+.%'-]{1,64}$/i.test(local) &&
    !local.startsWith('.') &&
    !local.endsWith('.') &&
    !local.includes('..') &&
    !!domain &&
    domain.includes('.') &&
    domain.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
  );
}

// This checks local configuration only. Resend verifies domain ownership.
export function mailEnabled(config) {
  return (
    typeof config?.mailKey === 'string' &&
    /^re_[A-Za-z0-9_-]{16,512}$/.test(config.mailKey) &&
    mailbox(config.mailFrom) &&
    !config.mailFrom.includes(config.mailKey)
  );
}

function message(purpose, code) {
  const action = purpose === 'verify' ? '验证邮箱' : '重置密码';
  const subject = 'OnePay 商户账号 · ' + action;
  const instructions = '请在 OnePay 的「' + action + '」页面输入以下验证码。';
  const validity = '验证码在 15 分钟内有效，仅可使用一次。';
  const warning = '请勿将验证码告诉任何人。如果你没有发起此操作，请忽略这封邮件。';
  const text = [subject, instructions, code, validity, warning].join('\n\n');
  const html = `<!doctype html>
<html lang="zh-CN"><body style="margin:0;padding:24px 12px;background:#f6f6fb;color:#211e39;font:16px/1.6 system-ui,sans-serif">
  <div style="max-width:480px;margin:auto;background:white;border:1px solid #e0dff2;border-radius:18px;padding:24px">
    <strong style="color:#5844eb;font-size:20px">OnePay</strong>
    <h1 style="font-size:23px;margin:18px 0 8px">${action}</h1>
    <p>${instructions}</p>
    <p style="color:#4936ce;text-align:center;background:#f1efff;padding:16px 0;border-radius:12px;font:bold 26px/1.4 monospace;letter-spacing:3px">${code}</p>
    <p>${validity}</p>
    <p style="border-top:1px solid #e0dff2;color:#565473;padding-top:16px;font-size:14px">${warning}</p>
  </div>
</body></html>`;
  return { subject, text, html };
}

export async function sendCode(config, input, fetchImpl = fetch) {
  try {
    const { email, purpose, code } = input;
    if (
      !mailEnabled(config) ||
      !mailbox(email) ||
      email.includes(config.mailKey) ||
      (purpose !== 'verify' && purpose !== 'reset') ||
      typeof code !== 'string' ||
      !/^[0-9]{8}$/.test(code)
    )
      throw Error();
    await deliver(config, email, message(purpose, code), fetchImpl);
  } catch {
    // Do not forward provider diagnostics, request headers or response bodies.
    throw Error('验证码暂时无法发送，请稍后再试。');
  }
  return true;
}

export async function sendNotice(config, email, item) {
  if (
    !mailEnabled(config) ||
    config.eventMail !== 'enabled' ||
    !mailbox(email) ||
    email.includes(config.mailKey)
  )
    throw Error();
  await deliver(
    config,
    email,
    { subject: item.subject, text: item.text },
    config.mailFetch ?? fetch,
    item.id,
  );
}

async function deliver(config, email, content, fetchImpl, deliveryId) {
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + config.mailKey,
      'Content-Type': 'application/json',
      'User-Agent': 'OnePay/1.0',
      ...(deliveryId ? { 'Idempotency-Key': deliveryId } : {}),
    },
    body: JSON.stringify({
      from: config.mailFrom,
      to: [email],
      ...content,
    }),
    redirect: 'manual',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok || res.redirected) throw Error();
  const { id } = await res.json();
  if (typeof id !== 'string' || !id.trim()) throw Error();
}
