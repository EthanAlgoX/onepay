# 用一条命令安装 OnePay 本机助手

[工作台生成任务](https://onepay.runs-at.dev/merchant#agent-handoff) · [核对 AI 回执](agent-handoff.md) · [接入与恢复应用副本](agent-repair.md) · [回到首页](../README.md)

适合 Next.js App Router、Express 5 和 Hono 4 的**本机双渠道次数包演练**。可选 Codex CLI、Cursor、Claude Code 或 Gemini CLI。安装器为已有的编程助手创建独立 MCP 工作区，助手软件需要事先安装。整个演练不登录支付宝，不连接支付网关，不需要支付密钥。

## 先用演示项目跑通

准备 Node.js 22.13+、npm 和可信的 [OnePay 源码](https://github.com/EthanAlgoX/onepay)。在 OnePay 根目录执行以下命令。

```sh
npm run ai:install -- codex --deps
```

不指定 `--project` 时，使用仓库内的 CopyLab。首次加 `--deps` 可从 npm 下载 OnePay 和 MCP 服务所需的依赖。安装器根据两份锁文件运行 `npm ci --ignore-scripts`，只处理尚不存在的依赖目录。已有依赖可省略该参数。不会在你的应用目录运行 npm 或启动应用。

安装器启动本机 MCP stdio 服务，核对五个工具，调用只读的 `onepay_plan` 预检原项目。通过后写入工作区配置，尚未生成收费副本。用选定的助手打开命令输出的工作区，审阅并信任该工作区配置，按需重启助手。

| 助手 | 命令参数 | 默认工作区 | 自动生成的配置 |
| --- | --- | --- | --- |
| Codex CLI | `codex` | `build/onepay-workflow-codex` | `.codex/config.toml` |
| Cursor | `cursor` | `build/onepay-workflow-cursor` | `.cursor/mcp.json` |
| Claude Code | `claude` | `build/onepay-workflow-claude` | `.mcp.json` |
| Gemini CLI | `gemini` | `build/onepay-workflow-gemini` | `.gemini/settings.json` |

确认有 `onepay_plan`、`onepay_integrate`、`onepay_apply`、`onepay_verify` 和 `onepay_repair` 后，发给助手下面这句话。

> 请先调用 onepay_plan 检查当前项目，通过后调用 onepay_integrate 生成并验收独立的模拟收费副本。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。返回 structuredContent，保留原项目，不启动应用，不付款。

核对 `verified` 和 `acceptance.sourceMatched` 均为 `true`，两项 `simulations` 均为 `passed`。本例的副本位于 `build/paid-workflow-codex`。先审阅生成文件和依赖，再按副本里的 `onepay/README.md` 运行。

## 接入自己的应用

例如用 Codex 给 `POST /api/rewrite` 加次数包，先将下面的项目路径换成自己的路径。给工作区取名 `blog` 可保留上面的演示配置。

```sh
npm run ai:install -- codex --project "/path/to/app" --route /api/rewrite --name blog
```

- 只有一个可识别的静态 POST 入口时可省略 `--route`。多个入口时指定一个，其余接口不变。
- 在 `build/onepay-workflow-codex-blog` 里打开助手。此时副本目录与恢复目录分别为 `build/paid-workflow-codex-blog`、`build/recovery-workflow-codex-blog`。
- 再次运行相同安装命令会核对设置。另换项目、修改入口或增加并行实例时请换一个名称。名称只用小写英文、数字和短横线，以英文或数字开头，最多 32 位。
- 工作区会记录本机路径。不要提交工作区、依赖目录或备份文件，也不要发给助手。需要已有云端项目、月订阅、微信或 Stripe 时请改用[云端测试项目接入向导](agent-handoff.md)。

## 诊断、修复与回退

下例沿用 `blog` 工作区。未命名的演示项目删除 `--name blog` 即可。按需选择一条，修复和回退前关闭工作区，勿同时编辑、移动目录或并发运行安装器。

| 症状 | 执行命令 | 效果 |
| --- | --- | --- |
| 助手找不到工具 | `npm run ai:install -- codex --name blog --doctor` | 只读检查已安装的配置、服务和原项目。不会重写文件 |
| 配置丢失、意外停用或部分生成字段丢失 | `npm run ai:install -- codex --name blog --repair` | 重新预检，备份上次状态并恢复管理的配置 |
| 需要撤销最近一次修复 | `npm run ai:install -- codex --name blog --undo` | 恢复修复之前的状态。若当时文件缺失，配置会再次缺失 |

修复只适用于能识别的独立 OnePay 配置。原配置内含其他服务、未知字段、替换过的启动命令或不明格式时，安装器会停止。可保留原工作区，用新名称重新安装。安装器不会执行待修复配置中的命令，也不会覆盖助手的全局设置。每个工作区仅保留一次修复备份，回退时若现有文件已被修改则停止。

若已生成的应用副本损坏，使用 [onepay_repair 恢复副本](agent-repair.md)。它从原项目向独立恢复目录重建，旧副本和本地数据保持原状。安装器的 `--doctor` 只按示例报价预检原项目，已有副本仍需按原报价调用 `onepay_plan` 和 `onepay_verify`。

## 在脚本里检查

```sh
npm run --silent ai:install -- codex --doctor --json
```

退出码 0 表示成功，1 表示需要检查。示例输出如下。

```json
{"ok":true,"client":"codex","action":"doctor","workspace":"build/onepay-workflow-codex","framework":"next","tools":5,"sourceChecked":true,"existingCopy":false,"state":"healthy","written":false}
```

| 错误码 | 下一步 |
| --- | --- |
| `not_installed` | 核对助手和名称，先执行安装命令 |
| `missing`、`drift` | 运行同名工作区的 `--repair` |
| `unowned`、`conflict`、`occupied` | 保留现有文件，换一个工作区名称 |
| `dependencies`、`service` | 确认 Node.js 版本和 OnePay 两处依赖。全新源码可加 `--deps` |
| `source`、`route` | 核对框架、静态接口、源码中的硬编码凭据 |
| `stale`、`backup`、`path` | 停止并发操作，检查目录、链接及工作区归属，保留已有数据 |
