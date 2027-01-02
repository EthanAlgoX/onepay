import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { getEmbedUrl } from '@onepay-dev/checkout';
import { OnePayCheckout as ReactCheckout } from '@onepay-dev/checkout/react';
import { OnePayCheckout as VueCheckout } from '@onepay-dev/checkout/vue';

const primary = 'https://onepay.runs-at.dev';
const alternate = 'https://onepay-beta.firmsaffron7.chatgpt.site';
const own = 'https://billing.example.com';
const key = 'op_test_' + '0'.repeat(64);
const id = 'prj_' + 'a'.repeat(32) + '.' + 'b'.repeat(48);
const path = '/pay/' + id;
const link = primary + path;

test('the two hosted origins are trusted by default with their original paths', () => {
  for (const origin of [primary, alternate]) {
    assert.equal(getEmbedUrl(origin + path), origin + '/embed/' + id);
  }
  for (const other of [own, primary + '.example.org', 'https://onepay.runs-at.dev:8081']) {
    assert.equal(getEmbedUrl(other + path), null);
  }
});

test('self-hosting requires a canonical origin pinned by the application', () => {
  for (const origin of [
    own,
    own + ':8443',
    'http://127.0.0.1:5185',
    'http://localhost:9876',
    'http://[::1]:5000',
  ]) {
    assert.equal(getEmbedUrl(origin + path), null);
    assert.equal(getEmbedUrl(origin + path, origin), origin + '/embed/' + id);
    assert.equal(getEmbedUrl(link, origin), null);
  }
  for (const invalid of [own + '/', own + '/path', own + '?x=1', undefined, true, [own], null]) {
    assert.equal(getEmbedUrl(own + path, invalid), null);
  }
  for (const origin of [
    'http://billing.example.com',
    'http://localhost.test:8080',
    'http://127.1',
    'http://127.0.0.2',
    'http://localhost:0',
    'https://billing..example.com',
    'https://app.example.com.',
    'ftp://localhost',
    'https://user@app.example',
    'https://user:password@app.example',
  ]) {
    assert.equal(getEmbedUrl(origin + path, origin), null);
  }
});

test('reject credentials, query strings, fragments, alternate routes and normalization tricks', () => {
  for (const input of [
    key,
    null,
    false,
    42,
    {},
    [],
    new URL(link),
    link + '?',
    link + '#',
    link + '?key=' + key,
    link + '#secret',
    link + '/',
    link.slice(0, -1),
    link.replace('prj_', 'prj_A'),
    link.replace('prj_', 'PRJ_'),
    link.replace('prj_', 'prj_%20'),
    primary + '/checkout/' + id,
    primary + '/embed/' + id,
    primary + '/x/..' + path,
    primary + '/%2E/' + path.slice(1),
    primary + '\\pay\\' + id,
    primary + ':443' + path,
    primary.replace('https://', 'https://user:password@') + path,
    '//' + link.slice(8),
    'javascript:alert(1)',
    'data:text/html,<' + key + '>',
    '\n' + link,
    link + '\t',
    link + '" onload="alert(1)',
    ' '.repeat(5000),
  ])
    assert.equal(getEmbedUrl(input), null);
});

const renderers = {
  React: (props) => renderToStaticMarkup(createElement(ReactCheckout, props)),
  Vue: (props) => renderToString(createSSRApp({ render: () => h(VueCheckout, props) })),
};

for (const [name, render] of Object.entries(renderers)) {
  test(name + ' renders one iframe and ignores extra attributes and HTML', async () => {
    const html = await render({
      link: own + path,
      origin: own,
      src: 'https://outside.example',
      srcdoc: '<script></script>',
      apiKey: key,
      title: key,
      sandbox: 'allow-scripts',
      style: { background: 'red' },
      id: key,
    });
    assert.equal(html.match(/<iframe/g)?.length, 1);
    assert.ok(html.includes('src="' + own + '/embed/' + id + '"'));
    assert.match(html, /title="OnePay 模拟收银台"/);
    assert.match(html, /referrerpolicy="no-referrer"/i);
    assert.match(html, /loading="lazy"/);
    assert.match(
      html,
      /sandbox="allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox"/,
    );
    assert.doesNotMatch(html, /outside|script|op_test|srcdoc|background|\/pay\//i);
  });
  test(name + ' fails closed without reflecting a credential or malformed link', async () => {
    for (const props of [
      {},
      { link: key },
      { link: link + '?secret=' + key },
      { link: own + path },
      { link, origin: key },
    ]) {
      const html = await render(props);
      assert.match(html, /role="alert"/);
      assert.doesNotMatch(html, /iframe|src=|op_test|https?:/);
    }
  });
}
