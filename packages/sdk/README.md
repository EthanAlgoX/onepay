# @onepay-dev/sdk

OnePay 的 Node.js 服务端 SDK。要求 Node.js 22.13+，使用 ESM 和内置 `fetch`，包含 TypeScript 类型声明，无运行时依赖。两个客户端只在可信服务端使用，密钥和订单分开管理。

| 客户端 | 用途 | 凭据 |
| --- | --- | --- |
| `OnePay` | 模拟支付宝与 Creem、预留和扣次、按币种查对账单。Sites 版还支持微信支付、模拟 Stripe、月订阅和用量 | `op_test_` 项目测试密钥 |
| [`OnePayDirect`](#商户直连-creem) | 自托管商户通过自己的 Creem 店铺建单、查单、同步、查询服务费与消费事件、复核回调 | `op_direct_` 商户密钥 |

`OnePay` 的模拟交易不会扣款。商户直连默认关闭，开启后取决于运营者绑定的店铺环境。**正式环境的结账链接可产生真实扣款。**

## 公测站 Webhook 验签

从本仓库打包的 SDK 可通过 `import { verifyWebhook } from '@onepay-dev/sdk/webhook'` 加载验签函数。传入原始请求字节、签名头、时间戳、商户自管签名密钥和期望项目编号。失败返回 `null`，成功返回 `mode: 'test'` 事件。请按事件编号持久化去重。[查看可运行的接收端和转发器说明](../../docs/webhooks.md)

## 使用本地包

从 OnePay 仓库根目录打包，在应用目录安装生成的文件。以下命令不依赖 npm 公共仓库已经发布此包。

```sh
cd packages/sdk
npm pack
# 将下面的路径换成自己克隆的 OnePay 目录，在业务应用根目录执行
npm install /path/to/onepay/packages/sdk/onepay-dev-sdk-0.11.0.tgz
```

在 OnePay 源码中也可直接导入 `./packages/sdk/index.js`。在服务端配置 `ONEPAY_BASE_URL` 和 `ONEPAY_API_KEY`，前者为服务源地址，不带 `/v1`，后者为项目测试密钥。请勿把管理密钥、项目密钥或完整收银台链接写入日志。

```js
import { OnePay, OnePayError } from '@onepay-dev/sdk';

const client = new OnePay({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_API_KEY,
  timeoutMs: 10_000,
});

const customerId = 'user_42'; // 实际应用中从已验证的会话获得
const project = await client.project();
const balance = await client.balance(customerId);
console.log(project.mode, balance.available);
```

## 只读选择支付渠道

从 0.10.0 开始，Sites 项目可以额外启用 `stripe`，与 `creem` 共用美元报价。两者都启用时，传 `{currency:'USD'}` 会返回 `choose`。买家指定 Stripe 后再传 `{currency:'USD',preferred:'stripe'}`。这是 OnePay 模拟渠道，不连接 Stripe，也无需填写银行卡信息。

从 0.9.0 开始，`@onepay-dev/sdk/channels` 提供与 [MCP 工具](../mcp/README.md#工具) 相同的选择规则。把上方 `client.project()` 返回的测试项目传入纯函数即可预览。

```js
import { selectChannel } from '@onepay-dev/sdk/channels';

// 用户指定人民币，未授权自动选择。支付宝和微信都可用时返回 choose。
const preview = selectChannel(project, { currency: 'CNY' });
console.log(preview.status, preview.channel, preview.candidates, preview.reason);
```

用户明确要求自动选择时传 `auto: true`，按同币种渠道的项目顺序选择。用户指定微信时传 `preferred: 'wechat'`，微信未启用则返回 `unavailable`。预览不会换币种、访问网络或创建订单。[查看返回值和完整示例](../../docs/channel-selection.md)

## Sites 月订阅和用量

以下方法适用于[公网测试站](../../deploy/sites/public-beta.md)及部署了同版接口的 Sites 实例。自托管 Node.js 门户仍提供支付宝和 Creem 的一次性次数包。请先读取 `client.project()`，按 `project.channels` 展示模拟支付选项。微信支付对应 `wechat`，与支付宝共用人民币报价，创建模拟订单的方式相同。

```js
const report = await client.usage();
console.log(report.totals[7].committed, report.totals[30].customers);

if (project.billing === 'monthly') {
  const sub = await client.subscription(customerId);
  console.log(sub.status, sub.remaining, sub.periodEnd);
  // 仅在用户明确确认期末取消后，用当前订阅的订单编号提交
  // await client.cancelSubscription(customerId, sub.orderId);
}
```

| SDK | HTTP | 结果 |
| --- | --- | --- |
| `apiMeter()` | `GET /v1/meter` | 只读查询项目的开发者 API 额度和模拟费用。当前月的用量为 `current.units`，预计费用为 `current.estimate`（人民币分）。未设置上限时 `remaining` 为 `null` |
| `usage()` | `GET /v1/usage` | 最近 30 个 UTC 日期的每日计数和 7 天、30 天汇总，含今天 |
| `subscription(customerId)` | `GET /v1/customers/{customerId}/subscription` | `none`、`active`、`cancelled` 或 `expired`，以及期初、期末、订单和余量 |
| `cancelSubscription(customerId, orderId)` | `POST /v1/customers/{customerId}/subscription/cancel`，请求体为 `{ "orderId": "…" }` | 取消后本期余量仍有效。请校验用户身份并确认订单属于当前订阅 |

月订阅从模拟付款起算一个 UTC 日历月。到期需手动续订，不自动扣款。报告按预留创建日期汇总，仅确认扣次的任务计入已完成，退款不会删除历史用量。

## 连接私有 ChatGPT Site

把项目测试密钥和对应站点的访问令牌分别注入可信服务端。SDK 不会自动读取环境变量，可在上方构造函数中增加 `sitesToken`。

```js
const client = new OnePay({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_API_KEY,
  sitesToken: process.env.ONEPAY_SITES_TOKEN,
});
```

- 仅对自己信任的 `https://<slug>.<unique>.chatgpt.site` 使用站点令牌。核对完整域名，不要允许用户输入目标地址。禁止端口（包括显式 `:443`）、路径和重定向。
- 传入令牌原文，不加 `Bearer ` 前缀。SDK 通过 `OAI-Sites-Authorization` 发送站点令牌，平台验证并移除该请求头。OnePay 仍通过 `Authorization` 接收项目密钥。站点访问权限不提供买家身份，应用仍需自行验证会话。
- 其他部署省略 `sitesToken` 即可。空字符串会触发配置错误。请勿将令牌放进浏览器、日志、查询参数或收银台链接。买家打开私有站点的收银台时需要自己的访问权限。

## 预留、扣次和取消

一个业务任务对应一个稳定的 `taskId`。在应用自己的任务表里保证同一时刻只有一个执行者。重复预留可能返回同一个 `reserved` 记录，不能据此判定本次调用拥有独占执行权。

```js
const taskId = 'rewrite_42_1';
let hold;
try {
  hold = await client.reserve({ customerId, taskId });
} catch (error) {
  if (!(error instanceof OnePayError && error.status === 402 &&
        error.code === 'insufficient_credits')) throw error;
  // 仅在用户选定渠道并主动发起购买后执行下一节的建单步骤。
}

if (hold?.status === 'reserved') {
  // 这条示例任务在本地执行，无外部副作用。
  const result = '  example  '.trim();
  if (result) await client.commit(hold.id);
  else await client.release(hold.id);
}
```

业务执行成功后确认扣次，确定失败时释放。留意 `expiresAt`，不要在预留已过期时交付。若确认请求超时，用 `client.getReservation(hold.id)` 查状态，在仍为 `reserved` 时可重试同一操作。已 `committed` 时取回应用保存的业务结果，避免重复执行。已 `released` 或 `expired` 时，下一次独立尝试需要新任务号。

## Express 和 Fetch 路由接入

从 `@onepay-dev/sdk/middleware` 导入 `billExpress` 或 `billFetch`。两者都使用上面的模拟项目 `client`，只处理 POST，不调用支付网关。请在可信的 Node.js 服务端使用。

让应用先验证登录和任务归属。以下片段中的 `sessions.verify`、`jobs.ownedBy` 和 `rewrite` 由应用提供。示例用 URL 末尾的编号查找已保存的任务，服务端校验该任务属于当前用户，并以库中不可变的内容执行。同一次重试使用同一个任务号。不要把请求头、查询参数或表单里的用户编号当作已验证的身份。

```js
import { billExpress, billFetch } from '@onepay-dev/sdk/middleware';

async function identify(request) {
  const user = await sessions.verify(request);
  if (!user) return null;
  const path = new URL(request.url, 'http://localhost').pathname;
  const id = path.match(/^\/api\/rewrite\/([a-zA-Z0-9_-]{1,80})$/)?.[1];
  if (!id) return null;
  const job = await jobs.ownedBy(user.id, id);
  return job ? { customerId: user.id, taskId: job.id } : null;
}

async function run(_request, { customerId, taskId }) {
  const job = await jobs.ownedBy(customerId, taskId);
  if (!job) return new Response(null, { status: 404 });
  return Response.json({ result: await rewrite(job.text) });
}

// Express
app.post('/api/rewrite/:id', billExpress({ client, identify }, run));

// 支持 Web Request / Response 的 Node.js 路由，例如 Next.js App Router
export const POST = billFetch({ client, identify }, run);

// Hono on Node.js
// hono.post('/api/rewrite/:id', (c) => POST(c.req.raw));
```

按框架选其中一条注册语句，`sessions.verify` 需适配对应框架的请求对象。两个包装器都要求业务回调返回 Web `Response`。只支持 1 MiB 以内的 UTF-8 JSON、纯文本或 204 / 205 空响应。内容会缓冲到确认扣次之后再发送，丢弃上游自定义响应头。Express 回调请勿直接调用 `res.send`、`res.end` 或写入流。仅当业务真正成功时才返回 2xx，避免把异步排队当成已完成。

| 情况 | HTTP 结果及处理 |
| --- | --- |
| `identify` 返回 `null` | 401，未预留、未执行业务 |
| 额度不足 | 402，错误码 `insufficient_credits`。买家主动购买并核实后，可用相同任务号重试 |
| 执行成功 | 确认扣次后才返回业务结果 |
| 业务返回错误、抛异常或结果格式不支持 | 尝试释放预留。已释放或已过期的任务不可重放，新尝试请使用新任务号 |
| 同任务已被处理、处于执行中或已关闭 | 409。向业务任务表查询结果，包装器不会缓存或重发结果 |
| 预留或结算状态不明确 | 503。遇到 `commit_unknown` 或 `release_unknown`，请先核对预留状态，避免盲目重执行业务 |

**多进程和多实例**。默认防重只在同一份模块实例中生效，同一预留编号在到期前至多进入一次业务回调。进程重启、多个 Worker、多个服务器都需要应用提供共享的原子抢占逻辑。可以在上面的选项里增加 `claim` 回调，利用持久化任务表记录执行权。

```js
const options = {
  client,
  identify,
  async claim({ customerId, taskId, reservationId, expiresAt }) {
    // 由业务数据库对项目、用户和任务编号设置联合唯一约束。
    // 仅本次成功插入记录时返回 true，重复记录返回 false。
    return jobs.tryClaim({ customerId, taskId, reservationId, expiresAt });
  },
};
```

`claim` 在预留成功后执行，返回 `false` 或抛出异常时，当前请求不会执行业务或释放可能属于其他执行者的预留。请将业务结果与预留编号持久化，业务端也要实现幂等，并在故障后用 `client.getReservation(reservationId)` 核对状态。外部副作用和扣次分属不同系统，无法保证跨系统恰好一次。

## 创建模拟订单

```js
const order = await client.createCheckout({
  customerId,
  channel: 'creem', // 或 alipay
  idempotencyKey: 'purchase_42_1',
});

// 将 order.checkoutUrl 只交给该买家，在收银台确认后由服务端查单。
const current = await client.getOrder(order.id);
if (current.status === 'paid') {
  const balance = await client.balance(customerId);
  console.log(balance.available);
}
```

报价和次数由项目配置决定。对同一笔购买重试时复用 `idempotencyKey`，对不同购买使用新键。在首次预留收到 `402` 后，可在订单付款确认后重试原任务的预留。用户号、任务号和幂等键均以英文字母或数字开头，允许字母、数字及 `_.:-`，最长 128 字符。

- `client.listOrders({ customerId, limit: 20, cursor })` 返回 `items` 和 `nextCursor`。参数均可省略，分页大小 1 至 100。下一页沿用筛选条件，传回上一页的 `nextCursor`，为 `null` 时停止。
- `client.refund(order.id)` 模拟整单退款，撤销该笔订单的未用额度。有活动预留时请先处理预留。金额、试算服务费和净额按分或美分表示。

读取模拟订单时，`order.feeBps` 表示下单时的服务费率，100 对应 1%。`project.feeBps` 是新订单适用的费率。老版本服务可能不返回订单费率，请直接读取 `order.fee` 核对金额。请勿用项目的当前费率重算旧订单。

## 读取模拟对账单

使用 OnePay v0.6 或更新服务时，`client.settlements()` 可读取本项目尚未归入批次的模拟交易和最近 20 个已生成批次，无需参数。查询不会新建对账单、收取服务费或划转资金。

```js
const { pending, batches } = await client.settlements();
console.log(pending.CNY.net, pending.USD.net); // 单位分别为分、美分
for (const batch of batches) {
  console.log(batch.id, batch.createdAt, batch.totals.CNY.fee, batch.totals.USD.fee);
}
```

每种币种分别统计成交笔数 `sales`、退款笔数 `refunds`、成交额 `gross` 和退款额 `reversed`。净额 `net = gross - reversed - fee`。已出账后发生退款时，原批次保持不变，后续批次的服务费 `fee` 与净额可以为负数。

## 商户直连 Creem

适用于已由运营者接入[商户直连](https://github.com/EthanAlgoX/onepay/blob/main/docs/direct.md)的自托管服务。将独立商户密钥保存在应用的服务端密钥管理器里。下例用 `ONEPAY_DIRECT_KEY` 作为应用自己的环境变量名。SDK 不会读取 Creem 店铺凭据，直连客户端不接受项目测试密钥或 `sitesToken`。MCP 不开放直连工具。

下面是**测试店铺**的例子。先确认运营者为该密钥绑定了测试店铺，示例商品金额为 499 美分。每次购买的幂等键由应用生成并保存，只有在买家主动发起购买后才创建订单。

```js
import { OnePayDirect } from '@onepay-dev/sdk';

const merchant = new OnePayDirect({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_DIRECT_KEY,
  timeoutMs: 25_000,
});

const order = await merchant.createCheckout({
  customerId: 'user_42', // 由已验证的买家会话确定
  idempotencyKey: 'purchase_42_2',
});
if (order.mode !== 'test' || order.currency !== 'USD' || order.amount !== 499) {
  throw new Error('请核对环境和报价，不要交付收银台链接。');
}
// 将 order.id 与买家、报价、预期环境绑定并持久化。
// 只有 pending 且有 checkoutUrl 时才将该链接交给本人。
```

`merchant.getOrder(id)` 读取最近保存的状态。买家返回时，由应用根据已授权的购买记录获取 `id`，调用 `merchant.sync(id)` 让服务端向 Creem 核实最新状态。

```js
const receipt = await merchant.sync(order.id);
if (
  receipt.status === 'paid' &&
  receipt.mode === 'test' &&
  receipt.customerId === order.customerId &&
  receipt.currency === 'USD' &&
  receipt.amount === 499
) {
  // 仅在测试业务库中验证交付流程，按 receipt.id 去重。
}
```

- 请求超时后用同一购买的幂等键重试。若状态仍为 `creating`，请核对原单，勿更换幂等键重复下单。
- `pending` 代表仍待支付，`cancelled` 代表已取消，`refunded` 代表原权益应按业务规则撤回。直连订单不会修改模拟次数，也不计入模拟对账单。
- 商户应用负责校验订单归属、按单去重和交付。仅凭回跳链接或买家提交的状态不能确认支付。正式业务仅处理与预期金额、买家及正式环境一致的已核实订单。

### 查询商户直连服务费

在 v0.7 自托管服务上，`merchant.fees()` 只读当前密钥所绑定项目、环境和商品的[服务费账单](https://github.com/EthanAlgoX/onepay/blob/main/docs/fees.md)。调用不会出账、发起付款或触发 Creem 查单。

```js
const { pending, credit, invoices } = await merchant.fees();
const outstanding = invoices
  .filter((invoice) => invoice.status === 'open')
  .reduce((sum, invoice) => sum + invoice.amount, 0);
console.log({ estimatedFee: pending.fee, credit, outstanding }); // 美分
```

`pending.fee` 为本批预估佣金，允许为负。`credit` 是下次出账可抵扣的余额。返回全部未收账单和最近 20 张已收或已抵扣账单，`amount` 保留出账时的应收额。测试环境中的 `paid` 仅代表模拟缴费，正式环境表示运营员已登记外部收款。佣金账单不能用于判定买家是否已付款。

### 顺序消费直连订单事件

SDK 0.11.0 配合 OnePay v2.0 自托管服务使用。下面的 `merchant` 沿用上面的直连客户端。示例只读取状态，不会创建结账链接。

```js
// 示例从头读取。实际消费者应从自己的数据库恢复已提交的游标。
let after = 0;
for (;;) {
  const page = await merchant.events(after);
  if (page.mode !== 'test') throw Error('只允许读取测试事件');
  for (const event of page.items) {
    // 在本地事务内处理一项并持久化 event.sequence，再处理下一项。
    // 同一订单可能先 paid 再 refunded，不能仅按 orderId 去重。
    console.log(event.sequence, event.status);
  }
  after = page.cursor;
  if (!page.hasMore) break;
}
```

每页至多 50 条，按 `sequence` 递增，空页返回原游标。游标是非负安全整数。每个项目、环境和商品组合应独立保存游标。事件包含直连订单编号、状态、原订单金额（整数美分）、币种和记录时间。先按本地授权记录核对归属及最新订单状态，再按业务规则处理 `paid`、`refunded` 或 `cancelled`。退款事件的金额是原订单金额，不能当作实际退款金额。

### 诊断并复核回调

```js
const report = await merchant.recovery();
if (report.mode !== 'test') throw Error('只允许处理测试回调');
console.log(report.counts);
const failed = report.items.find((job) => job.state === 'failed');
// 确认根因已处理且允许重查后，再显式执行一次。
// if (failed) await merchant.retryRecovery(failed.id);
```

`recovery()` 只读本机队列，返回各状态总数及最多 50 个未完成任务。优先展示失败项。等待任务的 `nextAttemptAt` 是下一次自动复核的 UTC 时间。任务仅提供 OnePay 编号、事件类型、状态、次数、原因码和时间，不返回支付平台回调原文。

`retryRecovery(jobId)` 请求服务端重新向渠道核验原记录，不会建单、付款或退款。调用成功后返回当前队列快照。遇到超时先重新读取队列和事件，避免盲目重试。HTTP 409 的 `not_retryable` 表示当前商户没有可重查的该项任务。SDK 只返回列出的业务字段，拒绝不合法的游标、时间、状态与金额。

## 错误处理

服务端拒绝请求时抛出 `OnePayError`，可读 `status`、`code`、`message` 和可选的 `requestId`。连接失败和超时的 `status` 为 0，无法据此断言写操作未生效。客户端不会自动重试写请求。配置或参数不合法会产生 `TypeError`。

仅允许 HTTPS 或本机 HTTP，拒绝重定向。自定义 `fetch` 应遵守传入的超时信号和重定向策略。运行 `npm test` 可在本目录执行本地测试。
