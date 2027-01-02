# 用 AI 编程工具给已有项目加模拟收费

[在线选择开发工具](https://onepay.runs-at.dev/integrations) · [查看支持的项目和限制](connect.md) · [云端 MCP 接入](../packages/mcp/README.md)

先在自己的电脑上试用。用一条命令创建独立工作区，打开它，再给助手发一句定价指令。OnePay 会给 Next.js、Express 或 Hono 项目的**新副本**加上免费试用、次数包和支付宝、Creem 模拟收银台。无需 OnePay 账号或支付密钥。原项目不改动。

[![选择开发工具，复制接入命令与中文指令](images/ai-integrations.png)](https://onepay.runs-at.dev/integrations)

## 先选你需要的工具

| 目标 | 入口 | 结果 |
| --- | --- | --- |
| 直接给项目加模拟收费 | [中文接入页](https://onepay.runs-at.dev/start) · [English setup](https://onepay.runs-at.dev/en/start) | 复制 `integrate` 命令，在本机生成并验收副本。可把 JSON 回执贴回页面核对 |
| 在编程助手中确认后生成 | 下方的 `init --client` | 本机工作区保留 `onepay_check_connect` 和 `onepay_connect` 两个工具 |
| 用 MCP 一次完成接入和验收，按需修复 | [配置源码版 workflow.js](agent-repair.md) | 使用 `onepay_integrate`，需要修复时另行调用 `onepay_repair` |
| 希望直接在 VS Code 中操作 | [安装 OnePay Connect 0.2.0](../packages/vscode/README.md) | 发现 POST 路由、确认生成、按清单验证副本 |

**VS Code** 用户可从 [v2.1.0 发布页](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0) 下载 `onepay-connect-0.2.0.vsix`，按[校验步骤](cli.md#安装一次重复使用)核对文件，在桌面版 VS Code 1.85+ 选择 **从 VSIX 安装**。插件需要可信的本机 OnePay 源码仓库，先在仓库根目录运行 `npm ci`。

打开自己的应用目录，运行 **OnePay: 检查项目与 POST 路由** 和 **OnePay: 一句话接入模拟收费**，首次使用按提示指定 OnePay 仓库和 Node 程序。Next.js、Express 5 和 Hono 4 均支持本地模拟，只有 Next.js 可选云端测试。打开生成的副本可运行 **OnePay: 验证已有副本** 核验清单。要比对原项目并演练两个渠道，请从原项目使用 `integrate` 命令或 `onepay_integrate` 工具生成并验收独立副本。

## 用发布包接入

在自己可信的 Next.js、Express 或 Hono 项目根目录运行以下命令。需要 Node.js 22.13+、npm 和可写的上级目录。首次运行前可在 [GitHub Release](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0) 核对版本和 SHA-256。请保留完整下载地址，npm 上的同名包属于其他项目。

```sh
npx https://onepay.runs-at.dev/cli.tgz init
```

1. 选择 Cursor、Claude Code、Codex CLI 或 Gemini CLI，也可以选 **5**，在终端输入一句[中文或英文报价](quotes.md)直接生成副本。
2. 若检测到多个可用的静态 POST 接口，按序号选择一个。若预检失败，请检查[项目要求](../README.md#我的项目能用吗)。
3. 使用 AI 客户端时，打开新建的 `workspace`，按下文第 2、3 步核对服务并发出指令。选择直接生成时，可以立即检查 `paid/onepay/README.md`。

假设项目名为 `my-app`，默认会得到以下目录。每个工作区只授权一个接口和一个副本路径。

```text
my-app/                   原项目，保持不变
my-app-onepay/
├── workspace/            AI 客户端的本地配置
├── runtime/              本地 MCP 服务，清理 npx 缓存后仍可用
└── paid/                 确认生成后出现的独立副本
```

| 在命令末尾追加 | 效果 |
| --- | --- |
| `--client codex --route /api/rewrite` | 跳过交互选择。客户端可换为 `cursor`、`claude` 或 `gemini` |
| `--prompt '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'` | 直接在本地生成副本，省略工作区及 MCP 服务 |
| `--name demo2` | 输出到 `my-app-onepay-demo2`，便于试另一份报价 |
| `--demo` | 在空目录中直接生成 `./copylab-onepay/paid`，[运行 CopyLab](../README.md#本机运行-copylab) |

若要用助手处理示例，在空目录运行 `npx https://onepay.runs-at.dev/cli.tgz init --client codex --demo`。工作区为 `copylab-onepay/workspace`，示例源保留在 `copylab-onepay/sample`，生成后审阅 `copylab-onepay/paid`。

[CLI 安装与自动化](cli.md)介绍了 JSON 预检、接口识别以及 Express 和 Hono 示例。发布包只提供本地模拟。运行时请勿输入密钥。OnePay 不会自动安装业务依赖、执行项目脚本或变更全局配置。原项目或 Node 移动后需要用新名称重新生成工作区。移除时先关闭助手，核对并移走需要保留的副本，再删除自己创建的输出目录。

## 1. 从源码准备工作区

以下安装命令供从源码运行的开发者使用。已使用发布包的用户可跳到第 2 步。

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
| [Cursor](https://onepay.runs-at.dev/integrations#cursor) | `npm run ai -- cursor` | `build/onepay-cursor` | `.cursor/mcp.json` |
| [Claude Code](https://onepay.runs-at.dev/integrations#claude) | `npm run ai -- claude` | `build/onepay-claude` | `.mcp.json` |
| [Codex CLI](https://onepay.runs-at.dev/integrations#codex) | `npm run ai -- codex` | `build/onepay-codex` | `.codex/config.toml` |
| [Gemini CLI](https://onepay.runs-at.dev/integrations#gemini) | `npm run ai -- gemini` | `build/onepay-gemini` | `.gemini/settings.json` |

**换成自己的项目**时，加 `--ask` 并按终端提示输入本机目录。只选择可信的应用目录，避免包含私人资料或真实凭据。如果有多个可接入的静态 POST 接口，终端按路径排序并列出候选项。输入序号只绑定一个接口，回车取消。输入无效序号、取消或中断选择都不会创建工作区和应用副本。已知目标时，可用 `--route` 跳过选择。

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

企业策略、本机沙箱或旧版本客户端可能限制本地 MCP。云端项目、微信和月订阅请使用[云端接入向导](https://onepay.runs-at.dev/developer)。本地专用入口忽略继承的 OnePay 云端配置，不需要在聊天中提供任何密钥。

## 3. 发送一句话

> 请先调用 onepay_check_connect，预检通过后调用 onepay_connect，为原项目生成独立的模拟收费副本。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

确认预检结果为 `ready: true`、`mode: "local"`，检查报价和接口。生成成功会返回 `verified: true`。打开终端提示的副本目录，例如发布包生成的 `my-app-onepay/paid` 或从源码生成的 `build/paid-cursor`。先检查副本及其 `onepay/README.md`，再安装依赖和运行。未自动接入弹窗时，按副本说明手动接入或打开 `/onepay` 模拟购买。

每个输出目录只能生成一次。助手的其他工具可能具有独立权限，请勿授予无关的执行或写入权限。模拟交易不能用于真实商品交付。

## 4. 验证模拟支付

若用发布包生成了 CopyLab，进入 `copylab-onepay/paid`，审阅后执行 `npm install` 和 `npm run dev`。若从源码使用内置 CopyLab 和默认报价，在没有支付密钥的终端中从 OnePay 根目录运行以下命令。这里以 Cursor 为例，其他工具可直接在[工具接入页](https://onepay.runs-at.dev/integrations)复制对应的启动命令。添加过 `--name` 时，以终端输出的副本目录为准。

```sh
cd build/paid-cursor && npm install && npm run dev
```

打开 [CopyLab](http://127.0.0.1:3192/)，点 **精简文案**，第一次免费。点 **换个示例** 后再次精简。选择支付宝或 Creem，确认模拟付款。任务会自动继续，打开[订单页](http://127.0.0.1:3192/onepay)检查是否剩余 **19 次**。用新的浏览器会话可以测试另一渠道。

自己的项目请按副本的依赖管理器、启动脚本和端口进行测试。核对选中的接口在额度耗尽时返回 402，模拟付款成功后重试同一任务只扣一次。

## 重试与移除

以下命令仅适用于从源码运行的工作区。发布包的移除方式见[用发布包接入](#用发布包接入)。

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
