const hosted = new Set(['https://onepay.runs-at.dev', 'https://onepay-beta.firmsaffron7.chatgpt.site']);
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const paymentPath = /^\/pay\/(prj_[a-f0-9]{32}\.[a-f0-9]{48})$/;
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// An explicit origin is a trusted deployment setting, never inferred from
// the supplied link. Accept only the exact URL emitted by the merchant UI.
export function getEmbedUrl(link, origin) {
  if (typeof link !== 'string' || link.length > 512) return null;
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (origin === undefined ? !hosted.has(url.origin) : origin !== url.origin) return null;
  const { hostname, protocol, pathname } = url;
  if (protocol !== 'https:' && !(protocol === 'http:' && loopback.has(hostname))) return null;
  if (url.port === '0' || hostname.length > 253) return null;
  if (!hostname.startsWith('[') && !hostname.split('.').every((s) => dnsLabel.test(s))) return null;
  // Comparing against the original input also excludes credentials, query
  // strings, fragments, whitespace and normalized dot segments.
  if (link !== url.origin + pathname) return null;
  const payment = paymentPath.exec(pathname);
  return payment ? url.origin + '/embed/' + payment[1] : null;
}
