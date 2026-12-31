import ts from 'typescript';
import { posix } from 'node:path';

export function modulePath(from: string, to: string) {
  const name = posix.relative(posix.dirname(from), to.replace(/\.tsx?$/, ''));
  return name.startsWith('.') ? name : './' + name;
}

function parse(file: string, code: string) {
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  // createSourceFile's diagnostics are not part of the TS public type.
  if ((tree as ts.SourceFile & { parseDiagnostics?: unknown[] }).parseDiagnostics?.length)
    throw Error('源码语法异常，需先修复 TypeScript 语法。');
  return tree;
}

function visit(node: ts.Node, fn: (n: ts.Node) => void) {
  fn(node);
  ts.forEachChild(node, (n) => visit(n, fn));
}
function exported(node: ts.Statement) {
  return (
    ts.canHaveModifiers(node) &&
    ts.getModifiers(node)?.find((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}
function callable(tree: ts.SourceFile, name: string) {
  const matches = [];
  for (const stmt of tree.statements) {
    const exp = exported(stmt);
    if (!exp) continue;
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name && stmt.body && !stmt.asteriskToken)
      matches.push({ fn: stmt, identifier: stmt.name, exp });
    if (
      !ts.isVariableStatement(stmt) ||
      !(stmt.declarationList.flags & ts.NodeFlags.Const) ||
      stmt.declarationList.declarations.length !== 1
    )
      continue;
    const d = stmt.declarationList.declarations[0],
      fn = d.initializer;
    if (
      ts.isIdentifier(d.name) &&
      d.name.text === name &&
      fn &&
      (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
      !fn.asteriskToken
    )
      matches.push({ fn, identifier: d.name, exp });
  }
  if (
    matches.length !== 1 ||
    matches[0].fn.parameters.length > 1 ||
    matches[0].fn.parameters.some((p) => p.dotDotDotToken)
  )
    throw Error('需单独导出函数或 const 函数 ' + name + '，且最多接收一个请求参数。');
  return matches[0];
}

export function validateUserModule(file: string, code: string) {
  if (!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.ts$/.test(file))
    throw Error('身份模块必须为项目内的 .ts 相对路径。');
  const tree = parse(file, code);
  callable(tree, 'userFor');
  if (
    tree.statements.some(
      (s) =>
        ts.isExpressionStatement(s) &&
        ts.isStringLiteral(s.expression) &&
        s.expression.text === 'use client',
    )
  )
    throw Error('身份模块必须在服务端执行。');
}

export function guardRoute(file: string, code: string) {
  const tree = parse(file, code);
  const { exp, identifier } = callable(tree, 'POST');
  visit(tree, (n) => {
    if (
      ts.isIdentifier(n) &&
      ((n.text === 'POST' && n !== identifier) ||
        ['onePayOriginalPost', 'onePayWithBilling'].includes(n.text))
    )
      throw Error('发现同名、别名或重复引用，需人工确认处理函数。');
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === 'runtime' &&
      !(n.initializer && ts.isStringLiteral(n.initializer) && n.initializer.text === 'nodejs')
    )
      throw Error('只支持 Node.js 运行时。');
    if (
      ts.isIdentifier(n) &&
      [
        'ReadableStream',
        'TransformStream',
        'StreamingTextResponse',
        'toDataStreamResponse',
        'toTextStreamResponse',
        'toUIMessageStreamResponse',
      ].includes(n.text)
    )
      throw Error('流式处理器需人工定义成功与扣次时点。');
    if (ts.isStringLiteralLike(n) && /text\/event-stream|multipart\/form-data/i.test(n.text))
      throw Error('流式和表单接口暂不支持。');
    if (
      ts.isStringLiteralLike(n) &&
      /(?:^|\/)(?:billing|checkout|onepay|payment|payments)(?:\/|$)/i.test(n.text)
    )
      throw Error('该入口已有收费相关逻辑，需人工整合。');
  });
  // Edit only the two syntax tokens, preserving comments, imports and other methods.
  const body =
    code.slice(0, exp.getStart(tree)) +
    code.slice(exp.end, identifier.getStart(tree)) +
    'onePayOriginalPost' +
    code.slice(identifier.end);
  const runtime = modulePath(file, 'onepay/runtime');
  const guarded =
    body.trimEnd() +
    '\n\n// OnePay 0.3 · original business handler is private.\n' +
    "import { withBilling as onePayWithBilling } from '" +
    runtime +
    "';\n" +
    'export const POST = onePayWithBilling(onePayOriginalPost);\n';
  parse(file, guarded);
  return guarded;
}

export function addBridge(file: string, code: string, route: string) {
  const tree = parse(file, code);
  let count = 0,
    position = -1,
    conflict = false;
  visit(tree, (n) => {
    if (ts.isIdentifier(n) && n.text === 'OnePayBridge') conflict = true;
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText(tree) === 'body') {
      count++;
      position = n.closingElement.getStart(tree);
    }
  });
  if (count !== 1 || conflict) return;
  const path = modulePath(file, 'onepay/Bridge');
  const guarded =
    code.slice(0, position) +
    '<OnePayBridge route="' +
    route +
    '" />' +
    code.slice(position).trimEnd() +
    "\n\nimport OnePayBridge from '" +
    path +
    "';\n";
  parse(file, guarded);
  return guarded;
}
