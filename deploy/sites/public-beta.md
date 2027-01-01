# OnePay 多商户公网测试站

[体验一句话定价](https://onepay-beta.firmsaffron7.chatgpt.site/) · [商户工作台](https://onepay-beta.firmsaffron7.chatgpt.site/merchant) · [查看服务状态](https://onepay-beta.firmsaffron7.chatgpt.site/healthz) · [返回项目首页](../../README.md)

这个站点供独立开发者和小团队测试按次收费。可以试用两种货币、验证付费后继续任务、核对退款和 1% 服务费试算。**支付宝和 Creem 全程模拟，未连接支付网关或官方沙箱，不收钱、不转账。** 请使用虚构的数据。完整收银台链接的持有人可以确认或取消该笔待付订单，不能据此交付真实商品、付费内容或有成本的 AI 调用。

[![一句话设定双币价格并预览收费流程](../../docs/images/public-beta.png)](https://onepay-beta.firmsaffron7.chatgpt.site/)

## 用一分钟试一次购买

1. 打开首页，点击 **使用 1 次**，再选支付宝或 Creem，点 **确认模拟支付**。预览在浏览器内运行，刷新即重置。
2. 点 **免费创建项目**，在同一标签页用 ChatGPT 登录。只将解析后的免费次数、包大小、两种价格临时存入该标签页，登录后首次进入建项表单即可带入，10 分钟过期。若浏览器阻止存储，可重新填写。点击 **登录控制台** 会跳过报价带入。
3. 输入项目名并确认报价。创建时显示的密钥只保存在应用后端，页面 60 秒后隐藏。遗失时在 **项目设置与 API 密钥** 轮换，旧密钥随即失效。
4. 使用下面这条报价，在工作台连点两次 **精简文案**。第二次会遇到付费墙。模拟付款后原任务继续，剩 19 次。在订单里退款，剩余 19 次会被收回。对账、服务费和跨批抵扣可以按[完整示例](README.md#用一个示例核对账本)核对。

> 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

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
- 用 `/merchant` 登录管理项目。`/console/*` 的权限来自托管平台提供的账号身份，写操作还校验来源。`/v1/*` 项目 API 只供服务端调用，浏览器页面不应持有密钥。请勿在工单、日志或聊天中粘贴密钥或完整收银台链接。
- D1 保存账号标识摘要、项目名、报价、项目密钥摘要、测试用户标识和账本。CopyLab 预演会将文案发到站点处理，账本使用任务摘要。请勿输入个人信息或生产数据。单项目快照大小上限 1,000,000 字节。此服务用于小规模联调，不承诺永久保留数据。
- 自托管版的独立密码注册、邀请审批、商户直连、Pro 套餐和真实支付凭据均未在此开放。需要这些能力可查看 [Node.js 部署指南](../beta/README.md)。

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

通过 Sites 发布到新站点并将受众设为公开。`/healthz` 应显示 `mode=test`、`planMode=mock`、`storage=d1`。未登录时，`/merchant` 应跳转至 ChatGPT 登录，`/console/projects` 与 `/v1/project` 应返回 401。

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
