import ts from 'typescript';
import { validRoute } from '../agent-route.mjs';
import { jsonFile, type Files } from './files';
import { modulePath } from './syntax';

export type NodeFramework = 'express' | 'hono';
type Match = { file: string; rewrite: () => string };
type Routes = { routes: string[]; issues: string[]; matches: Map<string, Match> };
const reject = (issue: string): Routes => ({ routes: [], issues: [issue], matches: new Map() });
const paymentPath = /\/(?:payments?|billing|checkout|alipay|stripe|creem|onepay)(?:[./_-]|$)/i;

function visit(node: ts.Node, check: (node: ts.Node) => void) {
  check(node);
  ts.forEachChild(node, (child) => visit(child, check));
}

function instances(tree: ts.SourceFile, framework: NodeFramework) {
  const factories = new Set<string>();
  for (const stmt of tree.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      !ts.isStringLiteral(stmt.moduleSpecifier) ||
      stmt.moduleSpecifier.text !== framework
    )
      continue;
    const clause = stmt.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (framework === 'express' && clause.name) factories.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const spec of bindings.elements) {
        const imported = (spec.propertyName ?? spec.name).text;
        if (!spec.isTypeOnly && imported === (framework === 'express' ? 'default' : 'Hono'))
          factories.add(spec.name.text);
      }
    }
  }
  const names: string[] = [];
  for (const stmt of tree.statements) {
    if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const { name, initializer: init } of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(name) || !init || !(ts.isCallExpression(init) || ts.isNewExpression(init)))
        continue;
      if (
        ts.isNewExpression(init) === (framework === 'hono') &&
        !init.arguments?.length &&
        ts.isIdentifier(init.expression) &&
        factories.has(init.expression.text)
      )
        names.push(name.text);
    }
  }
  return names;
}

// The Express wrapper buffers a single JSON response. Do not hand the response
// object to helpers, let aliases escape, or transmit bytes before settlement.
function property(node: ts.Node) {
  const p = node.parent;
  return ts.isPropertyAccessExpression(p) && p.expression === node && !p.questionDotToken
    ? p
    : undefined;
}
function invocation(node: ts.Node, methods: string[]) {
  const prop = property(node);
  if (!prop || !methods.includes(prop.name.text)) return;
  const call = prop.parent;
  if (ts.isCallExpression(call) && call.expression === prop && !call.questionDotToken) return call;
}
function owner(node: ts.Node) {
  let scope = node.parent;
  while (!ts.isFunctionLike(scope)) scope = scope.parent;
  return scope;
}
function supported(fn: ts.Expression, framework: NodeFramework) {
  const express = framework === 'express';
  if (
    !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) ||
    fn.asteriskToken ||
    fn.parameters.length !== (express ? 2 : 1) ||
    fn.parameters.some((p) => !ts.isIdentifier(p.name) || p.dotDotDotToken || p.initializer)
  )
    return false;
  const names = fn.parameters.map((p) => (p.name as ts.Identifier).text);
  if (new Set(names).size !== names.length) return false;
  const response = names.at(-1);
  let safe = true;
  const terminals = new Set<ts.Expression>();
  const returns: ts.ReturnStatement[] = [];
  visit(fn.body, (n) => {
    if (!safe) return;
    if (
      ts.isStringLiteralLike(n) &&
      (paymentPath.test(n.text) || /text\/event-stream|multipart\/form-data/i.test(n.text))
    )
      safe = false;
    if (ts.isReturnStatement(n) && owner(n) === fn) returns.push(n);
    if (!ts.isIdentifier(n)) return;
    if (
      ['arguments', 'ReadableStream', 'TransformStream', 'stream', 'streamSSE', 'streamText'].includes(
        n.text,
      )
    )
      safe = false;
    if (express && n.text === names[0]) {
      const prop = property(n);
      if (
        !prop ||
        !['body', 'query', 'params', 'headers', 'get', 'method', 'path'].includes(prop.name.text)
      )
        safe = false;
    }
    if (n.text !== response) return;
    if (!express && property(n)?.name.text === 'req') return;
    const status = express && invocation(n, ['status']);
    const sent = invocation(status || n, express ? ['json'] : ['json', 'text']);
    if ((status && status.arguments.length !== 1) || !sent || !sent.arguments.length) {
      safe = false;
      return;
    }
    const p = sent.parent;
    const lastSend =
      express && ts.isExpressionStatement(p) && ts.isBlock(p.parent) && p.parent.statements.at(-1) === p;
    if (owner(sent) !== fn || !(sent === fn.body || ts.isReturnStatement(p) || lastSend)) safe = false;
    else terminals.add(sent);
  });
  return (
    safe && terminals.size > 0 && returns.every((r) => !!r.expression && terminals.has(r.expression))
  );
}

function rewrite(tree: ts.SourceFile, app: string, stmt: ts.Statement, fn: ts.Expression) {
  const code = tree.text,
    start = stmt.getStart(tree),
    handler = fn.getStart(tree);
  const path = modulePath(tree.fileName, 'onepay/runtime.mjs');
  // Only insert tokens. Keep shebangs, comments, directive prologues and every
  // unrelated handler byte-for-byte, including the original line endings.
  return (
    code.slice(0, start) +
    'onePayMount(' +
    app +
    ');\n' +
    code.slice(start, handler) +
    'onePayGuard(' +
    code.slice(handler, fn.end) +
    ')' +
    code.slice(fn.end) +
    "\nimport { mount as onePayMount, guard as onePayGuard } from '" +
    path +
    "';\n"
  );
}

export function nodeRoutes(files: Files, framework: NodeFramework): Routes {
  const pkg = jsonFile(files, 'package.json');
  const main = typeof pkg.main === 'string' ? pkg.main.replace(/^\.\//, '') : '';
  const entries: { tree: ts.SourceFile; app: string }[] = [];
  for (const [file, content] of files) {
    if (
      !/^(?:src\/)?(?:index|app|server|main)\.m?[jt]s$/.test(file) &&
      !(
        file === main &&
        /^(?:src\/)?[\w-]+\.m?[jt]s$/.test(file) &&
        !/(?:^|[\/_-])(?:example|fixture|test|spec|sample|demo)s?[_.-]/i.test(file)
      )
    )
      continue;
    if (!/\.m[jt]s$/.test(file) && pkg.type !== 'module') continue;
    const tree = ts.createSourceFile(file, content.toString(), ts.ScriptTarget.Latest, true);
    if ((tree as ts.SourceFile & { parseDiagnostics?: unknown[] }).parseDiagnostics?.length)
      return reject('入口文件语法异常，请先修复原项目。');
    for (const app of instances(tree, framework)) entries.push({ tree, app });
  }
  if (!entries.length) return reject('需要 ESM 入口，在顶层用 const 创建 Express 或 Hono 应用。');
  if (entries.length > 1) return reject('发现多个应用实例，请只选择一个服务。');
  const [{ tree, app }] = entries;
  const matches = new Map<string, Match>();
  const seen = new Set<string>();
  let issue = '';
  visit(tree, (n) => {
    if (ts.isIdentifier(n) && ['onePayMount', 'onePayGuard'].includes(n.text))
      issue = '已存在同名的 OnePay 接口，请检查原项目。';
    // An alias or computed dispatch could register another handler for the
    // selected URL. Leave those applications to a manual integration.
    if (ts.isIdentifier(n) && n.text === app) {
      const parent = n.parent;
      if (
        (ts.isElementAccessExpression(parent) && parent.expression === n) ||
        (ts.isVariableDeclaration(parent) && parent.initializer === n) ||
        (ts.isPropertyAccessExpression(parent) &&
          parent.expression === n &&
          parent.name.text === 'post' &&
          !ts.isCallExpression(parent.parent))
      )
        issue = '检测到动态注册或路由别名，请人工核对。';
    }
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
    const prop = n.expression;
    if (!ts.isIdentifier(prop.expression) || prop.expression.text !== app) return;
    const method = prop.name.text;
    const [path, fn] = n.arguments;
    const route = path && ts.isStringLiteralLike(path) ? path.text : undefined;
    if (route && paymentPath.test(route)) issue = '已有支付相关路由，请先检查收费边界。';
    if (['all', 'route', 'basePath', 'on'].includes(method)) issue = '路由挂载方式需要人工确认。';
    if (method !== 'post') return;
    const stmt = n.parent;
    if (
      !route ||
      !ts.isExpressionStatement(stmt) ||
      stmt.parent !== tree ||
      prop.questionDotToken ||
      n.questionDotToken ||
      /[:*?()[\]{}]/.test(route)
    ) {
      issue = '动态、链式或嵌套路由需要人工确认。';
      return;
    }
    const key = route.toLowerCase().replace(/\/$/, '');
    if (seen.has(key)) issue = '存在重复 POST 路由，请先消除歧义。';
    seen.add(key);
    if (n.arguments.length !== 2 || !validRoute(route) || !supported(fn, framework)) return;
    matches.set(route, { file: tree.fileName, rewrite: () => rewrite(tree, app, stmt, fn) });
  });
  if (issue) return reject(issue);
  return { routes: [...matches.keys()].sort(), issues: [], matches };
}
