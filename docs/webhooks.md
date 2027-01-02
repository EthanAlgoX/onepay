# 接收 OnePay 模拟事件

[打开商户工作台](https://onepay.runs-at.dev/merchant) · [SDK 验签函数](../packages/sdk/webhook.js) · [命令行工具](cli.md) · [接入诊断](readiness.md)

适用于多商户公网测试站。项目默认关闭通知。开启后，OnePay 在保存订单和账单时将事件记入同一份项目账本。运行在商户环境的转发器主动领取事件，签名后通过 HTTP POST 发给应用，再把投递结果报告给 OnePay。**接收地址和签名密钥留在商户环境。所有事件都是测试数据，请勿以此发货或授予真实权益。**

## 两分钟验证通知

1. 进入[商户工作台](https://onepay.runs-at.dev/merchant)，选择测试项目。展开 **Webhook 事件通知**，点 **开启通知**。把只显示一次的转发令牌存入密码管理器。令牌和项目 API 密钥不可互用。
2. 安装 Node.js 22.13+ 和 npm。在终端运行下方命令，按提示粘贴转发令牌，输入不会回显。保持进程运行。自部署站点请使用面板中包含当前来源地址的命令。
3. 在工作台点 **发送测试事件**，等待几秒后点 **刷新通知**。终端应显示「验签通过」，页面应显示「已送达」。展开这一行可检查事件内容与 HTTP 状态。
4. 按 Ctrl+C 停止。演示接收端只领取 `webhook.test`。其他事件会留在队列中，供配置好的应用接收。

```sh
npx https://onepay.runs-at.dev/cli.tgz webhook --demo
```

![本机验证测试、下单、付款与退款事件。截图使用本机预览地址](images/merchant-webhooks.png)

## 将事件发给自己的应用

| 变量 | 谁使用 | 用途 |
| --- | --- | --- |
| `ONEPAY_WEBHOOK_SOURCE` | 转发器 | 生成令牌的站点源地址，默认 `https://onepay.runs-at.dev`。使用私有部署时务必改为自己的来源 |
| `ONEPAY_WEBHOOK_TOKEN` | 转发器 | 项目专用转发令牌，可领取本项目事件和报告投递结果。交互终端可留空，按提示输入 |
| `ONEPAY_WEBHOOK_URL` | 转发器 | 商户控制的 HTTPS 接收端，例如 `https://app.example.com/api/onepay-events`。仅环回地址允许 HTTP。不能含用户信息、查询参数或片段 |
| `ONEPAY_WEBHOOK_SECRET` | 转发器和接收端 | 双方共享的签名密钥，按下方命令在商户环境中生成一次 |
| `ONEPAY_PROJECT_ID` | 下方接收端示例 | 当前项目的 `prj_` 编号，指定允许接收的项目 |

在受控的终端生成密钥。把同一值配置到转发器和接收端的私密环境变量。不要把密钥、令牌或带有它们的配置提交到仓库。接收地址仅由部署者设置，不能交给不受信任的请求参数控制。

```sh
export ONEPAY_WEBHOOK_SECRET="whsec_$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
```

在应用中[安装本仓库的 Node.js SDK](../packages/sdk/README.md#使用本地包)，例如在 Next.js 的 `app/api/onepay-events/route.ts` 使用以下接收端。示例只写入本机 SQLite 收件表。部署到无持久磁盘的环境时，请换成应用自己的持久数据库，并在入口限制请求体大小。

```ts
import { DatabaseSync } from 'node:sqlite';
import { verifyWebhook } from '@onepay-dev/sdk/webhook';

export const runtime = 'nodejs';
const db = new DatabaseSync('onepay-events.sqlite');
db.exec('CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
const insert = db.prepare('INSERT OR IGNORE INTO inbox (id, payload) VALUES (?, ?)');

export async function POST(req: Request) {
  const payload = new Uint8Array(await req.arrayBuffer());
  const event = verifyWebhook({
    body: payload,
    timestamp: req.headers.get('x-onepay-timestamp'),
    signature: req.headers.get('x-onepay-signature'),
    secret: process.env.ONEPAY_WEBHOOK_SECRET ?? '',
    projectId: process.env.ONEPAY_PROJECT_ID ?? '',
  });
  if (!event) return new Response(null, { status: 400 });
  insert.run(event.id, JSON.stringify(event));
  return new Response(null, { status: 204 });
}
```

启动应用后，配置地址并在商户环境运行普通转发器。它会处理包括测试事件在内的待投递通知。下面以本机 3000 端口为例。持续投递需要保持进程运行。添加 `--once` 只尝试领取一条到期事件。

```sh
export ONEPAY_WEBHOOK_URL=http://127.0.0.1:3000/api/onepay-events
npx https://onepay.runs-at.dev/cli.tgz webhook
```

如果已克隆 OnePay，可在仓库根目录改用 `npm run webhook:relay`，演示命令为 `npm run webhook:relay -- --demo`。命令本身不读取应用的环境文件。

## 核对事件和签名

每条事件包含稳定的 `id`、`projectId`、`mode: "test"`、`type`、UTC 时间 `createdAt` 和 `data`。只发送下表中的业务字段，不含买家标识、收银台链接、转发令牌、订单幂等键或商户提供的原始文本。金额按分或美分计。

| 事件 | 含义 |
| --- | --- |
| `webhook.test` | 工作台发送的测试消息 |
| `order.created` / `order.paid` / `order.cancelled` / `order.refunded` | 创建订单、付款、取消或退款。包含订单编号、渠道、币种、原始金额、次数和状态 |
| `subscription.cancelled` | 取消月订阅续期意向，本期仍可使用。包含本期结束时间 |
| `statement.closed` | 手动或自动生成对账单。包含批次编号和双币汇总 |
| `settlement.requested` / `settlement.withdrawn` / `settlement.stale` | 申请、撤回或账单变动导致申请失效 |
| `settlement.approved` / `settlement.rejected` | 运营员通过或拒绝申请。通过时包含收据编号 |
| `fee.received` | 服务费已登记模拟收讫。与审批事件可关联同一张收据 |

**验签发生在转发器与应用之间。** 转发器以签名密钥原字符串作为 HMAC-SHA256 密钥，依次输入 `X-OnePay-Timestamp` 的十进制 Unix 秒、一个英文句号和请求体原始字节，生成 `X-OnePay-Signature` 的 `v1=` 加小写十六进制值。SDK 拒绝时间相差超过 300 秒、项目不符、签名错误或非模拟的事件。不要重新序列化后再验签。使用签名正文中的 `event.id` 去重，`X-OnePay-Event-Id` 只用于排查。这个签名不代表支付宝或 Creem 对交易的确认。

## 投递、重试与排障

- **待投递**　检查转发器是否运行，来源、令牌是否对应同一项目。默认空闲时约每 5 秒轮询一次。只有开启后的新事件会入队。渠道验收与隔离诊断不会产生通知。
- **投递中**　一次领取有效 30 秒，单次 HTTP 投递超时 8 秒。接收端返回 2xx 才算成功，不跟随重定向。只要确认结果丢失就可能再次投递，请在持久化后再返回成功。
- **投递失败**　网络失败或非 2xx 后，依次等待 5 秒、30 秒、2 分钟、15 分钟，最多尝试 5 次。普通转发按顺序处理，前一条等待重试时后续通知也会等待。最终失败后继续下一条。修复接收端后可点 **重新投递**。事件编号保持不变。
- **令牌遗失**　点 **轮换转发令牌**，替换运行中的令牌。旧令牌失效。停用期间不记新事件，重新开启后可继续处理旧队列。停用无法撤回已经发出的 HTTP 请求。
- **容量**　每个模拟项目最多保留 50 条通知，优先淘汰已送达记录。若全部为未送达状态，新通知将不入队，工作台会显示累计缺口。请用订单和对账单核对，不要把通知队列作为唯一账本。
