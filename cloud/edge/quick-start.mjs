import { parsePrompt } from '../../lib/prompt.ts';
import { safeAgentPath, validRoute } from '../../lib/agent-route.mjs';

const hasSecret = (value) =>
  !safeAgentPath(value.replace(/[\r\n\t$]/g, ' ')) ||
  /(?:-----BEGIN|authorization\s*:|bearer\s+|(?:secret|token|password|api[_ -]?key)\s*[:=]|(?:op_(?:test|live|service|direct|admin|ops|recovery|invite)|creem_(?:live|test|claim)|github_pat|ghp|sk_live|sk_test)_|sk-[a-z0-9]{10})/i.test(
    value,
  );

export function sentence({ free, pack, cny, usd }, english) {
  const yuan = (cny / 100).toFixed(2),
    dollars = (usd / 100).toFixed(2);
  return english
    ? `Give each user ${free} free ${free === 1 ? 'use' : 'uses'}, then ${pack} ${pack === 1 ? 'credit' : 'credits'} for CNY ${yuan} via Alipay or USD ${dollars} via Creem.`
    : `每人终身免费 ${free} 次，每包 ${pack} 次，国内支付宝 ${yuan} 元，海外 Creem ${dollars} 美元。`;
}

// No free-form prompt text enters the shell. Only the four integers, a checked
// endpoint and a restricted suffix may vary, even for a pasted instruction.
export function buildCommand({
  text,
  demo,
  route = '',
  name = '',
  action = 'integrate',
  english = false,
}) {
  if (
    typeof text !== 'string' ||
    typeof name !== 'string' ||
    typeof route !== 'string' ||
    typeof demo !== 'boolean' ||
    !['integrate', 'check', 'verify'].includes(action)
  )
    return { error: 'invalid' };
  if ([text, route, name].some(hasSecret)) return { error: 'secret' };
  if (!demo && route && !validRoute(route)) return { error: 'route' };
  if (name && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) return { error: 'name' };
  try {
    const offer = parsePrompt(text);
    const line = sentence(offer, english);
    const command = [
      'npx https://onepay.runs-at.dev/cli.tgz integrate',
      demo ? '--demo' : route ? '--route ' + route : '',
      name ? '--name ' + name : '',
      '--prompt "' + line + '"',
      action === 'integrate' ? '' : '--' + action,
      '--json',
    ]
      .filter(Boolean)
      .join(' ');
    return { command, offer, demo, route: demo ? '/api/rewrite' : route, action };
  } catch (error) {
    return { error: 'quote', hint: error instanceof Error ? error.message : '' };
  }
}

export function matchReceipt(input, plan) {
  if (!plan?.command) return 'plan';
  if (typeof input !== 'string' || input.length > 16384) return 'invalid';
  if (hasSecret(input)) return 'secret';
  let report;
  try {
    report = JSON.parse(input);
  } catch {
    return 'invalid';
  }
  if (!report || typeof report !== 'object' || Array.isArray(report)) return 'invalid';
  if (report.error) {
    if (report.written === true) return 'retained';
    switch (report.error.code) {
      case 'incompatible_project':
      case 'source_blocked':
        return 'source';
      case 'missing_copy':
        return 'missing';
      case 'wrong_copy':
      case 'copy_diverged':
      case 'damaged_copy':
      case 'unsafe_copy':
        return 'copy';
      default:
        return 'failed';
    }
  }
  if (
    'billing' in report ||
    'stripe' in report ||
    'wechat' in report ||
    report.mode !== 'local' ||
    report.productionReady !== false ||
    report.executedApplication !== false ||
    !['next', 'express', 'hono'].includes(report.framework) ||
    !['server', 'browser'].includes(report.identity) ||
    typeof report.bridge !== 'boolean' ||
    typeof report.written !== 'boolean' ||
    report.copy !== 'primary' ||
    !validRoute(report.route) ||
    report.offer === null ||
    typeof report.offer !== 'object' ||
    Object.keys(report.offer).length !== 4
  )
    return 'invalid';
  if (
    (plan.route && report.route !== plan.route) ||
    (plan.demo && (report.framework !== 'next' || report.identity !== 'browser' || !report.bridge))
  )
    return 'endpoint';
  if (!Object.entries(plan.offer).every(([k, v]) => report.offer[k] === v)) return 'price';
  if (
    report.ready === true &&
    report.written === false &&
    !report.verified &&
    ['verified', 'missing'].includes(report.state)
  )
    return plan.action === 'check' ? 'checked' : 'preflight';
  if (plan.action === 'check' || (plan.action === 'verify' && report.written)) return 'action';
  if (
    report.verified !== true ||
    !Number.isSafeInteger(report.verifiedFiles) ||
    report.verifiedFiles < 1 ||
    report.acceptance?.source !== 'snapshot' ||
    report.acceptance?.sourceMatched !== true ||
    !Number.isSafeInteger(report.acceptance?.files?.compared) ||
    report.acceptance.files.compared < 1 ||
    report.simulations?.alipay !== 'passed' ||
    report.simulations?.creem !== 'passed'
  )
    return 'incomplete';
  return report.bridge ? 'passed' : 'manual';
}
