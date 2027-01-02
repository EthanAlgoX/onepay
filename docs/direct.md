# 商户自己的 Creem 店铺

v2.0 增加[持久化通知队列和订单事件](payment-recovery.md)。升级会创建两个 SQLite 表和状态触发器，先备份再演练恢复。

自托管的 Node.js 服务支持为每个项目绑定一个商户自己的 Creem 商品。应用的后端创建收银台，买家在 Creem 托管页面确认，OnePay 用商户配置核对结果。**默认关闭。** 配置测试店铺后也需要应用主动调用直连接口，现有模拟收银台不会切换到正式支付。

| 订单 | 谁在购买 | 由谁处理权益 |
| --- | --- | --- |
| `/v1/checkouts` | 测试买家购买模拟次数包 | OnePay 测试账本 |
| `/v1/direct/checkouts` | 应用的买家在商户的 Creem 店铺购买 | 商户应用依据核验结果发放或撤销 |
| [Pro 套餐](portal.md) | 开发者向运营者升级套餐 | OnePay 开发者门户 |

直连订单使用独立密钥和订单表。它们不计入模拟余额、模拟结算单或 Pro 套餐。此接口不代收资金、不发起退款、不代扣佣金，也不自动向最终用户交付。当前仅支持一次性固定美元价格，不支持折扣、订阅或自定金额。私有 Sites 工作台和 MCP 不提供这组直连操作。

测试商户可以由运营者[开放自助申请](merchant-setup.md)，也可以采用下方的静态文件配置。两种方式不能同时绑定同一个项目。查看[佣金账单](fees.md)了解如何对已经核实的直连订单出账、下载明细和登记外部收款。

## 用自带示例快速联调

在干净的终端进入仓库根目录。已准备 `.data/sandbox.json` 的用户可跳过第一步。第一步会访问官方测试接口，第二步只在本机生成文件。使用独立数据库和端口 8796，不改默认的 8787 服务。

```sh
npm run sandbox:creem
npm run cloud:direct-test
node --experimental-strip-types --env-file=.data/direct-test/server.env cloud/start.mjs
```

生成的 `.data/direct-test/merchants.json` 和 `server.env` 仅供这个服务使用。把下文 SDK 示例保存到仓库根目录的私有测试脚本，用 `node --env-file=.data/direct-test/client.env <脚本名>` 启动，商户客户端只读取 `client.env`。生成命令不会覆盖已有目录或创建订单。避免给上述进程传入同名环境变量，Node 会优先使用外部变量。

本版已用 [Creem 官方测试模式](https://docs.creem.io/getting-started/test-mode) 和一次性 499 美分商品验证。相同幂等键只生成一笔订单，测试付款后两次服务端主动查单均为 `paid`，模拟订单和余额保持不变。回调、部分退款和拒付使用离线数据验证。未测试正式扣款。

## 先在测试店铺配置

1. 在自托管实例上创建启用 Creem 的项目，保存项目编号。示例使用预置的 `prj_default`，商品基础价为 499 美分。其他项目请使用其真实编号和报价。
2. 商户在自己的 Creem 测试店铺准备已启用的商品，商品基础价必须与该项目的 `offer.usd` 逐分相等。为店铺配置能读取商品、创建和读取收银台、读取交易的服务端凭据。只在信任该实例运营者可以管理店铺凭据时使用。
3. 运营者为每个项目生成独立直连密钥，格式为 `op_direct_` 加上 32 个安全随机字节的小写十六进制表示。将它通过密钥管理工具交给对应的商户后端。商户应用不需要持有 Creem API 或回调密钥。
4. 将下面的 JSON 数组放在源码仓库外、只有服务账号能读取的私有文件内。所有占位符都需要替换。**每个商户的直连密钥、Creem API 密钥、回调密钥都必须独立，不能与运营者 Pro 套餐、其他商户或彼此复用。**
5. 设置 `ONEPAY_MERCHANTS_FILE` 为该文件的绝对路径，启动或重启 `npm run cloud`。容器中使用只读挂载，并填写容器内路径。文件上限 1 MiB。服务启动时校验绑定，出错会停止启动。省略此变量只停用静态配置，已经审批的自助绑定依然生效。

```json
[
  {
    "projectId": "prj_default",
    "mode": "test",
    "key": "op_direct_<64位小写十六进制随机串>",
    "apiKey": "creem_test_<商户测试店铺密钥>",
    "productId": "prod_<商户商品编号>",
    "webhookSecret": "<该回调端点的签名密钥>"
  }
]
```

测试模式可省略 `webhookSecret`，此时手动调用 `sync` 核对支付。使用回调时，在 Creem 将 `checkout.completed`、`refund.created` 和 `dispute.created` 事件投递到 `https://你的实例域名/webhooks/direct/<projectId>`。转发层需保留原始正文与 `creem-signature` 请求头。参考 [Creem Webhook 文档](https://docs.creem.io/code/webhooks)。

## 用 SDK 验证

下面的代码只在商户应用后端执行。示例中的环境变量由应用自行读取。`ONEPAY_DIRECT_KEY` 放直连密钥，`ONEPAY_BASE_URL` 放实例源地址，不加 `/v1`。此例从仓库根目录导入 [Node.js SDK](../packages/sdk/README.md)。

```js
import { OnePayDirect } from './packages/sdk/index.js';

const direct = new OnePayDirect({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_DIRECT_KEY,
  timeoutMs: 25_000,
});

// 从已验证的会话和持久化的购物车获取这两个标识。重试时复用原值。
const customerId = 'buyer_42';
const order = await direct.createCheckout({ customerId, idempotencyKey: 'cart_2027_001' });
if (order.mode !== 'test' || order.currency !== 'USD' || order.amount !== 499) {
  throw new Error('请检查店铺环境和报价');
}
// 先在应用数据库中绑定 order.id、customerId 和购物车。
// 仅当订单处于 pending 且包含 checkoutUrl 时，将链接交给这位买家。
```

买家离开收银台后，从应用数据库查找属于当前用户的订单，在后端调用 `await direct.sync(order.id)`。检查返回的订单编号、客户编号、环境、金额和币种，再按下表处理。应用需为订单编号建立唯一约束，用事务保证重试只发放一次权益。浏览器回跳到 `/direct/return` 只提示用户返回原应用。本机回环地址不会发送给 Creem 作为回跳地址。

| 状态 | 建议操作 |
| --- | --- |
| `creating` | 创建结果还未确认。保留订单，使用原幂等键查询，不要重新付款 |
| `pending` | 等待买家在托管页面完成支付。项目暂停时不再返回收银台链接 |
| `paid` | 核对最新 `sync` 结果后按单履约，定期复查退款和拒付 |
| `cancelled` | 商品预检未提交或收银台已过期。核实后可发起一次新的购买 |
| `refunded` | 停止交付并核对商户后台。部分退款或拒付也会进入这个状态，不表示一定是全额退款 |

## HTTP 接口和重试

每个请求在服务端设置 `Authorization: Bearer <直连密钥>`，POST 使用 `application/json`。成功返回 `{ "data": ... }`，错误格式与[开发者 API](cloud.md)一致。禁止把凭据、用户邮箱或完整收银台链接写入日志、查询参数或客户端包。

| 请求 | 参数 | 行为 |
| --- | --- | --- |
| `POST /v1/direct/checkouts` | `{"customerId":"buyer_42"}`，另加 `Idempotency-Key` 请求头 | 按项目报价[创建收银台](https://docs.creem.io/api-reference/endpoint/create-checkout) |
| `GET /v1/direct/fees` | 无 | 只读查看当前绑定的[待出账交易汇总、可抵扣金额和账单](fees.md)，对应 `direct.fees()` |
| `GET /v1/direct/orders/<id>` | 无 | 返回本机已记录的状态，不向 Creem 查单 |
| `POST /v1/direct/orders/<id>/sync` | `{}` | 核对 [Creem 收银台](https://docs.creem.io/api-reference/endpoint/get-checkout)、订单和[交易](https://docs.creem.io/api-reference/endpoint/get-transaction) |

客户编号和幂等键最长 128 个字符，以英文字母或数字开头，其余可使用英文字母、数字、下划线、点、冒号和短横线。每次购买使用稳定且独立的键。同一项目和模式下，一个客户最多有一笔创建中或待付订单。

- 请求超时后，沿用原客户编号和幂等键再次请求。重放不会再次向 Creem 提交。`checkout_open` 表示当前客户已有未完成的订单，`idempotency_conflict` 表示键与购买内容冲突。
- `preflight_failed` 表示商品预检失败，尚未提交创建请求。`checkout_unconfirmed` 表示提交结果未知，服务会保留 `creating` 记录，即使重启也不会自动重发。若已签名的完成事件提供原 `request_id`，服务可以据此重新查单。长期没有回调且缺少收银台编号时，需要运营者在店铺人工核对，目前没有自动解锁流程。
- 回调只用于触发服务端查单。即使验签成功，未核实商品、引用、订单和交易状态前也不会确认付款。服务不主动轮询直连订单，商户应用仍应定期复查并处理异常。暂停项目不会撤销已经发出的 Creem 收银台链接。

## 查看商户订单

登录拥有该项目的自托管开发者账号，在 **商户直连** 查看商品、环境、最近 20 笔记录和累计服务费试算。仅计入该绑定当前已核验为 `paid` 的商品基础金额，按项目当前费率逐笔四舍五入。部分退款、全额退款和拒付均从试算排除。未扣除支付渠道费用，不能用作实际到账凭证。预置的 `prj_default` 没有门户所有者，使用 SDK 查单。

## 正式环境边界

测试和正式环境应使用不同实例、数据库、密钥及商品。同一个直连密钥不能在同一数据库中改绑项目、模式或商品。切换配置会让旧绑定的订单暂时不可见。保留历史配置，并在未结订单和可能退款的订单核对完之前保持原实例可用。修改静态文件中的直连密钥后需重启服务。自助接入项目在门户轮换后立即生效。

**v1.8 升级提示**　正式配置要求独立的支付环境和数据库。默认环境为 `test`，不会接受正式直连参数。先阅读[支付环境与旧账本兼容说明](payment-environment.md)。

**正式收银台可能产生真实扣款。** 只有运营者明确设置 `ONEPAY_DIRECT_ENABLE_LIVE=1`、非本机 HTTPS 的 `ONEPAY_PUBLIC_URL`、`mode: "live"`、匹配的商户正式凭据与回调密钥，服务才允许创建正式收银台。Pro 的 `ONEPAY_ENABLE_LIVE` 不会开启直连模式。本模块的自动化测试使用离线渠道响应和本机 HTTP，没有向正式店铺发起付款。

```sh
node --test cloud/direct.test.mjs
```
