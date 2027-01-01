# OnePay 私有云工作台

用一句话设定价格，在手机上创建模拟订单，换到电脑仍能查到同一笔账。该版本运行在带 D1 数据库的私有 ChatGPT Site 上。支付宝和 Creem 都只模拟支付，服务费按 1% 试算，不会向支付平台发送请求。

[返回首页](../../README.md) · [开发者 API](../../docs/cloud.md) · [Node.js SDK](../../packages/sdk) · [MCP Server](../../packages/mcp) · [手机截图](../../docs/images/sites-mobile.png)

## 用一个示例核对账本

1. 用站点所属的 ChatGPT 账号打开自己的部署，点击 **新建项目**。首次进入时会直接显示创建表单。
2. 输入项目名和下面的报价，点击 **创建项目**。只体验页面可以直接隐藏配置。
3. 连点两次 **精简文案**，第二次会暂停。选择 **Creem**，点击 **确认模拟支付**。购买 20 次后，原任务继续执行，余额应为 19 次，美元试算服务费为 $0.05。
4. 刷新页面核对余额。在这笔订单上点 **模拟退款**，确认后会收回未使用的 19 次。再次精简文案，改选 **支付宝**，人民币试算服务费应为 ¥0.20。

> 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

![私有工作台的双币种汇总、余额与模拟订单](../../docs/images/sites-console.png)

内置 CopyLab 使用确定性文本规则和测试用户 `demo-buyer`。演示文案会发给工作台处理，账本只记录任务标识和摘要。刷新会丢弃原文、结果和待续的编辑任务。未支付的演示订单可点 **查看待付订单**，支付后需重新输入文案。项目汇总统计全部测试用户，页面列出最近 50 笔订单，更多订单可用 API 翻页。

## 核对订单

在 **模拟对账** 查看两种货币各自的收款、退款和服务费，生成批次后下载明细。后续退款单独冲销。详见[跨批次退款示例](../../docs/settlements.md)。私有工作台提供 `GET /v1/settlements`，不提供自托管版的邀请码注册或商户直连。

## 部署自己的实例

需要可使用 Sites、Vinext 和 D1 的环境。仓库提供业务源码和同步脚本。每个部署使用自己的站点 ID、源代码仓库和数据库。

1. 用 Sites 创建一个**全新、专用、仅本人可访问**的 Vinext 服务端项目，安装模板依赖，保留内置 ChatGPT 登录集成。在站点的 `.openai/hosting.json` 里绑定 `"d1": "DB"`，省略 `static`。不要把其他网站的工程目录当作目标。
2. 在 OnePay 根目录运行下面的命令。脚本会覆盖目标的 `app/page.tsx`、布局、样式、API 路由、图标、`db/schema.ts` 和 `onepay/` 下的应用源码。它不会复制本机密钥或账本。
3. 在目标站点运行 `npm run db:generate`，审阅 `drizzle/` 的迁移。初始结构应与 [schema.sql](../../cloud/edge/schema.sql) 一致。保留已有的迁移记录，不要重复应用建表语句。
4. 用 Sites 的构建、打包和私有发布流程部署站点，确保产物包含 Worker 和迁移。发布后验证数据库有 `projects` 表，携带站点授权的 `GET /healthz` 应返回 `ok: true`、`mode: "test"`、`planMode: "mock"` 和 `storage: "d1"`。然后在浏览器完成上面的示例。

```sh
node deploy/sites/sync.mjs /absolute/path/to/onepay-site
```

后续更新时重新同步，核对源码差异。只有变更数据库结构时才需生成新迁移。不要把目标站点的身份配置、令牌、测试记录或部署归档提交到开源仓库。

## 连接已有项目

项目密钥只在创建或轮换时显示，页面会在 60 秒后隐藏。遗失时从 **项目设置与 API 密钥** 轮换，旧密钥立即失效。仅在可信服务端注入以下配置。

| 调用方 | 地址和项目认证 | 私有站点额外认证 |
| --- | --- | --- |
| 工作台页面 | ChatGPT 登录 | 无需手动配置 |
| [生成的 Next.js 副本](../../docs/cloud.md#一句话创建自己的项目) | `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY` | `ONEPAY_SITES_TOKEN` |
| [Node.js SDK](../../packages/sdk/README.md) | 构造参数 `baseUrl` 和 `apiKey` | 构造参数 `sitesToken` |
| [MCP Server](../../packages/mcp/README.md) | `ONEPAY_BASE_URL` 和 `ONEPAY_API_KEY` | `ONEPAY_SITES_TOKEN` |

站点访问令牌由站点管理方通过 Sites 的受支持服务访问机制获取。它和项目密钥相互独立。仅将令牌原文用于自己核对过的完整站点源地址 `https://<slug>.<unique>.chatgpt.site`。平台验证 `OAI-Sites-Authorization`，项目 API 检查 `Authorization`。站点服务访问不授予个人控制台权限。请勿将令牌放进浏览器、收银台链接、日志或聊天消息中。

收银台仍要求浏览器有站点访问权限。需要让多位开发者注册、测试套餐、导出 CSV 或对外展示模拟收银台时，参阅 [Node.js 自托管版](../../docs/portal.md)。

## 运行测试

在安装了根目录及 `packages/mcp` 依赖的 OnePay 仓库里执行 `npm run test:cloud-stack`。测试使用内存 SQLite 模拟 D1 驱动，覆盖项目隔离、并发扣次、幂等、退款、SDK 和 MCP。

要验证浏览器交互，先用专用的本地站点构建、应用初始迁移到**本地** D1，并开启带模拟身份的 Vinext 开发预览。以下命令假设预览监听 `127.0.0.1:5184`，数字可替换为实际端口。测试需要 Chrome，会在本地数据库里创建一个测试项目。

```sh
npm --prefix tests-v4 ci --ignore-scripts
npm run test:edge-browser -- 5184
```

## 容量和使用范围

每个账号最多 10 个项目，每个项目使用一行 D1 记录，账本 JSON 上限 1,000,000 字节。更新时校验版本号，并发冲突最多尝试 8 次。收到 `busy` 时使用相同任务号或下单幂等键重试。`demo_capacity` 表示需要另建测试项目。该模式适合小规模集成验证，不提供真实资金清算、抽佣、Pro 套餐或生产级账本。
