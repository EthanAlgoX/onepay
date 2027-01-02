# 支付故障演练与回调恢复

[打开支付环境](https://onepay.runs-at.dev/merchant#environment) · [自托管直连说明](direct.md) · [Node.js SDK](../packages/sdk/README.md) · [接口定义](../cloud/openapi.json)

## 在浏览器里试一次

选中一个测试项目，展开「支付环境」，点击 **演练 Creem** 或 **演练支付宝**。若项目启用了微信支付或 Stripe，也可以分别演练。所有订单都在独立内存账本中，验证后丢弃。无需登录支付平台，项目余额、订单、Webhook 与对账单均保持不变。

[![七项模拟演练，从重复建单、验签到退款后的迟到付款](images/payment-lab.png)](https://onepay.runs-at.dev/merchant#environment)

以 20 次的次数包为例，测试买家从零余额开始。系统用临时 HMAC 密钥检查消息改动，用原项目报价检查金额、币种、渠道、订单和环境。随后模拟一次查询超时，将账本序列化后重新载入，核对原单仍有效。确认付款后余额为 20 次，重复通知仍为 20 次。退款后收到迟到的付款结果，余额仍为 0 次。

这项演练检查 OnePay 的处理规则。渠道侧的真实签名、商户资质、外网回调连通性和资金到账必须另行验收。公网版没有接入正式网关。

## 在自托管服务中处理异常

以下接口仅供单独配置了商户 Creem 直连的 Node.js 服务。新建的自助部署实例默认使用模拟账本，不提供直连商户凭据。请勿将渠道密钥放进浏览器、MCP 或本页命令。

```mermaid
flowchart LR
  A[已签名的 Creem 通知] --> B{校验原始请求与环境}
  B -->|无效| X[拒绝]
  B -->|有效| I[(持久化待核验记录)]
  I --> V[按原订单查询 checkout 与 transaction]
  V -->|超时或状态未确认| R[退避重试]
  R -->|等待后只查单| I
  R -->|达到上限| D[人工复核]
  V -->|匹配| T[(同一事务更新订单与事件)]
  T --> C[应用按游标读取事件并复查订单]
```

- **创建订单**。同一购买意图沿用同一个幂等键。渠道建单请求提交后如发生超时，保留原单。不得自动换键再次下单。回调恢复与后台重试只发起查询。
- **接收通知**。先校验原始请求体和环境。按项目、环境、商品、通知类型与事件 ID 去重。自动重试可以沿用事件 ID，手动重发可能产生新 ID，订单状态与事件表会再做一次去重。详见 [Creem Webhooks](https://docs.creem.io/code/webhooks)。
- **核验**。处理器只信任再次查询到的收银台、订单和交易。核对下单引用、商品、金额、币种、关联交易与环境。退款、部分退款或拒付会暂停原权益，统一记为 `refunded`，不据此推算实际退款额。签名合法本身不能确认付款。
- **重试**。后台每 15 秒扫描一次，每批最多 8 条。首次尝试后按 15、30、60、120、240、480、960 秒安排自动重查。相同通知重新送达也可触发提前核验。每轮最多 8 次，之后转 `failed`，只允许持有相应商户密钥的服务端主动重试。处理中断后可在 90 秒租约过期后重新领取。
- **事件**。每个商品独立编号，只有订单进入 `paid`、`cancelled` 或 `refunded` 时追加。更新与追加事件处于同一笔 SQLite 事务。事件不包含买家、付款链接或凭据。重复拉取会读到同一事件，应用需要自行持久化处理结果与游标。

## 从 SDK 读取

安装 [Node.js SDK 0.11.0](distribution.md)，将以下代码保存在自有服务端。示例只读取测试部署，配置不匹配时停止。首次上线先核对已有订单。历史订单升级时不批量补发旧事件。

```js
import { OnePayDirect } from '@onepay-dev/sdk';

const client = new OnePayDirect({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_DIRECT_KEY,
});
const page = await client.events(0);
if (page.mode !== 'test') throw Error('Expected test environment');
for (const event of page.items) {
  const current = await client.getOrder(event.orderId);
  if (current.mode !== page.mode || current.amount !== event.amount ||
      current.currency !== event.currency) throw Error('Receipt mismatch');
  console.log(event.sequence, event.status, current.status);
}
const recovery = await client.recovery();
console.log(recovery.counts);
```

| 接口 | 用法 |
| --- | --- |
| `GET /v1/direct/events?after=0` | `client.events(after)`，每页最多 50 条。处理完一页后保存 `cursor`，依照 `hasMore` 继续读取 |
| `GET /v1/direct/recovery` | `client.recovery()`，返回状态计数与最多 50 条未完成项，失败优先 |
| `POST /v1/direct/recovery/{id}/retry` | `client.retryRecovery(jobId)`，请求体为空对象。核对原因后重新查单，拒绝重复领取运行中或已完成的任务 |

应用应按项目、环境、商品和事件序号去重，并将业务状态与游标在同一事务中写入。处理延迟事件时，以最新订单状态为准。付款事件之后可能已有退款。未确认、已退款或存在冲突时请暂停发放权益。

## 排障与升级

| 结果 | 下一步 |
| --- | --- |
| `not_ready` | 等待订单引用或渠道状态同步，确认商品与项目匹配 |
| `verification_failed` | 先确认凭据、订单、金额及渠道服务状态，再用原任务重查 |
| `receipt_conflict` 或 `offer_changed` | 暂停交付，人工核对原商品、价格与渠道交易，不得绕过校验 |
| `not_retryable` | 重新读取队列，确认任务是否已完成、正在运行或属于其他店铺 |

升级前停止写入并备份 SQLite 与配置，在副本上先验证迁移。启动时新增 `payment_inbox`、`payment_events` 及状态变更触发器，不回填旧订单。持久化队列依赖同一个 SQLite 数据库，适合单机部署。请监控磁盘、积压和失败任务，定期演练恢复。多地域高可用、实际渠道审批、支付合规和高并发容量评估需在正式收款前另行完成。

本地运行 `node --experimental-strip-types --test cloud/direct.test.mjs` 可用离线渠道响应测试签名、早到的退款、并发重复回调、任务超时、重启恢复、密钥轮换和事务回滚。
