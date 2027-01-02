// Common local-only setup for the source checkout and the standalone CLI.
import { validRoute } from '../../lib/agent-route.mjs';
export { clients, prompt, SetupError, requireThat, selectRoute, encode, check, showInstructions };

const clients = {
  cursor: '.cursor/mcp.json',
  claude: '.mcp.json',
  codex: '.codex/config.toml',
  gemini: '.gemini/settings.json',
};
const prompt = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';

class SetupError extends Error {}
function requireThat(condition, message) {
  if (!condition) throw new SetupError(message);
}
async function selectRoute(info, question) {
  requireThat(
    !info.issues.length && info.routes.length,
    '项目预检未通过。请检查 Next.js App Router 和静态 POST 接口。',
  );
  const routes = info.routes.filter(validRoute).sort();
  requireThat(routes.length, '未找到可安全显示的接口。请核对路由长度及是否包含凭据。');
  if (info.routes.length === 1) return;
  console.log('发现多个静态 POST 接口。请选择一个需要收费的接口，其他接口保持原样。');
  routes.forEach((route, i) => console.log(`  ${i + 1}. ${route}`));
  const selection = await question('输入接口序号，直接回车取消');
  requireThat(selection, '已取消选择，未写入配置。');
  requireThat(
    /^[1-9][0-9]*$/.test(selection) && Number(selection) <= routes.length,
    '接口序号无效，未写入配置。',
  );
  return routes[Number(selection) - 1];
}
function encode(tool, { command, args }) {
  if (tool === 'codex')
    return (
      '[mcp_servers.onepay-connect]\ncommand = ' +
      JSON.stringify(command) +
      '\nargs = ' +
      JSON.stringify(args) +
      '\n'
    );
  const server = tool === 'gemini' ? { command, args } : { type: 'stdio', command, args };
  return JSON.stringify({ mcpServers: { 'onepay-connect': server } }, null, 2) + '\n';
}
async function check(
  server,
  failureMessage = 'MCP 预检无法启动。请在 OnePay 根目录执行 npm ci 和 npm --prefix packages/mcp ci --ignore-scripts。',
) {
  let client;
  try {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    client = new Client({ name: 'onepay-ai-setup', version: '0.8.0' });
    await client.connect(new StdioClientTransport({ ...server, stderr: 'ignore' }));
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    requireThat(
      names.join(',') === 'onepay_check_connect,onepay_connect' &&
        tools.every((t) => t.annotations?.openWorldHint === false),
      '请核对本地 MCP 服务和依赖版本。',
    );
    const { structuredContent: data } = await client.callTool({
      name: 'onepay_check_connect',
      arguments: { prompt },
    });
    requireThat(
      data?.ready && data.mode === 'local' && validRoute(data.route),
      '项目预检未通过。请检查依赖、Next.js App Router 和静态 POST 接口。存在多个接口时，请加 --route /api/rewrite 指定实际接口。',
    );
    return data.route;
  } catch (error) {
    if (error instanceof SetupError) throw error;
    throw new SetupError(failureMessage);
  } finally {
    await client?.close();
  }
}

function showInstructions(tool) {
  if (tool === 'codex')
    console.log(
      '从上述目录启动 Codex，审查父级仓库及工作区配置。仅信任经核对的项目。用 codex mcp list 检查服务。',
    );
  console.log(
    '审阅并允许 onepay-connect 后，可以发送以下指令。\n请先调用 onepay_check_connect，预检通过后调用 onepay_connect，为原项目生成独立的模拟收费副本。' +
      prompt,
  );
}
