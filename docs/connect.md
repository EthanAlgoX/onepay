# 一句话接入支付宝和 Creem 模拟收费

> 给现有 CopyLab 的文案精简功能加收费。每人终身免费 1 次，之后每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

`connect` 会检查项目、识别一个可收费的 POST 接口，给它加上次数检查，生成带购买页的独立副本，再核对接入文件。默认使用本地模拟余额。加上 `--cloud` 可以使用已有 OnePay 测试项目的余额和订单。**两种方式都不登录支付平台、不发起正式或沙箱交易。** 直连商户店铺请看[单独的接入流程](direct.md)。

## 先用示例体验

在 OnePay 仓库根目录使用 Node.js 22.13+，第一次执行前运行 `npm ci`。下文命令适合 Bash 和 Zsh。`build/copylab-paid` 必须是一个尚不存在的目录。

```sh
npm run onepay -- connect '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。' \
  --project example/copylab --out build/copylab-paid
```

一次成功接入通常会看到下面这些字段。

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
- **通过 [MCP 接入工具](../packages/mcp/README.md)**。事先配置好授权的源目录和新输出目录，再向 `onepay_connect` 提供定价。工具只需要 `prompt`。不要将密钥、站点令牌或文件内容交给助手。
- **脚本调用**。在可信的 OnePay 仓库根目录，用参数数组启动 `node --import tsx bin/onepay.ts connect - --project 路径 --out 新目录 --json`，把报价写入标准输入。成功时 stdout 是单个 JSON 对象。退出码非零时查看 stderr。不要把用户指令直接拼进 Shell。

## 换成自己的应用

支持 Next.js App Router + TypeScript 中 `app/api/.../route.ts` 或 `src/app/api/.../route.ts` 的静态 POST 路由。原任务应在 Node.js 中执行，使用非流式 JSON 或文本。已有收费逻辑、动态路由、文件上传、流式结果等需要单独适配。每个副本只能保护一个入口。

- 有多个可用接口时，用 `npm run onepay -- inspect --project 原项目` 列出候选，再为 `connect` 加上 `--route /api/rewrite` 等目标路径。
- 接入登录态时，在原应用提供可验证身份的 `userFor(req)`，再加 `--user-module src/lib/server-user.ts`。见[已有登录系统示例](guide.md#使用已有登录系统)。浏览器演示身份会随 Cookie 清除而重置。
- 需要先审阅改动时，用 [`plan` 预览](guide.md#命令行接入)。生成器只复制筛选后的常见源文件及资源，跳过链接、隐藏目录、环境文件和数据库。扫描无法识别所有硬编码凭据。分享前请检查副本。
- `connect` 把目标写入副本清单。若之后要切换计费模式或实例，应从原项目重新生成另一个副本。使用旧版 `apply` 生成的副本仍可按[原操作方式](cloud.md)在启动时选择模拟模式。

## 连接已有云端测试项目

开发者先在[公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)、[自托管门户](portal.md)或[私有工作台](../deploy/sites/README.md)创建启用两种渠道、报价相同的测试项目。公网测试站的服务地址是 `https://onepay-beta.firmsaffron7.chatgpt.site`，无需站点令牌。在可信的服务端环境配置 `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY`。只使用该项目的 `op_test_` 密钥。远程实例用 HTTPS 源地址，不附带 `/v1`。私有工作台还需配置 `ONEPAY_SITES_TOKEN`。关闭沙箱并移除 `ONEPAY_LOCAL_KEY`。

可以通过密钥管理工具注入这几个环境变量，或把服务端配置保存在仓库与业务项目以外、仅本人可读的私有文件里。下方假定私有文件位于 `$HOME/.config/onepay/copylab.env`，且没有同名环境变量覆盖文件配置。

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
