# 用一句话配置中英文报价

[项目首页](../README.md) · [接入现有项目](connect.md) · [CLI 指南](cli.md)

在 OnePay 的定价输入框中粘贴下面任一句话。选用英文时，把对 AI 助手的其他要求放在报价外。两条指令都配置同一个**模拟次数包**，不会登录支付宝或发起真实扣款。

> 给我的项目接入 OnePay，每人免费使用 3 次，之后支付宝 19.9 元或 Creem 4.99 美元购买 20 次，自动生成代码并验证收费流程。

> Give each user 3 free uses, then 20 credits for CNY 19.90 via Alipay or USD 4.99 via Creem.

| 每人终身免费 | 每次购买增加 | 支付宝模拟价 | Creem 模拟价 |
| ------------ | ------------ | ------------ | ------------ |
| 3 次         | 20 次        | ¥19.90       | $4.99        |

每人只领一次免费额度。购买时任选一个渠道即可获得 20 次。解析报价后仍需在接入工具中选择业务接口、生成副本并完成验证。

## 先预览，再生成

在[已安装 CLI](cli.md) 的项目目录运行只读预检。示例使用 POSIX 终端，请将 `/api/rewrite` 替换为 `onepay inspect --json` 找到的实际接口。

```sh
onepay inspect --json
quote='3 free uses, then 20 credits for ¥19.90 via Alipay or $4.99 via Creem.'
printf '%s' "$quote" | onepay init --route /api/rewrite --prompt - --check --json
```

检查 `ready`、`route` 和 `offer`。金额以分和美分记录，以上两种语言的报价都会得到相同结果。

```json
{ "free": 3, "pack": 20, "cny": 1990, "usd": 499 }
```

## English quick reference

Use one lifetime trial, one pack size and two prices. Keep your app instructions separate from the quote. Both channels are simulated.

- `No free uses, then 10 credits for CNY 9.90 or USD 1.99.`
- `Each user gets 1 free image, then 10 images for $1.99 via Creem or ¥9.90 via Alipay.`
- `3 free requests, then charge ¥19.90 via Alipay or $4.99 via Creem for 20 credits.`

Use whole numbers for free uses (0–100000) and pack size (1–100000). Write prices from 0.01 through 999999.99 with up to two decimal places. Use a decimal point and omit thousands separators. Leave out keys, URLs, discounts and renewals.

## 报价没通过怎么办

- **没有免费额度**时明确写「免费 0 次」或 `No free uses`。
- **价格不明确**时分别写明人民币与美元，支付宝对应 `CNY` 或 `¥`，Creem 对应 `USD` 或 `$`。两地共用一个次数包。
- **计划不支持**时检查是否混入了月付、优惠码、按次计价或多档价格。若需要在 Sites 工作台试用额外渠道或手动月订阅，请使用[云端中文报价](connect.md)。
- **提示包含凭据**时删除密钥、密码、令牌和网址。请勿把凭据粘贴给 AI 助手。报价最长 1000 字符。
