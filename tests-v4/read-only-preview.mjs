import assert from 'node:assert/strict';

// The hosted edge injects its own browser check. Track it separately while
// blocking every non-GET request and every request to another origin.
export async function watchPreview(page, base) {
  const errors = [],
    writes = [];
  let platformChecks = 0;
  page.on('pageerror', (e) => errors.push(e.name));
  await page.context().route('**/*', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET') return url.origin === base ? route.continue() : route.abort();
    if (
      base === 'https://onepay-beta.firmsaffron7.chatgpt.site' &&
      url.origin === base &&
      req.method() === 'POST' &&
      req.resourceType() === 'xhr' &&
      url.pathname.startsWith('/cdn-cgi/challenge-platform/')
    )
      platformChecks++;
    else writes.push(req.method());
    return route.abort();
  });
  return () => {
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
    if (platformChecks) console.log('Blocked hosting-layer checks:', platformChecks);
  };
}
