# 一句话接入支付宝和 Creem 模拟收费

> 给现有 CopyLab 的文案精简功能加收费。每人终身免费 1 次，之后每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

`connect` 会检查项目、识别一个可收费的 POST 接口，给它加上次数检查，生成带购买页的独立副本，再核对接入文件。默认使用本地模拟余额。加上 `--cloud` 可以使用已有 OnePay 测试项目的余额和订单。**两种方式都不登录支付平台、不发起正式或沙箱交易。** 直连商户店铺请看[单独的接入流程](direct.md)。

## 使用公网接入向导

[打开接入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer) · [创建测试项目](https://onepay-beta.firmsaffron7.chatgpt.site/merchant) · [查看手机界面](images/developer-mobile.png)

1. **支付演练**。登录后选一个启用中的项目。点支付宝或 Creem，再点 **运行演练**。测试用户的免费次数已耗尽，预留会返回 402。依次查看创建订单、模拟确认、重试、提交、重复请求和最终余额。20 次的包只消耗 1 次，重放同一任务仍剩 19 次。这里不会创建商户订单或产生佣金。
2. **API 调试**。读取当前项目配置、指定客户的余额或最近 1 至 10 笔订单。选择一项，点 **发送请求**。调试器通过商户会话调用服务端，展示对应的项目 API 路径、状态码和 JSON。调试请求 ID 用于区分本次操作。付款确认是临时账本内的模拟动作，不能用作应用回调。调试器隐藏完整收银台链接。
3. **接入应用**。在 AI 助手、命令行或 Node.js SDK 中选一种。把环境变量模板保存到你本人创建的私有文件。替换项目密钥占位符，核对服务地址和项目编号。请勿上传文件、粘贴到聊天或放进代码仓库。

[![接入向导的七步支付演练和 JSON 响应](images/developer-flow.png)](https://onepay-beta.firmsaffron7.chatgpt.site/developer)

### 用向导配置 AI 助手

在 OnePay 仓库执行 `npm ci` 和 `npm --prefix packages/mcp ci --ignore-scripts`。展开 **设置本机路径并生成 MCP 配置**，分别填写 OnePay 仓库、原应用、新副本、专用环境文件的绝对路径。新副本须位于原应用之外，上级目录应已存在。路径仅在浏览器里生成配置，实际读写权限由本机工具核对。

把生成的 JSON 合并到支持 stdio 的 MCP 客户端，重启后确认已加载两个工具。配置通过 Node 的 `--env-file` 指向你自己创建的文件。文件中只设置模板里的三个变量。确认没有旧环境变量覆盖它们。复制报价指令给助手，两个工具使用同一段 `prompt`。

| 检查结果 | 如何处理 |
| --- | --- |
| `ready: true` | 确认路由、身份方式和价格。已请求生成时，继续用 `onepay_connect` 创建副本。 |
| `project_mismatch` | 云端项目编号不一致。即使两家店价格相同也会拒绝，请核对密钥所属项目。 |
| `offer_mismatch` | 核对免费次数、包大小和双币价格，再从目标项目复制指令。 |
| `incompatible_project` | 用 `inspect` 查看兼容的 POST 路由，必要时设置 `ONEPAY_CONNECT_ROUTE`。 |

生成成功后先审阅副本，再按下方云端示例启动。调试页使用商户会话，独立应用需要服务端项目密钥。页面演练成功不能证明应用里的密钥已经配好。

## 先用示例体验

在 OnePay 仓库根目录使用 Node.js 22.13+，第一次执行前运行 `npm ci`。下文命令适合 Bash 和 Zsh。`build/copylab-paid` 必须是一个尚不存在的目录。

```sh
npm run onepay -- connect '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。' \
  --project example/copylab --out build/copylab-paid
```

只想检查时，在命令末尾加 `--check`。它不创建副本或输出目录。返回 `ready: true` 后去掉 `--check` 执行，生成时会重新核对。一次成功接入通常会看到下面这些字段。

| 字段 | CopyLab 示例 | 如何检查 |
| --- | --- | --- |
| `mode` | `local` | 本地模拟。启用 `--cloud` 后为 `cloud`，同时返回 `projectId` |
| `route` | `/api/rewrite` | 本次只保护这个 POST。检查其他接口能否绕过它执行同一任务 |
| `offer` | `{"free":1,"pack":20,"cny":1990,"usd":499}` | 金额按人民币分和美元美分保存 |
| `bridge` | `true` | 页面发起的同源 `fetch` 收到 402 后显示购买弹窗。为 `false` 时按副本中的 `onepay/README.md` 手动接入，或先访问 `/onepay` |
| `identity` | `browser` | 浏览器 Cookie 演示身份。若为 `server`，使用指定的服务端身份模块 |
| `verified` | `true` | 接入文件与清单一致。查看 `warnings` 和 `nextSteps`，还需运行应用验证原业务 |
| `output` | 副本的绝对路径 | 原目录保留，已有输出目录不会被覆盖 |

在**没有支付密钥和站点令牌的终端**中审阅副本的代码、安装和启动脚本。确认安全后可启动仓库自带的 CopyLab 示例副本。

```sh
cd build/copylab-paid
npm install
npm run dev
```

打开 [CopyLab](http://127.0.0.1:3192/)，连续精简两次。第二次任务暂停时选择模拟支付，验证完成购买后继续处理，剩余 19 次。在 [订单页](http://127.0.0.1:3192/onepay) 查看报价和余额。用另一个浏览器身份验证另一渠道。其他项目应使用自己的本机端口和启动命令。

## 交给编程助手

- **通过 [add-billing 技能](../.agents/skills/add-billing/SKILL.md)**。在 OnePay 工作区告诉助手应用路径、目标操作和报价，例如「用 $add-billing 给 example/copylab 的文案精简功能按次收费，每人免费 1 次，每包 20 次，国内 19.90 元，海外 4.99 美元，输出到 build/copylab-paid」。
- **通过 [MCP 接入工具](../packages/mcp/README.md)**。事先配置好授权的源目录和新输出目录，先调用 `onepay_check_connect`，再用相同的报价调用 `onepay_connect`。两个工具都只需要 `prompt`。不要将密钥、站点令牌或文件内容交给助手。
- **脚本调用**。在可信的 OnePay 仓库根目录，用参数数组启动 `node --import tsx bin/onepay.ts connect - --project 路径 --out 新目录 --json`，把报价写入标准输入。成功时 stdout 是单个 JSON 对象。退出码非零时查看 stderr。不要把用户指令直接拼进 Shell。

## 换成自己的应用

支持 Next.js App Router + TypeScript 中 `app/api/.../route.ts` 或 `src/app/api/.../route.ts` 的静态 POST 路由。原任务应在 Node.js 中执行，使用非流式 JSON 或文本。已有收费逻辑、动态路由、文件上传、流式结果等需要单独适配。每个副本只能保护一个入口。

- 有多个可用接口时，用 `npm run onepay -- inspect --project 原项目` 列出候选，再为 `connect` 加上 `--route /api/rewrite` 等目标路径。
- 接入登录态时，在原应用提供可验证身份的 `userFor(req)`，再加 `--user-module src/lib/server-user.ts`。见[已有登录系统示例](guide.md#使用已有登录系统)。浏览器演示身份会随 Cookie 清除而重置。
- 需要先审阅改动时，用 [`plan` 预览](guide.md#命令行接入)。生成器只复制筛选后的常见源文件及资源，跳过链接、隐藏目录、环境文件和数据库。扫描无法识别所有硬编码凭据。分享前请检查副本。
- `connect` 把目标写入副本清单。若之后要切换计费模式或实例，应从原项目重新生成另一个副本。使用旧版 `apply` 生成的副本仍可按[原操作方式](cloud.md)在启动时选择模拟模式。

## 连接已有云端测试项目

开发者先在[公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)、[自托管门户](portal.md)或[私有工作台](../deploy/sites/README.md)创建启用两种渠道、报价相同的测试项目。公网测试站的服务地址是 `https://onepay-beta.firmsaffron7.chatgpt.site`，无需站点令牌。在可信的服务端环境配置 `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY`。只使用该项目的 `op_test_` 密钥。远程实例用 HTTPS 源地址，不附带 `/v1`。私有工作台还需配置 `ONEPAY_SITES_TOKEN`。关闭沙箱并移除 `ONEPAY_LOCAL_KEY`。

建议设置 `ONEPAY_CONNECT_PROJECT_ID` 为预期项目编号。云端预检和生成都会核对它，使用本地模式时移除。可以通过密钥管理工具注入这几个环境变量，或把服务端配置保存在仓库与业务项目以外、仅本人可读的私有文件里。下方假定私有文件位于 `$HOME/.config/onepay/copylab.env`，且没有同名环境变量覆盖文件配置。

```sh
node --env-file="$HOME/.config/onepay/copylab.env" --import tsx bin/onepay.ts connect - \
  --project example/copylab --out build/copylab-cloud --cloud <<'OFFER'
每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。
OFFER
```

生成时只请求 `GET /v1/project`，不会上传源文件、业务数据或定价指令。云端模式、启用状态、渠道或定价不符时不会生成副本。清单保存项目 ID 和服务源地址摘要，密钥与令牌不会写入。普通本地副本会拒绝云端配置，云端副本缺少配置时也不会改用本地余额。

**先审阅并确认信任副本，再向其提供密钥。** 能访问服务端运行环境的代码同样能读取密钥。安装依赖时不要注入凭据。以下启动示例只适用于已检查过的 CopyLab 副本。

```sh
cd build/copylab-cloud
npm install
node --env-file="$HOME/.config/onepay/copylab.env" ./node_modules/next/dist/bin/next dev \
  --webpack -H 127.0.0.1 -p 3193
```

打开 [云端模拟版 CopyLab](http://127.0.0.1:3193/)。购买时在新窗口完成模拟支付，再返回应用点击「查询付款结果」。更换同一项目的测试密钥后更新私有配置并重启即可。实例地址变更、项目 ID 不匹配或渠道关闭时，副本会停止计费请求。请勿把模拟额度用于真实付费业务。
