<h1 align="center"><img src="app/icon.svg" width="36" alt=""> OnePay</h1>

<p align="center"><strong>用一句话给已有的 Next.js 应用加上按次收费，在本机试完一次购买。</strong></p>

<p align="center">
  <a href="README.en.md">English</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/onepay-demo.mp4">52 秒演示</a> ·
  <a href="docs/guide.md">接入手册</a> ·
  <a href="LICENSE">MIT</a>
</p>

> 给文案精简功能加收费。每人终身免费 1 次，之后每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

OnePay 为独立开发者和小团队生成一个**带收费功能的项目副本**。它会找到要收费的接口，加入余额检查、购买弹窗和订单页，保留原工程。用户用完免费次数后，买一包就能接着完成刚才的任务。

[![CopyLab 实际操作。免费次数用尽后，用户选择 Creem 模拟购买 20 次。原任务自动完成，订单页剩余 19 次。](docs/images/checkout.gif)](docs/onepay-demo.mp4)

**v0.3 默认使用本地模拟。** 无需支付宝登录、Creem 账号、银行卡或模型密钥。示例不会扣款。正式收款、分账和实际抽佣尚未开放。

## 快速开始

安装 [Node.js](https://nodejs.org/) 22.13 或更高版本，使用自带的 npm。克隆后在仓库根目录运行以下命令。

```sh
git clone https://github.com/EthanAlgoX/onepay.git
cd onepay
npm ci
npm run build
npm run showcase
```

等两个服务启动后，按下面三步体验一次完整购买。macOS 也可以在克隆后双击「启动 OnePay.command」。

1. 打开 [CopyLab 文案工具](http://127.0.0.1:3192/)，点击 **精简文案**，用掉 1 次免费额度。
2. 点击 **换个示例 → 精简文案**。出现购买弹窗后，选支付宝或 Creem，点击 **确认模拟支付**。
3. 保持原页面打开，等待第二份结果出现。打开 [次数与订单](http://127.0.0.1:3192/onepay)，你会看到 **20 次中还剩 19 次**。

想从头再试一次，可以打开新的无痕窗口。按 Ctrl+C 可停止两个服务。

## 给自己的项目接入

你可以用编程助手、网页或命令行。三种方式都生成新副本，方便先检查改动，再决定怎么合入你的项目。

| 你想做什么 | 从哪里开始 |
| --- | --- |
| 让 AI 编程助手改代码 | 在支持项目技能的助手里打开此仓库，调用 [`$add-billing`](.agents/skills/add-billing/SKILL.md)，复制下方提示词 |
| 自己选一个接口 | 打开 [接入项目](http://127.0.0.1:3188/connect)，选「我的项目」，检查目录、预览改动并下载 ZIP |
| 在终端检查代码改动 | 按 [命令行示例](docs/guide.md#命令行接入) 执行 `inspect`、`plan`、`apply` 和 `verify` |
| 看订单和试算服务费 | 在 [开发者控制台](http://127.0.0.1:3188/console) 创建项目，打开测试付款页，或 [连接独立副本](docs/guide.md#同步独立副本的订单) |

### 可以直接交给助手的提示词

```text
用 $add-billing 给 example/copylab 的 POST /api/rewrite 接入按次收费，每人终身免费 1 次，
之后每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元，生成独立副本并仅在本机模拟验收。
```

把 `example/copylab` 和 `/api/rewrite` 换成自己的项目路径和接口。网页和 CLI 使用本地中文规则解析次数与价格。编程助手可以帮你选择入口和检查代码，网页演示本身无需调用大模型。

| 选择接口并确认报价 | 查看订单与模拟退款 |
| :---: | :---: |
| [![接入页识别出 POST /api/rewrite，并从一句话中提取免费次数、每包次数和两地价格](docs/images/connect.png)](docs/images/connect.png) | [![控制台分开显示人民币与美元订单、试算服务费和未用次数](docs/images/console.png)](docs/images/console.png) |
| 修改指令就能预览次数和价格 | 可按渠道筛选、导出 CSV、退回未使用的额度 |

## 购买后，原任务怎么继续？

以一次文案精简为例。服务端先查余额，次数不足就返回 HTTP `402`，暂不执行这次精简。页面保留原请求并打开购买弹窗。购买确认后，页面用**同一个任务号**重试一次。

| 当用户…… | OnePay 的处理 |
| --- | --- |
| 成功精简一次 | 保存结果，扣 1 次 |
| 遇到接口报错 | 这次不扣额度 |
| 用同一身份、同一任务号和相同请求重试 | 返回已保存的结果，避免重复扣次 |
| 申请模拟退款 | 收回该订单剩余次数，保留已完成的结果，并从服务费试算中移除该订单 |

控制台按币种分别计算。例如费率为 1% 时，一笔 ¥19.90 的订单试算服务费为 ¥0.20，一笔 US$4.99 的订单为 US$0.05。费率按下单时记录，两笔金额不做汇率换算。详见 [订单、退款和服务费](docs/guide.md#管理订单和退款)。

## 我的项目能用吗？

- **适合** Next.js App Router、TypeScript、Node.js 运行时。一次选择一个静态 `POST` 接口，例如 `app/api/rewrite/route.ts` 或 `src/app/api/generate/route.ts`。
- **输入与输出** 支持非流式 JSON 或纯文本，每边最多 1 MiB。自动弹窗依赖同源 `fetch`。已有账号系统可接入 [服务端身份模块](docs/guide.md#使用已有登录系统)。
- **暂不支持** 流式对话、文件上传、动态路由、订阅或周期重置。已含支付逻辑的项目会停止自动改造，避免重复计费。

OnePay 使用本机 SQLite 保存订单和任务结果。请勿将工作台暴露到公网，或提交 `.data`、`.env.local` 和密钥。项目副本中的原业务仍可能调用自己的外部服务，运行前请检查依赖、脚本和测试配置。

## 继续探索

- [接入手册](docs/guide.md) · [常见问题](docs/guide.md#常见问题) · [可选的官方沙箱联调](SANDBOX.md)
- [示例原始代码](example/copylab) · [接入生成器](lib/integration) · [运行时](adapter/runtime.ts) · [计费账本](lib/ledger.ts)
- [贡献指南](CONTRIBUTING.md) · [报告问题](https://github.com/EthanAlgoX/onepay/issues) · [MIT 许可证](LICENSE)
