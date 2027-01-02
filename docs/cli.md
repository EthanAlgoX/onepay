# OnePay CLI · 从一句定价到付费副本

在可信的 Next.js、Express 或 Hono 项目根目录中打开终端。需要 Node.js 22.13+ 和 npm。CLI 处理本地模拟，不会启动应用、运行安装脚本、登录支付平台或修改原项目。

```sh
npx https://onepay.runs-at.dev/cli.tgz init
```

选 **1–4** 创建[编程助手工作区](ai-tools.md)，或选 **5** 直接输入定价。没有现成项目时，在空目录给命令加 `--demo` 生成 CopyLab。已存在的目录不会覆盖，加 `--name second` 可以重试。

## 安装一次，重复使用

在自己的开发环境里，可选择安装一次。先检查现有的 `onepay` 命令是否属于其他项目。npm 上的同名包由其他项目维护。

```sh
npm install -g https://onepay.runs-at.dev/cli.tgz
onepay --version
onepay init
```

短地址会跟随官网发布更新。自动化任务可使用 [v1.2.0 固定版本](https://github.com/EthanAlgoX/onepay/releases/tag/v1.2.0) 中的 `cli.tgz` 和 `SHA256SUMS`，在同一空目录下载两者后，在 macOS 上运行 `shasum -a 256 -c SHA256SUMS` 或在 Linux 上运行 `sha256sum -c SHA256SUMS`。核对无误后可运行 `npm install -g ./cli.tgz`。需要卸载时执行 `npm uninstall -g @ethanalgox/onepay-cli`。已生成的项目、工作区和本地数据会保留。

## 接入诊断与事件通知

在原应用或副本目录运行 `onepay readiness --json`。加 `--production` 单独检查投产限制，模拟副本会被阻止。详见[检查结果与退出码](readiness.md)。

在工作台开启项目通知，运行 `onepay webhook --demo` 并按提示输入转发令牌。收到测试事件后按照 [Webhook 指南](webhooks.md)配置独立的签名密钥和应用地址，用 `onepay webhook` 持续转发模拟订单与退款。请勿将令牌作为命令参数或贴到 Agent 对话中。

## 让 Agent 自动接入

下例假设在名为 `my-app` 的工程根目录中，使用已安装的 CLI 和支持 POSIX 语法的终端。调用工具的程序应将用户给出的报价作为标准输入传递，勿把不可信的原文拼进 shell 命令。

**先只读检查**

```sh
onepay inspect --json
quote='每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
printf '%s' "$quote" | onepay init --route /api/rewrite --prompt - --check --json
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

**确认后生成并核验**

```sh
printf '%s' "$quote" | onepay init --route /api/rewrite --prompt - --json
cd ../my-app-onepay/paid
onepay verify --json
```

预检不会保留目录或锁定源码。生成时重新扫描，再核对报价、接口和 `verified: true`。失败时检查进程退出码和 JSON 结果，不要继续启动程序。静态核验只覆盖接入清单中的文件。运行前仍需审查依赖、业务逻辑和安装脚本。API 密钥、账号和订单信息不应放入定价指令。

## 运行 Express 示例

使用仓库中的 [Express 示例](../example/express)，在 OnePay 仓库根目录执行以下命令。额外复制一份示例可避免在仓库里生成临时项目。

```sh
work="$(mktemp -d)"
cp -R example/express "$work/my-app"
cd "$work/my-app"
onepay init --prompt '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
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
