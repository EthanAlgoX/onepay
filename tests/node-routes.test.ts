import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { nodeRoutes } from '../lib/integration/node-routes';

function files(code: string, entry = 'server.js', pkg: Record<string, string> = { type: 'module' }) {
  return new Map([
    ['package.json', Buffer.from(JSON.stringify(pkg))],
    [entry, Buffer.from(code)],
  ]);
}
const express = "import express from 'express';const app = express();\n";
const hono = "import {Hono as Web} from 'hono';const api = new Web();\n";
const post = "app.post('/api/work', (req, res) => res.json(req.body));";

test('Express only wraps the selected static handler and preserves original code and comments', () => {
  const intro =
    '#!/usr/bin/env node\n' +
    express +
    "app.use(express.json());\nthrow Error('do not run');\n// " +
    post +
    '\n';
  const chosen =
    'async (request, reply) => { if (!request.body) return reply.status(400).json({error:true}); reply.json(request.body); }';
  const code =
    intro + post + "\napp.post('/api/copy', /* original */ " + chosen + ');\nexport default app;';
  const input = files(code, 'src/server.mjs', {});
  input.set('test/index.mjs', Buffer.from(express + post));
  input.set('examples/app.mjs', Buffer.from(express + post));
  input.set('src/server.test.mjs', Buffer.from(express + post));
  const result = nodeRoutes(input, 'express');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.routes, ['/api/copy', '/api/work']);
  const m = result.matches.get('/api/copy')!;
  assert.equal(m.file, 'src/server.mjs');
  const edited = m.rewrite();
  assert.ok(
    edited.startsWith(
      intro +
        post +
        "\nonePayMount(app);\napp.post('/api/copy', /* original */ onePayGuard(" +
        chosen +
        '));',
    ),
  );
  assert.ok(edited.includes("from '../onepay/runtime.mjs'"));
  assert.equal(input.get(m.file)?.toString(), code);
  assert.equal(m.rewrite(), edited);
  assert.ok(nodeRoutes(files(edited, m.file), 'express').issues.length);
});

test('Hono supports inline buffered JSON and text on a single ESM app, including package main and TS annotations', () => {
  const code =
    hono +
    "api.post('/api/upper', async (c: Context) => { const body = await c.req.json(); return c.json({ text: body.text }); });\n" +
    "api.post('/api/v1/text', function(ctx){ return ctx.text('done') });\nexport default api;";
  const result = nodeRoutes(files(code, 'service.mts', { main: './service.mts' }), 'hono');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.routes, ['/api/upper', '/api/v1/text']);
  const edited = result.matches.get('/api/upper')!.rewrite();
  assert.ok(edited.includes('onePayMount(api);'));
  assert.ok(edited.includes('onePayGuard(async (c: Context)'));
  assert.ok(edited.includes("from './onepay/runtime.mjs'"));
  assert.equal(
    ts.transpileModule(edited, { fileName: 'service.mts', reportDiagnostics: true }).diagnostics?.length,
    0,
  );
});

test('unsupported handlers, raw response access and escaping aliases are excluded from available routes', () => {
  for (const handler of [
    'handler',
    "async (req,res)=>res.json(await fetch('/api/checkout'))",
    'before, (req,res)=>res.json({})',
    '(req,res,next)=>next()',
    '(req,res)=>res.send(req.body)',
    '(req,res)=>{res.write("test");res.json({})}',
    '(req,res)=>{const alias=res;return res.json({})}',
    '(req,res)=>{req.res.end();return res.json({})}',
    '(req,res)=>{const other=req;return res.json({})}',
    '(req,res)=>{setTimeout(()=>res.json({}),100)}',
    '(req,res)=>{if(req.query.a)return res.json({});return new Response("x")}',
    'function(req,res){ arguments[1].end(); return res.json({}) }',
  ]) {
    const result = nodeRoutes(
      files(express + post + "app.post('/api/unsafe', " + handler + ');'),
      'express',
    );
    assert.deepEqual(result.routes, ['/api/work'], handler);
  }
  for (const handler of [
    'async (c,next)=>{await next();return c.json({})}',
    'c=>stream(c,tx)',
    'c=>c.body(new ReadableStream())',
    'c=>{c.header("x","foo");return c.text("x")}',
    'c=>{const alias=c; return c.json({})}',
    'c=>{if(c.req.query("x")) return c.text("x");return fetch("https://example.invalid")}',
  ]) {
    assert.deepEqual(
      nodeRoutes(files(hono + "api.post('/api/x', " + handler + ');'), 'hono').routes,
      [],
      handler,
    );
  }
});

test('ambiguous source, existing payment routes and parse errors fail closed with fixed diagnostics', () => {
  for (const tail of [
    post,
    "app.post('/API/Work/', handler)",
    "app.get('/onepay', handler)",
    "app.use('/onepay/bridge.js', handler)",
    "app.post('/api/onepay',handler)",
    "app.post('/api/checkout',handler)",
    "app.post('/api/:dynamic',handler)",
    "app.route('/api/work').post(handler)",
    'app.post(variable,handler)',
    "app['post']('/api/work',handler)",
    "const alias=app; alias.post('/api/work',handler)",
    'const otherPost=app.post.bind(app)',
    'const other=express();',
    'const onePayGuard=1;',
    'const onePayMount=1;',
    'const bad = (',
  ]) {
    const result = nodeRoutes(files(express + post + '\n' + tail + '\n// PRIVATE-SOURCE'), 'express');
    assert.ok(result.issues.length, tail);
    assert.equal(result.matches.size, 0);
    assert.doesNotMatch(result.issues.join(' '), /PRIVATE-SOURCE/);
  }
  const two = files(express + post);
  two.set('src/index.js', Buffer.from(express + post));
  assert.ok(nodeRoutes(two, 'express').issues.length);
  for (const input of [
    files('const app = express();' + post),
    files(express + post, 'server.js', { type: 'commonjs' }),
    files(express + post, 'example/server.js'),
    files(express + post, 'src/demo.js', { type: 'module', main: 'src/demo.js' }),
    files(express + post, 'index.cjs'),
  ])
    assert.equal(nodeRoutes(input, 'express').matches.size, 0);
  assert.deepEqual(
    nodeRoutes(
      files(express + "app.post('/api/ghp_syntheticvalue', (req,res)=>res.json({}));"),
      'express',
    ).routes,
    [],
  );
});
