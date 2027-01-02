# 离线接入诊断与上线前检查

有 Node.js 22.13+ 和 npm 即可在应用根目录运行下面两条命令。首次使用 `npx` 需下载安装包。诊断本身只在本机运行，省略 `--project` 时独立 CLI 使用当前目录。

```sh
npx https://onepay.runs-at.dev/cli.tgz readiness --json
npx https://onepay.runs-at.dev/cli.tgz readiness --production
```

下方 `npm run` 示例从 OnePay 仓库根目录执行，首次使用可先运行 `npm ci`。无需给被检查的应用安装依赖。

## 先检查原项目

```sh
npm run readiness -- --project example/copylab
npm run readiness -- --project ../my-app --route /api/rewrite
```

支持 Next.js App Router、Express 和 Hono。诊断检查框架、支付依赖冲突和可改造的静态 POST 入口。只有一个可用入口时可省略 `--route`。若有多个，先在本机运行 `npm run onepay -- inspect --project ../my-app`，选定一个入口再检查。原项目通过表示具备生成模拟副本的基本条件。

## 再检查已经生成的副本

将路径指向包含 `package.json` 和 `onepay/manifest.json` 的应用目录。用 [CLI 初始化](../README.md#用-ai-助手接入已有项目)时通常在 `paid` 子目录。

```sh
npm run readiness -- --project ../my-app-onepay/paid
npm run --silent readiness -- --project ../my-app-onepay/paid --json
npm run readiness -- --project ../my-app-onepay/paid --production
```

| 检查项 | 发现问题后怎么做 |
| --- | --- |
| `integrity` 和 `route` | 核对清单、报价、受保护路由、接入文件摘要和当前运行时模板。若版本不同或文件变动，请先审阅差异，再从原项目生成新的独立副本。 |
| `bridge` 和 `identity` | 没有自动插入弹窗时，应用需处理 HTTP 402 并以同一任务号重试。演示 Cookie 不具备稳定身份。Next.js 的服务端 `userFor` 还需验证未登录和跨账号行为。 |
| `source-secrets` 和 `client-env` | 检查源码中的硬编码凭据及公开给前端的变量。移除暴露的凭据并评估轮换，勿把密钥贴进聊天或提交到 Git。 |
| `binding` 和 `simulation` | 本地锁定副本请移除同步和云端配置，关闭沙箱、直连和正式支付。云端锁定副本需通过可信环境提供服务端测试地址和测试密钥。 |
| `webhook` 和 `webhook-delivery` | 核对转发器参数，独立验证收件端签名、重放保护、去重、重试和退款处理。 |
| `public-origin` 和 `operations` | 核对公开 HTTPS 地址、证书、订单核验、对账、告警、备份恢复和故障回滚。 |

### 配置范围

只检查命令进程已获得的环境变量。不会加载应用的 `.env*`、沙箱文件、安装脚本或框架配置，也不会启动应用、登录支付平台、发送事件或访问网络。请在受控的进程环境里检查需要的变量，不必为了运行检查给应用注入新密钥。

- 云端检查使用 `ONEPAY_CLOUD_URL`、`ONEPAY_CLOUD_KEY`、可选的 `ONEPAY_SITES_TOKEN` 和 `ONEPAY_CONNECT_PROJECT_ID`。副本已绑定时还会核对服务源地址摘要。离线检查无法验证密钥归属、当前价格或项目是否启用，可在[商户工作台](https://onepay.runs-at.dev/merchant)补做模拟演练。
- Webhook 转发器使用 `ONEPAY_WEBHOOK_URL`、`ONEPAY_WEBHOOK_TOKEN` 和 `ONEPAY_WEBHOOK_SECRET`。可选的 `ONEPAY_WEBHOOK_SOURCE` 默认指向官方公测站。若副本已绑定云端项目，转发器的来源和令牌内的项目编号也要匹配。仅本机测试允许使用 HTTP 环回地址，生产检查需要公开 HTTPS 域名。若转发器部署在其他进程，需在相应环境另行核对。
- `ONEPAY_PUBLIC_URL` 供自托管公开服务核对。地址检查只判断格式，证书有效性、网络可达性和收件端行为需单独验证。

## 理解结果

**v1.2 的生成副本只允许测试。** `--production` 用于列出上线阻断项，当前始终返回非零退出码。它不会切换模式，不能通过补几个变量启用正式收款。请勿根据模拟订单交付真实权益。

| 退出码 | 含义 |
| --- | --- |
| `0` | 普通检查没有发现阻断接入的静态错误。仍可能有需复核项和生产阻断项。 |
| `1` | 项目或环境检查失败，或生产上线被阻止。 |
| `2` | 参数错误，如缺少项目路径或指定了无效路由。 |

`--json` 在标准输出生成一份 `onepay.readiness/v1` 报告。参数错误时改为在标准错误输出 JSON。自动化流程应读取 `kind`（原项目 `source`、生成副本 `copy` 或未知 `unknown`）、`target`、`integrationReady`、`productionReady`、`ok` 和 `checks`。每项包含固定代码、说明、适用范围和状态，状态为 `pass`、`fail`、`review` 或 `blocked`。报告省略目录、路由名、项目编号、地址和凭据值。

检查沿用接入工具的文件范围和上限，跳过隐藏配置、依赖目录、链接和部分私有文件。项目根目录不能为符号链接。最多遍历 15,000 项、30 层目录，单文件上限 16 MiB，纳入扫描的文件合计不超过 80 MiB。请在项目文件稳定时运行。清单核对无法证明来源可信，常见格式匹配也可能误报或漏报。发布前仍需审阅业务代码、依赖和实际部署配置。
