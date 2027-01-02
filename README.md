<h1 align="center"><img src="app/icon.svg" width="34" alt=""> OnePay</h1>

<p align="center"><strong>一句话，给 AI 应用加上试用和按次收费。</strong></p>

<p align="center">
  <a href="https://ethanalgox.github.io/onepay/"><strong>免登录体验</strong></a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="https://onepay.runs-at.dev/">官网</a> ·
  <a href="docs/connect.md">接入手册</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml"><img alt="自动化测试" src="https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml/badge.svg?branch=main"></a>
  <a href="package.json"><img alt="Node.js 22.13 或更高版本" src="https://img.shields.io/badge/Node.js-22.13%2B-147d64"></a>
  <a href="LICENSE"><img alt="MIT 开源许可证" src="https://img.shields.io/badge/license-MIT-5946ef"></a>
</p>

<a href="https://ethanalgox.github.io/onepay/">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/images/billing-flow.mobile.svg">
    <img src="docs/images/billing-flow.svg" width="100%" alt="示例流程。每人免费 1 次，之后用支付宝 ¥19.90 或 Creem $4.99 模拟购买 20 次。原任务完成后剩 19 次。">
  </picture>
</a>

OnePay 会给你的 Next.js 项目生成一个**独立副本**，在选定的接口上检查额度。以文案精简为例，用户用完免费次数后可以直接购买次数包，付款确认后继续刚才的任务。原项目保持不变。

> **模拟支付，不会扣款。** 交互教程、本地示例和公网测试站都无需支付账号。请使用示例数据，勿用模拟订单交付真实商品。

## 先试一次

打开 [CopyLab 交互教程](https://ethanalgox.github.io/onepay/)，无需安装，直接用默认报价。

1. 点 **精简文案** 用掉免费次数。等页面自动换好文案，再点一次，收银台就会弹出。
2. 选 **支付宝** 或 **Creem**，点击 **确认模拟支付**。第二份结果会自动出现，20 次用掉 1 次，**剩余 19 次**。
3. 在 **订单明细** 中点 **模拟退款**。未用的 19 次收回，已生成的文案保留。刷新页面可重新体验。

想试不同的价格或月订阅？打开[官网收银台预览](https://onepay.runs-at.dev/demo)修改报价或选择 **月订阅**。这里仅演示购买和余额变化，不执行文案任务。

## 快速开始

| 想做什么 | 从这里开始 |
| --- | --- |
| 用 AI 助手给自己的项目加收费 | [配置编程助手](#用-ai-助手接入已有项目) |
| 不用 AI 客户端，先在本机跑示例 | [生成 CopyLab 副本](#本机运行-copylab) · [启动完整工作台](#本地工作台) |
| 跨设备查账，试微信支付或月订阅 | [创建云端项目](#创建云端项目) |
| 接入已有后端或自己部署服务 | [SDK、API 与部署](#开发与部署) |

### 用 AI 助手接入已有项目

**1. 在自己的项目根目录运行**　需要 [Node.js](https://nodejs.org/en/download/) 22.13+、npm 和一个可信的 TypeScript Next.js App Router 项目。[检查兼容性](#我的项目能用吗)

```sh
npx https://github.com/EthanAlgoX/onepay/releases/download/v0.9.0/cli.tgz init
```

> 请保留完整的 GitHub 下载地址。npm 上的 `onepay` 属于其他项目。

选择 **Cursor、Claude Code、Codex CLI 或 Gemini CLI**。若有多个可用的 POST 接口，按序号选一个。已知工具和接口时，可在命令末尾加 `--client codex --route /api/rewrite`。

**2. 打开工作区，发给助手一句话**　假设项目目录叫 `my-app`，请用所选工具打开旁边的 `my-app-onepay/workspace`。核对并允许本地 MCP 服务 `onepay-connect`，再发送下方指令。无需粘贴源码或密钥。

```text
请先调用 onepay_check_connect，
通过后调用 onepay_connect，
只生成独立的模拟收费副本。
每人终身免费 1 次，每包 20 次，
国内支付宝 19.90 元，
海外 Creem 4.99 美元。
```

**3. 检查副本**　看到 `verified: true` 后，打开 `my-app-onepay/paid`。OnePay 不自动运行你的业务代码。请先审阅副本的 `onepay/README.md`、代码和安装脚本，再按项目自己的方式启动。原业务仍可能调用外部服务。

若返回 `bridge: false`，请按副本说明手动接入购买弹窗，或在副本的 `/onepay` 页面模拟购买。

<details>
<summary>不用 AI 助手直接生成副本，或再试一次</summary>

在自己的项目根目录运行下方命令，直接生成相同报价的模拟收费副本。

```sh
npx https://github.com/EthanAlgoX/onepay/releases/download/v0.9.0/cli.tgz init --prompt '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

已有目录不会被覆盖。给命令加 `--name demo2` 可另建 `my-app-onepay-demo2`。也可以[从源码配置助手](docs/ai-tools.md)。

</details>

### 本机运行 CopyLab

没有现成的项目？准备好 Node.js 22.13+ 和 npm，在空目录运行以下命令即可生成示例，无需 AI 客户端。

```sh
npx https://github.com/EthanAlgoX/onepay/releases/download/v0.9.0/cli.tgz init --demo
```

审阅 `copylab-onepay/paid` 中的代码和安装脚本，再启动副本。

```sh
cd copylab-onepay/paid
npm install
npm run dev
```

打开 [CopyLab](http://127.0.0.1:3192/)，点 **精简文案 → 换个示例 → 精简文案**。模拟付款后，去[次数与订单](http://127.0.0.1:3192/onepay)查看剩余 19 次。按 Ctrl+C 停止。

### 本地工作台

想在浏览器里预览接入改动、下载副本或管理订单？准备好 Node.js 22.13+ 和 npm，[下载源码 ZIP](https://github.com/EthanAlgoX/onepay/archive/refs/heads/main.zip) 并解压。在包含 `package.json` 的 OnePay 根目录运行。若已有 CopyLab 占用 3192 端口，请先停止它。

```sh
npm ci
npm run build
npm run showcase
```

打开[接入页](http://127.0.0.1:3188/connect)选择自己的项目，或在 [CopyLab](http://127.0.0.1:3192/) 模拟支付。工作台仅供本机使用。刷新会保留本地余额，新开一个独立的无痕会话可重新试用。按 Ctrl+C 停止服务。

[52 秒演示](docs/onepay-demo.mp4) · [命令行生成副本](docs/connect.md#先用示例体验) · [查看订单与退款](docs/guide.md#管理订单和退款)

### 创建云端项目

本机示例支持支付宝和 Creem 模拟购买次数包。[公网测试站](https://onepay.runs-at.dev/)还支持微信支付、手动续订的月订阅和跨设备查账。免费额度只发一次，月订阅到期不会自动扣款。

1. 打开[收银台预览](https://onepay.runs-at.dev/demo)，确认报价后点 **免费创建项目**。用邮箱或 ChatGPT 登录，命名并创建项目。
2. 保存只显示一次的项目密钥。只在服务端使用，勿写入前端、Git 仓库或 AI 指令。
3. 要保留订单，请在[商户工作台](https://onepay.runs-at.dev/merchant)用默认报价精简两次并确认模拟支付。打开订单列表即可查账或退款。
4. 在[接入向导](https://onepay.runs-at.dev/developer)选择项目，点 **运行演练**。演练使用临时账本，不会写入项目订单。要绑定自己的应用，打开 **接入应用**，按[云端配置步骤](docs/connect.md#用向导配置-ai-助手)操作。

| [选择 AI 工具](https://onepay.runs-at.dev/integrations) | [查看云端演练](docs/images/developer-flow.png) |
| :---: | :---: |
| [![为 Cursor 生成本机工作区命令和收费指令](docs/images/ai-integrations.png)](docs/images/ai-integrations.png) | [![云端接入向导展示从余额不足到重试扣次的七步记录](docs/images/developer-flow.png)](docs/images/developer-flow.png) |

[商户工作台](https://onepay.runs-at.dev/merchant) · [公开定价](https://onepay.runs-at.dev/pricing) · [开发者套餐](https://onepay.runs-at.dev/plans) · [用量统计](https://onepay.runs-at.dev/usage) · [经营分析](https://onepay.runs-at.dev/analytics) · [邀请返佣](https://onepay.runs-at.dev/referrals)

## 我的项目能用吗？

- **自动接入**　支持 Next.js App Router、TypeScript 和 Node.js 运行时。每次选择一个静态 POST 路由，例如 `app/api/rewrite/route.ts`。支持非流式 JSON 或纯文本，请求和响应各不超过 1 MiB。
- **需要单独适配**　动态路由、流式对话、文件上传和已有支付逻辑。已有账号系统请接入[服务端身份](docs/guide.md#使用已有登录系统)，默认 Cookie 身份仅供演示。
- **付款后继续任务**　自动弹窗依赖同源 `fetch`。额度不足时接口返回 `402`，页面暂存请求。付款后用同一任务号重试，成功才扣次。请保持页面打开。[查看请求时序](docs/guide.md#购买和重试)

## 开发与部署

| 场景 | 文档 |
| --- | --- |
| 自有后端 | [Node.js SDK](packages/sdk) · [Python SDK](packages/python) · [Fetch / Express](packages/sdk/README.md#express-和-fetch-路由接入) · [OpenAPI](cloud/openapi.json) |
| 开发工具 | [MCP Server](packages/mcp) · [VS Code](packages/vscode) · [Agent 技能](.agents/skills/add-billing/SKILL.md) |
| 自托管 | [本机 API](docs/cloud.md#先跑通一次) · [Docker](docs/cloud.md#自托管与数据持久化) · [开发者门户](docs/portal.md) · [邀请制部署](deploy/beta) · [私有工作台](deploy/sites) |
| 商户运营 | [多商户指南](deploy/sites/public-beta.md) · [商户入驻演示](docs/merchant-setup.md#在本机模拟商户入驻和出账) · [对账](docs/settlements.md) · [服务费](docs/fees.md) |

**是否能真实收款？** 公测站只模拟交易。自托管服务可另行配置 [Creem 商户直连](docs/direct.md)，正式模式默认关闭。商户负责核验付款和交付。OnePay 不自动划款或分账。[官方沙箱说明](SANDBOX.md)

[常见问题](docs/guide.md#常见问题) · [贡献指南](CONTRIBUTING.md) · [反馈问题](https://github.com/EthanAlgoX/onepay/issues) · [MIT 许可证](LICENSE)
