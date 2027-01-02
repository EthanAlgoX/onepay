// <script src="/onepay/bridge.js" data-route="/api/rewrite"></script>
(() => {
  const route = document.currentScript?.dataset.route;
  if (!/^\/api\/[\w-]+(?:\/[\w-]+)*$/.test(route) || route === '/api/onepay') return;
  const previous = window.fetch.bind(window);
  let active = false;

  function checkout(signal, generatedId) {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', '选择模拟支付方式');
    dialog.style.cssText =
      'margin:auto;padding:0;border:none;border-radius:22px;width:min(94vw,448px);max-width:none;box-shadow:0 24px 80px #17132c38';
    const frame = document.createElement('iframe');
    frame.title = 'OnePay 模拟收银台';
    frame.referrerPolicy = 'no-referrer';
    // Never send the app's request, its query string, or a caller-provided key to the frame.
    frame.src = location.origin + '/onepay#' + generatedId;
    frame.style.cssText = 'border:0;display:block;width:100%;height:min(90dvh,420px)';
    dialog.append(frame);
    document.body.append(dialog);
    active = true;
    return new Promise((resolve) => {
      function finish(paid) {
        window.removeEventListener('message', receive);
        signal.removeEventListener('abort', cancel);
        dialog.onclose = null;
        dialog.remove();
        active = false;
        resolve(paid);
      }
      const cancel = () => finish(false);
      function receive(event) {
        if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
        if (event.data === 'onepay:paid') finish(true);
        if (event.data === 'onepay:cancel') cancel();
      }
      window.addEventListener('message', receive);
      signal.addEventListener('abort', cancel, { once: true });
      dialog.onclose = cancel;
      try {
        dialog.showModal();
      } catch {
        cancel();
      }
    });
  }

  window.fetch = async (input, init) => {
    const request = input instanceof Request;
    const method = init?.method ?? (request ? input.method : 'GET');
    if (method.toUpperCase() !== 'POST') return previous(input, init);
    const url = new URL(request ? input.url : input, document.baseURI);
    if (url.origin !== location.origin || url.pathname.replace(/\/$/, '') !== route)
      return previous(input, init);
    const req = new Request(input, init);
    const key = req.headers.get('Idempotency-Key') ?? req.headers.get('X-OnePay-Task-Id');
    const id = key ?? crypto.randomUUID();
    if (key === null) req.headers.set('Idempotency-Key', id);
    const retry = req.clone();
    const response = await previous(req);
    if (response.status !== 402 || response.redirected || req.credentials === 'omit') return response;
    const blocked = await response
      .clone()
      .json()
      .catch(() => null);
    if (
      blocked?.code !== 'ONEPAY_REQUIRED' ||
      blocked.taskId !== id ||
      blocked.payUrl !== '/onepay' ||
      active ||
      req.signal.aborted ||
      !document.body
    )
      return response;
    const paid = await checkout(req.signal, key === null ? id : '');
    return paid ? previous(retry) : response;
  };
})();
