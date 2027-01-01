# 用 AI 编程工具给已有项目加模拟收费

[在线选择开发工具](https://onepay-beta.firmsaffron7.chatgpt.site/integrations) · [查看支持的项目和限制](connect.md) · [云端 MCP 接入](../packages/mcp/README.md)

先在自己的电脑上试用。用一条命令创建独立工作区，打开它，再给助手发一句定价指令。OnePay 会给 TypeScript Next.js App Router 项目的**新副本**加上免费试用、次数包和支付宝、Creem 模拟收银台。无需 OnePay 账号或支付密钥。原项目不改动。

[![选择开发工具，复制接入命令与中文指令](images/ai-integrations.png)](https://onepay-beta.firmsaffron7.chatgpt.site/integrations)

## 1. 准备本地工作区

准备 Node.js 22.13+、npm 和你已有的 AI 编程工具。[下载源码](https://github.com/EthanAlgoX/onepay/archive/refs/heads/main.zip)并解压。请在新解压的 OnePay 根目录里运行命令。首次安装会重建当前 OnePay 及其 MCP 包的依赖目录。

以 Cursor 和自带的 CopyLab 为例，支持 `&&` 的终端可以直接运行一行。

```sh
npm ci && npm --prefix packages/mcp ci --ignore-scripts && npm run ai -- cursor
```

也可以分开运行以下两条，再从表格中选一条接入命令。

```sh
npm ci
npm --prefix packages/mcp ci --ignore-scripts
```

| 客户端 | 接入命令 | 打开的工作区 | 其中的配置文件 |
| --- | --- | --- | --- |
| [Cursor](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#cursor) | `npm run ai -- cursor` | `build/onepay-cursor` | `.cursor/mcp.json` |
| [Claude Code](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#claude) | `npm run ai -- claude` | `build/onepay-claude` | `.mcp.json` |
| [Codex CLI](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#codex) | `npm run ai -- codex` | `build/onepay-codex` | `.codex/config.toml` |
| [Gemini CLI](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#gemini) | `npm run ai -- gemini` | `build/onepay-gemini` | `.gemini/settings.json` |

**换成自己的项目**时，加 `--ask` 并按终端提示输入本机目录。只选择可信的应用目录，避免包含私人资料或真实凭据。若目录下有多个受支持的静态 POST 接口，使用 `--route` 指定其中一个。

```sh
npm run ai -- claude --ask
```

脚本或自动化流程可以显式指定路径和工作区名称。下例假设目标工程和 OnePay 在同级目录，选用已有的 `/api/rewrite` 接口。

```sh
npm run ai -- codex --project "../my app" --route /api/rewrite --name rewrite
```

运行后会得到 `build/onepay-codex-rewrite`。`--name` 允许 1 至 32 个小写英文字母、数字或连字符，首字符不能是连字符。

## 2. 核对并允许本地服务

接入命令启动本地 stdio 服务，确认只有 `onepay_check_connect` 和 `onepay_connect` 两个工具，并调用前者做只读预检。预检通过后创建专用工作区，随后退出。它不登录客户端、不写全局配置、不安装 AI 工具、不运行原项目，也不生成付费副本。

在开发工具中**单独打开终端显示的工作区目录**。配置含有本机 Node 路径、OnePay 启动文件、预授权的源目录、输出目录及可选路由。请勿公开这些文件。审阅配置后再允许 `onepay-connect`，不要通过关闭信任检查解决配置问题。

- **[Cursor](https://cursor.com/docs/context/mcp)**　选择本机工作区，查看 MCP 设置并确认已启用服务。云端执行器无法直接使用本机路径。
- **[Claude Code](https://code.claude.com/docs/en/mcp)**　进入工作区并运行 `claude`，在交互会话中审阅项目级 MCP 配置。可用 `/mcp` 检查服务。
- **[Codex CLI](https://developers.openai.com/codex/mcp)**　进入工作区并运行 `codex`。Codex 只加载[受信任项目的配置层](https://developers.openai.com/codex/config-basic)。如果从源码 ZIP 解压且没有 Git 仓库，请在实际生成的工作区目录内确认信任。如果是克隆的仓库，还应核对[父级配置和项目根目录](https://developers.openai.com/codex/config-advanced)。可在同一目录运行 `codex mcp list` 确认启用了 `onepay-connect`。
- **[Gemini CLI](https://geminicli.com/docs/tools/mcp-server/)**　进入工作区并运行 `gemini`，按提示核对[文件夹信任](https://geminicli.com/docs/cli/trusted-folders/)。受限模式可能不读取[项目设置](https://geminicli.com/docs/reference/configuration/)。可用 `/mcp` 检查服务。

企业策略、本机沙箱或旧版本客户端可能限制本地 MCP。云端项目、微信和月订阅请使用[云端接入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer)。本地专用入口忽略继承的 OnePay 云端配置，不需要在聊天中提供任何密钥。

## 3. 发送一句话

> 请先调用 onepay_check_connect，预检通过后调用 onepay_connect，为原项目生成独立的模拟收费副本。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

确认预检结果为 `ready: true`、`mode: "local"`，检查报价和接口。生成成功会返回 `verified: true`。打开终端提示的副本目录，如 `build/paid-cursor` 或 `build/paid-codex-rewrite`。先检查副本及其 `onepay/README.md`，再安装依赖和运行。未自动接入弹窗时，按副本说明手动接入或打开 `/onepay` 模拟购买。

每个输出目录只能生成一次。助手的其他工具可能具有独立权限，请勿授予无关的执行或写入权限。模拟交易不能用于真实商品交付。

## 重试与移除

在生成副本前，相同命令可以重复预检。若目录已被占用或配置有改动，命令会停止，不覆盖已有文件。要再试一次，加新名称，例如 `npm run ai -- cursor --name demo2`。路径中请勿使用变量、疑似密钥或以符号链接指向的项目目录。

关闭助手，在原 OnePay 根目录运行与你的工作区对应的移除命令。

```sh
npm run ai -- cursor --remove
npm run ai -- codex --name rewrite --remove
```

移除时仅删除原样保留的工作区 MCP 配置及 `.onepay-mcp` 校验标记，保留原工程、生成的应用副本和额外文件。若配置被编辑过，工具会拒绝自动删除。客户端自己保存的信任或审批记录由该客户端管理。

## 开发者验收

```sh
npm run test:mcp
```

测试在临时目录中生成四种配置，用官方 MCP SDK 按配置启动真实本机服务，预检并生成模拟收费副本，覆盖重复运行、拒绝覆盖和安全移除。它不启动原生 AI 客户端，不依赖外部模型或支付账号。
