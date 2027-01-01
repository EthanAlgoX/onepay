# OnePay 多商户公网测试站

[邮箱注册](https://onepay-beta.firmsaffron7.chatgpt.site/signup) · [商户登录](https://onepay-beta.firmsaffron7.chatgpt.site/login) · [平台运营后台](https://onepay-beta.firmsaffron7.chatgpt.site/ops) · [体验一句话定价](https://onepay-beta.firmsaffron7.chatgpt.site/) · [商户工作台](https://onepay-beta.firmsaffron7.chatgpt.site/merchant) · [查看服务状态](https://onepay-beta.firmsaffron7.chatgpt.site/healthz) · [返回项目首页](../../README.md)

这个站点供独立开发者和小团队测试按次收费。可以试用两种货币、验证付费后继续任务、核对退款和 1% 服务费试算。**支付宝和 Creem 全程模拟，不会向支付网关提交订单。可选的店铺绑定仅访问 Creem 测试环境的只读接口，不收钱、不转账。** 请使用虚构的数据。完整收银台链接的持有人可以确认或取消该笔待付订单，不能据此交付真实商品、付费内容或有成本的 AI 调用。

[![一句话设定双币价格并预览收费流程](../../docs/images/public-beta.png)](https://onepay-beta.firmsaffron7.chatgpt.site/)

## 用一分钟试一次购买

1. 打开首页，点击 **使用 1 次**，再选支付宝或 Creem，点 **确认模拟支付**。预览在浏览器内运行，刷新即重置。
2. 点 **免费创建项目**，在同一标签页用邮箱注册或选择 ChatGPT 登录。只将解析后的免费次数、包大小、两种价格临时存入该标签页，登录后首次进入建项表单即可带入，10 分钟过期。若浏览器阻止存储，可重新填写。点击 **登录控制台** 会跳过报价带入。
3. 输入项目名并确认报价。创建时显示的密钥只保存在应用后端，页面 60 秒后隐藏。遗失时在 **项目设置与 API 密钥** 轮换，旧密钥随即失效。
4. 使用下面这条报价，在工作台连点两次 **精简文案**。第二次会遇到付费墙。模拟付款后原任务继续，剩 19 次。在订单里退款，剩余 19 次会被收回。需要测试跨批抵扣时，先出账，让平台运营员登记模拟收讫，再退款并对账。

> 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

## 创建商户账号

[邮箱注册](https://onepay-beta.firmsaffron7.chatgpt.site/signup)不需要 ChatGPT 账号。用密码管理器保存 15 至 128 个字符的独立密码。邮箱仅作登录名，系统没有验证邮箱归属，不会发验证码或密码重置邮件。忘记密码后，目前不能通过邮箱找回。原有商户请继续使用 [ChatGPT 登录](https://onepay-beta.firmsaffron7.chatgpt.site/login)，相同邮箱不合并账本。

商户登录有效期为 12 小时。退出会撤销当前会话。使用公共设备时，请同时退出所用的 ChatGPT 账号。运营口令和项目测试密钥都不能代替商户密码。

## 绑定测试店铺

打开 [商户工作台](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)，选择启用中的项目，展开 **绑定 Creem 测试店铺**。

- 选择 **提交示例申请** 可以体验审核。该选项使用虚构店铺，不向 Creem 发送请求。
- 选择 **绑定我的测试店铺** 时，请在 Creem 测试环境选择启用中的一次性固定美元商品，金额与当前项目的美元报价一致。输入 `prod_` 商品编号和 `creem_test_` 测试密钥，再点 **核验并提交审核**。请勿在聊天、代码或日志中填写密钥。
- 平台只对 `test-api.creem.io` 发起两次 GET，读取[测试商品](https://docs.creem.io/api-reference/endpoint/get-product)并从[统计摘要](https://docs.creem.io/api-reference/endpoint/get-stats-summary)取得店铺标识。密钥需要这两项读取权限。正式密钥不予接收。原始密钥、完整商品编号、店铺编号与统计数据均不写入业务数据库。
- 工作台会显示待审、通过、拒绝或暂停。点击 **刷新绑定状态** 查看审核结果。拒绝后可以重填。解绑保留模拟账本，只删除本站绑定。一个商户可以在多个项目中使用同一家测试店铺，其他商户不能同时占用它。

**审核仅记录提交时的测试店铺归属及商品匹配结果。** 没有持续读取权限，价格变更后需重新绑定。它不会生成 Creem 收银台，不会自动把 SDK 的模拟下单改成真实支付，也不会代收资金。

## 平台审核与佣金管理

在独立浏览器窗口打开 [运营后台](https://onepay-beta.firmsaffron7.chatgpt.site/ops)，使用部署者保管的运营口令。商户不能自行确认收讫。运营员不能在同一登录身份下审核该商户自己的申请。平台暂停项目后，商户不能自行恢复。平台解除限制时仍保留商户自己设置的暂停状态。

1. 按申请状态筛选或按项目名搜索，核对测试店铺来源、脱敏编号、项目报价和商品金额，再决定 **通过申请** 或 **拒绝申请**。已通过的绑定可以单独暂停。
2. 在商户工作台模拟 $4.99 的 Creem 订单。商户或运营员可生成对账单，按每笔订单 1% 四舍五入到分。本例佣金为 $0.05。
3. 运营员核对金额后点击 **模拟收款 USD**。系统只记录收据，未调用支付网关。若有新的待对账交易，请先重新对账。重复或过期的确认不会重复登记。
4. 商户退款后再生成一批对账单。已模拟收取的 $0.05 记作美元抵扣，不抵人民币佣金。¥19.90 的订单按同样规则产生 ¥0.20 佣金。
5. 列表按每页 10 个项目加载。总览只统计已加载项目，CSV 只包含当前筛选范围，金额单位为分。需要完整报表时先加载全部项目并清除筛选。页面提供最近的审批、项目状态与收款记录。

![示例项目的运营审核、分币种汇总与佣金账单](../../docs/images/merchant-operations.png)

## 接到自己的应用

服务地址为 `https://onepay-beta.firmsaffron7.chatgpt.site`。请使用自己的 `op_test_` 项目密钥。公网版不需要 `ONEPAY_SITES_TOKEN`，不要将其他部署的凭据传给本站。

| 用途 | 配置 |
| --- | --- |
| [生成 Next.js 项目副本](../../docs/connect.md#连接已有云端测试项目) | 服务端注入 `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY`，执行 `connect --cloud` |
| [让 AI 改造已有项目](../../packages/mcp/README.md#一句话改造已有项目) | 配置源目录和新目录，给 Connect 进程传入上述两个变量以及 `ONEPAY_CONNECT_CLOUD=1`，再粘贴工作台的 **复制接入指令** |
| [Node.js SDK](../../packages/sdk/README.md) | 构造 `OnePay` 时传入 `baseUrl` 与 `apiKey`，从后端读取。服务地址不带 `/v1` |
| [MCP 查账](../../packages/mcp/README.md) | 给账本进程传入 `ONEPAY_BASE_URL` 和 `ONEPAY_API_KEY`，值对应同一项目地址和密钥 |

已在可信服务端设置工作台给出的两个环境变量后，可在 OnePay 仓库根目录执行下方只读检查。它会显示报价、渠道和项目启用状态，不会发起支付。

```sh
node --input-type=module <<'JS'
import { OnePay } from './packages/sdk/index.js';
const client = new OnePay({
  baseUrl: process.env.ONEPAY_CLOUD_URL,
  apiKey: process.env.ONEPAY_CLOUD_KEY,
});
const { offer, channels, enabled } = await client.project();
console.log({ offer, channels, enabled });
JS
```

## 数据与权限

- 每个登录账号对应独立商户。商户可拥有 10 个项目，各自有独立的密钥、订单、余额、对账批次和测试账单。不同商户可以使用相同项目名。同一商户内不能重名。
- 用 `/merchant` 登录管理项目。`/console/*` 使用邮箱会话或托管平台提供的账号身份，写操作还校验来源。`/v1/*` 项目 API 只供服务端调用，浏览器页面不应持有密钥。请勿在工单、日志或聊天中粘贴密钥或完整收银台链接。
- 邮箱账号保存规范化邮箱、独立随机盐、口令校验值和会话摘要。D1 保存账号标识摘要、项目名、报价、项目密钥摘要、测试用户标识和账本。CopyLab 预演会将文案发到站点处理，账本使用任务摘要。请勿输入个人信息或生产数据。单项目快照大小上限 1,000,000 字节。此服务用于小规模联调，不承诺永久保留数据。
- 自托管版的邀请注册、商户直连、Pro 套餐和真实支付凭据均未在此开放。需要这些能力可查看 [Node.js 部署指南](../beta/README.md)。

## 部署自己的公开测试实例

使用单独的 Sites Vinext 工程和 D1 数据库，保留平台自带的登录机制。按照 [Sites 初始化步骤](README.md#部署自己的实例) 绑定 `DB`，第二步改用以下命令。脚本会覆盖目标工程中的应用文件，默认生成私有工作台。不要把已有的私有站点或本地 Next.js 工作台直接公开。

```sh
node deploy/sites/sync.mjs /absolute/path/to/new-site --public-beta
```

在目标站点生成并审阅迁移，应用到本地 D1 后启动开发预览。运行下面的测试时使用本地模拟登录，会在本地数据库中建一个项目。用实际预览端口替换 `5185`。

```sh
npm --prefix tests-v4 ci --ignore-scripts
npm run test:edge-browser -- 5185 --public-beta
```

新站点通过 Sites 发布后，将受众设为公开。已有站点按原受众发布，先检查迁移只新增账号、会话、请求限制和店铺绑定表，保留 `projects`。`/healthz` 应显示 `mode=test`、`planMode=mock`、`storage=d1`。未登录时，`/merchant` 应跳转至 `/login`，`/console/projects` 与 `/v1/project` 应返回 401。

### 为自己的部署启用运营员

在可信设备上生成独立的 256 位运营口令。下方命令使用独占创建，不会覆盖已有文件。终端只显示给 Worker 配置的 SHA-256 校验值。

```sh
node deploy/sites/operator.mjs "$HOME/.config/onepay/your-site-operator.key"
```

将输出的 `ONEPAY_OPS_HASH` 配为该站点的运行时机密，部署后才生效。口令原文保存在指定文件，文件权限为 `0600`，请单独备份。不得把原文或校验值放进浏览器代码或仓库。运营会话有效期一小时。需要轮换时使用新文件，更新校验值并重新部署，确认旧口令和会话均已失效。未配置校验值时无法进入运营后台。

本地完整验收用单独的临时口令。为本地预览的 `.dev.vars` 配置对应的校验值后重启。下面的脚本在本地创建邮箱账号、模拟店铺申请和订单，验证审核、对账、模拟收款、CSV、退款抵扣、重新登录、解绑和项目暂停。

```sh
node tests-v4/merchant-browser.mjs http://127.0.0.1:5185 /private/path/local-operator.key
```

默认使用示例申请。仅对本地环回预览可附加 `--local-creem`，读取已有 `.data/sandbox.json` 中的测试商品和密钥，实际核对官方测试接口。`--hosted-test` 是显式允许在自己管理的 HTTPS 测试实例上用示例申请写入新账本的选项。该脚本会留下已暂停的模拟项目。请核对站点域名和运营口令文件，切勿用于第三方站点。

<details>
<summary>可选的双商户公网验收，仅限自己管理的模拟实例</summary>

普通部署无需此功能。额外传入 `--public-beta --service-grants` 才会让构建读取 `ONEPAY_SERVICE_GRANTS`。每个临时服务商户使用独立的 `op_service_` 密钥，后接密码学随机生成的 32 字节小写十六进制字符串。把两把完整密钥的 SHA-256 小写十六进制摘要以英文逗号分隔，作为该变量的值。原始密钥仅由验收进程保管。

通过服务端 Bearer 认证，服务商户可以列出或创建自己的 `/v1/merchant/projects`，查看 `/:id`，以及通过 POST 调用对应项目的 `/rotate` 和 `/status`。其身份与浏览器账号独立，不能进入其他商户的后台。更换服务密钥会创建不同身份。

将两把临时密钥通过安全环境注入为 `ONEPAY_SMOKE_MERCHANT_A` 和 `ONEPAY_SMOKE_MERCHANT_B`。用自己的测试地址运行下方命令。需要 Chrome 和 `tests-v4` 依赖，测试会写入两组模拟账本。

```sh
node tests-v4/edge-public-smoke.mjs https://your-test-site.example --create-test-projects
```

脚本会核对跨商户隔离、两种模拟付款、任务扣次、退款和服务费，最后暂停新建的项目并轮换项目密钥。移除服务密钥不会使项目密钥自动失效。中断时先检查测试项目状态、暂停项目并轮换密钥，再移除授权配置。重新运行仅带 `--public-beta` 的同步命令，构建发布新版本，确认两把旧服务密钥访问项目列表均返回 401。

</details>
