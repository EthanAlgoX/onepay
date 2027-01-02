# OnePay v0.8.0 自托管计费服务

给 AI 工具加上「每人免费 1 次，用完购买 20 次包」。开发者负责用户登录、执行业务和保存结果，OnePay 负责项目、余额、订单、预留和扣次。一个实例可以为多个项目分别记账。

**默认次数包接口仅用于测试。** `/v1/checkouts` 的支付宝和 Creem 订单都在本站模拟。确认支付只会写入测试数据库。任何拿到完整收银台链接的人都能确认或取消这笔测试订单。请勿将测试额度用于真实付费交付。模拟订单不处理资金。自托管版的 [`/v1/direct` 商户直连](direct.md) 使用独立的商户凭据和订单表，可显式启用 Creem 测试或正式店铺。独立的[开发者门户](portal.md)允许平台运营者选择是否通过 Creem 销售 Pro 套餐。

[回到首页](../README.md) · [OpenAPI 3.1](../cloud/openapi.json) · [Node.js SDK](../packages/sdk/README.md) · [MCP Server](../packages/mcp/README.md) · [生成副本](guide.md)

v0.7 增加[运营中心与商户接入](merchant-setup.md)和[直连服务费账单](fees.md)。商户后端使用单独的直连密钥调用 `GET /v1/direct/fees` 或 `OnePayDirect.fees()`。项目密钥和 MCP 不具备运营权限。服务端只使用一个 Node.js 进程管理同一份 SQLite 数据库，审批和密钥轮换后会更新该进程的直连配置。

在专用服务器开始[邀请制内测](../deploy/beta/README.md)时，先离线初始化运营账号，再启动 HTTPS 网关。开发者可用 [Connect](connect.md) 为已有应用生成副本。平台服务费支持[单独的 Creem 测试收银台](fee-checkout.md)，不需要打开正式模式。

## 选择运行环境

**直接连接公网测试服务**　[用邮箱或 ChatGPT 登录创建项目](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)，再将 `ONEPAY_CLOUD_URL` 设为 `https://onepay-beta.firmsaffron7.chatgpt.site`，以该项目的测试密钥访问项目 API。公网版不需要站点令牌。邮箱商户请先在[账号安全](https://onepay-beta.firmsaffron7.chatgpt.site/security)生成并保存恢复码。修改登录密码不会轮换项目密钥。范围和用量限制见[多商户测试站指南](../deploy/sites/public-beta.md)。

本页的启动命令、管理接口、套餐和 SQLite 配置适用于 Node.js 版。只想在手机和电脑之间保留同一份测试账本，可以[部署私有云工作台](../deploy/sites/README.md)。私有版通过 ChatGPT 登录，用 D1 保存项目，提供下文的项目级 `/v1` 接口。外部程序需要同时通过站点和项目认证，收银台只对有站点访问权的浏览器开放。各部署互不迁移密钥、订单和余额。

## 先跑通一次

使用 Node.js 22.13+，推荐 Node.js 24。在仓库根目录执行。

```sh
npm run cloud:init
npm run cloud
```

初始化只创建一次私有文件 `.data/cloud.env`。服务默认监听 `127.0.0.1:8787`，用 [Node.js 内置 SQLite](https://nodejs.org/api/sqlite.html) 写入 `.data/cloud.sqlite`。打开[服务首页](http://127.0.0.1:8787/)或[健康检查](http://127.0.0.1:8787/healthz)。在第二个终端、同一目录执行下面的命令。

```sh
npm run cloud:demo
```

脚本使用默认项目 `prj_default` 和新的模拟客户。第一个任务用完免费次数，第二个任务遇到 `402`，在本机模拟购买后重试。同一预留确认两次，余额应为 **19**。脚本模拟计费事件，实际文案精简请运行下一节的应用。

### 在浏览器体验双渠道

保持服务运行，在第二个终端执行。

```sh
npm ci
npm run cloud:showcase
```

1. 打开 [CopyLab](http://127.0.0.1:3193/)，点「精简文案」用掉一次免费额度。
2. 点「换个示例」再精简。选择支付宝或 Creem，打开模拟收银台，点「确认模拟支付」。
3. 回到 CopyLab 点「查询付款结果」。原请求恢复，去[次数与订单](http://127.0.0.1:3193/onepay)查看剩余 19 次。换一个无痕窗口可试另一渠道。

此命令生成临时演示副本，只读取本机默认项目密钥，地址固定为 `http://127.0.0.1:8787`。`npm run showcase` 仍然启动原来的本地工作台和独立账本，二者的数据互不共享。

## 一句话创建自己的项目

推荐在 [开发者门户](portal.md) 注册并建项目，这样可以在控制台管理密钥和订单。下面的命令是运营者在本机通过管理密钥建项目的方式，每次都会新建一个隔离项目。管理员创建的项目不会自动归属某个门户账号。

```sh
npm run cloud:project -- MyWriter '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

命令使用与生成器相同的中文规则，只接受明确的终身免费次数、单包次数和两个价格。它只访问本机 `127.0.0.1:8787`，从管理端创建项目，生成权限为 `0600` 的 `.data/<projectId>.env`。终端只打印项目、报价和文件路径。管理密钥不会交给业务应用。

要给现有 Next.js 项目接入，请按[命令行接入](guide.md#命令行接入)生成同报价的副本，也可以用下面的完整示例。

```sh
npm ci
npm run onepay -- apply - --project example/copylab --route /api/rewrite --out build/cloud-copy <<'OFFER'
每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。
OFFER
npm run onepay -- verify --project build/cloud-copy
```

将命令生成的项目配置文件中的 **两行** `ONEPAY_CLOUD_URL`、`ONEPAY_CLOUD_KEY` 放到**副本根目录**的 `.env.local`，保留原业务的其他变量。移除 `ONEPAY_LOCAL_KEY`，关闭 `ONEPAY_ALLOW_SANDBOX`，按副本自身的方式构建和启动。不要把含管理密钥的 `.data/cloud.env` 复制给业务应用。远程部署时使用对应服务的 HTTPS 地址与项目密钥。换项目或从本地模式切换到服务模式，不会迁移旧余额。

生成器默认用浏览器 Cookie 演示身份。清空 Cookie 可以重新获得试用。接入自己的用户系统时，使用 [`--user-module`](guide.md#使用已有登录系统)，从已验证的登录会话获得稳定 ID。额度由服务管理，业务副本仍要保留本地 `.data` 中的任务记录和结果。服务不可用时请恢复服务，切勿绕过额度校验。

## 开发者 API

用 `Authorization: Bearer <项目密钥>` 从服务端请求。所有 POST 发送 `Content-Type: application/json`，无参数也传 `{}`。请求正文最大 16 KiB。不要从前端直接调用，带 `Origin` 的开发者 API 请求会被拒绝。完整请求与返回字段见 [OpenAPI](../cloud/openapi.json)。

以下脚本在仓库根目录运行，用本机项目密钥调用 REST，展示项目报价和用户余额。请求不会产生订单。

```sh
node --env-file=.data/cloud.env --input-type=module <<'JS'
const headers = { Authorization: 'Bearer ' + process.env.ONEPAY_API_KEY };
for (const path of ['/v1/project', '/v1/customers/demo-user/balance']) {
  const response = await fetch('http://127.0.0.1:8787' + path, { headers, redirect: 'error' });
  console.log(response.status, await response.json());
}
JS
```

| 方法与路径 | 用途 | SDK |
| --- | --- | --- |
| `GET /healthz` | 无需密钥，查看版本和测试模式 | — |
| `GET /v1/project` | 项目、价格、渠道、费率和启用状态 | `project` |
| `GET /v1/customers/{customerId}/balance` | 可用次数、预留次数和各渠道余额 | `balance` |
| `POST /v1/checkouts` | 传 `customerId` 和 `channel`，请求头必须有 `Idempotency-Key` | `createCheckout` |
| `GET /v1/orders/{id}` | 查询单笔，确认 `status`，收银台链接只给对应买家 | `getOrder` |
| `GET /v1/settlements` | [模拟对账](settlements.md)的待对账汇总和最近 20 批，按币种分开 | `settlements` |
| `GET /v1/orders` | 可按 `customerId`、`limit`、`cursor` 翻页，默认每页 20 条 | `listOrders` |
| `POST /v1/orders/{id}/refund` | 模拟整笔退款，撤销未使用的次数 | `refund` |
| `POST /v1/reservations` | 传 `customerId` 和 `taskId`，预留 1 次 | `reserve` |
| `GET /v1/reservations/{id}` | 查状态和到期时间 | `getReservation` |
| `POST /v1/reservations/{id}/commit` | 业务成功，确认扣次 | `commit` |
| `POST /v1/reservations/{id}/release` | 业务失败或取消，归还次数 | `release` |

成功返回 `{ "data": ... }`。错误返回 `{ "error": { "code": "...", "message": "..." }, "requestId": "..." }`。排错时保留 `X-Request-Id`。`401` 检查密钥，`403` 检查项目和渠道状态或请求来源，`409` 检查幂等冲突、已关闭预留或未结算退款。`429` 按 `Retry-After` 等待。当前每个直接连接 IP 每分钟 600 次，反向代理下多个客户可能共享额度。

### 从试用到交付

```mermaid
sequenceDiagram
    participant U as 用户
    participant A as 应用后端
    participant P as OnePay
    A->>P: reserve(customerId, taskId)
    alt 额度不足
        P-->>A: HTTP 402
        U->>A: 选支付宝或 Creem
        A->>P: createCheckout + 幂等键
        A-->>U: 仅该买家的 checkoutUrl
        U->>P: 确认模拟支付
        A->>P: 查单并核对客户与订单
        A->>P: 用原 taskId 重试预留
    end
    P-->>A: reserved
    A->>A: 执行任务并持久化结果
    alt 执行成功
        A->>P: commit
        A-->>U: 确认成功后交付结果
    else 执行失败
        A->>P: release
    end
```

- **避免重复扣次**。一个客户的一次业务任务使用同一个 `taskId`。同一笔购买重试复用一个项目内唯一的 `Idempotency-Key`。三类自定义 ID 都以英文字母或数字开头，其余允许英文字母、数字和 `_.:-`，最多 128 字符。不传邮箱、手机或用户输入原文。
- **避免重复执行**。同一个任务并发预留会返回同一条记录。应用仍需用任务表控制执行者并缓存结果。遇到 `committed` 返回已存结果。超时先查状态，仍是 `reserved` 可重试原确认。`released` 或 `expired` 不能再确认，如需重新执行，请分配新的任务号。
- **额度与退款**。先使用免费额度，再按订单创建顺序消耗已支付次数包。预留期间可用次数暂减 1，过期后由下一次查询或操作触发回收。订单有活动预留时无法退款。已退款订单的剩余额度、试算费和净额归零。
- **金额**。`alipay` 对应 CNY，`creem` 对应 USD，分别用分、美分的整数。服务按项目报价下单。默认费率 100 个基点即 1%，仅试算。两种币种分别统计。

### 管理 API

仅给服务运营者使用。请求格式同上，Bearer 值改用单独的 `ONEPAY_ADMIN_KEY`。业务服务、买家和 MCP 不应持有管理密钥。

| 管理接口 | 请求正文与结果 |
| --- | --- |
| `POST /v1/admin/projects` | 创建项目，示例见下。返回 `data.project` 和一次性可见的 `data.apiKey` |
| `POST /v1/admin/projects/{id}/rotate` | 传 `{}`，立即使旧项目密钥失效并返回新密钥 |
| `POST /v1/admin/projects/{id}/status` | 传 `{"enabled":false}` 暂停新建单、确认购买和新预留，传 `true` 重新启用。已有预留可结算 |

```json
{
  "name": "MyWriter",
  "offer": { "free": 1, "pack": 20, "cny": 1990, "usd": 499 },
  "channels": ["alipay", "creem"],
  "feeBps": 100
}
```

新建项目后将密钥存入自己的密钥管理系统。默认项目 `prj_default` 使用启动时传入的 `ONEPAY_API_KEY`，轮换它时需修改服务配置并重启。其他项目通过管理 API 轮换。不要把客户自助注册直接映射到管理 API。

## 接入 AI 助手

按 [MCP 配置](../packages/mcp/README.md) 安装依赖并让客户端用 stdio 启动 `node /绝对路径/onepay/packages/mcp/index.js`。只传 `ONEPAY_BASE_URL` 和 `ONEPAY_API_KEY`。MCP 可连接远程 HTTPS 服务，进程本身不开放端口。可以先用这句指令测试查询。

> 查看当前项目的报价和 demo-user 的可用次数，不要下单。

默认提供 8 个查询工具，包括按项目配置预览支付渠道和价格的 [`onepay_select_channel`](channel-selection.md)。其中 `onepay_api_meter` 只适用于 Sites，查询当月 API 用量和模拟超额费用。自托管 Node 服务不提供该接口，其余 7 个查询工具仍可用。

显式设置 `ONEPAY_MCP_ALLOW_WRITES=1` 后，增加创建模拟订单、预留、确认和释放四个工具。助手无法代替买家点确认或通过 MCP 退款、管理密钥、调整 API 上限。项目密钥在 REST 层仍可写入，请隔离进程。

## 自托管与数据持久化

同一时间只在 8787 端口运行一个服务。先停止本机 Node 进程，再在已初始化的目录里运行。

```sh
docker compose --env-file .data/cloud.env up -d --build --wait
curl -fsS http://127.0.0.1:8787/healthz
npm run cloud:demo
docker compose --env-file .data/cloud.env down
```

Compose 只向本机发布端口。数据保存在命名卷 `onepay-data`，与直接运行 Node 时的文件分开。日常停机用 `down`，加 `-v` 会删除账本。不要直接复制正在写入的 SQLite 主文件作为备份，先停服并保存整个数据目录或使用一致性备份。

| 服务端变量 | 配置 |
| --- | --- |
| `ONEPAY_REGISTRATION` | `0` 关闭、`1` 开放、`invite` [凭一次性邀请码注册](invites.md) |
| `ONEPAY_MERCHANTS_FILE` | 可选的[商户直连](direct.md)私有 JSON 文件，缺省关闭 |
| `ONEPAY_PAYMENT_ENV` | 省略时为 `test`。自 v1.8 起按数据库绑定环境，正式配置不能沿用测试库。[升级说明](payment-environment.md) |
| `ONEPAY_DIRECT_ENABLE_LIVE` | 商户正式直连另需 `1`、HTTPS、正式店铺和签名密钥，默认关闭 |
| `ONEPAY_API_KEY` | 必填，默认项目密钥，`op_test_` 加 32 字节随机数的 64 位小写十六进制编码 |
| `ONEPAY_ADMIN_KEY` | 可选，`op_admin_` 加独立的 64 位随机十六进制串。省略则关闭管理接口 |
| `ONEPAY_PUBLIC_URL` | 对外服务的完整源地址，例如 `https://billing.example.com`。不带路径，只有本机允许 HTTP |
| `ONEPAY_HOST`、`PORT` | 本机默认 `127.0.0.1:8787`，镜像默认 `0.0.0.0:8787`，部署平台可指定端口 |
| `ONEPAY_DB` | 数据库文件路径，容器默认为 `/data/cloud.sqlite` |
| `ONEPAY_HOLD_SECONDS` | 预留有效秒数，1 至 3600，默认 300 |

将 [Dockerfile](../Dockerfile) 部署到自己的容器平台时，设置独立的测试密钥、准确的 HTTPS 源地址和持久卷。让容器中的 `node` 用户有权写入 `/data`。保持单实例，配置 `/healthz` 探活。使用 Railway 时，请按 [Railway 部署指引](../deploy/railway/README.md) 在独立空项目里配置域名和私有变量，再核对[环境配置](../deploy/railway/.railway/railway.ts)的变更计划。容器仅在以 root 初始化卷时修改挂载目录的所有者，随即切换到普通用户启动服务。

反向代理负责 TLS，限制管理路由的访问范围，屏蔽 `Authorization`、`/checkout/*`、请求体及响应中的私有字段。不要公开本地工作台或测试数据库。容器包含计费 API、开发者门户、模拟收银台及可选的 Creem 套餐与商户直连适配器，不含工作台、MCP 和本机配置。公网的注册与套餐设置参阅[门户部署指南](portal.md)。公网测试站仅供小规模联调，不提供生产托管承诺。

## 运行检查

```sh
npm ci
npm --prefix packages/mcp ci --ignore-scripts
npm run test:cloud-stack
npm run check
npm test
npm run build
```

在装有 Chrome 的测试机上，同时启动 `npm run cloud` 与 `npm run cloud:showcase` 后，另开终端执行 `npm --prefix tests-v4 ci --ignore-scripts` 和 `npm run test:browser`。仅对本机演示项目执行，会写入模拟订单。完整流程见 [GitHub Actions](../.github/workflows/verify.yml)。
