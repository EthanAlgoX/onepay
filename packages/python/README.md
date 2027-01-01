# OnePay Python SDK

为 Python 后端接入 OnePay 模拟计费。支持 Python 3.9 及以上版本，使用标准库发起同步 HTTP 请求，随包提供类型声明。使用项目测试密钥，不能发起真实扣款或操作商户直连订单。

## 安装

在 [OnePay 源码仓库](https://github.com/EthanAlgoX/onepay)根目录运行下方命令。安装包名是 `onepay-dev`，导入名是 `onepay`。直接从本地目录安装，无需等待 PyPI 发布。

```sh
python3 -m pip install ./packages/python
```

打开[公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/)创建项目，或使用自托管 Node.js 模拟项目。在自己的应用服务端配置环境变量，示例代码只从环境读取配置。

| 环境变量 | 示例或用途 |
| --- | --- |
| `ONEPAY_CLOUD_URL` | `https://onepay-beta.firmsaffron7.chatgpt.site` 或 `http://127.0.0.1:8787`，不带 `/v1` |
| `ONEPAY_CLOUD_KEY` | 创建项目时显示的 `op_test_` 项目测试密钥 |
| `ONEPAY_SITES_TOKEN` | 仅私有 ChatGPT Site 使用。公网测试站和普通自托管部署请留空并省略该参数 |

## 查询项目和余额

```python
import os
from onepay import OnePay, OnePayError

client = OnePay(
    base_url=os.environ["ONEPAY_CLOUD_URL"],
    api_key=os.environ["ONEPAY_CLOUD_KEY"],
    sites_token=os.getenv("ONEPAY_SITES_TOKEN") or None,
    timeout=10,
)
project = client.project()
print(project["mode"], project["channels"], project.get("billing", "pack"))
customer_id = "demo-user-42"  # 实际应用从已验证的服务端会话取得
print(client.balance(customer_id)["available"])
```

方法名和参数使用 Python 的蛇形命名。返回值是已解开 `data` 的字典，字段保留 API 的原名，例如 `customerId` 和 `checkoutUrl`。可从 `onepay.types` 导入 `Project`、`Order`、`Reservation` 等类型。金额采用人民币分或美分。

## 完成一次任务

下面的函数演示如何把付费墙放在业务操作之前。先在应用任务表中绑定登录用户、任务号和请求内容，确保同一任务只有一个执行者。订单的幂等键应由服务端为本次购买创建并保存，下单超时后重试时继续使用。相同任务号不能用于不同的业务请求。

```python
def run_task(customer_id, task_id, channel, purchase_key, deliver, save_result):
    try:
        hold = client.reserve(customer_id=customer_id, task_id=task_id)
    except OnePayError as exc:
        if (exc.status, exc.code) != (402, "insufficient_credits"):
            raise
        # 先让买家选择项目已启用的模拟渠道。有效月订阅不能重复购买。
        if channel not in project["channels"]:
            return 402, {"channels": project["channels"]}
        if project.get("billing") == "monthly":
            sub = client.subscription(customer_id)
            if sub["status"] in ("active", "cancelled"):
                return 402, {"renewAfter": sub["periodEnd"]}
        order = client.create_checkout(
            customer_id=customer_id, channel=channel, idempotency_key=purchase_key
        )
        return 402, {"orderId": order["id"], "checkoutUrl": order["checkoutUrl"]}

    if hold["status"] != "reserved":
        # 已确认的任务从自己的任务表取回结果。已关闭的预留需要新任务号。
        return 409, {"status": hold["status"]}
    try:
        result = deliver()
    except Exception:
        # 外部调用结果未知时先查业务记录，仅在确定业务失败后释放。
        client.release(hold["id"])
        raise

    save_result(customer_id, task_id, hold["id"], result)
    settled = client.commit(hold["id"])
    if settled["status"] != "committed":
        return 409, {"status": settled["status"]}
    return 200, result
```

- 买家模拟付款后，用 `client.get_order(order_id)` 从后端核对 `customerId`、`channel` 和 `status == "paid"`。再用同一任务号重试原请求。不要信任浏览器传回的支付状态。
- `deliver` 和 `save_result` 由业务应用提供。响应丢失或提交结果不明时，通过 `client.get_reservation(hold_id)` 核对状态。确认已扣次后，返回已保存的结果。不要重复执行任务或直接释放预留。
- `checkoutUrl` 的持有人能够操作该模拟订单，只展示给对应用户。不要使用真实客户数据，或根据模拟订单交付真实商品。

## 查询订单、订阅和用量

| 方法 | 用途 |
| --- | --- |
| `client.list_orders(customer_id=customer_id, limit=20, cursor=None)` | 可选客户过滤，页大小 1–100，下一页传回 `nextCursor` |
| `client.refund(order_id)` | 模拟整单退款，收回未用额度。先处理进行中的任务预留 |
| `client.settlements()` | 查询人民币和美元待对账汇总、近期对账批次 |
| `client.subscription(customer_id)` | Sites 月订阅项目的当前状态、有效期和余量 |
| `client.cancel_subscription(customer_id, order_id)` | 经用户确认后取消当前订阅，本期权益保留至到期 |
| `client.usage()` | Sites 项目近 30 个 UTC 日期的每日计数和近 7 天、30 天汇总 |

```python
report = client.usage()  # 仅部署了用量接口的 Sites 服务
print(report["totals"]["7"]["committed"], report["totals"]["30"]["customers"])
```

自托管 Node.js 模拟项目支持 `alipay` 和 `creem` 次数包。新版 Sites 项目可选 `wechat` 和月订阅，支付宝和微信支付共用人民币价格。每期从模拟付款日起算一个 UTC 日历月，到期手动续订，未用次数不结转。退款保留历史用量。详见[公网测试站指南](https://github.com/EthanAlgoX/onepay/blob/main/deploy/sites/public-beta.md)。

## 配置与错误

- SDK 仅接受可信服务源地址。除 `localhost`、`127.0.0.1` 和 `[::1]` 外必须使用 HTTPS。禁用重定向、环境代理与自动重试。`timeout` 是套接字操作的超时时间，单位为秒，默认 10 秒。
- 私有站点令牌仅可发送到确认可信的 `https://<slug>.<id>.chatgpt.site`，不可带端口。传令牌原文即可。不要在日志、客户端、AI 指令或源码中放置任何密钥。
- 本地参数不合规会抛出 `ValueError`。服务端或传输异常会抛出 `OnePayError`，可读取 `status`、`code`、`message`、`request_id`。网络错误和超时的 `status` 为 0。拒绝跳转、超出 2 MiB 的响应或响应结构异常时，`code` 为 `invalid_response`。
- 方法为同步调用。使用异步框架时，请在线程池中调用，避免阻塞事件循环。

## 离线测试

在仓库根目录运行。测试使用内存模拟套接字，不读取真实密钥或调用外部服务。

```sh
PYTHONPATH=packages/python/src python3 -m unittest discover -s packages/python/tests
```

### 本机 Sites 联调

在可丢弃的本地 Sites 公测版预览上执行以下命令，用实际端口替换 `5185`。脚本只接受 `http://127.0.0.1:端口`，先验证 `test`、`mock` 和 `d1`，再注册合成账号。它会验证免费试用、微信模拟月订阅、任务重试、取消、用量、佣金和退款，最终退出登录。本机数据库会保留该账号和暂停的测试项目。

```sh
python3 tests-v4/python-sites.py http://127.0.0.1:5185
```
