import { getEmbedUrl } from './index.js';

// Both frameworks use the same tag and closed attribute list. No srcdoc,
// custom handlers, arbitrary attributes, or secrets pass through to the DOM.
export function checkout(h, props) {
  const src = getEmbedUrl(props.link, props.origin);
  if (!src) return h('span', { role: 'alert' }, 'OnePay 模拟收银台不可用，请核对支付链接。');
  return h('iframe', {
    src,
    title: 'OnePay 模拟收银台',
    width: '100%',
    height: 680,
    style: { border: 0, maxWidth: '460px' },
    loading: 'lazy',
    referrerPolicy: 'no-referrer',
    // The quote posts back to its own origin. Confirmation opens a separate
    // top-level tab with a first-party guest identity and no parent access.
    sandbox: 'allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox',
  });
}
