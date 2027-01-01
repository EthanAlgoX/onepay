<h1 align="center"><img src="app/icon.svg" width="36" alt=""> OnePay</h1>

<p align="center"><strong>一句话给 AI 应用加上免费试用、次数包或月订阅。模拟付款后，继续刚才的任务。</strong></p>

<p align="center">
  <a href="README.en.md">English</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/">产品官网</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/demo">交互演示</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/pricing">公开定价</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/integrations">AI 工具接入</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/referrals">邀请返佣</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/signup">邮箱注册</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/merchant">商户工作台</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/developer">接入向导与 API 调试</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/usage">用量统计</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/analytics">经营分析</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/plans">开发者套餐</a> ·
  <a href="https://onepay-beta.firmsaffron7.chatgpt.site/ops">运营后台</a> ·
  <a href="https://ethanalgox.github.io/onepay/">交互教程</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/portal.md">开发者门户</a> ·
  <a href="docs/connect.md">一句话接入</a> ·
  <a href="deploy/beta/README.md">邀请制部署</a> ·
  <a href="docs/merchant-setup.md">商户入驻</a> ·
  <a href="docs/fees.md">佣金账单</a> ·
  <a href="docs/cloud.md">部署与 API</a> ·
  <a href="deploy/marketing/">独立官网与域名配置</a> ·
  <a href="deploy/sites/README.md">私有云工作台</a> ·
  <a href="packages/vscode">VS Code 插件</a> ·
  <a href="packages/python">Python SDK</a> ·
  <a href="packages/sdk">Node.js SDK</a> ·
  <a href="packages/mcp">MCP</a> ·
  <a href="docs/onepay-demo.mp4">52 秒演示</a> ·
  <a href="docs/guide.md">接入手册</a> ·
  <a href="LICENSE">MIT</a>
</p>

[![OnePay 官网，可以直接切换支付宝、微信支付和 Creem 体验模拟收银台](docs/images/onepay-home.png)](https://onepay-beta.firmsaffron7.chatgpt.site/)

[![验证状态](https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml)

> 给文案精简功能加收费。每人终身免费 1 次，之后每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

OnePay 帮独立开发者和小团队测试收费流程。把报价交给 AI 助手，先检查项目，再生成**带付费墙的 Next.js 副本**，原工程保持不变。你也可以在 [VS Code](packages/vscode) 里完成预检和生成。后端可选 [Python SDK](packages/python)、[Express 或 Fetch 路由](packages/sdk/README.md#express-和-fetch-路由接入)或 REST API。

| 想怎么试 | 免费次数用完后 | 支持的模拟渠道 |
| --- | --- | --- |
| [公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/) | 一次性次数包或手动续订的月订阅 | 国内支付宝、可选微信支付，海外 Creem |
| [在本机试用](#快速开始)或[自托管 Node.js 门户](docs/portal.md) | 一次性次数包 | 国内支付宝，海外 Creem |

**默认全程模拟，无需支付账号或银行卡。** 想在自己的店铺收款，可以给自托管服务单独配置 [Creem 商户直连](docs/direct.md)。直连订单使用独立的密钥和接口，由你的应用核实付款并交付。正式模式默认关闭。运营者可以按已核验的直连订单出服务费账单。OnePay 不自动扣佣或转账。

## 用 AI 开发工具接入已有项目

打开[工具接入页](https://onepay-beta.firmsaffron7.chatgpt.site/integrations)，选择开发工具和「我的项目」，复制安装命令。需要 Node.js 22.13 或更高版本和一个本地 TypeScript Next.js App Router 项目。也可先用内置 CopyLab 示例。

[![四种开发工具的安装命令、工作区和可复制的收费指令](docs/images/ai-integrations.png)](https://onepay-beta.firmsaffron7.chatgpt.site/integrations)

在新下载的 OnePay 源码根目录运行下面的命令。前两行只在首次安装依赖时需要。以 Cursor 为例，最后一行会询问项目路径，启动本地 MCP 服务做预检，再生成工具配置。

```sh
npm ci
npm --prefix packages/mcp ci --ignore-scripts
npm run ai -- cursor --ask
```

| 选择工具 | 已安装依赖后的命令 | 在工具中打开的目录 |
| --- | --- | --- |
| [Cursor](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#cursor) | `npm run ai -- cursor --ask` | `build/onepay-cursor` |
| [Claude Code](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#claude) | `npm run ai -- claude --ask` | `build/onepay-claude` |
| [Codex CLI](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#codex) | `npm run ai -- codex --ask` | `build/onepay-codex` |
| [Gemini CLI](https://onepay-beta.firmsaffron7.chatgpt.site/integrations#gemini) | `npm run ai -- gemini --ask` | `build/onepay-gemini` |

核对生成的配置，在信任的工作区允许 `onepay-connect`，把工具页的指令发给 AI。确认生成后，带付费墙的应用副本保存在 `build/paid-工具名`，例如 `build/paid-cursor`。原项目和全局工具配置不变。省略 `--ask` 可试内置示例。移除配置用 `npm run ai -- cursor --remove`，副本会保留。

这条本地路径只模拟支付宝和 Creem 次数包，无需密钥。查看[工具配置、撤销与限制](docs/ai-tools.md)，或用[云端接入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer)测试微信支付和月订阅。

## 独立官网与服务地址

独立展示域名 `onepay.sitey.my` 只提供首页、定价试算和 AI 工具指南。这个免费子域名首期至 **2027 年 2 月 1 日**，需手动续期。[登录](https://onepay-beta.firmsaffron7.chatgpt.site/login)、[模拟支付](https://onepay-beta.firmsaffron7.chatgpt.site/demo)和 API 继续使用[原站](https://onepay-beta.firmsaffron7.chatgpt.site/)，已有应用无需更改配置。

用 `npm run site:build` 从同一套组件生成静态官网。详见[本地预览、绑定域名与续期](deploy/marketing/README.md)。

## 在线试用多商户服务

**[试用一句话定价](https://onepay-beta.firmsaffron7.chatgpt.site/demo)**　·　**[进入商户工作台](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)**　·　[接入步骤和限制](deploy/sites/public-beta.md)

1. 在演示页修改报价，或点 **月订阅** 试用下方示例。点 **使用 1 次**，再选择支付方式。演示页预览只在浏览器里运行。
2. 点击 **免费创建项目**，用[邮箱和密码注册](https://onepay-beta.firmsaffron7.chatgpt.site/signup)或选 ChatGPT 登录。确认价格并给项目起名后，云端会保存独立的测试账本。免费账号可建 10 个项目，[模拟升级 Pro](https://onepay-beta.firmsaffron7.chatgpt.site/plans) 后可建 30 个。
3. 在工作台试用 CopyLab，或把项目配置保存到应用后端。公网版只需项目测试密钥。**不要把密钥发给 AI，也不要用模拟订单交付真实商品。**

> 每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。

[![月订阅报价预览。支付宝和微信支付共用人民币价格，Creem 使用美元。](docs/images/public-monthly.png)](https://onepay-beta.firmsaffron7.chatgpt.site/demo)

### 试一次月订阅，再看用量

在工作台连续点两次 **精简文案**。第一次免费，第二次弹出付款选项。选 **微信支付 → 确认模拟支付**，原任务继续，20 次还剩 **19 次**。选择 **期末取消订阅** 后，仍可用完本期额度。此时再精简一次，余额变成 **18 次**。

打开[用量统计](https://onepay-beta.firmsaffron7.chatgpt.site/usage)，会看到 1 名客户共完成 3 次任务，其中 1 次免费、2 次来自微信支付。可切换近 7 天或 30 天，按天查看并导出 CSV。模拟退款会收回剩余次数，已完成的任务仍计入用量。

[![用量统计显示 3 次已完成任务，右侧按免费额度与支付渠道拆分。](docs/images/usage.png)](https://onepay-beta.firmsaffron7.chatgpt.site/usage)

每期从模拟付款时起算一个 UTC 日历月，遇到下月没有对应日期时取月末。未用额度到期清零，终身试用不重置。**到期后手动续订，不会自动扣款。** 接入已有项目时在 [Sites 接入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer)复制指令，或用 [`connect --cloud`](docs/connect.md) 绑定同一项目。

### 这笔订单赚了多少

打开[经营分析](https://onepay-beta.firmsaffron7.chatgpt.site/analytics)，选择近 7 天或 30 天，查看所有项目或单个项目。上面的微信订单成交 **¥19.90**，按默认 1% 逐单四舍五入，佣金 **¥0.20**，模拟净额 **¥19.70**。整单退款后，佣金和净额都归零，已完成的 3 次任务仍计入用量。

[![经营分析按人民币和美元分别显示净额、每日成交额、支付渠道和项目排名](docs/images/merchant-analytics.png)](https://onepay-beta.firmsaffron7.chatgpt.site/analytics)

图表按 UTC 下单日归组，退款回计到原订单日期。切换人民币和美元可分别查看渠道占比和项目排名。**导出 CSV** 会保留所选项目与时间范围内的两种币种，金额单位为分或美分。

### 公开定价和开发者套餐

[![Free 可创建 10 个测试项目，Pro 一次性模拟升级至 30 个](docs/images/onepay-pricing.png)](https://onepay-beta.firmsaffron7.chatgpt.site/pricing)

在[公开定价页](https://onepay-beta.firmsaffron7.chatgpt.site/pricing)无需登录即可对比权益，切换人民币或美元，输入订单单价、数量和费率。试算器按每笔订单取整。例如 100 笔 ¥19.90 的订单按 1% 试算，每笔服务费 ¥0.20，模拟净额合计 **¥1,970.00**。

在[开发者套餐](https://onepay-beta.firmsaffron7.chatgpt.site/plans)点 **升级到 Pro → 确认模拟开通**，即可把当前账号的项目上限从 **10 个**提高到 **30 个**。一次性模拟价格为 **US$9.90**，不扣款、不续费。可以取消待付订单，也可以在开通后申请模拟退款。

[![开发者套餐页显示免费额度、一次性模拟升级价格和套餐订单](docs/images/developer-plans.png)](https://onepay-beta.firmsaffron7.chatgpt.site/plans)

退款后上限恢复为 10 个。原有项目仍可使用，达到或超过上限时无法新建。套餐订单单独记录，客户购买的次数、订阅和项目费率都不受影响。这里的额度适用于公网测试站，下文的自托管门户有独立配置。

### 邀请开发者，跟踪第一笔返佣

1. 登录[邀请返佣](https://onepay-beta.firmsaffron7.chatgpt.site/referrals)，点 **生成邀请链接**。复制链接或 16 位邀请码，自行分享给开发者。
2. 对方用新邮箱注册，首次模拟开通 Pro 后，返佣记录从 **已注册** 变为 **待发放**。一次性模拟价格 US$9.90，按 20% 计算为 **US$1.98**。
3. [运营员](https://onepay-beta.firmsaffron7.chatgpt.site/ops)确认模拟发放。发放前退款会自动撤销，发放后退款会标记为 **待冲回**，运营员确认后显示 **已冲回**。同一受邀账号再次开通不会重复计佣。

[![邀请商户的模拟返佣统计与记录。示例中的邀请码和记录编号已遮挡](docs/images/merchant-referrals.png)](https://onepay-beta.firmsaffron7.chatgpt.site/referrals)

返佣只计算受邀商户的首次 Pro 升级。买家的项目订单和佣金单独核算。这里没有发信、转账或提现。详见[邀请规则与运营步骤](deploy/sites/public-beta.md#邀请返佣)。

### 用一个测试项目跑通接入

[打开接入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer) · [手机预览](docs/images/developer-mobile.png) · [接入说明](docs/connect.md#使用公网接入向导)

| 在向导中选择 | 可以验证什么 |
| --- | --- |
| **支付演练** | 先用完免费额度，再通过项目启用的渠道模拟付款。逐步查看 402、下单、付款、任务重试和扣次。重复请求不会再扣一次。 |
| **API 调试** | 查询当前项目配置、客户余额和最近订单，切换请求与响应视图。浏览器使用登录会话，无需粘贴密钥。 |
| **接入应用** | 选择 AI 助手、VS Code、命令行、Node.js SDK 或 Python SDK。根据当前项目的编号和报价生成配置及示例。 |

演练在独立的临时账本中运行。下图里模拟支付 $4.99 买入 20 次，同一个任务重试后还剩 **19 次**。商户订单、余额和佣金都保持原样。

[![OnePay 接入向导演示。七步请求记录显示额度不足、付款和重复任务，右侧展示剩余 19 次的 JSON 响应。](docs/images/developer-flow.png)](https://onepay-beta.firmsaffron7.chatgpt.site/developer)

### 在 VS Code 或 Python 应用里试用

| 你的项目 | 第一步 | 怎样验证 |
| --- | --- | --- |
| 已有 Next.js App Router 和 TypeScript 项目 | [从源码打包并安装 VS Code 扩展](packages/vscode)，运行 **OnePay: 一句话接入模拟收费** | 粘贴报价，检查路由和渠道。确认后只生成一个新目录，原工程保持不变 |
| Python 3.9+ 后端 | 在仓库根目录运行 `python3 -m pip install ./packages/python` | 打开[接入应用](https://onepay-beta.firmsaffron7.chatgpt.site/developer)，选择 **Python SDK**。在服务端运行示例，核对项目编号、余额和近 7 天用量 |

[![Python 接入示例，左侧为服务端配置模板，右侧是安装命令和只读查询](docs/images/developer-python.png)](packages/python)

Python SDK 支持测试下单、预留、扣次、释放和退款。使用 Sites 项目还可以查用量、查询或取消月订阅。查看[完整示例](packages/python/README.md)。扩展与 SDK 均提供源码安装方式。

需要测试微信支付接口时，请看[微信付款码仿真验收](SANDBOX.md#微信付款码仿真验收)。[微信官方验收指引](https://pay.wechatpay.cn/doc/v2/merchant/4011984810)限定了仿真系统支持的接口。公网收银台继续使用 OnePay 模拟，官方付款码用例仅在本机单独运行。

### 商户绑定店铺，运营员核对佣金

| 身份 | 在公网测试站可以做什么 |
| --- | --- |
| [商户](https://onepay-beta.firmsaffron7.chatgpt.site/login) | 注册后创建次数包项目，提交 Creem 测试店铺和一次性美元商品，跟踪审核、解绑或重新申请。没有测试店铺也可以提交示例申请。 |
| [运营员](https://onepay-beta.firmsaffron7.chatgpt.site/ops) | 使用独立运营口令审核店铺、调整项目费率、暂停项目、生成对账单，按人民币与美元登记模拟收款并导出 CSV。 |
| 买家 | 通过收银台链接确认或取消模拟订单，无需商户账号。 |

公网版只读核验 Creem 测试商品和店铺标识，不保存测试密钥。**审核通过后仍然模拟支付。** 一笔 $4.99 的订单按默认 1% 试算，佣金为 $0.05。模拟收讫后若整单退款，重新对账会产生 $0.05 美元抵扣。

[运营后台](https://onepay-beta.firmsaffron7.chatgpt.site/ops)的 **调整费率** 支持 0% 至 10%，精度为 0.01%。例如改为 2.50% 后，新建的 $4.99 订单预计佣金为 $0.12。调费前创建的订单即使尚未付款，也沿用原费率。运营记录可查每次调整前后的费率。

<a href="docs/images/project-rate.png"><img src="docs/images/project-rate.png" width="520" alt="保存前核对两种币种按 1% 和 2.50% 试算的单笔佣金"></a>

运营员可以把范围从 **已加载** 切换到 **筛选结果**，按待对账、待收讫或有抵扣筛选项目。人民币和美元分别列示。导出 CSV 时只包含当前筛选的项目，每个项目两行。

[查看店铺绑定和运营指南](deploy/sites/public-beta.md#绑定测试店铺)

<a href="docs/images/merchant-registration.png"><img src="docs/images/merchant-registration.png" width="24%" align="top" alt="在手机上创建独立邮箱账号"></a>
<a href="docs/images/merchant-operations.png"><img src="docs/images/merchant-operations.png" width="69%" align="top" alt="运营概览、示例申请审核和双币种模拟佣金账单"></a>

### 首次用邮箱登录后，先保存恢复码

1. 打开[账号安全](https://onepay-beta.firmsaffron7.chatgpt.site/security)，输入当前密码，点 **生成恢复码**。页面只显示一次，请立刻存进密码管理器。
2. 忘记密码时，到[找回密码](https://onepay-beta.firmsaffron7.chatgpt.site/recover)输入邮箱、恢复码和新密码。登录后重新生成恢复码。
3. 修改或重设密码会撤销旧恢复码，并让该邮箱账号在所有设备退出。已有项目、订单和 API 密钥保持不变。

**公网测试站尚未启用邮件找回。** 忘记密码前没有保存恢复码，就无法自助恢复。使用 ChatGPT 创建的项目请继续用 ChatGPT 登录，两种账号的数据各自独立。

<details>
<summary>查看账号安全页面和自托管邮件配置</summary>

[![账号安全页面。查看活跃会话，生成恢复码，修改密码或退出所有设备。](docs/images/merchant-security.png)](https://onepay-beta.firmsaffron7.chatgpt.site/security)

[为自己的公网部署配置邮箱验证及邮件找回](deploy/sites/public-beta.md#可选的邮件验证和找回)

</details>

## 让编程助手接入收费

首次使用，在[接入应用](https://onepay-beta.firmsaffron7.chatgpt.site/developer)中填写本机路径，或按 [MCP 说明](packages/mcp/README.md#一句话改造已有项目)预设可信的 Next.js 原项目和新目录。然后从工作台复制接入指令，发给编程助手。

> 请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有 Next.js 项目的新副本接入模拟收费，保留原项目。按以下报价接入，每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

`onepay_check_connect` 只读检查路由、目录、报价和云端绑定。`onepay_connect` 会再次核对并生成带购买页和次数检查的新副本。向导的云端配置固定了项目编号，遇到同价的其他项目也会停下。**不必把支付密钥发给 AI。**

也可以在 OnePay 仓库根目录直接试用。安装依赖后执行下面的命令。输出目录必须尚不存在。

```sh
npm ci
npm run onepay -- connect '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元' \
  --project example/copylab --out build/copylab-paid
```

接入后，第一次文案精简免费。再次使用时，应用返回 `402`，弹出两个模拟支付选项。确认后继续原任务，20 次的包还剩 **19 次**。需要跨设备记账时，使用 [`--cloud` 绑定已有测试项目](docs/connect.md)，工具会先匹配项目编号、渠道和报价。

| v0.8 可以做什么 | 从这里开始 |
| --- | --- |
| 在自己的域名上开放邀请制内测 | [部署 HTTPS 入口、独立数据卷和运营账号](deploy/beta/README.md) |
| 让开发者在线缴纳测试佣金 | [配置平台专用 Creem 测试商品并核验付款](docs/fee-checkout.md) |
| 运营者邀请开发者、审核测试店铺 | [启用运营中心](docs/merchant-setup.md#运营员首次启用) · [开启邀请制](docs/invites.md) |
| 开发者申请接入自己的 Creem 测试商品 | [核对价格、提交申请、领取独立密钥](docs/merchant-setup.md#开发者提交和接入) |
| 查看直连佣金、导出账单、登记收款 | [了解抵扣规则](docs/fees.md) · [用 SDK 查账](packages/sdk/README.md) |
| 让应用后端接入自己的 Creem 店铺 | [用官方测试店铺跑通 `OnePayDirect`](docs/direct.md) |
| 核对人民币和美元收款、退款、服务费 | [生成模拟对账单、下载 CSV](docs/settlements.md) |
| 让 AI 助手查账 | [配置 MCP](packages/mcp/README.md)，再说「按币种列出本项目待对账净额和最近一批退款」 |

[![OnePay 运营中心示例。4.99 美元的测试订单按 1% 出账，应缴 0.05 美元。](docs/images/operations.png)](docs/fees.md)

### 两个账号，跑一遍收费流程

在仓库根目录执行以下命令。需要 Node.js 22.13+ 和 Google Chrome。演示会打开两个独立浏览器窗口，使用临时数据库和本机模拟的 Creem 响应，无需填写真实凭据。

```sh
npm --prefix tests-v4 ci --ignore-scripts
npm run cloud:saas-demo
```

1. **运营者**生成单次邀请码，**开发者**用它注册，为 CopyLab 创建一个 4.99 美元的项目。
2. 开发者在「商户接入与账单」提交测试商品，运营者在「运营中心」审核。开发者生成专属直连密钥，服务端用 SDK 下单、核验支付。
3. 运营者按 1% 费率生成 **0.05 美元**的账单。开发者下载明细并模拟缴费。随后订单退款，新账单显示 **0.05 美元抵扣**。按回车结束演示，临时数据会清理。

<a href="docs/images/merchant-setup.png"><img src="docs/images/merchant-setup.png" width="76%" align="top" alt="开发者核对 Creem 测试商品和项目单价"></a>
<a href="docs/images/merchant-mobile.png"><img src="docs/images/merchant-mobile.png" width="19%" align="top" alt="手机查看直连账单和下载 CSV"></a>

要使用自己的测试店铺，按[运营者配置](docs/merchant-setup.md)启用自助申请。正式店铺仍需单独配置。正式服务费只支持运营者核实外部收款后手动登记。

### 从出账到缴费

在安装上述浏览器依赖后运行 `npm run cloud:fees-demo`，可观看测试缴费订单从待付款到已核实，再复查退款。演示在本机拦截收银台和查单请求，使用临时数据。要连接官方测试环境，请使用[独立的 Creem 测试配置](docs/fee-checkout.md)。服务费金额必须与平台测试商品完全一致，开发者需要返回账单页主动查询。

<a href="docs/images/fee-receipt.png"><img src="docs/images/fee-receipt.png" width="75%" align="top" alt="服务端复核后，测试账单标记为已缴"></a>
<a href="docs/images/fee-checkout.png"><img src="docs/images/fee-checkout.png" width="19%" align="top" alt="手机打开测试收银台和查询结果"></a>

## 手机或电脑直接体验

**[打开交互教程 ↗](https://ethanalgox.github.io/onepay/)**　无需安装或登录。可以直接试用，也可以改写收费指令，再点 **应用定价**。

1. 按默认报价，第一次点 **精简文案** 用掉免费次数。第二次点击时，文案任务暂停。
2. 选 **支付宝** 或 **Creem**，确认模拟支付。原任务继续执行，20 次包还剩 **19 次**。
3. 在「订单明细」里核对金额、服务费试算和剩余次数。点 **模拟退款** 收回未使用的次数。
4. 在「让 AI 接入已有项目」点 **复制接入指令**。复制内容只包含已生效的定价和固定模板，粘贴到已配置 MCP 的编程助手中即可。

这个[开源教学示例](docs/playground)使用项目里的定价解析器与 CopyLab 精简逻辑。输入和模拟订单仅保存在当前页面，刷新后清空。页面不请求支付平台，也不接受 API 密钥。需要保留订单时，可以按使用场景选择服务。

| 用途 | 登录和存储 | 接入方式 |
| --- | --- | --- |
| 直接创建独立商户，测试公网 API 和模拟收银台 | 邮箱或 ChatGPT 登录，按账号隔离账本 | [进入公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/) |
| 用手机测试定价、退款和服务费收讫，回电脑继续看账 | ChatGPT 登录，独立 D1 数据库 | [部署私有云工作台](deploy/sites/README.md) |
| 让多位开发者自行注册，管理套餐或导出 CSV | 实例账号，SQLite 持久卷 | [启动自托管门户](#快速开始) |

以上服务均提供项目 API，可以接入 SDK、MCP 和生成的项目副本。私有工作台还需要站点访问权限。不同部署各自记账。

<details>
<summary>查看私有云工作台的电脑和手机实测截图</summary>

<a href="docs/images/sites-console.png"><img src="docs/images/sites-console.png" width="76%" align="top" alt="OnePay 工作台显示剩余 19 次、双币种试算和订单明细"></a>
<a href="docs/images/sites-mobile.png"><img src="docs/images/sites-mobile.png" width="20%" align="top" alt="手机上查看模拟支付、取消和退款记录"></a>

</details>

## 快速开始

使用 [Node.js](https://nodejs.org/) 22.13 或更高版本。独立服务和 SDK 只用 Node.js 内置模块，无需先安装工作台依赖。

```sh
git clone https://github.com/EthanAlgoX/onepay.git
cd onepay
npm run cloud:init
npm run cloud
```

macOS 也可以双击 [启动开发者控制台.command](启动开发者控制台.command) 打开模拟门户。

### 第一次接入

[![开发者控制台的报价、模拟订单和双币种汇总](docs/images/portal.png)](docs/portal.md)

1. 打开 [注册页](http://127.0.0.1:8787/portal/signup)，在自己的实例上创建开发者账号。
2. 填写项目名，保留示例报价或用一句话改价格。点击 **创建项目**。
3. 保存只显示一次的项目配置。可将两行配置放到[已生成的项目副本](docs/cloud.md#一句话创建自己的项目)的 `.env.local`，请勿粘贴到聊天里。
4. 点击 **模拟支付宝支付** 或 **模拟 Creem 支付**，在新窗口确认。回到控制台点 **刷新订单**。可分别核对人民币和美元的成交额、试算服务费、预计净额，或导出 CSV。

在 Node.js 自托管门户中，每个免费账号能创建 1 个项目。点击 **模拟升级 Pro**，在模拟收银台确认后返回查单，就可以创建最多 10 个项目。默认套餐价为一次性 US$9.90，可由运营者调整。详见 [套餐、密钥管理与部署](docs/portal.md)。

### 对账和退款

在 **模拟对账** 点 **生成对账单**。同一笔付款只入账一次。后续退款会在下一批冲销，已生成的明细保持原样。下图的 ¥19.90 和 $4.99 分别试算出 ¥0.20 和 $0.05 的服务费。

[![OnePay 模拟对账单按币种显示收款、退款、服务费和净额](docs/images/settlements.png)](docs/settlements.md)

### 付款后如何确认

「套餐订单」显示当前账号在当前模式下的最近 5 笔订单。点开订单号可以查看完整编号。在 Creem 测试或正式模式下，服务会定期核对新订单。若仍显示 **待确认**，请点 **查询付款结果**，避免重复付款。项目买家的订单在上方项目列表中单独核算。

<details>
<summary>查看模拟升级后的套餐订单</summary>

![模拟 Pro 升级后的订单金额、支付状态和核对时间](docs/images/portal-plan.png)

</details>

### 在终端快速验证

保持服务运行，另开终端进入同一个 `onepay` 目录。脚本使用默认的 CopyLab 项目，和你在控制台创建的项目分开记账。

```sh
npm run cloud:demo
```

脚本为新客户跑一次计费流程。**免费 1 次 → 第二次返回 402 → 模拟购买 20 次 → 重试原任务 → 剩 19 次**。重复确认同一任务，余额仍为 19 次。

### 在 AI 应用里体验付费墙

保持服务运行，在第二个终端执行下面两条命令。

```sh
npm ci
npm run cloud:showcase
```

在 [CopyLab](http://127.0.0.1:3193/) 点一次「精简文案」，再点「换个示例」重新精简。选择支付宝或 Creem，在新窗口确认模拟支付。回到原页面点「查询付款结果」，第二份结果就会出现。打开[次数与订单](http://127.0.0.1:3193/onepay)核对余额。

### 试用 Creem 官方沙箱

如果想看真实的第三方测试收银台，可单独启动 CopyLab 副本。需要先执行 `npm ci`。第一条命令会使用已有测试配置，或向 Creem 申请临时测试店铺并创建测试商品。无需登录支付宝。

```sh
npm run sandbox:creem
npm run sandbox:copylab
```

打开 [CopyLab 官方沙箱版](http://127.0.0.1:3196/)，用完 1 次试用后选择 Creem。确认收银台明确标注**测试结账**，仅用[官方测试卡](https://docs.creem.io/getting-started/test-mode)。回到应用点 **查询付款结果**，原任务会继续执行。另开终端执行 `npm run sandbox:copylab:verify` 对账。

| 已在官方测试环境验证 | 验证结果 |
| --- | --- |
| [CopyLab 次数包](docs/images/creem-copylab-test.png) | US$4.99 购买 20 次，原请求重试成功，剩余 19 次 |
| [开发者 Pro 套餐](docs/images/creem-pro-test.png) | US$9.90 测试交易核实后上限升至 10 个项目，重启后成功创建第二个项目 |

两条流程使用独立账本。CopyLab 官方沙箱版直接访问 Creem 测试环境。使用 `/v1/checkouts` 创建的次数包订单仍为模拟。[测试步骤与店铺认领](SANDBOX.md#copylab-官方测试收银台)

### 按你的开发方式接入

```mermaid
flowchart LR
    A["已有 Next.js 项目"] -->|一句话生成副本| B["业务后端"]
    B --> C["Node.js SDK"]
    D["AI 编程助手"] -->|stdio| E["MCP Server"]
    E --> C
    C --> F["OnePay API"]
    G["其他语言的后端"] -->|REST| F
    F --> H[("项目、订单与额度")]
    I["买家"] -->|支付宝 / Creem 模拟收银台| F
```

| 想做什么 | 从哪里开始 |
| --- | --- |
| 给现有 Next.js 应用加上付费墙 | [接入技能](.agents/skills/add-billing/SKILL.md) · [生成副本](docs/guide.md#命令行接入) |
| 让多款应用分别管理客户、订单和余额 | [项目管理与开发者 API](docs/cloud.md) · [OpenAPI 3.1](cloud/openapi.json) |
| 在 Node.js 后端预留、扣次和退款 | [SDK 示例与 TypeScript 类型](packages/sdk/README.md) |
| 让 AI 助手查订单或创建模拟收银台 | [MCP 客户端配置](packages/mcp/README.md)，默认只开放 6 个查询工具，另有 4 个可选写入工具 |
| 将计费服务部署到自己的服务器 | [部署指南](docs/cloud.md#自托管与数据持久化) · [Docker Compose](compose.yaml) · [Railway 部署](deploy/railway/README.md) |

**用一句话创建独立项目**。在服务运行时执行以下命令。每个新项目有独立密钥和账本数据。

```sh
npm run cloud:project -- MyWriter '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

将命令保存的 `.data/<projectId>.env` 中的两行配置加入同报价副本的 `.env.local`，即可让副本使用独立服务。接入时需关闭本地订单同步和官方沙箱。[查看完整步骤](docs/cloud.md#一句话创建自己的项目)。管理密钥留在服务端，不要放进应用或聊天窗口。

**直接用 SDK 查余额**。在仓库根目录使用默认项目执行，无需从 npm 下载 OnePay。

```sh
node --env-file=.data/cloud.env --input-type=module <<'JS'
import { OnePay } from './packages/sdk/index.js';
const api = new OnePay({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_API_KEY,
});
console.log(await api.balance('demo-user'));
JS
```

## 本地工作台

[![CopyLab 免费次数用尽后，用户选择 Creem 模拟购买 20 次。原任务自动完成，订单页剩余 19 次。](docs/images/checkout.gif)](docs/onepay-demo.mp4)

想体验接入向导、控制台和动图里的内嵌模拟支付，使用下面的命令。这个模式有自己的本机账本，独立于 `8787` 上的计费服务。在仓库根目录运行。

```sh
npm ci
npm run build
npm run showcase
```

等两个服务启动后，按下面三步体验一次完整购买。macOS 也可以在克隆后双击「启动 OnePay.command」。

1. 打开 [CopyLab 文案工具](http://127.0.0.1:3192/)，点击 **精简文案**，用掉 1 次免费额度。
2. 点击 **换个示例 → 精简文案**。出现购买弹窗后，选支付宝或 Creem，点击 **确认模拟支付**。
3. 保持原页面打开，等待第二份结果出现。打开 [次数与订单](http://127.0.0.1:3192/onepay)，你会看到 **20 次中还剩 19 次**。

想从头再试一次，可以打开新的无痕窗口。按 Ctrl+C 可停止两个服务。

## 给自己的项目接入

你可以用编程助手、网页或命令行。三种方式都生成新副本，方便先检查改动，再决定怎么合入你的项目。

| 你想做什么 | 从哪里开始 |
| --- | --- |
| 让 AI 编程助手改代码 | 在支持项目技能的助手里打开此仓库，调用 [`$add-billing`](.agents/skills/add-billing/SKILL.md)，复制下方提示词 |
| 自己选一个接口 | 打开 [接入项目](http://127.0.0.1:3188/connect)，选「我的项目」，检查目录、预览改动并下载 ZIP |
| 在终端检查代码改动 | 按 [命令行示例](docs/guide.md#命令行接入) 执行 `inspect`、`plan`、`apply` 和 `verify` |
| 看订单和试算服务费 | 在 [开发者控制台](http://127.0.0.1:3188/console) 创建项目，打开测试付款页，或 [连接独立副本](docs/guide.md#同步独立副本的订单) |

### 可以直接交给助手的提示词

```text
用 $add-billing 给 example/copylab 的 POST /api/rewrite 接入按次收费，每人终身免费 1 次，
之后每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元，生成独立副本并仅在本机模拟验收。
```

把 `example/copylab` 和 `/api/rewrite` 换成自己的项目路径和接口。网页和 CLI 使用本地中文规则解析次数与价格。编程助手可以帮你选择入口和检查代码，网页演示本身无需调用大模型。

| 选择接口并确认报价 | 查看订单与模拟退款 |
| :---: | :---: |
| [![接入页识别出 POST /api/rewrite，并从一句话中提取免费次数、每包次数和两地价格](docs/images/connect.png)](docs/images/connect.png) | [![控制台分开显示人民币与美元订单、试算服务费和未用次数](docs/images/console.png)](docs/images/console.png) |
| 修改指令就能预览次数和价格 | 可按渠道筛选、导出 CSV、退回未使用的额度 |

## 购买后，原任务怎么继续？

以一次文案精简为例。服务端先查余额，次数不足就返回 HTTP `402`，暂不执行这次精简。页面保留原请求并打开购买弹窗。购买确认后，页面用**同一个任务号**重试一次。

| 当用户…… | OnePay 的处理 |
| --- | --- |
| 成功精简一次 | 保存结果，扣 1 次 |
| 遇到接口报错 | 这次不扣额度 |
| 用同一身份、同一任务号和相同请求重试 | 返回已保存的结果，避免重复扣次 |
| 申请模拟退款 | 收回该订单剩余次数，保留已完成的结果，并从服务费试算中移除该订单 |

控制台按币种分别计算。例如费率为 1% 时，一笔 ¥19.90 的订单试算服务费为 ¥0.20，一笔 US$4.99 的订单为 US$0.05。费率按下单时记录，两笔金额不做汇率换算。详见 [订单、退款和服务费](docs/guide.md#管理订单和退款)。

## 我的项目能用吗？

- **适合** Next.js App Router、TypeScript、Node.js 运行时。一次选择一个静态 `POST` 接口，例如 `app/api/rewrite/route.ts` 或 `src/app/api/generate/route.ts`。
- **输入与输出** 支持非流式 JSON 或纯文本，每边最多 1 MiB。自动弹窗依赖同源 `fetch`。已有账号系统可接入 [服务端身份模块](docs/guide.md#使用已有登录系统)。
- **暂不支持** 流式对话、文件上传、动态路由、自动续费或免费额度按月重置。已含支付逻辑的项目会停止自动改造，避免重复计费。

工作台使用本机 SQLite 保存订单和任务结果。独立 API 采用单实例 SQLite，需要可写的持久卷。请勿将工作台暴露到公网，或提交 `.data`、`.env.local` 和密钥。项目副本中的原业务仍可能调用自己的外部服务，运行前请检查依赖、脚本和测试配置。

## 继续探索

- [v0.8.0 自托管服务与验证](docs/cloud.md) · [持续集成](.github/workflows/verify.yml)
- [接入手册](docs/guide.md) · [常见问题](docs/guide.md#常见问题) · [可选的官方沙箱联调](SANDBOX.md)
- [示例原始代码](example/copylab) · [接入生成器](lib/integration) · [运行时](adapter/runtime.ts) · [计费账本](lib/ledger.ts)
- [贡献指南](CONTRIBUTING.md) · [报告问题](https://github.com/EthanAlgoX/onepay/issues) · [MIT 许可证](LICENSE)
