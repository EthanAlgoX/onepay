# OnePay MCP Server

在 OnePay 源码根目录运行 `npm run ai:install -- codex --deps`，即可为 CopyLab 创建独立的本机 MCP 工作区。支持 Cursor、Claude Code、Codex CLI 和 Gemini CLI。[安装现有应用、诊断与回退](../../docs/ai-install.md)

按任务选择独立的 stdio 服务。

| 场景 | 入口 | 用途 |
| --- | --- | --- |
| [本机接入与修复](../../docs/agent-repair.md) | `workflow.js` | 预检、生成独立副本、验证与两渠道内存演练，损坏时从原项目重建到新目录 |
| [本机或云端接入](#一句话改造已有项目) | `connect.js` | 核对项目与报价，生成一次收费副本，支持绑定已有测试项目 |
| [测试账本](#测试账本服务) | `index.js` | 查账，按需开放模拟结账和额度管理 |

想先在终端试用？打开[中文接入页](https://onepay.runs-at.dev/start)或[English setup](https://onepay.runs-at.dev/en/start)，生成 [CLI 2.1.0](../../docs/cli.md) 的 `integrate` 命令。它复用本机工作流，无需启动 MCP 服务。`--json` 输出直接对应 `onepay_integrate` 的 `structuredContent`。命令 `init --client codex` 等生成的工作区仍使用 Connect 的两个工具。

要让助手一次完成接入和验收，请按[配置教程](../../docs/agent-repair.md)启用源码仓库的 `workflow.js`。

> 调用 onepay_integrate，为现有项目生成独立副本并验收。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。请核对文件比对结果和模拟渠道，不要启动应用。

助手只需传入一个 `prompt`。首次接入写入预设目录。重复调用会比对现有副本与当前原项目的生成结果。若两者存在差异，工具会停止并保留所有文件。只看预检时使用 `onepay_plan`。

## 一句话改造已有项目

[用发布包创建工作区](../../docs/ai-tools.md) 可以跳过源码安装。支持 Next.js、Express 5 和 Hono 4。预检和生成都会返回 `framework`，值为 `next`、`express` 或 `hono`。后两种仅支持本机模拟和 Cookie 身份。

手动配置时，先安装 Node.js 22.13+ 和仓库依赖。在 OnePay 根目录执行以下命令。

```sh
npm ci
npm --prefix packages/mcp ci --ignore-scripts
```

在 AI 编程助手的 MCP 配置中添加下方服务，把三个路径都换成你电脑上的绝对路径。输出目录的父目录应已存在，输出目录本身必须不存在，而且应位于原工程外。请只使用你信任的源目录和输出父目录。

```json
{
  "mcpServers": {
    "onepay-connect": {
      "command": "node",
      "args": ["/absolute/path/to/onepay/packages/mcp/connect.js"],
      "env": {
        "ONEPAY_CONNECT_PROJECT": "/absolute/path/to/onepay/example/copylab",
        "ONEPAY_CONNECT_OUT": "/absolute/path/to/copylab-paid"
      }
    }
  }
}
```

重启助手，确认工具列表中有 `onepay_check_connect` 和 `onepay_connect`。向助手发一句话即可。

> 请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有项目的新副本接入模拟收费，保留原项目。按以下报价接入，每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

两个工具都只接收一个 `prompt`，可以传入上述整句。目录、路由、身份模块和云端配置由你在客户端预设。不要把凭据交给助手。

| 工具 | 结果 | 是否写入 |
| --- | --- | --- |
| `onepay_check_connect` | `ready: true` 表示当前可接入。核对 `mode`、`route`、`offer`、`bridge`、`identity`，以及可选的 `billing`、`wechat` 和 `stripe` | 可重复检查，不创建目录或文件。开启云端模式后只读取 `GET /v1/project` |
| `onepay_connect` | 重新检查接入条件，生成后核对 `verified: true` 和已验证的文件数 `verifiedFiles` | 只生成一个新副本，保留原项目。再次接入要换一个未使用的输出目录并重启该服务 |

只想预览时，明确告诉助手只调用 `onepay_check_connect`。检查结果不保留输出目录或锁定配置。接入时会重新读取项目，不能依赖先前的结果跳过检查。两个工具都不会安装依赖、启动用户应用、下单或付款。运行副本前还需审阅项目及依赖。

| 可选环境变量 | 作用 |
| --- | --- |
| `ONEPAY_CONNECT_ROUTE` | 项目存在多个候选时预选一个静态 POST，例如 `/api/rewrite` |
| `ONEPAY_CONNECT_USER_MODULE` | 复用服务端身份模块，填写项目内路径。省略时使用可重置的浏览器演示身份 |
| `ONEPAY_CONNECT_CLOUD=1` | 生成前核对已有测试项目和报价。在客户端的私密环境中提供 `ONEPAY_CLOUD_URL`、`ONEPAY_CLOUD_KEY`，私有工作台还需 `ONEPAY_SITES_TOKEN`。不要发送给助手 |
| `ONEPAY_CONNECT_PROJECT_ID` | 云端模式下建议填写工作台显示的项目编号。预检和生成都会核对编号，即使另一个项目的价格相同也会拒绝错配。使用本地模式时移除此项 |

云端副本会锁定项目和服务地址。运行已审阅的副本时仍须在服务端单独注入相同环境变量。查看[命令行示例与限制](../../docs/connect.md)。工具不会把密钥写入副本。

### 用 Sites 云端项目测试月订阅、微信支付和 Stripe

本地副本和 Node.js 自托管测试项目使用支付宝、Creem 双渠道次数包。**月订阅、微信支付或 Stripe 需要支持这些选项的 OnePay Sites 项目和 `ONEPAY_CONNECT_CLOUD=1`**。这些云端选项请使用源码仓库的 `connect.js`。在[接入向导](https://onepay.runs-at.dev/developer)选中项目，进入 **接入应用 → AI 助手**，选择工具，按[对应的格式与文件位置](../../docs/connect.md#用向导配置-ai-助手)合并 MCP 配置。多个可收费接口请指定一个静态 POST 路径。只把生成的定价指令发给助手。

> 请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有项目的新副本接入模拟收费，保留原项目。按以下报价接入，每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 和 Stripe 4.99 美元。

向导会根据当前项目保留「每包」或「每月」和可用渠道。月订阅、微信支付和 Stripe 可单独开启。支付宝与微信支付共用人民币价格，Creem 与 Stripe 共用美元价格。工具预检和生成时会分别核对项目设置。两次返回的 `offer.pack` 在上例中都是 20，单位由 `billing` 决定。

| Connect 返回字段 | 含义 |
| --- | --- |
| `billing: "monthly"` | 每次模拟付款开通一个月的使用额度。省略此字段表示一次性次数包 |
| `wechat: true` | 可使用模拟微信支付 |
| `stripe: true` | 可使用模拟 Stripe 支付 |

终身免费次数只发一次。月订阅到期后手动续订，未用次数不结转，不自动扣费。更多组合见[报价示例](../../docs/connect.md#选择计费方式和渠道)。

### 检查未通过时

查看预检返回的 `structuredContent.error.code` 和 `message`。修正客户端配置后重启该服务。

| 错误码 | 检查项 |
| --- | --- |
| `project_mismatch` | 预设项目编号和测试密钥是否属于同一个项目 |
| `plan_mismatch` | 计费周期或微信选项是否与项目匹配。数字一致仍需写对「每包」或「每月」和完整渠道 |
| `offer_mismatch` | 终身免费次数、用量、人民币和美元价格是否一致。可从向导重新复制指令 |
| `incompatible_project` | 在本地执行 `npm run onepay -- inspect --project 原项目目录` 检查入口。有多个静态 POST 路由时，设置 `ONEPAY_CONNECT_ROUTE` |

也可以在 OnePay 仓库根目录直接运行只读检查。配置好云端环境变量后加上 `--cloud` 即可核对云端，保留 `--check` 将不会创建副本。

```sh
npm run onepay -- connect '免费 1 次，每包 20 次，国内 19.90 元，海外 4.99 美元' \
  --project example/copylab --out build/copylab-paid --check
```

自动化脚本请使用 `node --import tsx bin/onepay.ts connect - --project example/copylab --out build/copylab-paid --check --json` 并通过标准输入传入报价。检查成功时读取标准输出的 JSON，检查失败时退出码为 1，标准错误包含错误对象。

## 测试账本服务

通过 **stdio** 把一个 OnePay 测试项目接到本机 AI 编程助手。默认开放 8 个查询工具，其中 API 用量查询仅适用于 Sites。显式开启写入后，助手可以创建模拟结账链接，以及在执行一次任务前后管理额度。所有订单都使用测试账本，不会向支付平台发起付款。

## 接入客户端

1. 安装 Node.js 22.13 或更新版本，准备可用的 [OnePay 服务](../../README.md) 和项目测试密钥。保持服务运行。
2. 在仓库根目录运行以下命令。此服务直接引用仓库中的 [Node.js SDK](../sdk)，请保留两个目录。

   ```sh
   npm ci
   npm --prefix packages/mcp ci --ignore-scripts
   npm --prefix packages/mcp test
   ```

3. 配置客户端以子进程方式启动服务。把路径换成当前仓库的绝对路径。此例假设客户端通过环境变量安全地向子进程传入项目测试密钥。

   ```json
   {
     "mcpServers": {
       "onepay": {
         "command": "node",
         "args": ["/absolute/path/to/onepay/packages/mcp/index.js"],
         "env": {
           "ONEPAY_BASE_URL": "http://127.0.0.1:8787"
         }
       }
     }
   }
   ```

4. 使用客户端的密钥管理功能或环境变量转发功能，把 `ONEPAY_API_KEY` 注入 **MCP 子进程**。有些客户端不会自动继承终端变量。不要把真实值写在对话、命令行参数或版本库里。重启客户端后请求列出工具，确认只看到下表的查询工具。

| 环境变量 | 说明 |
| --- | --- |
| `ONEPAY_API_KEY` | 必填。使用服务端签发的项目测试密钥，前缀为 `op_test_`。不接受管理密钥或 `op_direct_` 商户密钥 |
| `ONEPAY_BASE_URL` | 默认 `http://127.0.0.1:8787`。远程服务使用 HTTPS，填写源站地址，不加 `/v1` |
| `ONEPAY_SITES_TOKEN` | 仅连接私有 ChatGPT Site 时注入对应站点的令牌原文，不加 `Bearer` 前缀。其他部署省略此变量，不要设为空字符串 |
| `ONEPAY_MCP_ALLOW_WRITES` | 默认为关闭。仅值 `1` 注册写入工具，改动后重启子进程 |

私有站点请核对 `ONEPAY_BASE_URL` 是可信的 `https://<slug>.<unique>.chatgpt.site`，不可带端口（含显式 `:443`）、路径或重定向。站点令牌仅通过子进程环境注入，不作为工具参数。平台验证并移除 `OAI-Sites-Authorization`，OnePay 仍用 `Authorization` 中的项目密钥认证。站点令牌不提供用户身份，也不能附在链接中让买家访问私有收银台。

请直接使用 `node packages/mcp/index.js` 启动，避免包管理器的额外输出干扰 JSON-RPC。程序等待客户端通过标准输入发送消息，标准输出保留给协议。它不会监听公网端口。

## 工具

| 默认查询工具 | 参数 | 返回的数据 |
| --- | --- | --- |
| `onepay_project` | `{}` | 项目、可用渠道 `channels`、终身免费次数、报价、可选的月订阅标记和费率 |
| `onepay_api_meter` | `{}` | 仅 Sites。按 UTC 月查询当前项目的开发者 API 调用量、剩余额度、重置时间、模拟超额费用和历史汇总 |
| [`onepay_select_channel`](../../docs/channel-selection.md) | `currency`（`CNY` 或 `USD`）、可选 `preferred`、`auto` | 按项目已启用的渠道预览选择、价格和原因。不会下单 |
| `onepay_balance` | `customerId` | 可用、预留和各来源剩余次数。月订阅项目还返回 `subscription` |
| `onepay_get_order` | `orderId` | 单笔模拟订单及余额。月订阅订单包含 `periodStart` 和 `periodEnd`，付款前两者均为空 |
| `onepay_list_orders` | 可选 `customerId`、`limit`、`cursor` | 项目订单，单页 1 至 100 条。把 `nextCursor` 用作下一页的 `cursor` |
| `onepay_settlements` | `{}` | 当前项目待对账的模拟交易和最近 20 个批次。按人民币、美元分别统计，不会生成批次或转账 |
| `onepay_get_reservation` | `reservationId` | 查询预留状态和过期时间 |

| 可选写入工具 | 参数 | 使用时机 |
| --- | --- | --- |
| `onepay_create_checkout` | `customerId`、`channel`、`idempotencyKey` | 经用户同意创建模拟订单。从项目的 `channels` 中选择 `alipay`、`creem` 或已开启的 `wechat`、`stripe`。重试同一订单时沿用原幂等键 |
| `onepay_reserve` | `customerId`、`taskId` | 执行任务前预留 1 次。重试同一任务时沿用原任务号 |
| `onepay_commit` | `reservationId` | 原任务成功后确认消耗 1 次 |
| `onepay_release` | `reservationId` | 原任务失败或用户取消时归还预留次数 |

`onepay_settlements` 需要 OnePay v0.6 或更新服务。返回的 `pending` 和 `batches[].totals` 均包含 `CNY`、`USD` 两组数据。每组包含成交与退款笔数 `sales`、`refunds`，成交额与退款额 `gross`、`reversed`，以及试算服务费 `fee` 和净额 `net`。跨批退款可以产生负服务费及负净额。查询不包含商户直连订单。

金额单位为分或美分，`feeBps` 单位为基点。客户号、任务号、幂等键最长 128 个字符，首字符是英文字母或数字，其余可以包含 `_ . : -`。为每位客户提供不含个人信息的稳定 ID。

工具调用成功时，`structuredContent` 包含结果，同时提供 JSON 文本。OnePay API 返回错误时，`isError` 为真，`structuredContent.error.code` 包含错误码。参数不合法时，MCP 客户端或服务端可能在发出 HTTP 请求之前直接拒绝调用。

## 可以交给助手的指令

> 用 onepay_api_meter 查本月新增订单数、预留数和剩余额度，告诉我模拟超额费用是多少元，别修改设置。

仅限 Sites。每笔新增 API 订单或新增任务预留各计 1 次，重复请求和查询不计入。前 100 次包含在内，超出后每次试算人民币 1 分，`current.estimate` 以分返回。`limit` 和 `remaining` 同为 `null` 表示没有设置上限。遇到 `429 api_quota_exceeded` 时，请商户在工作台查看上限。已预留的任务仍可确认或释放。自托管 Node 服务会对用量查询返回 404。

> 查询当前 OnePay 项目的次数包价格和客户 demo-user 的剩余额度。只查询，不创建订单。

> 只调用 onepay_select_channel，帮我用人民币自动选一个渠道，告诉我价格和理由，不要下单。

> 我只想用微信支付人民币。用 onepay_select_channel 查这个项目是否支持，不能用就停下。

第一句可传 `{"currency":"CNY","auto":true}`，同币种多个渠道时按项目顺序选择。第二句传 `{"currency":"CNY","preferred":"wechat"}`，即使设置了 `auto` 也不会换渠道。用户未指定币种时先询问。返回 `choose` 或 `unavailable` 时暂停并解释原因，返回 `selected` 也需用户另行确认才能创建模拟订单。

> 用 onepay_settlements 查待对账的模拟订单和最近一批账单，按 CNY、USD 分别列出成交额、退款额、服务费和净额，转换成元和美元显示。

启用写入后，可用下面的例子验证预留和归还。

> 为客户 demo-user 的任务 rewrite-42 预留 1 次，查询本次预留的状态。如果状态为 reserved，模拟任务失败并释放预留，再核对余额。如果额度不足，停止并告诉我。

只有状态为 `reserved` 的预留可供执行。收到 `committed` 时不要再次执行原任务。收到 `released` 或 `expired` 时，需要为新的执行分配新的任务号。网络中断时先查原预留或订单，避免重复操作。

如果返回 `402 insufficient_credits`，先查询余额。月订阅的 `subscription.status` 为 `active` 或 `cancelled` 时，本期仍有效。即使用尽次数也不能重复购买，尝试新下单会收到 `409 subscription_active`。等正在执行的任务释放额度，或在 `periodEnd` 之后手动续订。`cancelled` 表示期末取消，本期权益保留至到期。

可购买时，经用户确认后才能创建结账链接。由买家在浏览器中自行确认模拟付款，再由助手查询订单状态。只有创建订单工具会返回私有链接，查询工具不会返回该字段。服务没有确认支付、取消订阅、退款或管理密钥的工具。

## 使用边界

- 单个 MCP 进程可查看整个项目的测试订单和客户余额，仅供受信任的项目开发者使用。不要把它直接开放给终端买家。
- 只读限制控制此 MCP 进程暴露的工具，底层项目密钥仍有 API 写权限。请将它隔离在受信任的进程里。
- 测试通过官方 MCP Client 启动真实 stdio 子进程，使用临时本机 HTTP 服务和随机测试密钥，无需支付账号。

参考 [MCP TypeScript SDK 的 stdio 接入文档](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/docs/server.md)。
