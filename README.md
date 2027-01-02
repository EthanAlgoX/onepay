<h1 align="center"><img src="app/icon.svg" width="34" alt=""> OnePay</h1>

<p align="center"><strong>一句话，给 AI 应用加上试用和按次收费。</strong></p>

<p align="center">
  <a href="https://ethanalgox.github.io/onepay/"><strong>免登录体验</strong></a> ·
  <a href="https://onepay.runs-at.dev/start">生成接入命令</a> ·
  <a href="https://onepay.runs-at.dev/">官网</a> ·
  <a href="https://onepay.runs-at.dev/marketplace">应用市场</a> ·
  <a href="https://onepay.runs-at.dev/docs">开发者文档</a> ·
  <a href="https://onepay.runs-at.dev/deploy">自助部署</a> ·
  <a href="docs/distribution.md">下载 SDK</a> ·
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

OnePay 会给你的 Next.js、Express 或 Hono 项目生成一个**独立副本**，在选定的接口上检查额度。以文案精简为例，用户用完免费次数后可以直接购买次数包，付款确认后继续刚才的任务。原项目保持不变。

> **模拟支付，不会扣款。** 交互教程、本地示例和公网测试站都无需支付账号。请使用示例数据，勿用模拟订单交付真实商品。

## 先试一次

打开 [CopyLab 交互教程](https://ethanalgox.github.io/onepay/)，无需安装，直接用默认报价。

1. 点 **精简文案** 用掉免费次数。等页面自动换好文案，再点一次，收银台就会弹出。
2. 选 **支付宝** 或 **Creem**，点击 **确认模拟支付**。第二份结果会自动出现，20 次用掉 1 次，**剩余 19 次**。
3. 在 **订单明细** 中点 **模拟退款**。未用的 19 次收回，已生成的文案保留。刷新页面可重新体验。

想试不同的价格或月订阅？打开[官网收银台预览](https://onepay.runs-at.dev/demo)修改报价或选择 **月订阅**。这里仅演示购买和余额变化，不执行文案任务。

## 快速开始

**v2.1 一条命令，生成并验收独立副本。** 打开[一句话接入](https://onepay.runs-at.dev/start)，写下免费次数、次数包和两地价格。也可以直接在空目录运行下面的 CopyLab 示例。需要 Node.js 22.13+ 和 npm。

```sh
npx https://onepay.runs-at.dev/cli.tgz integrate --demo --prompt "每人终身免费 3 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。" --json
```

[![OnePay 一句话接入向导，左侧填写定价，右侧核对报价并复制命令，下方粘贴 JSON 核对验收结果](docs/images/quick-start.png)](https://onepay.runs-at.dev/start)

- **确认结果**　把终端输出的 JSON 粘回向导，核对报价、接口、源码快照和双渠道模拟结果。示例副本在 `copylab-onepay/paid`。CLI 不会启动应用。请先审阅副本里的 `onepay/README.md`。
- **换成自己的项目**　在可信的 Next.js、Express 或 Hono 项目根目录去掉 `--demo`。多个 POST 接口时加 `--route /api/rewrite`，换成实际路径。副本位于原项目旁的 `<项目名>-onepay/paid`。
- **再次运行**　加 `--check` 只预检，或加 `--verify` 只复验。遇到差异会停止并保留旧文件，可以用 `--name demo2` 另建副本。

[中英文报价示例](docs/quotes.md) · [CLI 完整用法](docs/cli.md) · [VS Code 选接口](packages/vscode/README.md) · [下载 CLI、VSIX 和校验文件](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0)

### 选择其他接入方式

| 想做什么 | 从这里开始 |
| --- | --- |
| 按项目框架查找示例和接入命令 | [浏览应用市场](https://onepay.runs-at.dev/marketplace) · [选择合适的示例](docs/marketplace.md) |
| 用 AI 助手给自己的项目加收费 | [配置编程助手](#用-ai-助手接入已有项目) · [自动验证与恢复](docs/agent-repair.md) |
| 在已有网站嵌入收银台 | [HTML、React 和 Vue 3](#品牌与嵌入式收银台) |
| 让 AI 按币种选择支付宝、微信支付、Creem 或 Stripe | [用 MCP 或 SDK 选渠道](docs/channel-selection.md) · [在工作台预览](https://onepay.runs-at.dev/merchant) |
| 将 Python 接口接入按次收费 | [运行 Flask 与 FastAPI 示例](packages/python/README.md#flask-和-fastapi) |
| 不用 AI 客户端，先在本机跑示例 | [生成 CopyLab 副本](#本机运行-copylab) · [启动完整工作台](#本地工作台) |
| 跨设备查账，试微信支付或月订阅 | [创建云端项目](#创建云端项目) |
| 检查接入、接收事件或分析订单转化 | [诊断、通知与报表](#诊断通知与报表) |
| 试商户入驻或复核一笔退款 | [入驻审核](docs/enrollment.md) · [退款管理](docs/refunds.md) · [自动核对账单](docs/reconciliation.md) |
| 限制 API 用量、查看模拟费用 | [项目月账单](docs/api-meter.md) · [运营收入分析](docs/revenue.md) |
| 用自己的域名和品牌展示收银台 | [白标样式与域名验证](docs/custom-domain.md) |
| 接入已有后端或自己部署服务 | [SDK、API 与部署](#开发与部署) |

### 让 AI 接入自己的项目

先准备 Node.js 22.13+ 和 Git。在空目录执行下方命令，先以自带的 CopyLab 为例。安装器会按锁文件补齐缺少的依赖，启动 MCP 预检，创建独立工作区。

```sh
git clone --branch v2.1.0 --depth 1 https://github.com/EthanAlgoX/onepay.git
cd onepay
npm run ai:install -- codex --deps
```

用 Codex CLI 打开命令返回的工作区，确认信任配置后发出这句话。使用 Cursor、Claude Code 或 Gemini CLI 时，把 `codex` 换成 `cursor`、`claude` 或 `gemini`。

> 先用 onepay_plan 检查当前项目，通过后用 onepay_integrate 生成并验收独立副本。报价原文为「每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。」仅模拟，不改原项目，不启动应用，返回验收结果。

换成自己的项目时，在仓库根目录运行 `npm run ai:install -- codex --name blog --project "/path/to/app" --route /api/rewrite`，替换路径与入口。在[商户工作台](https://onepay.runs-at.dev/merchant#agent-handoff)也可以按报价生成指令。

| 目标 | 怎么做 |
| --- | --- |
| [排查安装问题](docs/ai-install.md) | 在原命令中使用相同助手和工作区名，先运行 `--doctor`。用 `--repair` 备份并修复受管配置，用 `--undo` 撤销 |
| [部署自己的测试 API](docs/self-deploy.md) | 在仓库根目录运行 `npm run deploy:self -- serve`，打开 [本机控制台](http://127.0.0.1:8787/portal)。[向导](https://onepay.runs-at.dev/deploy)也能生成 Docker、独立域名和备份命令 |
| [验证支付异常](docs/payment-recovery.md) | 在 [支付环境](https://onepay.runs-at.dev/merchant#environment) 运行 7 项独立检查。自托管 Creem 直连另有持久化回调队列、重试与增量订单事件 |
| [运营模拟套餐](docs/ops-growth.md) | 在运营后台的「增长与续费」看商户转化、7 日续费和到期任务，试算扣除邀请返佣后的净额 |

[![自助部署向导，选择本机、Docker 或独立域名并生成对应命令](docs/images/self-deploy.png)](https://onepay.runs-at.dev/deploy)

<details>
<summary>查看故障演练和增长报表</summary>

[![从重复下单到退款后迟到的支付，七项检查全部通过](docs/images/payment-lab.png)](docs/payment-recovery.md)
[![项目商户转化、7 日续费率和运营任务](docs/images/ops-growth.png)](docs/ops-growth.md)

</details>

### 从注册到第一笔模拟收款

[邮箱注册](https://onepay.runs-at.dev/signup)后，在[商户工作台](https://onepay.runs-at.dev/merchant)选 **AI 文案** 创建项目。保存测试密钥，点 **一键验收全部渠道**。这一步检查支付宝和 Creem 的模拟付款与额度，项目账本保持不变。

在 **模拟首单** 选 Creem，创建并确认 US$4.99 的订单。无需先用完免费额度。此时 CopyLab 应有 **3 次免费 + 20 次购买 = 23 次可用**。[查看分步演练](docs/first-sale.md)

[![一键验收支付宝和 Creem，核对模拟首单金额后确认购买](docs/images/first-sale.png)](https://onepay.runs-at.dev/merchant#first-sale)

| 接下来想做什么 | 从哪里开始 |
| --- | --- |
| 让 AI 给已有接口加上收费 | [按框架生成 AI 任务](docs/agent-handoff.md)，选助手和 POST 入口，复制指令或下载任务单，再核对 MCP 回执 |
| 找出净额变化最大的项目 | [经营分析](docs/merchant-insights.md)按币种比较两期表现，跟进待付款和退款，导出项目对比 CSV |
| 试算服务费与邀请返佣 | 运营员在[商业化配置](docs/commercial.md)预览和调整新项目、新邀请的费率，不改变历史记录 |

<details>
<summary>查看 AI 任务单、商户经营提醒和运营试算界面</summary>

[![选择助手、框架、POST 入口和接入环境](docs/images/agent-handoff.png)](docs/agent-handoff.md)
[![人民币和美元分开核算，定位净额变化和待跟进订单](docs/images/merchant-insights.png)](docs/merchant-insights.md)
[![在保存前试算模拟服务费、商户净额和邀请奖励](docs/images/commercial.png)](docs/commercial.md)

</details>

### 在工作台核对一笔退款

登录[商户工作台](https://onepay.runs-at.dev/merchant)，选一个测试项目，展开 **支付环境**。面板会显示当前模式、入驻进度、自动出账和待出账状态。演练不需要支付账号。

[![支付环境面板，显示仅限模拟、入驻状态和待出账明细](docs/images/environment.png)](https://onepay.runs-at.dev/merchant#environment)

1. **模拟收款**　购买一个 US$4.99 的 Creem 次数包，生成对账单，下载明细 CSV。按默认费率，服务费为 US$0.05，模拟净额为 US$4.94。
2. **[预览退款](docs/refunds.md)**　按订单编号找到这笔交易，核对可收回次数和冲回的服务费。选择原因，确认模拟全额退款。
3. **[核对账单](docs/reconciliation.md)**　为退款出账后，点 **开始核对**。原收款与退款的净额合计为零。选择已下载的单批次 CSV，可在浏览器内逐行比对，不会上传文件。

<details>
<summary>查看商户入驻、退款与对账截图</summary>

[![提交虚构商品资料，由独立运营员审核，退回后可重新申请](docs/images/enrollment.png)](docs/enrollment.md)
[![退款前查看模拟退回金额、次数和服务费](docs/images/refunds.png)](docs/refunds.md)
[![分币种查看已出账净额、待入账记录与差异](docs/images/reconciliation.png)](docs/reconciliation.md)

</details>

也可以单独[体验入驻审核](docs/enrollment.md)。只填示例商品，审核通过后仍使用模拟支付。自托管用户升级前请阅读[支付环境与旧账本兼容说明](docs/payment-environment.md)。

### 按框架和业务场景接入

[应用市场](https://onepay.runs-at.dev/marketplace)收录 9 个示例、组件和工具。搜框架名，点 **查看接入步骤 → 复制命令**，在本地运行。新项目可以从 [CopyLab](https://onepay.runs-at.dev/marketplace#copylab) 开始，已有网站可直接看 [React](https://onepay.runs-at.dev/marketplace#react) 或 [Vue](https://onepay.runs-at.dev/marketplace#vue)。

[![应用市场里的 Next.js 示例、React 收银台和 AI 编程助手](docs/images/marketplace.png)](https://onepay.runs-at.dev/marketplace)

| 想验证什么 | 操作与预期结果 |
| --- | --- |
| API 超额后会怎样？ | 在[用量统计](https://onepay.runs-at.dev/usage)中模拟充值 ¥1，开启预付模式。当月前 100 单位免费，第 101 单位抵扣 ¥0.01。[余额与错误处理](docs/api-meter.md#测试预付余额) |
| 怎样发起限时优惠？ | 在[支付链接与优惠码](https://onepay.runs-at.dev/merchant#links)选择 **优惠活动**。设置八折和结束时间，¥19.90 变为 ¥15.92。支持暂停、恢复与分币种统计。[操作示例](docs/campaigns.md) |
| 项目超过 10 个怎么办？ | 在[开发者套餐](https://onepay.runs-at.dev/plans)选 30 天或永久 Pro，项目上限提升至 30 个。到期可手动续期，已有项目保留。[套餐规则](deploy/sites/public-beta.md#开发者套餐和项目额度) |
| 如何跟踪异常？ | 运营后台可每分钟刷新。自有主机可运行 `npm run ops:alerts`，记录新增、持续和解除的告警。[配置定时扫描与可选通知](docs/alerts.md) |

<details>
<summary>查看测试余额和开发者套餐截图</summary>

[![充值一元，第 101 个 API 单位抵扣一分，剩余 0.99 元](docs/images/api-wallet.png)](docs/api-meter.md)
[![商户选择 30 天 Pro，模拟价格 2.99 美元，手动续期](docs/images/term-plan.png)](https://onepay.runs-at.dev/plans)

</details>

### 直接安装开发包

v2.0.0 提供 Node.js SDK 0.11.0、Python SDK 0.10.0 和收银台组件 0.1.0。按项目选择一条命令即可。安装包通过 [GitHub Release](https://github.com/EthanAlgoX/onepay/releases/tag/v2.0.0) 分发，尚未发布到 npm 或 PyPI。项目密钥只放在服务端。[下载校验文件和源码包](docs/distribution.md)

```sh
# 在 React 或 Vue 项目里嵌入收银台
npm install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-checkout-0.1.0.tgz

# Node.js 服务端
npm install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-sdk-0.11.0.tgz

# Python 虚拟环境
python3 -m pip install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay_dev-0.10.0-py3-none-any.whl
```

### 用 AI 助手接入已有项目

**1. 在自己的项目根目录运行**　需要 [Node.js](https://nodejs.org/en/download/) 22.13+、npm 和一个可信的 [Next.js、Express 5 或 Hono 4 项目](#我的项目能用吗)。

```sh
npx https://onepay.runs-at.dev/cli.tgz init
```

> 官方短地址指向 [GitHub v2.1.0](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0)，也可从该页下载 `cli.tgz`。`init` 可省略，请保留完整网址。npm 上的 `onepay` 属于其他项目。

选择 **Cursor、Claude Code、Codex CLI 或 Gemini CLI**，再按提示选择一个 POST 接口。已知工具和接口时，可追加 `--client codex --route /api/rewrite`。不用助手时，选 **直接生成副本**，输入报价后跳到第 3 步。

**2. 打开工作区，发给助手一句话**　假设项目目录叫 `my-app`，请用所选工具打开旁边的 `my-app-onepay/workspace`。核对并允许本地 MCP 服务 `onepay-connect`，再发送下方指令。无需粘贴源码或密钥。

```text
请先调用 onepay_check_connect，
通过后调用 onepay_connect，
只生成独立的模拟收费副本。
每人终身免费 1 次，每包 20 次，
国内支付宝 19.90 元，
海外 Creem 4.99 美元。
```

**3. 检查副本**　助手返回 `verified: true` 或终端提示「已验证独立副本」后，打开 `my-app-onepay/paid`。OnePay 不自动运行你的业务代码。请先审阅副本的 `onepay/README.md`、代码和安装脚本，再按项目自己的方式启动。原业务仍可能调用外部服务。

若返回 `bridge: false`，请按副本说明手动接入购买弹窗，或在副本的 `/onepay` 页面模拟购买。

<details>
<summary>直接生成副本、重复使用或配置自动化</summary>

在自己的项目根目录运行下方命令，直接生成相同报价的模拟收费副本。

```sh
npx https://onepay.runs-at.dev/cli.tgz init --prompt '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

已有目录不会被覆盖。给命令加 `--name demo2` 可另建 `my-app-onepay-demo2`。也可以[从源码配置助手](docs/ai-tools.md)。

经常使用时，可先运行 `npm install -g https://onepay.runs-at.dev/cli.tgz` 安装一次，以后在项目里执行 `onepay init`。

[AI 自动化指南](docs/cli.md)介绍如何用 `onepay inspect --json` 列出接口，用 `onepay init --prompt - --check --json` 从标准输入读取报价并只做预检，以及在生成的副本里用 `onepay verify --json` 核对文件。

</details>

**让助手生成副本并验收**　按 [MCP 工作流指南](docs/agent-repair.md)配置当前源码版，指定原项目和独立输出目录。然后把下面这句话发给助手。

> 请调用 `onepay_integrate`，给当前项目的独立副本接入并验收模拟收费。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。报告路由、价格、文件比对和演练结果。

同一份副本可重复验证。原项目有变动或副本与预期不一致时，助手会停下。若要分步操作或恢复损坏的副本，预设另一个恢复目录后使用下面的指令。

> 请先用 `onepay_plan` 检查，再用 `onepay_apply` 创建收费副本，用 `onepay_verify` 验证。如果副本损坏，允许用 `onepay_repair` 在恢复目录重建，保留旧文件。每人终身免费 1 次，每包 20 次，支付宝 19.90 元，Creem 4.99 美元。

验证覆盖生成文件与双渠道内存演练。工具不会执行你的应用代码。命令行可直接使用 `integrate`。如需让 AI 调用恢复工具，请按文档配置独立的 MCP 工作流入口。

### 本机运行 CopyLab

没有现成的项目？准备好 Node.js 22.13+ 和 npm，在空目录运行以下命令即可生成示例，无需 AI 客户端。

```sh
npx https://onepay.runs-at.dev/cli.tgz init --demo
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

打开[接入页](http://127.0.0.1:3188/connect)选择自己的 Next.js 项目，或在 [CopyLab](http://127.0.0.1:3192/) 模拟支付。工作台仅供本机使用。刷新会保留本地余额，新开一个独立的无痕会话可重新试用。按 Ctrl+C 停止服务。

[52 秒演示](docs/onepay-demo.mp4) · [命令行生成副本](docs/connect.md#先用示例体验) · [查看订单与退款](docs/guide.md#管理订单和退款)

### 创建云端项目

本机示例支持支付宝和 Creem 模拟购买次数包。[公网测试站](https://onepay.runs-at.dev/)还支持微信支付、手动续订的月订阅和跨设备查账。免费额度只发一次，月订阅到期不会自动扣款。

1. 打开[收银台预览](https://onepay.runs-at.dev/demo)，确认报价后点 **免费创建项目**。用邮箱或 ChatGPT 登录，命名并创建项目。
2. 保存只显示一次的项目密钥。只在服务端使用，勿写入前端、Git 仓库或 AI 指令。
3. 在[商户工作台](https://onepay.runs-at.dev/merchant)点 **一键验收全部渠道**。每个渠道独立演练付款、扣次和重试。看到 **已通过 2 / 2**、**3 / 3** 或 **4 / 4**，表示演练成功，项目账本保持不变。
4. 想在账本里看到订单，用默认报价在 CopyLab 精简两次，选 Creem 并确认模拟支付。要绑定自己的 Next.js 应用，打开[接入向导](https://onepay.runs-at.dev/developer)的 **接入应用**，按[云端配置步骤](docs/connect.md#用向导配置-ai-助手)操作。

新建项目时可选 **AI 文案、图像生成、会员订阅** 模板。比如选择「图像生成」，展开 **预览 AI 选渠道**。选人民币时会等待你在支付宝和微信支付之间选择，选美元时只匹配 Creem。预览不会下单。使用源码版 MCP 的助手也能执行同样的[选渠道规则](docs/channel-selection.md)。

> 调用 `onepay_select_channel`，查询这个项目支持的人民币渠道。如果有多个可选渠道，等我确认后再继续。不要创建订单。

[![图像生成模板已通过三个渠道验收，预览美元价格为 5.99 美元，模拟首单待完成](docs/images/channel-preview.png)](https://onepay.runs-at.dev/merchant)

**试用四种模拟渠道**　在[收银台预览](https://onepay.runs-at.dev/demo)选择 **双美元渠道**，再点 **免费创建项目**。进入工作台后点 **加微信支付**。支付宝、微信支付使用人民币，Creem、Stripe 共用美元报价。两种美元渠道同时启用时，助手默认等待买家选择。已有项目保留原渠道。绑定四渠道项目请用[源码版 Connect](packages/mcp/README.md#一句话改造已有项目)。`integrate` 仅演练支付宝和 Creem。

**试一次模拟结算**　进入 **模拟对账**，点 **生成对账单**。按默认 1% 费率，一笔 $4.99 的订单产生 $0.05 服务费。在 **服务费账单** 点 **申请模拟结算 USD**，运营员通过后即可查看模拟收据。也可以开启自动对账，让后续每笔付款和退款分别出账。全程不划款。[查看申请、撤回与退款抵扣](deploy/sites/public-beta.md#自动对账与模拟结算)

| [选择 AI 工具](https://onepay.runs-at.dev/integrations) | [查看云端演练](docs/images/developer-flow.png) |
| :---: | :---: |
| [![为 Cursor 生成本机工作区命令和收费指令](docs/images/ai-integrations.png)](docs/images/ai-integrations.png) | [![云端接入向导展示从余额不足到重试扣次的七步记录](docs/images/developer-flow.png)](docs/images/developer-flow.png) |

[商户工作台](https://onepay.runs-at.dev/merchant) · [公开定价](https://onepay.runs-at.dev/pricing) · [开发者套餐](https://onepay.runs-at.dev/plans) · [用量统计](https://onepay.runs-at.dev/usage) · [经营分析](https://onepay.runs-at.dev/analytics) · [邀请返佣](https://onepay.runs-at.dev/referrals)

### 分享支付链接，试一次优惠购买

在公网测试站，你可以把同一收银页发给多位体验者。买家无需注册或登录支付平台。

1. 在[商户工作台](https://onepay.runs-at.dev/merchant#links)选中项目，展开 **支付链接与优惠码**，点 **创建支付链接**，再点 **复制链接**。
2. 切换到 **优惠码**，创建 `WELCOME20`，减免 **20%**，名额设为 **1**。
3. 用手机打开链接，选支付宝，输入优惠码并预览。默认价 **¥19.90 − ¥3.98 = ¥15.92**。确认模拟支付后，回工作台点 **刷新订单** 核对金额，点 **刷新列表** 查看剩余名额。

<table>
<tr><th>商户设置优惠与名额</th><th>买家确认实付金额</th></tr>
<tr><td width="79%"><a href="docs/images/merchant-links.png"><img alt="链接使用两次，优惠码仅使用一次" src="docs/images/merchant-links.png"></a></td><td><a href="docs/images/link-preview.png"><img alt="手机预览支付宝模拟实付 15.92 元" src="docs/images/link-preview.png"></a></td></tr>
</table>

- **买家身份**　链接按浏览器 Cookie 区分匿名测试买家，无法给应用登录账号充值。需要指定用户时，请用[服务端 API 建单](https://onepay.runs-at.dev/docs#api)。
- **定时优惠**　选择 **优惠活动** 可提前 90 天排期，最长持续 30 天。[查看活动截图与统计](docs/campaigns.md)
- **优惠与退款**　仅成功订单占用名额，退款不返还。服务费按折后金额计算。[有效期、上限与停用](deploy/sites/public-beta.md#分享支付链接与设置优惠码)
- **订阅和运营**　月订阅项目支持[按订单查找、期末取消和导出 CSV](https://onepay.runs-at.dev/docs#subscriptions)。运营员可在[全站大盘](deploy/sites/public-beta.md#全站运营大盘)按币种查看近 7 天或 30 天的付款和退款。

### 品牌与嵌入式收银台

可以把模拟收银台嵌进自己的网站。HTML 直接粘贴 iframe。React 和 Vue 3 用户请先[安装前端组件](#直接安装开发包)。

1. 到[收银台品牌设置](https://onepay.runs-at.dev/merchant#brand)填写名称、说明，选择主题色并保存。
2. 在[支付链接与优惠码](https://onepay.runs-at.dev/merchant#links)创建链接，选择 **组件框架**，点 **复制嵌入代码**。粘贴到 HTTPS 网页或保存为 React、Vue 组件。[查看组件参数](packages/checkout/README.md)
3. 在网页里选渠道、输入优惠码并预览。点 **前往 OnePay 确认**，在新页面确认模拟支付。回工作台点 **刷新订单** 核对结果。

<table>
<tr><th>商户在工作台设置品牌</th><th>买家在商户网页预览折后价</th></tr>
<tr><td width="74%"><a href="docs/images/checkout-brand.png"><img src="docs/images/checkout-brand.png" alt="商户填写品牌名并实时预览松绿色收银台"></a></td><td><a href="docs/images/embed-preview.png"><img src="docs/images/embed-preview.png" alt="买家预览模拟 Creem 价格从 4.99 美元降至 3.99 美元"></a></td></tr>
</table>

组件面向匿名测试买家，预览不占名额。需要发放应用账号的测试额度，请使用上面的服务端 API。运营员可[复核异常订单](deploy/sites/public-beta.md#复核异常订单)，或为单个项目[设置阶梯费率](deploy/sites/public-beta.md#设置阶梯费率)。默认固定费率仍为 1%。

若希望展示自己的品牌，可以在 **收银台品牌设置** 勾选 **白标收银台**。自有子域名需验证 DNS 并在商户自己的 Cloudflare 账号部署下载的 Worker。[自有域名配置](docs/custom-domain.md)

### 管理开发成本和平台收入

**商户**　在[用量统计](https://onepay.runs-at.dev/usage)查看每月 API 用量。通过项目密钥成功新建一笔订单或一次预留计 1 单位，重试不会重复计量。每项目每月包含 100 单位，超出后每单位模拟 ¥0.01。填 0 暂停新建，留空不设限。**不会扣款**。[计量规则与查询接口](docs/api-meter.md)

[![API 月账单示例，上限为 2，已用 2 单位，模拟费用为零](docs/images/api-meter.png)](docs/api-meter.md)

**运营员**　在全站大盘选择 **平台收入**，按币种查看服务费、退款、套餐和邀请返佣。支持 7 天或 30 天对比及 CSV 导出。API 试算费用不计入收入。[计算方法](docs/revenue.md)

[![运营收入示例，美元服务费扣除退款冲回后剩余 1.55 美元](docs/images/ops-revenue.png)](docs/revenue.md)

### 诊断、通知与报表

在已有项目或生成副本的根目录运行。诊断只读取项目和当前进程环境。首次使用 `npx` 需要下载安装包。

```sh
npx https://onepay.runs-at.dev/cli.tgz readiness --json
```

| 要验证什么 | 怎么操作 |
| --- | --- |
| 应用能否接入 | 查看 `integrationReady`。多个入口可加 `--route /api/rewrite`。对已生成的副本还会核对清单和运行时文件 |
| 模拟付款、扣次和退款能否跑通 | 进入[商户工作台](https://onepay.runs-at.dev/merchant)，点 **运行接入诊断**，可导出脱敏 JSON。检查期间不写入订单或发送通知 |
| 商户如何接收提醒 | 进入[商户通知与邮件预览](https://onepay.runs-at.dev/merchant#notifications)，选择 **仅工作台预览**，保存后点 **生成测试预览**。公网测试站默认不外发邮件。[通知设置与限制](deploy/sites/public-beta.md#商户通知与邮件预览) |
| 应用能否收到事件 | 开启 **Webhook 事件通知**，运行 `npx https://onepay.runs-at.dev/cli.tgz webhook --demo`，按提示输入转发令牌并发送测试事件。[配置签名接收端](docs/webhooks.md) |
| 有多少订单转化为付款 | 打开[经营分析](https://onepay.runs-at.dev/analytics)，选择项目、日期和币种，查看付款率、退款率和环比，导出转化明细 CSV |

**上线前检查**　在诊断命令中加 `--production`。模拟项目会返回非零退出码和 `productionReady: false`，不会开启真实收款。[检查范围与退出码](docs/readiness.md)

<details>
<summary>查看诊断、事件投递和转化报表截图</summary>

[![三渠道接入诊断与上线限制](docs/images/merchant-diagnostics.png)](docs/images/merchant-diagnostics.png)
[![本机转发器已投递测试、订单和退款事件](docs/images/merchant-webhooks.png)](docs/images/merchant-webhooks.png)
[![按项目和币种查看订单转化、净额与环比](docs/images/merchant-analytics.png)](docs/images/merchant-analytics.png)

</details>

## 我的项目能用吗？

CLI 每次为一个静态 POST 接口加上模拟收费。默认使用演示 Cookie 识别用户。动态路由、流式对话、文件上传和已有支付逻辑需要单独适配。

| 框架 | 可接入的接口 | 测试方式 |
| --- | --- | --- |
| Next.js App Router | TypeScript、Node.js 运行时，如 `app/api/rewrite/route.ts`。非流式 JSON 或纯文本，请求和响应各不超过 1 MiB | 本机模拟，另可[绑定云端项目](docs/connect.md#用向导配置-ai-助手)或接入[服务端身份](docs/guide.md#使用已有登录系统) |
| Express 5 | 用 `res.json()` 响应，如 `app.post('/api/rewrite', (req, res) => res.json({ ok: true }))` | 仅本机模拟，Cookie 身份 |
| Hono 4 | 用 `c.json()` 或 `c.text()` 响应，如 `app.post('/api/rewrite', c => c.text('ok'))` | 仅本机模拟，Cookie 身份 |

- **Express 和 Hono**　使用 Node.js ESM，在入口文件顶层注册路由并内联处理函数。入口可放在根目录或 `src/`，常用文件名为 `app`、`server`、`index` 或 `main`，扩展名为 `.js`、`.mjs`、`.ts` 或 `.mts`。简单的同源 `public/index.html` 可自动加入弹窗，其他页面按副本说明引入脚本。
- **付款后继续任务**　自动弹窗依赖同源 `fetch`。额度不足时接口返回 `402`，页面暂存请求。付款后用同一任务号重试，成功才扣次。请保持页面打开。[查看请求时序](docs/guide.md#购买和重试)

## 开发与部署

| 场景 | 文档 |
| --- | --- |
| 自有后端 | [Node.js SDK](packages/sdk) · [Python SDK](packages/python) · [Flask / FastAPI](packages/python/examples) · [Fetch / Express](packages/sdk/README.md#express-和-fetch-路由接入) · [OpenAPI](cloud/openapi.json) |
| 开发工具 | [CLI 与自动化](docs/cli.md) · [MCP Server](packages/mcp) · [VS Code](packages/vscode) · [Agent 技能](.agents/skills/add-billing/SKILL.md) |
| 自托管 | [本机 API](docs/cloud.md#先跑通一次) · [Docker](docs/cloud.md#自托管与数据持久化) · [开发者门户](docs/portal.md) · [邀请制部署](deploy/beta) · [私有工作台](deploy/sites) |
| 商户运营 | [多商户指南](deploy/sites/public-beta.md) · [商户入驻演示](docs/merchant-setup.md#在本机模拟商户入驻和出账) · [对账](docs/settlements.md) · [服务费](docs/fees.md) |

**是否能真实收款？** 公测站只模拟交易。自托管服务可另行配置 [Creem 商户直连](docs/direct.md)，正式模式默认关闭。商户负责核验付款和交付。OnePay 不自动划款或分账。[官方沙箱说明](SANDBOX.md)

[常见问题](docs/guide.md#常见问题) · [贡献指南](CONTRIBUTING.md) · [反馈问题](https://github.com/EthanAlgoX/onepay/issues) · [MIT 许可证](LICENSE)
