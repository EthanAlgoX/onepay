// Shared by the local setup CLI and the browser wizard. An endpoint can
// originate in an untrusted filename. Never display or interpolate raw input.
const sensitive =
  /(?:op_(?:test|admin|direct|live|recovery|service|ops|invite|hook)_|whsec_|oplocal_|creem_(?:test|live|claim)_|ghp_|github_pat_|(?:sk|rk)_(?:test|live)_|(?:^|[^a-z0-9])sk-)[a-z0-9_-]{10,}/i;
const connectorSecret =
  /(?:op_(?:test|direct|admin|invite|ops|service|recovery|live|hook)_|whsec_|(?:sk|rk)_(?:live|test)_|creem_(?:live|test|claim)_|-----BEGIN|[A-Za-z0-9_-]{40,})/i;

export function safeAgentPath(value) {
  return typeof value === 'string' && !/[\x00-\x1f\x7f$]/.test(value) && !sensitive.test(value);
}

export function validRoute(value) {
  return (
    safeAgentPath(value) &&
    value.length <= 250 &&
    /^\/api\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(value) &&
    !connectorSecret.test(value)
  );
}
