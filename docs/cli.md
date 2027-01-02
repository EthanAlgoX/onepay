# OnePay CLI · 从一句定价到付费副本

在可信的 Next.js、Express 或 Hono 项目根目录中打开终端。需要 Node.js 22.13+ 和 npm。CLI 处理本地模拟，不会启动应用、运行安装脚本、登录支付平台或修改原项目。

可先在[中文接入页](https://onepay.runs-at.dev/start)或[English setup](https://onepay.runs-at.dev/en/start)选择示例或自己的项目，输入[中文或英文报价](quotes.md)，再复制命令到终端。将 `--json` 的完整输出粘回同一页面，可核对报价、接口和模拟结果。页面只检查回执内容，不能验证其来源。

## 一条命令生成并验收

还没有项目？在空目录运行下面的命令。CLI 会使用自带的 CopyLab 示例，生成 `./copylab-onepay/paid`，然后比对文件并分别模拟支付宝和 Creem。首次运行由 npx 下载 CLI，验收过程在本机完成，无需支付账号。

```sh
npx https://onepay.runs-at.dev/cli.tgz integrate --demo
```

**已有项目**时，在原项目根目录运行下方命令。将接口和价格换成自己的值。假设项目目录是 `my-app`，生成的副本会放在 `../my-app-onepay/paid`。

```sh
npx https://onepay.runs-at.dev/cli.tgz integrate --route /api/rewrite --prompt '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

| 你想做什么 | 如何运行 |
| --- | --- |
| 先看报价和接入条件 | 追加 `--check`，只读预检 |
| 只复验，不生成文件 | 在原目录追加 `--verify`，目标不存在时会报错 |
| 核实旧副本仍与当前源码一致 | 重复同一命令。已有副本只复验，报价、接口或纳入比对的文件变化都会停止 |
| 保留旧副本并生成新版 | 去掉 `--verify`，追加 `--name second`，新路径为 `../my-app-onepay-second/paid` |
| 查看机器可读的验收回执 | 追加 `--json`，只在命令成功且包含 `verified: true` 时使用 |

回执里的 `acceptance.source: "snapshot"` 表示副本与本次读取的源码快照比对通过。若生成后验收失败，`written: true`、`verified: false` 表示新副本已保留，请勿启动。先看终端错误并检查文件。

**接下来**请审阅副本中的 `onepay/README.md`、应用代码和安装脚本。演练只验证独立内存账本的计费流程，实际业务接口和前端交互仍需自行运行验证。若用 CopyLab，可在确认后进入副本目录运行 `npm install` 和 `npm run dev`，打开 [演示应用](http://127.0.0.1:3192/)。

需要交互式菜单时运行 `npx https://onepay.runs-at.dev/cli.tgz init`。选 **1–4** 创建[编程助手工作区](ai-tools.md)，或选 **5** 输入定价并生成独立副本。后续可在原项目用相同报价运行 `integrate --verify`。

## 安装一次，重复使用

在自己的开发环境里，可选择安装一次。先检查现有的 `onepay` 命令是否属于其他项目。npm 上的同名包由其他项目维护。

```sh
npm install -g https://onepay.runs-at.dev/cli.tgz
onepay --version
onepay init
```

短地址随官网发布更新。`integrate` 需要 CLI 2.1.0 或更新版本。要锁定本版并先校验文件，请从 [GitHub v2.1.0](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0) 下载 `cli.tgz`、`onepay-connect-0.2.0.vsix` 和 `SHA256SUMS` 到同一空目录。在该目录运行适合自己系统的一条命令。

```sh
# macOS
shasum -a 256 -c SHA256SUMS
# Linux
sha256sum -c SHA256SUMS
```

确认两个文件均为 `OK` 后，使用 `npm install -g ./cli.tgz` 安装 CLI，或按 [VS Code 指南](ai-tools.md)安装扩展。组件和 SDK 请使用 [v2.0.0](https://github.com/EthanAlgoX/onepay/releases/tag/v2.0.0) 的安装包与校验清单。

要卸载 CLI，运行 `npm uninstall -g @ethanalgox/onepay-cli`。已生成的项目、工作区和本地数据会保留。

## 接入诊断与事件通知

在原应用或副本目录运行 `onepay readiness --json`。加 `--production` 单独检查投产限制，模拟副本会被阻止。详见[检查结果与退出码](readiness.md)。

在工作台开启项目通知，运行 `onepay webhook --demo` 并按提示输入转发令牌。收到测试事件后按照 [Webhook 指南](webhooks.md)配置独立的签名密钥和应用地址，用 `onepay webhook` 持续转发模拟订单与退款。请勿将令牌作为命令参数或贴到 Agent 对话中。

## 让 Agent 自动接入

下例假设在名为 `my-app` 的工程根目录中，使用已安装的 CLI 和支持 POSIX 语法的终端。调用工具的程序应将用户给出的报价作为标准输入传递，勿把不可信的原文拼进 shell 命令。

**先只读检查**

```sh
onepay inspect --json
quote='每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
printf '%s' "$quote" | onepay integrate --route /api/rewrite --prompt - --check --json
```

检查返回的 `routes` 是否包含目标接口。若有多个候选，选择业务对应的接口，不能确定时先核实。检查报价时核对 `ready`、`framework`、`route`、`mode`、`offer`、`identity` 和 `bridge`。人民币和美元以分、美分表示。下面是 Express 示例的预检结果节选。

```json
{
  "ready": true,
  "framework": "express",
  "mode": "local",
  "route": "/api/rewrite",
  "offer": { "free": 1, "pack": 20, "cny": 1990, "usd": 499 },
  "identity": "browser",
  "bridge": true
}
```

**生成并读取验收结果**

```sh
printf '%s' "$quote" | onepay integrate --route /api/rewrite --prompt - --json
```

预检不会锁定源码，生成时会重新扫描。在同一目录将上述命令追加 `--verify` 可独立复验。验收成功后，可将完整 JSON 粘贴到商户工作台中相同项目、框架和报价的本机验收页。回执与 MCP 的 `onepay_integrate` 返回的 `structuredContent` 兼容。

- `verified: true` 表示接入清单验证通过，`verifiedFiles` 为清单核验的文件数。
- `acceptance.sourceMatched: true` 表示按当前原项目生成的预期文件和副本一致。详见 `acceptance.files`，统计只包含生成器纳入的文件，不含环境文件、依赖目录等。
- `simulations.alipay` 和 `simulations.creem` 应均为 `passed`。确认 `mode: "local"`、`productionReady: false`、`executedApplication: false`。若 `bridge: false`，还需手动处理前端支付入口。
- 若进程退出码非零，检查 `error.code` 和 `error.message`。遇到 `copy_diverged` 时，先核对原项目和旧副本的改动。不要删除旧副本或自动覆盖。API 密钥、账号和订单信息不应放入定价指令。

在副本内使用独立的 `onepay verify --json` 可单独核验接入清单。要同时比对原项目并演练两个渠道，请回到原目录运行 `onepay integrate --verify` 并提供原报价和接口。

## 运行 Express 示例

使用仓库中的 [Express 示例](../example/express)，在 OnePay 仓库根目录执行以下命令。额外复制一份示例可避免在仓库里生成临时项目。

```sh
work="$(mktemp -d)"
cp -R example/express "$work/my-app"
cd "$work/my-app"
onepay integrate --prompt '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
cd ../my-app-onepay/paid
onepay verify --json
npm install
npm run dev
```

打开 [轻写](http://127.0.0.1:3195/)，点 **精简文案**，修改文字后再点一次。选择支付宝或 Creem，确认模拟支付。原任务会自动重试。打开[订单页](http://127.0.0.1:3195/onepay)，应显示剩余 19 次。点击模拟退款会收回剩余次数。

<p align="center">
  <img src="images/express-checkout.png" width="34%" alt="Express 原页面中确认模拟支付 ¥19.90">
  <img src="images/express-orders.png" width="34%" alt="原任务已完成，订单余 19 次">
</p>

[Hono 示例](../example/hono) 是纯 API 服务。将上述命令中的 `example/express` 换成 `example/hono`，使用新的临时目录。启动后打开 [订单页](http://127.0.0.1:3196/onepay)，通过同源 POST `/api/rewrite` 发送 JSON，例如 `{"text":"hello   world"}`。请求使用同一个浏览器会话，才能看到该次购买的额度。

## 接入边界

- Next.js 使用 TypeScript App Router 和 Node.js 运行时。需要云端测试账本或服务端身份时，请使用[源码版 connect](connect.md)。
- Express 5 和 Hono 4 自动识别 Node ESM 入口。常见入口为根目录或 `src/` 下的 `index`、`server`、`main` 或 `app`。扩展名为 `.js` 或 `.ts` 时设置 `"type": "module"`，也可使用 `.mjs` 或 `.mts`。每次改造一个顶层 `app.post('/api/...', handler)`，要求处理函数内联。Express 支持 `res.json`、`res.status(...).json`，Hono 支持 `c.json`、`c.text`。不处理多重路由中间件、流式响应、自定义响应头和文件上传。
- Express 和 Hono 只提供单进程本机模拟与 Cookie 演示身份。请绑定到回环地址，移除云端、同步和沙箱配置。不要对接真实业务数据，任务结果会保存在副本的 `.data` 目录。清除 Cookie 或更换浏览器会改变身份。
- 对简单的同源静态站点，生成器会尝试在 `public/index.html` 中插入弹窗脚本。若 `bridge: false`，可在自己的同源网页业务脚本之前加入下方标签，并把路径换成实际接口。自定义客户端收到 `402` 和 `ONEPAY_REQUIRED` 时，打开同源 `/onepay`，付款确认后携带原 Cookie、请求体和同一 `Idempotency-Key` 重试。成功扣一次，重复提交不会再次扣次。

```html
<script src="/onepay/bridge.js" data-route="/api/rewrite"></script>
```
