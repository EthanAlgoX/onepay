# @onepay-dev/sdk

Node.js 22.13+ 的 OnePay 测试计费客户端。使用 ESM、内置 `fetch` 和 TypeScript 类型声明，无运行时依赖。只在可信服务端使用。支付宝和 Creem 都使用模拟交易，不涉及真实扣款。

## 使用本地包

从 OnePay 仓库根目录打包，在应用目录安装生成的文件。以下命令不依赖 npm 公共仓库已经发布此包。

```sh
cd packages/sdk
npm pack
# 将下面的路径换成自己克隆的 OnePay 目录，在业务应用根目录执行
npm install /path/to/onepay/packages/sdk/onepay-dev-sdk-0.4.0.tgz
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

## 错误处理

服务端拒绝请求时抛出 `OnePayError`，可读 `status`、`code`、`message` 和可选的 `requestId`。连接失败和超时的 `status` 为 0，无法据此断言写操作未生效。客户端不会自动重试写请求。配置或参数不合法会产生 `TypeError`。

仅允许 HTTPS 或本机 HTTP，拒绝重定向。自定义 `fetch` 应遵守传入的超时信号和重定向策略。运行 `npm test` 可在本目录执行本地测试。
