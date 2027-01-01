---
name: add-billing
description: 在 OnePay v0.8 工作区用一句中文给已有 Next.js App Router TypeScript 项目的单个 POST 接口接入支付宝和 Creem 模拟次数包。按请求使用本地模拟或已有云端测试项目，生成独立副本并验证接入。全程不登录支付平台、不发起真实或沙箱交易。
---

# 用一句话给已有项目接入模拟收费

在本技能目录向上三级的 OnePay 仓库根目录执行。确认存在 `bin/onepay.ts`、`adapter/`、依赖和 Node.js 22.13+。保留原项目，仅输出到原项目之外尚不存在的新目录。不要在聊天、命令参数、日志、前端或副本中填写项目密钥与令牌。

## 1. 确定要保护的业务入口和定价

从用户需求提取原项目目录、目标操作、每人终身免费次数（可为 0）、每包次数、支付宝人民币价格和 Creem 美元价格。两地共用同一个次数包。仅在报价有冲突或缺项时核实不明确的内容。订阅、周期重置、限时或促销规则需要单独设计，不能擅自转换成次数包。

- 支持 `app` 或 `src/app` 下静态 `api/.../route.ts` 的 Node.js POST 函数或函数型常量，至多接收一个请求参数。请求和响应均为非流式 JSON 或纯文本，各不超过 1 MiB。动态路由、Edge、表单上传与流式任务不在自动接入范围内。
- 只有一个合适的入口时，`connect` 自动选择。多个候选或需要诊断时，用 `npm run onepay -- inspect --project 'example/copylab'` 查看 `routes`、`skippedRoutes`、`issues` 与 `warnings`。结合用户指定的操作选定一个入口，传入 `--route /api/rewrite`。无法确定时先核实。检查其他接口是否也能触发同一业务。
- 如用户已有稳定的服务端身份模块，传入 `--user-module src/lib/server-user.ts` 等项目内相对路径。该模块须直接导出 `userFor(req: Request)`，根据已验证的会话返回稳定用户 ID 或 `null`。不要信任客户端自报 ID。未指定时说明采用浏览器演示身份，清除 Cookie 后会重置。
- 如果用户只要方案，请使用 `plan` 及其 `--project` 参数预览改动，不生成文件。

## 2. 一次生成并检查

以下用 CopyLab 举例，按用户的实际项目替换路径和报价。不要用样例替换用户业务。默认本地模拟。优先使用参数数组并通过标准输入传定价，Shell 中只用带引号的 heredoc 和已核对的数字。勿把用户原文插入 Shell 指令。

```sh
node --import tsx bin/onepay.ts connect - --project 'example/copylab' \
  --out 'build/copylab-paid' --json <<'OFFER'
每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。
OFFER
```

`connect` 自动检查项目、解析定价、生成副本、静态校验。核对返回的 `mode`、`route`、`offer`、`identity`、`verified`、`bridge`、`warnings`、`nextSteps`。报价以分和美分表示。上例 `free`、`pack`、`cny`、`usd` 依次为 1、20、1990、499。出现已有支付逻辑、目录冲突或不兼容的业务入口时报告具体原因，保留已有文件。

用户要求使用已配置的 MCP 接入工具时，先用 `onepay_check_connect` 检查，核对 `ready`、`mode`、`route` 和 `offer`。仅在通过且用户要求生成时，用相同的 `prompt` 调用 `onepay_connect`。两个工具都只接收定价，源目录、目标目录和模式由开发者预先配置。调用成功后不要再运行 CLI 重复生成。使用 CLI 时，可给 `connect` 增加 `--check` 做相同的只读检查。

### 可选的云端模拟

只有用户明确要求连接已有 OnePay 测试项目时，才给 `connect` 加上 `--cloud`。可信的服务端环境需预先提供 `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY`。仅私有站点还需 `ONEPAY_SITES_TOKEN`。关闭沙箱和本机同步。不得把凭据贴入聊天、填写在命令行参数或复制到目标目录。不得使用管理密钥、商户直连密钥或支付平台密钥。

配置了 `ONEPAY_CONNECT_PROJECT_ID` 时，预检和生成都会核对目标项目编号。不匹配时请保留校验并核实配置。CLI 只向配置的源地址发送 `GET /v1/project`。若项目暂停、渠道不全、报价不匹配或无权访问，先说明失败原因，不要创建新项目或改用本地模式。成功后副本锁定已核对的目标。仅可给已审阅且可信的代码在服务端运行时提供相同的项目配置。详细步骤见[接入说明](../../../docs/connect.md)。

## 3. 本机验收和交付

独立检查副本的安装和启动脚本、配置与业务调用。安装依赖时不要注入密钥。仅在能安全运行时按项目方式启动，显式设置 `ONEPAY_ALLOW_SANDBOX=0`，只监听回环地址。本地模式还需移除云端、站点及本机同步配置。无法运行时，说明静态验证范围和具体阻碍。

1. 打开 `/onepay` 核对模式和报价。使用同一身份重复原操作，检查仅成功任务扣次，额度耗尽后返回 HTTP 402。
2. `bridge: true` 时原页面的同源 `fetch` 遇到 402 会唤起购买弹窗。分别验证模拟支付宝和模拟 Creem，检查付款后能继续原请求。云端模拟购买需回原应用查询付款结果。未自动插入弹窗时，按副本 `onepay/README.md` 手动接入或访问 `/onepay`。
3. 重试时保持同一请求内容和 `Idempotency-Key` 或 `X-OnePay-Task-Id`，验证不会重复扣次。使用身份模块时加测未登录和跨账号隔离。

交付时说明副本路径、受保护路由、身份方式、定价及实际验证结果。服务已启动时给出本机地址。区分本地模拟与云端模拟，明确没有完成真实交易。
