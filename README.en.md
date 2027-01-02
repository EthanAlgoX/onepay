<h1 align="center"><img src="app/icon.svg" width="34" alt=""> OnePay</h1>

<p align="center"><strong>Add a free trial and paid credits to an existing AI app with one pricing prompt.</strong></p>

<p align="center">
  <a href="https://ethanalgox.github.io/onepay/"><strong>Try the demo</strong></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="https://onepay.runs-at.dev/">Website</a> ·
  <a href="docs/guide.en.md">Full guide</a> ·
  <a href="README.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml"><img alt="Verify OnePay" src="https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml/badge.svg?branch=main"></a>
  <a href="package.json"><img alt="Node.js 22.13 or later" src="https://img.shields.io/badge/Node.js-22.13%2B-147d64"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-5946ef"></a>
</p>

<a href="https://ethanalgox.github.io/onepay/">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/images/billing-flow.en.mobile.svg">
    <img src="docs/images/billing-flow.en.svg" width="100%" alt="One free rewrite, then a simulated purchase of 20 credits for ¥19.90 via Alipay or $4.99 via Creem. The pending rewrite uses one credit, leaving 19.">
  </picture>
</a>

OnePay makes a **separate copy** of your Next.js app and adds a credit check to one endpoint. When a user runs out of credits, they can buy a pack and finish the task they started. Your original project stays intact.

> **Simulated payments**　The demo, quick start and public beta require no payment account or card. Use sample data. Never deliver real goods or paid services based on a simulated order.

## Try a checkout

Open the [CopyLab tutorial](https://ethanalgox.github.io/onepay/) with the default prices. No sign-in or installation is required. The interface is in Chinese.

1. Click **精简文案** (rewrite) to use the free credit. When the next sample appears, click again to open checkout.
2. Choose **支付宝** (Alipay) or **Creem** and click **确认模拟支付** (confirm). The second rewrite finishes automatically. It uses one of the 20 credits you bought, leaving **19**.
3. In **订单明细** (orders), click **模拟退款** (refund). The 19 unused credits disappear and the completed result stays visible. Reload to reset.

To change prices or choose **月订阅** (monthly), open the [pricing preview](https://onepay.runs-at.dev/demo). That page lets you try a purchase and see the balance change without running a rewrite.

## Quick start

| Goal | Start here |
| --- | --- |
| Add billing with a coding assistant | [Configure your tool](#connect-an-ai-coding-tool) |
| Run CopyLab without an AI client | [Local workbench](#try-the-nextjs-workbench) |
| View hosted reports or try WeChat Pay and monthly plans | [Public beta](#try-the-public-beta) |
| Connect an existing backend or host the service | [SDKs and deployment](#sdks-and-deployment) |

### Connect an AI coding tool

Use **Node.js 22.13+**, npm and a trusted TypeScript Next.js App Router project. [Check compatibility](#supported-projects). To try the bundled CopyLab example, omit `--ask` in step 2.

**1. Install OnePay.** [Download the source ZIP](https://github.com/EthanAlgoX/onepay/archive/refs/heads/main.zip) and extract it outside your app directory. Open a terminal in the fresh **OnePay root** and install the dependencies.

```sh
npm ci
cd packages/mcp
npm ci --ignore-scripts
cd ../..
```

**2. Run one command for your client.** Enter your project path. If multiple POST endpoints qualify, choose one by number. Other routes stay unchanged. Press Enter at the selection prompt to cancel.

| [Client](https://onepay.runs-at.dev/integrations) | Run from OnePay |
| --- | --- |
| Cursor | `npm run ai -- cursor --ask` |
| Claude Code | `npm run ai -- claude --ask` |
| Codex CLI | `npm run ai -- codex --ask` |
| Gemini CLI | `npm run ai -- gemini --ask` |

**3. Send the pricing prompt.** Start your client in the workspace printed by the setup command. For example, run `cd build/onepay-codex` from the OnePay root, then `codex`. Review and allow the local `onepay-connect` MCP server. Keep credentials out of chat.

Use this Chinese prompt as written. It asks the assistant to check the project first, then create a copy with one free use and a 20-credit pack at ¥19.90 or US$4.99.

```text
请先调用 onepay_check_connect，
通过后调用 onepay_connect，
只生成独立的模拟收费副本。
每人终身免费 1 次，每包 20 次，
国内支付宝 19.90 元，
海外 Creem 4.99 美元。
```

**4. Inspect the copy.** After `verified: true`, return to the OnePay root and find the output, such as `build/paid-codex`. Review its `onepay/README.md`, code and install scripts before running it with your app's usual commands. Your own code may still call external services.

If you see `bridge: false`, follow the copy's instructions to add the checkout dialog manually or visit `/onepay` in the running copy to simulate a purchase.

<details>
<summary>Run the bundled CopyLab example or generate another copy</summary>

If you ran `npm run ai -- codex` and the assistant generated the sample copy, run the following from the OnePay root. Substitute the output directory for your client.

```sh
cd build/paid-codex
npm install
npm run dev
```

Open [CopyLab](http://127.0.0.1:3192/). Click **精简文案**, **换个示例** (change example), then **精简文案** again. Confirm the simulated payment and check [orders](http://127.0.0.1:3192/onepay) for 19 credits. Press Ctrl+C to stop.

OnePay will not overwrite an existing copy. From the OnePay root, append `--name demo2` to the setup command for a fresh workspace. [Setup and removal](docs/ai-tools.md#重试与移除)

</details>

### Try the Next.js workbench

You can run this example independently. Install [Node.js](https://nodejs.org/en/download/) 22.13+ and npm, [download the ZIP](https://github.com/EthanAlgoX/onepay/archive/refs/heads/main.zip) and open a terminal in the extracted OnePay root containing `package.json`. Stop any CopyLab process using port 3192 first.

```sh
npm ci
npm run build
npm run showcase
```

Open [CopyLab](http://127.0.0.1:3192/). Click **精简文案**, **换个示例**, then **精简文案** again and confirm a simulated purchase. To preview changes to your own project and download a copy, open the [local wizard](http://127.0.0.1:3188/connect). Keep the workbench on your machine. Reloading keeps your balance. Start a fresh private browser session to try the free credit again. Press Ctrl+C to stop.

[52-second walkthrough](docs/onepay-demo.mp4) · [Command line](docs/guide.en.md#command-line) · [Orders and refunds](docs/guide.en.md#review-orders-and-refunds-in-the-local-workbench)

### Try the public beta

The local demo supports simulated Alipay and Creem credit packs. The [public beta](https://onepay.runs-at.dev/) adds WeChat Pay, manually renewed monthly plans and persistent project reports. The trial credit never resets and subscriptions never charge automatically.

1. Check your offer in the [pricing preview](https://onepay.runs-at.dev/demo). Click **免费创建项目** (create project), sign in with email or ChatGPT, name your project and save it.
2. Save the project key when it appears. Keep it on the server and out of prompts, frontend code and Git.
3. For a recorded test order, use the default offer in the [merchant console](https://onepay.runs-at.dev/merchant), run two rewrites and confirm the simulated purchase. You can now inspect or refund that order.
4. For an isolated rehearsal, select a project in the [integration wizard](https://onepay.runs-at.dev/developer) and click **运行演练**. This leaves the project ledger unchanged. Choose **接入应用** to [connect your app](docs/guide.en.md#bind-a-public-beta-project).

| [Choose a client](https://onepay.runs-at.dev/integrations) | [Inspect a rehearsal](docs/images/developer-flow.png) |
| :---: | :---: |
| [![Local Cursor setup command and a copyable pricing prompt](docs/images/ai-integrations.png)](docs/images/ai-integrations.png) | [![The hosted wizard shows the seven steps from insufficient credits to a successful retry](docs/images/developer-flow.png)](docs/images/developer-flow.png) |

[Merchant console](https://onepay.runs-at.dev/merchant) · [Pricing](https://onepay.runs-at.dev/pricing) · [Plans](https://onepay.runs-at.dev/plans) · [Usage](https://onepay.runs-at.dev/usage) · [Sales](https://onepay.runs-at.dev/analytics) · [Referrals](https://onepay.runs-at.dev/referrals)

## Supported projects

- **Automatic integration** supports one static POST endpoint at a time, such as `app/api/rewrite/route.ts`, in a TypeScript Next.js App Router project running on Node.js. Requests and responses must be non-streaming JSON or plain text, up to 1 MiB each.
- **Manual integration** is needed for dynamic routes, streaming, uploads or existing payment logic. The default cookie identity is for demos. Use a [server-verified identity](docs/guide.md#使用已有登录系统) for signed-in users.
- **Resuming the task** requires a same-origin `fetch` for the automatic dialog. A `402` response pauses the request. Keep the tab open so the page can retry with the same task ID after checkout. Only successful tasks consume credits. [Checkout details](docs/guide.en.md#what-happens-at-checkout)

## SDKs and deployment

| Topic | Resources |
| --- | --- |
| Backend | [Node.js SDK](packages/sdk) · [Python SDK](packages/python) · [Fetch / Express](docs/guide.en.md#protect-a-fetch-or-express-route) · [OpenAPI](cloud/openapi.json) |
| Developer tools | [MCP server](packages/mcp) · [VS Code](packages/vscode) · [Agent skill](.agents/skills/add-billing/SKILL.md) |
| Self-hosting | [Local API](docs/guide.en.md#run-the-api-demo) · [Portal](docs/guide.en.md#start-the-portal) · [Docker](docs/guide.en.md#self-host-the-simulator) · [Invite-only beta](deploy/beta) |
| Operations | [Merchant onboarding](docs/guide.en.md#test-store-onboarding-and-commission-reporting) · [Statements](docs/settlements.md) · [Fees](docs/fees.md) |

**Can I take real payments?** The public beta only simulates payments. The self-hosted service supports a separate [Creem merchant integration](docs/direct.md) with live mode disabled by default. Merchants verify payments and fulfill orders. OnePay does not automatically transfer or split funds. [Sandbox guide](SANDBOX.md)

[Full English guide](docs/guide.en.md) · [Contributing](CONTRIBUTING.md) · [Report an issue](https://github.com/EthanAlgoX/onepay/issues) · [MIT license](LICENSE)
