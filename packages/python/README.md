# OnePay Python SDK

为 Python 后端接入 OnePay 模拟计费。支持 Python 3.9 及以上版本，使用标准库发起同步 HTTP 请求，随包提供类型声明。使用项目测试密钥，不能发起真实扣款或操作商户直连订单。

[Flask 和 FastAPI](#flask-和-fastapi) · [业务接口扣次](#业务接口扣次) · [Webhook 验签](#webhook-验签)

## 安装

在 [OnePay 源码仓库](https://github.com/EthanAlgoX/onepay)根目录运行下方命令。安装包名是 `onepay-dev`，导入名是 `onepay`。直接从本地目录安装，无需等待 PyPI 发布。

```sh
python3 -m pip install ./packages/python
```

打开[公网测试站](https://onepay.runs-at.dev/)创建项目，或使用自托管 Node.js 模拟项目。在自己的应用服务端配置环境变量，示例代码只从环境读取配置。

| 环境变量 | 示例或用途 |
| --- | --- |
| `ONEPAY_CLOUD_URL` | `https://onepay.runs-at.dev` 或 `http://127.0.0.1:8787`，不带 `/v1` |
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

## Flask 和 FastAPI

在仓库根目录运行以下命令，推荐 Python 3.12 和 Node.js 22.13+。只有示例需要安装 Web 框架。SDK 本身兼容 Python 3.9+。

```sh
python3 -m venv packages/python/.venv
. packages/python/.venv/bin/activate
python3 -m pip install ./packages/python -r packages/python/examples/requirements.txt
python3 packages/python/examples/smoke.py
```

脚本会在本机临时目录启动独立的 OnePay 模拟服务，再分别启动 [Flask 应用](examples/flask_app.py)和 [FastAPI 应用](examples/fastapi_app.py)。不需要注册账号或提供任何密钥。测试结束后脚本会关闭服务并清理临时账本。

| 应用 | 模拟渠道 | 预期结果 |
| --- | --- | --- |
| Flask | 支付宝 | 免费 1 次 → 返回 402 → 模拟购买 20 次 → 原任务重试，剩 19 次 |
| FastAPI | Creem | 同样的流程。重复下单返回原订单，重复执行已完成的任务返回 409 |

### 手动调用示例

在仓库根目录的第一个终端启动本地模拟账本。

```sh
npm run cloud:init
npm run cloud
```

在另一个终端激活前面创建的虚拟环境。下面只读取本地默认项目的测试密钥。示例另用一个临时口令识别调用者，不向浏览器或示例调用者传递项目密钥。

```sh
. packages/python/.venv/bin/activate
export ONEPAY_CLOUD_URL=http://127.0.0.1:8787
export ONEPAY_CLOUD_KEY="$(node --env-file=.data/cloud.env -p 'process.env.ONEPAY_API_KEY')"
export ONEPAY_DEMO_TOKEN="$(python3 -c 'import secrets; print(secrets.token_hex(16))')"

# 试 FastAPI 时将 flask_app.py 改为 fastapi_app.py
python3 packages/python/examples/flask_app.py &
demo_pid=$!
```

等示例监听 `127.0.0.1:8081` 后，在同一终端执行。

```sh
onepay_example_post() {
  curl -sS -w '\nHTTP %{http_code}\n' "http://127.0.0.1:8081/$1" \
    -H "Authorization: Bearer $ONEPAY_DEMO_TOKEN" \
    -H 'Content-Type: application/json' -d "$2"
}
onepay_example_post rewrite '{"taskId":"trial","text":"Hello   world"}'
onepay_example_post rewrite '{"taskId":"second","text":"OnePay   demo"}'
onepay_example_post checkout '{"purchaseId":"pack-1","channel":"creem"}'
```

第二次精简返回 402。第三条命令代表买家明确选择购买，返回单笔订单的 `checkoutUrl`。用浏览器打开，确认模拟支付。也可把渠道换成 `alipay`，新购买需另用新的 `purchaseId`。按原任务号和原文重试，再查余额。

```sh
onepay_example_post rewrite '{"taskId":"second","text":"OnePay   demo"}'
onepay_example_post balance '{}'
kill "$demo_pid"
unset ONEPAY_CLOUD_KEY ONEPAY_DEMO_TOKEN
```

[共享业务代码](examples/copylab.py)用本地字符串处理模拟文案精简。每次启动为一个虚构买家提供最多 256 个任务号，重启后身份和请求摘要都会重置。只在自己的机器上试用。实际应用应使用已验证的服务端会话和持久化任务表。FastAPI 示例在线程池调用同步 SDK。

## 业务接口扣次

`bill_task` 适合可在预留期限内完成、返回 JSON 对象的短任务。下面沿用前面的 `client`。函数接收从服务端会话取得的客户编号和已经绑定原始请求的任务号。

```python
from onepay import OnePayError, TaskRejected, bill_task

def rewrite(customer_id, task_id, text):
    def work():
        if not text.strip():
            raise TaskRejected()  # 明确没有产生可交付的结果，可归还额度
        return {"text": " ".join(text.split())}

    try:
        return bill_task(
            client, customer_id=customer_id, task_id=task_id, run=work
        ), 200
    except OnePayError as exc:
        return {"error": {"code": exc.code}}, exc.status
```

| 返回情况 | 处理方式 |
| --- | --- |
| 成功 | 预留一次额度，执行回调，校验并缓冲 JSON 对象，收到客户、任务、预留编号都匹配的提交回执才返回结果 |
| 402 `insufficient_credits` | 未执行业务。等买家确认渠道后，服务端用 `create_checkout` 建单，同一次购买的重试沿用同一幂等键。付款后按原任务号重试 |
| 409 `task_claimed` 或 `already_committed` | 已有执行者或已完成。请从应用任务表读取状态或已保存结果，避免重跑 |
| 500 `task_rejected` 或 `invalid_result` | 回调显式抛出 `TaskRejected`，或返回值无法序列化为不超过 1 MiB 的 JSON 对象。SDK 已核对释放回执 |
| 503 `task_unknown`、`commit_unknown` 或 `release_unknown` | 结果不明。核对应用业务记录，按已保存的预留编号调用 `client.get_reservation(hold_id)`。勿直接重执行业务或盲目释放额度 |

默认仅防止同一进程内的并发重复执行。多进程、多实例或需要重启恢复时，请提供同步 `claim(hold)` 回调，在共享数据库中以预留编号为唯一键原子写入客户、任务与预留信息。仅新插入的执行者应返回 `True`，回调失败或返回其他值时 SDK 不会执行、提交或释放该任务。应用还应自行保存结果，避免提交成功后网络中断造成结果丢失。

只有确定业务未完成时才抛出 `TaskRejected`。外部请求超时等其他异常会保留预留等待核对。流式输出、不可逆的外部操作或需要分段提交的任务请直接使用 `client.reserve`、`client.commit` 和 `client.release`。

## Webhook 验签

接入 [OnePay 模拟事件转发器](../../docs/webhooks.md)时，在服务端配置项目编号和独立的 Webhook 签名密钥。请在解析 JSON 前提取原始请求体。Flask 用 `request.get_data()`，FastAPI 用 `await request.body()`。建议在入口限制请求体大小为 16 KiB。

```python
import os
from onepay import verify_webhook

def read_event(raw_body, headers):
    return verify_webhook(
        body=raw_body,
        timestamp=headers.get("X-OnePay-Timestamp"),
        signature=headers.get("X-OnePay-Signature"),
        secret=os.environ["ONEPAY_WEBHOOK_SECRET"],
        project_id=os.environ["ONEPAY_PROJECT_ID"],
    )
```

函数仅接受时间偏差不超过 300 秒、签名匹配、项目一致的测试事件。返回 `None` 时拒绝请求。收到有效事件后按 `event["id"]` 持久化去重，只处理应用支持的事件类型。模拟订单不得用于交付真实商品。

## 查询订单、订阅和用量

| 方法 | 用途 |
| --- | --- |
| `client.list_orders(customer_id=customer_id, limit=20, cursor=None)` | 可选客户过滤，页大小 1–100，下一页传回 `nextCursor` |
| `client.refund(order_id)` | 模拟整单退款，收回未用额度。先处理进行中的任务预留 |
| `client.settlements()` | 查询人民币和美元待对账汇总、近期对账批次 |
| `client.subscription(customer_id)` | Sites 月订阅项目的当前状态、有效期和余量 |
| `client.cancel_subscription(customer_id, order_id)` | 经用户确认后取消当前订阅，本期权益保留至到期 |
| `client.api_meter()` | 只读查询 Sites 项目的 API 额度和模拟费用。当前月用量为 `meter["current"]["units"]`，预计费用为 `meter["current"]["estimate"]`（人民币分），未设置上限时 `meter["remaining"]` 为 `None` |
| `client.usage()` | Sites 项目近 30 个 UTC 日期的每日计数和近 7 天、30 天汇总 |

```python
report = client.usage()  # 仅部署了用量接口的 Sites 服务
print(report["totals"]["7"]["committed"], report["totals"]["30"]["customers"])
```

自托管 Node.js 模拟项目支持 `alipay` 和 `creem` 次数包。新版 Sites 项目可选 `wechat`、`stripe` 和月订阅，支付宝和微信支付共用人民币价格，Creem 和 Stripe 共用美元价格。请先读取 `client.project()["channels"]`，仅向买家展示项目启用的渠道。模拟 Stripe 无需银行卡或 Stripe 密钥。每期从模拟付款日起算一个 UTC 日历月，到期手动续订，未用次数不结转。退款保留历史用量。详见[公网测试站指南](https://github.com/EthanAlgoX/onepay/blob/main/deploy/sites/public-beta.md)。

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
