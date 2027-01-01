# OnePay v0.5 开发者控制台

[中文首页](../README.md) · [自托管与开发者 API](cloud.md) · [SDK](../packages/sdk/README.md) · [MCP](../packages/mcp/README.md)

独立开发者可以在同一处注册账号、用一句话定价、获取项目密钥、查看订单和导出对账数据。自托管的运营者还可以选择向开发者出售一次性的 Pro 套餐。

| 使用场景 | 付款人 | 默认行为 | 可选能力 |
| --- | --- | --- | --- |
| 应用内购买 20 次包 | 应用的用户 | 支付宝或 Creem 本站模拟 | 查看订单、测试退款、按币种试算服务费 |
| 升级 OnePay Pro | 使用控制台的开发者 | 本站模拟 | 接入运营者自己的 Creem 测试或正式店铺 |

两种订单使用独立的账表。**应用内购买一直是测试订单。** 开启正式 Pro 套餐不会将项目的测试订单转为真实交易。当前没有代收、分账、提现或按交易额自动抽佣。

## 在本机开始

使用 Node.js 22.13+，推荐 Node.js 24。在仓库根目录运行以下命令，无需安装工作台依赖。

```sh
npm run cloud:init
npm run cloud
```

macOS 可双击 [启动开发者控制台.command](../启动开发者控制台.command) 启动本机模拟版。浏览器打开 [注册页](http://127.0.0.1:8787/portal/signup)，首次访问 [控制台](http://127.0.0.1:8787/portal) 也可以从登录页进入注册。

![本机注册页](images/portal-signup.png)

- 账号名为 3 至 40 个英文字母、数字、下划线或短横线，大小写视为同一账号。密码长度 12 至 128 个字符。请使用独立密码，当前没有找回密码邮件或账号恢复界面。
- 会话有效期为 12 小时，每个账号最多保留 8 个会话。退出时服务会吊销当前会话。服务端对注册、登录和密码复核限流。
- 控制台账号和应用内的买家账号分开。原来的本地工作台、管理员 API 创建的项目和控制台用户之间没有自动导入或认领关系。旧项目密钥仍通过原来的 API 使用。

## 用一句话建项目

填写项目名称和一条报价。例子里的两地价格对应同一个次数包。

> 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

点 **创建项目**，立即保存整段配置，再点 **已保存，隐藏密钥**。项目密钥仅在创建或轮换时展示，服务端保存摘要。忘记保存时进入 **轮换密钥**，用当前密码确认后将新配置同步到所有调用方。旧密钥会立即失效。

| 调用方 | 服务地址 | 项目密钥 |
| --- | --- | --- |
| 生成的 Next.js 副本 | `ONEPAY_CLOUD_URL` | `ONEPAY_CLOUD_KEY` |
| Node.js SDK 或 MCP 子进程 | `ONEPAY_BASE_URL` | `ONEPAY_API_KEY` |
| 其他语言的后端 | 绝对源地址加 `/v1/...` | `Authorization: Bearer <项目密钥>` |

使用 [CLI 生成副本](guide.md#命令行接入) 时保持相同的报价。把控制台显示的两行配置保存在副本根目录的 `.env.local`，关闭沙箱和本地同步，重启副本。只在服务端使用密钥。不要把 `.data/cloud.env` 交给应用或 MCP，它还包含运营者的管理密钥。

## 查看订单与试算收入

![双币种控制台和模拟订单](images/portal.png)

点 **模拟支付宝支付** 或 **模拟 Creem 支付** 在新窗口打开收银台。确认后回到控制台点 **刷新订单**。控制台演示使用单独的 `demo-buyer` 测试身份，生成的 Next.js 副本按自己的用户身份查余额。要给副本中的访客加次数，请从该副本的购买界面操作。

- **暂停项目** 阻止新建订单、确认新的模拟购买和创建新预留。仍可查单和结算已有预留。恢复后继续使用原密钥。
- **最近订单** 展示当前项目最新 20 笔。CSV 导出上限 10,000 笔，金额按分或美分存放，时间为 UTC。更多订单用 [API 分页读取](cloud.md#开发者-api)。
- **模拟交易汇总** 只统计已支付订单。服务费按照每单费率独立四舍五入。退款后从汇总移除，次数包剩余次数收回。币种分别计算。
- **套餐** 免费版最多 1 个项目，Pro 最多 10 个。默认一次性 US$9.90，不自动续费。暂停的项目也占名额。退款或拒付核实后回到免费版，保留已有数据，超额时不能新建项目。

## 运营者配置

先看[容器与持久化](cloud.md#自托管与数据持久化)。启动时读取以下环境变量。各环境请使用独立实例、密钥和数据卷，避免将本机的测试数据迁入正式环境。

| 变量 | 行为 |
| --- | --- |
| `ONEPAY_REGISTRATION` | `1` 开放注册，`0` 关闭注册。本机 HTTP 默认开放，HTTPS 默认关闭。关闭后已有账号仍可登录 |
| `ONEPAY_PLAN_MODE` | `mock` 本站模拟，`test` 访问 Creem 测试接口，`live` 访问 Creem 正式接口。默认 `mock` |
| `ONEPAY_PRO_CENTS` | 正整数，单位为美分，默认 `990`。必须与商品基础价格一致 |
| `ONEPAY_CREEM_API_KEY` | 平台店铺的服务端密钥。仅 `test` 和 `live` 需要。授予商品读取、收银台读写和交易读取权限 |
| `ONEPAY_CREEM_PRODUCT_ID` | 对应店铺的已启用、一次性、固定价格美元商品。不支持订阅、折扣或自定价 |
| `ONEPAY_CREEM_WEBHOOK_SECRET` | Webhook 签名密钥。测试模式可留空并使用手动查单，正式模式必填 |
| `ONEPAY_ENABLE_LIVE` | 正式模式必须另外显式设为 `1`，默认关闭。正式模式还要求非本机的 HTTPS 源地址 |

套餐权益按运行模式隔离。测试升级不会自动开通正式 Pro。请勿在有待处理订单时更换商品或价格。`GET /healthz` 的 `mode` 表示业务订单模式，`planMode` 表示平台套餐模式。

### 在本站模拟升级

免费账号点 **模拟升级 Pro**，再点 **打开模拟收银台**，确认模拟升级或取消。回到控制台点 **查询付款结果**。确认后可创建第二个项目。重复点击不会生成第二个待付套餐订单。同一账号不能重复购买已生效的 Pro 套餐。

### 联调官方测试环境

仅当需要连接官方测试环境时再执行以下命令。先关闭占用 8787 端口的实例。命令会复用已有的 `.data/creem-claim.json`，没有时才向 [Creem 官方测试接口](https://docs.creem.io/ai/for-agents/sandbox) 创建临时测试店铺。会在店铺创建 Pro 测试商品，将私有测试配置写入 `.data/plan-test.env`。不会覆盖既有测试配置，不会让默认启动命令自动连到 Creem。

```sh
npm run cloud:init
npm run cloud:pro-test
node --experimental-strip-types --env-file=.data/plan-test.env cloud/start.mjs
```

确认控制台标明 **Creem 测试**，在官方页面确认显示测试结账，且仅使用 [Creem 的测试卡](https://docs.creem.io/getting-started/test-mode)。本机结账不带回跳地址，请自行回到控制台点 **查询付款结果**。待付状态不会开通 Pro。浏览器回跳也不代表已经付款。如果收银台持续待付，先查单和核对店铺记录，避免重复购买。

如需保留临时店铺，在 `expiresAt` 到期前将私有文件里的 `claimToken` 用于 [Creem 官方认领](https://creem.io/claim)。不要提交测试凭据或在聊天中传递它。切回本地模拟时退出测试进程，再用 `npm run cloud` 启动。

### 配置公网服务

1. 使用 [Dockerfile](../Dockerfile) 以单实例运行，持久卷挂载到 `/data`，确保容器的 `node` 用户可写。使用已有的 [Railway 配置](../railway.json) 时，仍需在自己的工作区设置可写卷、域名和私有变量。参考 [Railway 持久卷](https://docs.railway.com/volumes/reference) 及 [套餐说明](https://docs.railway.com/pricing/plans) 核对容量和费用。
2. 将 `ONEPAY_PUBLIC_URL` 固定为公开 HTTPS 源地址，给默认项目配置全新的 `ONEPAY_API_KEY`。不使用管理 API 时省略 `ONEPAY_ADMIN_KEY`。先在 `mock` 模式验证探活、数据卷和重启，再显式开放注册。无需将 Next.js 工作台暴露到公网。
3. 在反向代理上限制注册和登录流量。内部的地址限流以直接连接 IP 计数，经过代理的多个用户可能共享额度。避免记录 Cookie、Authorization、表单正文、收银台链接和回跳查询字符串。
4. 使用 Creem 时按 [官方 Webhook 文档](https://docs.creem.io/code/webhooks) 将 `checkout.completed`、`refund.created` 和 `dispute.created` 事件投递到 `https://你的域名/webhooks/creem`，对应环境的签名密钥仅存放在服务端。保留请求原始字节。
5. 服务先验签，再通过 [收银台查询](https://docs.creem.io/api-reference/endpoint/get-checkout) 与 [交易查询](https://docs.creem.io/api-reference/endpoint/get-transaction) 核对订单。只有商品、金额、币种、模式、订单归属和交易状态通过验证才会激活。退款、部分退款或拒付核实后撤回权益。当前没有后台轮询任务，需监控回调送达和重试。
6. 正式模式会真实扣款。上线前先在自己的测试店铺验证支付成功、查单、Webhook、退款和拒付，再配置正式商品和商户凭据。仓库默认配置未启用正式收款。

## 可重复的验证

```sh
npm --prefix packages/mcp ci --ignore-scripts
npm run test:cloud-stack
npm --prefix tests-v4 ci --ignore-scripts
npm run test:portal-browser
```

浏览器验证需要 Chrome。脚本默认在本机 18787 端口启动内存数据库，不读取原有用户、店铺配置或付款信息。GitHub Actions 还会在一次性容器中跑相同流程。官方支付状态和退款回调的自动化用例使用合成数据，不向外部网关请求。
