---
name: add-billing
description: 在 OnePay v0.4 工作区用一句中文给已有 Next.js App Router TypeScript 项目的单个 POST 接口接入按成功任务扣次的支付宝和 Creem 本地模拟收费。用于检查兼容性、预览改动、生成独立副本和验证免费额度与购买后重试。全程不登录支付平台、不发起真实或沙箱交易。
---

# 给已有项目接入本地模拟收费

在本技能目录向上三级的 OnePay 根目录执行命令，确认有 `bin/onepay.ts`、`adapter/`、已安装的依赖和 Node.js 22.13+。只操作本机。保留原项目，不读取、复制或展示凭据，不调用支付平台、沙箱或开店脚本。

## 1. 找到要收费的操作

始终显式传 `--project`。下方以 Copylab 为例，按用户的实际项目替换带引号的路径和路由。不要用样例替换用户业务。

```sh
npm run onepay -- inspect --project 'example/copylab'
```

- 检查 `issues`、`warnings`、`routes` 和 `skippedRoutes`。如已有支付逻辑、路径冲突或目标不兼容，说明具体原因，停止自动改造。检查中间件能否放行 `/onepay` 和 `/api/onepay`。
- 支持 `app` 或 `src/app` 下静态 `api/.../route.ts`，使用 Node.js 运行时，直接导出 `POST` 函数或函数型常量，至多接收一个请求参数。请求和响应均为非流式 JSON 或纯文本，各不超过 1 MiB。排除动态路由、Edge、表单上传和流式任务。
- 只保护一个入口。仅一个候选时可省略 `--route`。多个候选时根据用户指明的操作选定，无法判定时先澄清。检查其他入口能否触发相同业务。

## 2. 预览报价和改动

从用户的话里提取每人终身免费次数（可为 0）、每包次数、支付宝人民币价格和 Creem 美元价格。两地共用同一个次数包。一次澄清缺失或冲突的信息。遇到订阅、周期重置、限时或促销规则，说明当前限制，不擅自转换。仅替换已核对的数字，用带引号的 heredoc 传入，避免将用户原文拼进 Shell。

```sh
npm run onepay -- plan - --project 'example/copylab' --route '/api/rewrite' <<'OFFER'
每人终身免费 3 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。
OFFER
```

核对 `route`、`changes`、`warnings` 和 `offer`。上例的 `free`、`pack`、`cny`、`usd` 依次为 3、20、1990、499，价格单位为分和美分。仅要求规划时展示结果并停在这里。

如项目已有服务端身份模块，给 `plan` 和 `apply` 同时加上形如 `--user-module 'src/lib/server-user.ts'` 的项目内相对路径。该模块须直接导出 `userFor(req: Request)`，根据已验证的会话同步或异步返回稳定的用户 ID 字符串或 `null`。不要信任客户端自报的 ID。未指定时明确说明使用浏览器演示身份，清除 Cookie 会重置身份。

## 3. 生成独立副本

选用原项目外尚不存在的输出目录。沿用预览中的报价、路由和身份配置，不覆盖已有文件。

```sh
npm run onepay -- apply - --project 'example/copylab' --route '/api/rewrite' --out 'build/copylab-paid' <<'OFFER'
每人终身免费 3 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。
OFFER
npm run onepay -- verify --project 'build/copylab-paid'
```

检查副本中的 `onepay/config.ts`、目标路由和 `onepay/README.md`。生成器会跳过环境文件、数据库、链接等，副本可能仍需补齐原业务的本地测试配置。`verify` 只核对生成文件及清单，不能证明业务已跑通。

## 4. 可选接入 v0.4 独立计费服务

当用户需要在本机使用 v0.4 API 记账时，先在 OnePay 根目录运行 `npm run cloud:init` 和 `npm run cloud`。已有本机服务运行时复用它。根据上文已核对的报价，在另一个终端执行下面的命令，使用明确的项目名，保持固定的中文价格格式。

```sh
npm run cloud:project -- CopyLab '每人终身免费 3 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

每次执行都会新建项目。只将本次命令生成的 `.data/<projectId>.env` 作为副本的 `.env.local`，通过文件复制保留私有权限，禁止覆盖已有文件、显示内容或复制管理配置 `.data/cloud.env`。保持 `ONEPAY_LOCAL_KEY` 未设置且禁用沙箱。原始项目和未检查的第三方脚本不得接触密钥。使用本机 API 模式时，在新窗口确认模拟支付，回到原页面点「查询付款结果」核对余额，跳过下方本机订单同步。详见 [独立服务指南](../../../docs/cloud.md)。

## 5. 在本机验收

先审阅副本的安装、启动脚本和业务调用。仅在能安全离线运行时，按项目方式在副本内安装依赖并启动，显式设置 `ONEPAY_ALLOW_SANDBOX=0`，只监听回环地址。无法离线运行时报告静态验证范围和阻碍。任何登录、官方收银台或外部交易提示都应立即停止。

1. 确认 `/onepay` 显示本地模拟。用同一身份执行原操作，检查仅成功任务扣次，免费额度用尽后下一次返回 HTTP 402。
2. `bridge: true` 表示根布局已插入 `OnePayBridge`，原页面同源 `fetch` 收到 402 会打开购买界面。选择本地模拟的支付宝或 Creem，验证购买后原请求自动继续，示例应剩 19 次。未自动插入时按副本说明手动接入，或到 `/onepay` 模拟购买。
3. 手动重试时保持原请求内容，复用同一个 `Idempotency-Key` 或 `X-OnePay-Task-Id`。验证重复提交不多扣、业务失败不扣次。使用身份模块时加测未登录和跨账号隔离。
4. 可选同步模拟订单。在本机 [控制台](http://127.0.0.1:3188/console) 选择同报价项目，由用户在「连接独立应用」中生成同步密钥，用「复制配置行」将 `ONEPAY_LOCAL_KEY` 放入副本根目录的 `.env.local`，重启副本并保持控制台运行。无需在对话中提供密钥。

交付时给出副本路径、受保护的路由、身份方式、报价和实际验证结果。若服务已启动，给出本机地址。明确说明仅完成本地模拟，未进行官方沙箱或真实收款验证。
