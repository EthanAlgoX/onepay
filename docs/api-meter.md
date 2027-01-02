# 开发者 API 模拟账单

在[用量统计](https://onepay.runs-at.dev/usage)选中一个项目，找到 **开发者 API 账单**。上方的任务用量反映买家完成的任务数，下方的 API 账单统计使用项目密钥产生的新订单与新预留。此功能适用于 Sites 公测服务和相同代码的 Sites 部署，从 v1.6 启用时开始统计，不补算历史数据。

[![示例项目每月上限为 2。新建一笔订单和一次预留后，新请求暂停](images/api-meter.png)](https://onepay.runs-at.dev/usage)

| 请求 | 新增计量单位 |
| --- | --- |
| `POST /v1/checkouts` 成功创建新订单 | 1 |
| `POST /v1/reservations` 成功创建新预留 | 1 |
| 相同幂等键重放订单，或同一客户重试已创建的任务 | 0 |
| 查询、确认、释放、退款、失败的请求 | 0 |
| 工作台演练、公开支付链接、Webhook | 0 |

每项目每个 UTC 自然月包含 100 个单位。超出部分按每单位 ¥0.01 试算。比如新建 43 笔订单和 60 次预留，一共 103 单位，估算费用 ¥0.03。订单后续退款、放弃付款或预留过期都不会重算之前已成功创建的 API 记录。这里只展示模拟费用，不扣款，也不纳入平台收入。

## 控制上限

默认不设上限。填入 `100` 可以让项目停在免费用量内。填 `0` 暂停新建，清空输入框并保存即可解除限制。上限从保存起生效并延续到下个月，已计入的用量保持不变。商户可以随时调高上限或导出当前账单和保留的往期月账单 CSV。项目保留最近 12 个有计量记录的账期。

超过上限会收到 HTTP 429 和 `api_quota_exceeded`。暂停新建，等 `resetsAt` 或联系商户调整上限。对原请求使用相同幂等键或任务号。已建订单、付款确认和已预留任务的提交与释放仍能继续。业务额度不足返回 HTTP 402，需要买家补充额度。

## 从服务端查询

只读查询可用 Node SDK 0.10.0 的 `client.apiMeter()`、Python SDK 0.10.0 的 `client.api_meter()`，或源码版 MCP 的 `onepay_api_meter`。项目密钥只用于服务端。该密钥不能修改上限。

```sh
curl -sS "$ONEPAY_CLOUD_URL/v1/meter" \
  -H "Authorization: Bearer $ONEPAY_CLOUD_KEY"
```

| 返回字段 | 说明 |
| --- | --- |
| `data.month`、`data.resetsAt` | 当前 UTC 月份和下次重置时间 |
| `data.limit`、`data.remaining` | 月上限与剩余量，未设限时均为 `null` |
| `data.current.checkouts`、`data.current.reservations` | 新建订单数和预留数 |
| `data.current.units`、`data.current.overage` | 使用总量和超出免费额度的量 |
| `data.unitPrice`、`data.current.estimate` | 单价和本月模拟费用，单位为人民币分 |
| `data.history` | 往期用量和费用，按月份倒序 |
