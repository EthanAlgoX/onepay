# 核对支付环境

公网测试站保持 `test`，套餐与收银台均为模拟。打开[商户工作台](https://onepay.runs-at.dev/merchant#environment)，选中项目，点 **支付环境**。核对项目状态、测试密钥前缀、入驻、Webhook、自动出账和模拟预付。审核通过与测试店铺绑定不会开启真实交易。

[![支付环境核对面板](images/environment.png)](https://onepay.runs-at.dev/merchant#environment)

在「支付环境」选择 **演练支付宝** 或 **演练 Creem**，可以用独立账本运行[七项支付故障检查](payment-recovery.md)，无需登录渠道。

## 应用怎样确认环境

先在不带任何密钥的情况下请求健康检查。下面的命令只读取公网测试站状态。

```sh
curl -i --fail-with-body -H 'X-OnePay-Environment: test' https://onepay.runs-at.dev/healthz
```

预期 HTTP 200，响应头含 `X-OnePay-Environment: test`，JSON 中 `mode` 为 `test`、`planMode` 为 `mock`、`storage` 为 `d1`。应用可以在每次请求中带上同一请求头。该请求头只声明预期环境，不切换环境，也不代替身份认证。旧客户端可以省略。

| 结果 | 应用应该怎样处理 |
| --- | --- |
| 409 · `environment_mismatch` | 请求声明的环境与接口不符。停止请求，核对域名和部署配置，不要自动去掉环境声明重试。 |
| 503 · `environment_locked` | Sites 发现冲突的环境开关或网关配置。检查部署绑定，移除错误配置。不要上传正式密钥。 |
| 200 但环境标记缺失或不符 | 如果应用要求严格匹配，停止后续操作，先确认运行版本和目标地址。 |

Sites 的公测版和私有版都不提供正式网关。生成的请求入口先检查支付环境、套餐模式、正式支付开关和常见网关密钥绑定。通过后才进入账号、订单与项目 API。商户可选择核验 Creem 测试商品，核验只读取测试服务，不会创建支付订单。单独运行的支付宝沙箱示例与此服务隔离。

## 自托管 Node.js 升级

**先停止服务，备份 SQLite 数据与配置，并在隔离副本上确认升级结果。** 不要用正式交易数据演练。以下规则适用于本仓库 v1.8 的 Node.js 服务。Sites 使用独立的 D1 存储，不需要手动执行 SQLite 操作。

- 默认 `ONEPAY_PAYMENT_ENV=test`。保留模拟套餐，关闭正式支付开关。使用已有测试配置即可，不要混用正式凭据。邀请码公测实例只允许测试环境。
- 新库在 `meta` 表的 `payment_environment` 记录中固定支付环境。已有环境标记不同会拒绝启动，默认项目密钥保持原值。旧测试库必须具备 OnePay 的项目表与签名记录，且历史记录中不能出现正式直连、套餐或服务费账单。
- 未标记的历史正式库、混合账本和未知数据库不会自动转成正式库。若发现环境冲突，请保留原文件与备份，继续使用与其匹配的原版本，在迁移方案得到验证前不要覆盖、删表或手改标记。
- 既有自托管正式适配器要求独立的 `live` 配置、独立且明确指定的数据库、HTTPS、对应的渠道授权和凭据。测试商户自助绑定、测试服务费收银台和公测代理均不能与正式配置并用。本版没有为公网服务部署这些适配器。
- 自托管的 `/healthz` 显示部署环境。直连接口与套餐按对应的支付模式运行。普通 `/v1/checkouts`、模拟次数包与模拟收银台始终标记为 `test`，不可用来确认真实收款。

## Upgrade notes

The public Site only simulates payments. The optional `X-OnePay-Environment: test` request header checks the expected environment. A mismatch returns HTTP 409. A Sites deployment with conflicting provider bindings returns HTTP 503.

Self-hosted Node.js services default to `ONEPAY_PAYMENT_ENV=test`. Stop the service, back up its SQLite database and configuration, and test the upgrade on a separate copy. Version 1.8 pins the database environment. It accepts recognized legacy test databases. It refuses to relabel historical databases as production or open a database under a different environment. Keep the previous version and backup if the service refuses to start. Never edit the marker to bypass a conflict. Production deployments require a separate database and matching provider configuration. Ordinary credit-pack endpoints remain simulated.
