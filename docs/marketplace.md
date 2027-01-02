# 开发者应用市场

[中文市场](https://onepay.runs-at.dev/marketplace) · [English marketplace](https://onepay.runs-at.dev/en/marketplace) · [免安装体验收银台](https://onepay.runs-at.dev/demo)

想先看到一次完整的付款和扣次，打开 [CopyLab](https://onepay.runs-at.dev/marketplace#copylab)。如果已有应用，直接搜索项目使用的框架或工具，比如 `React`、`Python SDK` 或 `Codex`。市场里的示例、组件和工具都来自 OnePay 开源仓库，浏览和复制命令无需注册。

想直接生成可运行的副本？打开[中文接入页](https://onepay.runs-at.dev/start)或[英文接入页](https://onepay.runs-at.dev/en/start)，选择 CopyLab 或自己的项目，输入定价，再复制命令到本机运行。把终端输出的 JSON 粘回页面，可核对接口、报价和两条模拟支付流程。

## 从哪里开始

| 目标                             | 打开接入步骤                                                                                                             | 需要准备                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 亲手试一次免费用量和购买次数包   | [CopyLab · Next.js](https://onepay.runs-at.dev/marketplace#copylab)                                                      | 空目录、Node.js 22.13+、npm                                                                                |
| 给文本处理接口增加按次计费       | [Express 5](https://onepay.runs-at.dev/marketplace#express) · [Hono 4](https://onepay.runs-at.dev/marketplace#hono)      | [下载源码](https://github.com/EthanAlgoX/onepay/archive/refs/heads/main.zip)，在解压后的仓库根目录运行命令 |
| 本机验证 402、模拟下单、任务重试 | [Flask + FastAPI](https://onepay.runs-at.dev/marketplace#flask)                                                          | 源码、Python 3.12 虚拟环境、Node.js 22.13+                                                                 |
| 把收银台嵌入产品定价页           | [React](https://onepay.runs-at.dev/marketplace#react) · [Vue 3](https://onepay.runs-at.dev/marketplace#vue)              | 已有前端项目和[公开支付链接](https://onepay.runs-at.dev/merchant#links)                                    |
| 让 AI 编程助手接入已有项目       | [MCP 工作区](https://onepay.runs-at.dev/marketplace#cli)                                                                 | 可信的 Next.js、Express 5 或 Hono 4 项目和[支持的助手](ai-tools.md)                                        |
| 开发自己的后端计费逻辑           | [Node.js SDK](https://onepay.runs-at.dev/marketplace#node) · [Python SDK](https://onepay.runs-at.dev/marketplace#python) | 服务端环境和 `op_test_` 项目测试密钥                                                                       |

点 **查看接入步骤**，确认运行目录和环境要求，再点 **复制命令**。浏览器禁用剪贴板时可以手动选中复制。每个条目都有独立地址，可以把带有 `#react` 等标记的完整链接分享给同事。搜索和筛选在浏览器内完成，关闭详情后保留当前筛选。

## 跑通第一个示例

1. 在空目录运行 [CopyLab](https://onepay.runs-at.dev/marketplace#copylab) 中的命令。检查生成的 `copylab-onepay/paid` 目录里的代码和安装脚本。
2. 在这个目录依次运行 `npm install` 和 `npm run dev`。打开 [本机 CopyLab](http://127.0.0.1:3192/)，点 **精简文案** 用掉免费额度。
3. 点 **换个示例**，再点 **精简文案**，选择支付宝或 Creem 并确认模拟支付。原任务会自动完成。[本机订单页](http://127.0.0.1:3192/onepay) 应显示剩余 19 次。

所有市场示例均用于模拟支付。网页只展示和复制命令，不会自动安装软件、运行项目或登录支付账户。请勿在提示词、前端源码或分享链接里粘贴项目密钥与真实支付凭据。组件只接收公开支付链接，服务端密钥留在后端。请勿基于模拟订单发放真实商品或服务。

## 版本和源码

| 需要的文件 | 对应发布页 | 使用说明 |
| --- | --- | --- |
| CLI 2.1.0 的 `cli.tgz` | [v2.1.0](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0) | [CLI 快速入门与校验](cli.md) |
| VS Code 扩展 `onepay-connect-0.2.0.vsix` | [v2.1.0](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0) | [插件与本机仓库配置](../packages/vscode/README.md) |
| 收银台组件和 SDK | [v2.0.0](https://github.com/EthanAlgoX/onepay/releases/tag/v2.0.0) | [React 与 Vue](../packages/checkout/README.md) · [Node.js SDK](../packages/sdk/README.md) · [Python SDK](../packages/python/README.md) |

官网的 `/cli.tgz` 短地址随版本更新。需要固定版本时，请从上表对应发布页下载并使用同一版本的 `SHA256SUMS` 核对文件。

维护目录时，编辑 [Marketplace.tsx](../cloud/edge/Marketplace.tsx)，同步更新[浏览器测试](../tests-v4/marketplace-browser.mjs)，按[静态站验收说明](../deploy/marketing/README.md#本地构建与验收)核对中英文链接和命令。公开目录由代码维护，不接受第三方上传或远程脚本。
