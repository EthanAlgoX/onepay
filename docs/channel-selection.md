# 让 AI 帮你选支付渠道

> 用人民币，帮我自动选个渠道，告诉我选它的理由和价格。先不要下单。

给[测试账本 MCP 服务](../packages/mcp/README.md#测试账本服务)发这句话。助手可调用只读工具 `onepay_select_channel`，传入 `{"currency":"CNY","auto":true}`。假设你的测试项目按顺序启用了支付宝、微信和 Creem，人民币标价 19.90 元，工具会返回下面的建议。

```json
{
  "status": "selected",
  "channel": "alipay",
  "candidates": ["alipay", "wechat"],
  "currency": "CNY",
  "amount": 1990,
  "reason": "project_order"
}
```

助手可以回答「支付宝和微信都支持人民币。按项目顺序，建议使用支付宝，标价 19.90 元。尚未创建订单。」

每次调用只读取一次 `GET /v1/project`。无需开启 MCP 写入，工具不接受密钥、客户号、金额、订单号或渠道列表。接入代码的 Connect 服务与测试账本服务各自运行。

## 如何选择

| 用户的要求 | 工具参数 | 在上面这个项目中的结果 |
| --- | --- | --- |
| 用人民币，有哪些选项？ | `{"currency":"CNY"}` | `choose`，询问用户选支付宝还是微信 |
| 人民币，按项目顺序帮我选 | `{"currency":"CNY","auto":true}` | `selected`，支付宝 |
| 人民币，只用微信 | `{"currency":"CNY","preferred":"wechat"}` | `selected`，微信 |
| 用美元 | `{"currency":"USD"}` | `selected`，Creem |
| 美元，只用支付宝 | `{"currency":"USD","preferred":"alipay"}` | `unavailable`，币种与渠道冲突，停止 |

1. 先确认用户的币种。不要按语言、地区或 IP 推测。支持 `CNY` 和 `USD`，两种标价独立配置。
2. 在项目已启用的渠道中，人民币可选 `alipay`、`wechat`，美元可选 `creem`、`stripe`。项目暂停时立即停止。
3. 用户指明渠道时始终传 `preferred`。即使授权了 `auto: true`，也不会用其他渠道替代。
4. 没有指定渠道时，唯一匹配项会直接成为建议。多个匹配项默认让用户选择。仅在用户明确授权自动选择时，按项目返回的顺序取第一项。

## 同时启用两种美元渠道

打开[模拟收银台预览](https://onepay.runs-at.dev/demo)，点击 **双美元渠道**，或在[商户工作台](https://onepay.runs-at.dev/merchant)新建项目时点击 **加 Stripe**。也可以输入下面的指令。

> 每人终身免费 1 次，每包 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 和 Stripe 4.99 美元。

这个报价会启用四个模拟渠道。Stripe 与 Creem 共用美元价格。Stripe 只在显式选择后加入新项目，已有项目保持原样。无需 Stripe 账号、API 密钥或银行卡。付款、退款和订阅都只写入 OnePay 测试账本。

| 请求 | 结果 |
| --- | --- |
| `{"currency":"USD"}` | `choose`，返回 `["creem","stripe"]` |
| `{"currency":"USD","preferred":"stripe"}` | `selected`，模拟 Stripe，499 美分 |
| `{"currency":"CNY","preferred":"stripe"}` | `unavailable`，要求重新选择币种或渠道 |

选择后可继续调用项目的 `POST /v1/checkouts`，以 `stripe` 作为 `channel`。请让买家先确认，再创建订单。工作台内的「单独验收」仅执行隔离演练，诊断和预览不会创建项目订单。

## 在 Node.js 里预览

按 [SDK 本地安装步骤](../packages/sdk/README.md#使用本地包) 打包安装 0.10.0 或更新版本。以下代码在服务端运行，使用项目测试密钥。

```js
import { OnePay } from '@onepay-dev/sdk';
import { selectChannel } from '@onepay-dev/sdk/channels';

const client = new OnePay({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_API_KEY,
});
const project = await client.project();
const choice = selectChannel(project, { currency: 'CNY', preferred: 'wechat' });

if (choice.status === 'selected') {
  console.log(choice.channel, choice.currency, (choice.amount / 100).toFixed(2));
} else {
  console.log(choice.reason, choice.candidates);
}
```

`selectChannel` 是同步纯函数，仅使用传入的测试项目快照。无效参数、未知渠道、异常价格或非测试项目会抛出 `TypeError`。MCP 调用失败时检查 `isError`。收到错误后停止，重新确认配置。

## 读懂结果

| 状态 | 原因 `reason` | 下一步 |
| --- | --- | --- |
| `selected` | `preferred` 指定渠道可用，`only_match` 仅有一个匹配项，`project_order` 按项目顺序选择 | 向用户展示渠道和价格，等待确认 |
| `choose` | `choose_channel` 有多个匹配项 | 列出 `candidates`，按用户选择重新预览 |
| `unavailable` | `project_paused` 项目暂停，`no_channel` 没有同币种渠道 | 告知暂不可用 |
| `unavailable` | `currency_mismatch` 指定渠道与币种冲突，`preference_unavailable` 指定渠道未启用 | 说明原因，等用户重新指定 |

`channel` 仅在 `selected` 时有值。`amount` 为项目基础标价，单位为分或美分，不含支付链接优惠。`unavailable` 时金额为 `null`，即使 `candidates` 中列有同币种选项也不能继续。

**预览不检查客户是否可以购买，也不会下单或扣款。** 创建模拟订单前需核对最新配置、客户额度和订阅状态，获得用户对购买的单独确认。月订阅当期仍有效时不能重复购买。模拟结账由用户在浏览器中自行确认。此工具不支持商户直连或真实支付。
