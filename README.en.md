<h1 align="center"><img src="app/icon.svg" width="34" alt=""> OnePay</h1>

<p align="center"><strong>Add a free trial and paid credits to an existing AI app with one pricing prompt.</strong></p>

<p align="center">
  <a href="https://ethanalgox.github.io/onepay/"><strong>Try the demo</strong></a> ·
  <a href="https://onepay.runs-at.dev/en/start">Generate a command</a> ·
  <a href="https://onepay.runs-at.dev/en">Website</a> ·
  <a href="https://onepay.runs-at.dev/en/pricing">Pricing</a> ·
  <a href="https://onepay.runs-at.dev/en/marketplace">Marketplace</a> ·
  <a href="https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0">Downloads</a> ·
  <a href="https://onepay.runs-at.dev/docs">Developer docs (中文)</a> ·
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

OnePay makes a **separate copy** of your Next.js, Express or Hono app and adds a credit check to one endpoint. When a user runs out of credits, they can buy a pack and finish the task they started. Your original project stays intact.

> **Simulated payments**　The demo, quick start and public beta require no payment account or card. Use sample data. Never deliver real goods or paid services based on a simulated order.

## Try a checkout

Open the [CopyLab tutorial](https://ethanalgox.github.io/onepay/) with the default prices. No sign-in or installation is required. The interface is in Chinese.

1. Click **精简文案** (rewrite) to use the free credit. When the next sample appears, click again to open checkout.
2. Choose **支付宝** (Alipay) or **Creem** and click **确认模拟支付** (confirm). The second rewrite finishes automatically. It uses one of the 20 credits you bought, leaving **19**.
3. In **订单明细** (orders), click **模拟退款** (refund). The 19 unused credits disappear and the completed result stays visible. Reload to reset.

To change prices or choose **月订阅** (monthly), open the [pricing preview](https://onepay.runs-at.dev/demo). That page lets you try a purchase and see the balance change without running a rewrite.

## Quick start

**New in v2.1** · [Generate a command](https://onepay.runs-at.dev/en/start) from a pricing prompt or try the bundled CopyLab demo below in an empty directory. You need Node.js 22.13+ and npm.

```sh
npx https://onepay.runs-at.dev/cli.tgz integrate --demo --prompt "Give each user 3 free uses, then 20 credits for CNY 19.90 via Alipay or USD 4.99 via Creem." --json
```

[![OnePay quick start showing a pricing prompt, the generated command and the local JSON result checker](docs/images/quick-start.en.png)](https://onepay.runs-at.dev/en/start)

- **Check the result.** Paste the JSON back into the wizard to compare the prices, route, source snapshot check and both simulations. The CLI leaves the app stopped. Review `copylab-onepay/paid/onepay/README.md` before starting it.
- **Use your app.** Run the command without `--demo` in a trusted Next.js, Express or Hono project. For multiple endpoints, select one with `--route /api/rewrite`. Find the separate copy in `../<project>-onepay/paid`.
- **Run it again.** Use `--check` for a preflight or `--verify` to verify an existing copy. Differences stop the command. Add `--name demo2` to create a fresh copy.

[English guide](docs/guide.en.md) · [VS Code extension](packages/vscode/README.md) · [Download CLI, VSIX and checksums](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0)

### Choose another path

| Goal | Start here |
| --- | --- |
| Find an example or a package for your stack | [Browse the developer marketplace](https://onepay.runs-at.dev/en/marketplace) |
| Add billing with a coding assistant | [Configure your tool](#connect-an-ai-coding-tool) · [Verify and recover a copy](docs/agent-repair.md) |
| Embed a checkout on an existing website | [Brand and embed a checkout](#brand-and-embed-a-checkout) |
| Meter a Python endpoint | [Flask and FastAPI examples](packages/python/README.md#flask-和-fastapi) |
| Run CopyLab without an AI client | [Generate a demo](#run-copylab-locally) · [Full workbench](#try-the-nextjs-workbench) |
| View hosted reports or try WeChat Pay and monthly plans | [Public beta](#try-the-public-beta) |
| Review a merchant application or check refunds | [Onboarding](docs/enrollment.md) · [Refunds](docs/refunds.md) · [Reconciliation](docs/reconciliation.md) |
| Connect an existing backend or host the service | [SDKs and deployment](#sdks-and-deployment) |

### Connect a project with an AI assistant

With Git and Node.js 22.13 or newer, try the bundled CopyLab first.

```sh
git clone --branch v2.1.0 --depth 1 https://github.com/EthanAlgoX/onepay.git
cd onepay
npm run ai:install -- codex --deps
```

Open the printed workspace in Codex CLI. Review and trust the MCP configuration. You can also replace `codex` with `cursor`, `claude` or `gemini`.

> Check the current project with onepay_plan, then use onepay_integrate to generate and verify a separate test copy. Use the pricing prompt “每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。” Keep the source unchanged. Do not run the app or make a purchase.

| Task | How |
| --- | --- |
| [Install or repair a workspace](docs/ai-install.md) | Add `--name blog --project "/path/to/app" --route /api/rewrite` for your app. Use `--doctor`, `--repair` and `--undo` with the same client and workspace name. |
| [Self-host the test API](docs/self-deploy.md) | Run `npm run deploy:self -- serve` and visit the [local console](http://127.0.0.1:8787/portal). The [deployment wizard](https://onepay.runs-at.dev/deploy) also covers Docker, domains and snapshots. |
| [Rehearse payment failures](docs/payment-recovery.md) | Run seven isolated checks. Self-hosted Creem merchants can also read verified order changes and retry failed checks with the Node.js SDK. |
| [Review growth and renewals](docs/ops-growth.md) | Compare test conversions and renewal rates, review expiring plans and estimate revenue after referral rewards. |

[![Deployment wizard for local Node, Docker and private beta servers](docs/images/self-deploy.png)](https://onepay.runs-at.dev/deploy)

### Run your first test order

[Sign up by email](https://onepay.runs-at.dev/signup). In the [merchant console](https://onepay.runs-at.dev/merchant), choose **AI 文案**, create a test project and store its test key privately. Click **一键验收全部渠道** to check Alipay and Creem in isolation. Your project balance stays unchanged.

Under **模拟首单**, choose Creem and confirm a simulated US$4.99 purchase. CopyLab should show **23 uses left**. You keep all 3 free uses and gain 20 paid uses. [Follow the walkthrough](docs/first-sale.md).

[![Review the two simulated channels and confirm a test order](docs/images/first-sale.png)](https://onepay.runs-at.dev/merchant#first-sale)

| Next step | Where to go |
| --- | --- |
| Connect an existing POST route | [Generate an AI task](docs/agent-handoff.md) for your framework and assistant. Copy or download the task and check the MCP result locally. |
| Find changes in net revenue | [Compare projects](docs/merchant-insights.md) by currency and period, review refunds and export a CSV. |
| Set simulated fees and rewards | [Operator settings](docs/commercial.md) preview changes for future projects and referral signups. Existing records keep their rates. |

### Check a refund

Sign in to the [merchant console](https://onepay.runs-at.dev/merchant), choose a test project and open **支付环境** to check its environment. Use sample data. The console is in Chinese.

1. **Create a simulated sale.** Buy a US$4.99 credit pack via the mock Creem checkout. Close the statement and download its CSV. At the default fee rate, the sale nets US$4.94.
2. **[Preview a full refund](docs/refunds.md).** Find the order in **退款管理**. Check the unused credits and US$0.05 fee reversal, select a reason and confirm.
3. **[Reconcile the batches](docs/reconciliation.md).** Post the refund and click **开始核对**. The two movements net to zero. Select the original batch CSV for a row-by-row check in your browser. The file stays on your device.

[![Reconciliation view with separate CNY and USD totals and local CSV comparison](docs/images/reconciliation.png)](https://onepay.runs-at.dev/merchant#reconciliation)

You can also [submit a sample product for review](docs/enrollment.md). Approval keeps payments simulated. Self-hosting operators should review the [payment environment upgrade notes](docs/payment-environment.md#upgrade-notes) before updating an existing database.

### Find an example for your stack

The [developer marketplace](https://onepay.runs-at.dev/en/marketplace) includes nine examples, components and tools. Search by framework, open the setup steps and copy the command to run locally. Try [CopyLab](https://onepay.runs-at.dev/en/marketplace#copylab) for a complete demo, or add a [React](https://onepay.runs-at.dev/en/marketplace#react) or [Vue](https://onepay.runs-at.dev/en/marketplace#vue) checkout to your site.

| Goal | What to try |
| --- | --- |
| Simulate prepaid API usage | [Add ¥1 in test funds](https://onepay.runs-at.dev/usage) and enable prepaid mode. The first 100 units per UTC month are free. Unit 101 leaves ¥0.99. [Handling 429 responses](docs/api-meter.md) |
| Schedule a discount | Open [payment links](https://onepay.runs-at.dev/merchant#links) and select **优惠活动**. Set a 20% discount and an end time. Preview ¥19.90 → ¥15.92, pause the offer and compare currency totals. [Walkthrough](docs/campaigns.md) |
| Try a larger project limit | [Choose Pro](https://onepay.runs-at.dev/plans) for 30 days or for the account lifetime. Both raise the limit from 10 to 30 projects. Renew manually after expiry. Existing projects stay available. |
| Track unusual activity | Enable one-minute refresh in the operator console. On a host you manage, run `npm run ops:alerts` to record new, ongoing and resolved alerts. [Scheduling and optional notifications](docs/alerts.md) |

<details>
<summary>Preview the merchant console (Chinese)</summary>

[![A ¥1 test deposit leaves ¥0.99 after one extra API unit](docs/images/api-wallet.png)](docs/api-meter.md)
[![Pro for 30 days with manual renewal](docs/images/term-plan.png)](https://onepay.runs-at.dev/plans)

</details>

### Install a package

The v2.0.0 release includes Node.js SDK 0.11.0, Python SDK 0.10.0 and checkout components 0.1.0. These [v2.0.0 downloads](https://github.com/EthanAlgoX/onepay/releases/tag/v2.0.0) come from GitHub Releases. Publication to npm and PyPI is pending. Keep project keys on your server. [Checksums](https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/SHA256SUMS)

```sh
# React or Vue checkout
npm install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-checkout-0.1.0.tgz

# Node.js backend
npm install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-sdk-0.11.0.tgz

# Python virtual environment
python3 -m pip install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay_dev-0.10.0-py3-none-any.whl
```

### Connect an AI coding tool

**1. Run this in your app’s root directory.** You need [Node.js](https://nodejs.org/en/download/) 22.13+, npm and a trusted [Next.js, Express 5 or Hono 4 project](#supported-projects).

```sh
npx https://onepay.runs-at.dev/cli.tgz init
```

> The short URL points to [GitHub v2.1.0](https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0), where you can also download `cli.tgz`. You can omit `init`. Keep the full URL because the npm package named `onepay` belongs to a different project.

Choose **Cursor, Claude Code, Codex CLI or Gemini CLI** and select a POST endpoint if prompted. You can also pass both choices directly, e.g. `--client codex --route /api/rewrite`. To skip the assistant, choose **直接生成副本** (generate a copy), press Enter for the sample prices and go to step 3.

**2. Open the workspace and send the pricing prompt.** For a project directory named `my-app`, start your client in the adjacent `my-app-onepay/workspace` directory. Review and allow the local `onepay-connect` MCP server. Keep credentials out of chat.

Use this Chinese prompt as written. It asks the assistant to check the project first, then create a copy with one free use and a 20-credit pack at ¥19.90 or US$4.99.

```text
请先调用 onepay_check_connect，
通过后调用 onepay_connect，
只生成独立的模拟收费副本。
每人终身免费 1 次，每包 20 次，
国内支付宝 19.90 元，
海外 Creem 4.99 美元。
```

**3. Inspect the copy.** When the assistant returns `verified: true` or the terminal shows **已验证独立副本** (copy verified), open `my-app-onepay/paid`. OnePay never runs your app during setup. Review its `onepay/README.md`, code and install scripts before running it with your usual commands. Your code may still call external services.

If you see `bridge: false`, follow the copy's instructions to add the checkout dialog manually or visit `/onepay` in the running copy to simulate a purchase.

<details>
<summary>Generate a copy directly, reuse the CLI or automate setup</summary>

Run this in your app’s root directory to apply the same simulated pricing directly.

```sh
npx https://onepay.runs-at.dev/cli.tgz init --prompt '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

OnePay preserves existing directories. Append `--name demo2` to create `my-app-onepay-demo2`. You can also [configure your client from source](docs/ai-tools.md).

For frequent use, install once with `npm install -g https://onepay.runs-at.dev/cli.tgz`, then run `onepay init` in any supported app.

The [automation guide](docs/cli.md) covers listing routes with `onepay inspect --json`, checking a pricing prompt from stdin without writing files with `onepay init --prompt - --check --json`, and running `onepay verify --json` inside the generated copy.

</details>

**Generate and verify a copy in one step.** Configure the [MCP workflow](docs/agent-repair.md) from source, with separate input and output directories. The workflow checks the generated files against the current source and stops if the two diverge.

> Use `onepay_integrate` to create a separate copy with simulated billing and verify it. Use this price rule exactly. 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

**Verify and recover a generated app.** You can also configure a separate recovery directory. Ask your assistant to use `onepay_plan`, create a copy with `onepay_apply` and check it with `onepay_verify`. If a copy is damaged, `onepay_repair` can rebuild it in a separate folder while preserving the original files. Verification inspects files and simulates both channels in memory without executing your application. Use the separate workflow MCP server for recovery tools. The CLI also offers standalone verification with `integrate --verify`.

### Run CopyLab locally

To try the bundled sample without a project or AI client, use Node.js 22.13+ and npm in an empty directory.

```sh
npx https://onepay.runs-at.dev/cli.tgz init --demo
```

Review the code and install scripts in `copylab-onepay/paid` before starting the copy.

```sh
cd copylab-onepay/paid
npm install
npm run dev
```

Open [CopyLab](http://127.0.0.1:3192/). Click **精简文案**, **换个示例** (change example), then **精简文案** again. Confirm the simulated payment and check [orders](http://127.0.0.1:3192/onepay) for 19 credits. Press Ctrl+C to stop.

### Try the Next.js workbench

The workbench lets you preview changes, download a copy and manage orders in your browser. With Node.js 22.13+ and npm installed, [download the ZIP](https://github.com/EthanAlgoX/onepay/archive/refs/heads/main.zip) and open a terminal in the extracted OnePay root containing `package.json`. Stop any CopyLab process using port 3192 first.

```sh
npm ci
npm run build
npm run showcase
```

Open the [local wizard](http://127.0.0.1:3188/connect) to select your Next.js project or try a simulated purchase in [CopyLab](http://127.0.0.1:3192/). Keep the workbench on your machine. Reloading keeps your balance. Start a fresh private browser session to try the free credit again. Press Ctrl+C to stop.

[52-second walkthrough](docs/onepay-demo.mp4) · [Command line](docs/guide.en.md#command-line) · [Orders and refunds](docs/guide.en.md#review-orders-and-refunds-in-the-local-workbench)

### Try the public beta

The local demo supports simulated Alipay and Creem credit packs. The [public beta](https://onepay.runs-at.dev/) adds WeChat Pay, manually renewed monthly plans and persistent project reports. The trial credit never resets and subscriptions never charge automatically.

1. Check your offer in the [pricing preview](https://onepay.runs-at.dev/demo). Click **免费创建项目** (create project), sign in with email or ChatGPT, name your project and save it.
2. Save the project key when it appears. Keep it on the server and out of prompts, frontend code and Git.
3. In the [merchant console](https://onepay.runs-at.dev/merchant), click **一键验收全部渠道** (check all channels). Each channel gets its own temporary ledger to test a purchase, one credit and a retry. Look for **已通过 2 / 2**, **3 / 3** or **4 / 4**. Your project balance stays unchanged.
4. To record a test order, run two CopyLab rewrites with the default offer, choose Creem and confirm the simulated purchase. To [connect your Next.js app](docs/guide.en.md#bind-a-public-beta-project), choose **接入应用** in the [integration wizard](https://onepay.runs-at.dev/developer).

To test routing, create a project with **图像生成** (image generation). Open **预览 AI 选渠道**. In CNY the buyer can choose Alipay or WeChat Pay. In USD the only matching channel is Creem. This preview creates no orders. With the [MCP server from source](packages/mcp/README.md), try asking your assistant:

> Use `onepay_select_channel` to check which channels accept CNY for this project. If there are several, ask me to choose. Do not create an order.

[![Three channels verified on an isolated ledger. The USD preview selects Creem at $5.99.](docs/images/channel-preview.png)](https://onepay.runs-at.dev/merchant)

**Try all four channels.** Select **双美元渠道** in the [demo](https://onepay.runs-at.dev/demo), click **免费创建项目**, then add **加微信支付** in the merchant console. Alipay and WeChat Pay use CNY. Creem and Stripe share a USD price. Existing projects keep their channels. Use [Connect from source](packages/mcp/README.md) for a Stripe project. The `integrate` command simulates Alipay and Creem only.

**Rehearse a fee settlement.** Click **生成对账单** to close the statement. At the default 1% rate, a $4.99 order adds a $0.05 fee. Click **申请模拟结算 USD** to submit it for operator review. Approval creates a simulated receipt. You can also enable **开启自动对账** to close a separate statement for each future payment or refund. No funds move. [View a pending request](docs/images/merchant-request.png)

| [Choose a client](https://onepay.runs-at.dev/integrations) | [Inspect a rehearsal](docs/images/developer-flow.png) |
| :---: | :---: |
| [![Local Cursor setup command and a copyable pricing prompt](docs/images/ai-integrations.png)](docs/images/ai-integrations.png) | [![The hosted wizard shows the seven steps from insufficient credits to a successful retry](docs/images/developer-flow.png)](docs/images/developer-flow.png) |

[Merchant console](https://onepay.runs-at.dev/merchant) · [Pricing](https://onepay.runs-at.dev/en/pricing) · [Plans](https://onepay.runs-at.dev/plans) · [Usage](https://onepay.runs-at.dev/usage) · [Sales](https://onepay.runs-at.dev/analytics) · [Referrals](https://onepay.runs-at.dev/referrals)

### Share a checkout and try a coupon

The public beta lets multiple testers use the same payment link. Buyers can try it without a OnePay account or payment credentials.

1. Pick a project in the [merchant console](https://onepay.runs-at.dev/merchant#links). Expand **支付链接与优惠码**, click **创建支付链接** and then **复制链接**.
2. Select **优惠码** and create `WELCOME20` for **20% off**, limited to one redemption.
3. Open the link on a phone, choose Alipay, enter the code and preview the total. The default offer shows **¥19.90 − ¥3.98 = ¥15.92**. Confirm the simulated payment. Back in the console, click **刷新订单** to see the order and **刷新列表** to check usage.

<table>
<tr><th>Merchant settings</th><th>Buyer preview</th></tr>
<tr><td width="79%"><a href="docs/images/merchant-links.png"><img alt="Two purchases and one coupon redemption" src="docs/images/merchant-links.png"></a></td><td><a href="docs/images/link-preview.png"><img alt="Mobile preview of a simulated ¥15.92 Alipay checkout" src="docs/images/link-preview.png"></a></td></tr>
</table>

- **Guest identity** uses a browser cookie. To grant test credits to a signed-in app user, [create an order on your server](https://onepay.runs-at.dev/docs#api).
- **Discounts** apply to the simulated amount used for fees. Only successful orders use a slot. Refunds leave that count unchanged.
- **Monthly plans** support order lookup, CSV export and cancellation at period end. Renewals are manual. The platform operator can view payments and refunds by currency over 7 or 30 days. [Merchant and operator guide (中文)](deploy/sites/public-beta.md)

### Brand and embed a checkout

To embed checkout, use a plain HTML iframe or [install the React or Vue component](#install-a-package).

1. Open [brand settings](https://onepay.runs-at.dev/merchant#brand), enter a name and optional description, choose a color and click **保存品牌**.
2. In [payment links](https://onepay.runs-at.dev/merchant#links), create a link. Choose HTML, React or Vue 3 under **组件框架**, then click **复制嵌入代码**. Paste the snippet into an HTTPS page or save it as a [component](packages/checkout/README.md).
3. Choose a channel, apply a coupon and preview the price in the widget. Click **前往 OnePay 确认** to confirm the simulated purchase in a separate tab. Refresh the order list in the merchant console.

<table>
<tr><th>Merchant brand settings</th><th>Embedded price preview</th></tr>
<tr><td width="74%"><a href="docs/images/checkout-brand.png"><img src="docs/images/checkout-brand.png" alt="Merchant previewing a green checkout theme"></a></td><td><a href="docs/images/embed-preview.png"><img src="docs/images/embed-preview.png" alt="Embedded simulated checkout showing a discount from $4.99 to $3.99"></a></td></tr>
</table>

The widget uses anonymous test buyers. Previewing a price consumes no slots. Use the server API to credit a specific app account. Operators can [review unusual orders](deploy/sites/public-beta.md#复核异常订单) and [configure volume discounts](deploy/sites/public-beta.md#设置阶梯费率). The default fixed rate remains 1%.

For a white-label checkout, choose **白标收银台** in the brand settings. To serve payment links on your own subdomain, verify the DNS TXT record and deploy the downloaded Worker in your own Cloudflare account. [Domain setup](docs/custom-domain.md)

### Control API usage and inspect revenue

The [usage page](https://onepay.runs-at.dev/usage) shows each project's monthly simulation. A new API order or reservation counts as one unit. Replays do not count twice. The first 100 units each UTC month are included. Each additional unit adds ¥0.01 to the estimate. Set a cap of zero to block new orders and reservations, or leave it blank for no cap. No money is collected. [Meter details](docs/api-meter.md)

[![API statement with two units used and a monthly limit of two](docs/images/api-meter.png)](docs/api-meter.md)

Operators can compare platform revenue over 7 or 30 days by currency, review refunds and referrals, and download a CSV. Simulated API estimates are excluded. [Calculation guide](docs/revenue.md)

[![Simulated USD fee income with refunds and subscription adjustments](docs/images/ops-revenue.png)](docs/revenue.md)

### Diagnostics, events and reports

Run a read-only check from your original app or a generated copy. The first `npx` run downloads the CLI.

```sh
npx https://onepay.runs-at.dev/cli.tgz readiness --json
```

| Task | What to look for |
| --- | --- |
| Check integration | Inspect `integrationReady`. Use `--route /api/rewrite` to select an endpoint. Generated copies also get manifest and runtime checks. |
| Test payments and refunds | In the [merchant console](https://onepay.runs-at.dev/merchant), click **运行接入诊断**. Download a redacted JSON report. The check uses temporary ledgers and sends no events. |
| Preview merchant alerts | Select **仅工作台预览** in [merchant notifications](https://onepay.runs-at.dev/merchant#notifications), save and click **生成测试预览**. Outbound mail is disabled by default. |
| Verify notifications | Enable **Webhook 事件通知**, run `npx https://onepay.runs-at.dev/cli.tgz webhook --demo`, enter your relay token and send a test event. [Configure a signed receiver](docs/webhooks.md) for business events. |
| Analyze conversion | Filter [reports](https://onepay.runs-at.dev/analytics) by project, currency and date. Compare payment and refund rates with the previous period or download the CSV. |

**Production check.** Add `--production` to the readiness command. Simulated projects return a nonzero exit code and `productionReady: false`. No check can enable live payments. [Readiness guide](docs/readiness.md)

[Diagnostic report](docs/images/merchant-diagnostics.png) · [Webhook delivery](docs/images/merchant-webhooks.png) · [Conversion report](docs/images/merchant-analytics.png)

## Supported projects

The CLI protects one static POST endpoint at a time and uses a demo cookie to identify users by default. Dynamic routes, streaming, uploads and existing payment logic need manual integration.

| Framework | Supported endpoint | Testing |
| --- | --- | --- |
| Next.js App Router | TypeScript on Node.js, e.g. `app/api/rewrite/route.ts`. Non-streaming JSON or plain text, up to 1 MiB each way | Local simulation, optional [cloud connection](docs/guide.en.md#bind-a-public-beta-project) or [server-verified identity](docs/guide.md#使用已有登录系统) |
| Express 5 | Respond with `res.json()`, e.g. `app.post('/api/rewrite', (req, res) => res.json({ ok: true }))` | Local simulation only, cookie identity |
| Hono 4 | Respond with `c.json()` or `c.text()`, e.g. `app.post('/api/rewrite', c => c.text('ok'))` | Local simulation only, cookie identity |

- **Express and Hono** require Node.js ESM. Use a top-level route with an inline handler. The CLI checks `app`, `server`, `index` and `main` entry files in the project root or `src/`. Supported extensions are `.js`, `.mjs`, `.ts` and `.mts`. The CLI can add the checkout dialog to a simple same-origin `public/index.html`. For other pages, follow the instructions in the copy to include the script.
- **Resuming the task** requires a same-origin `fetch` for the automatic dialog. A `402` response pauses the request. Keep the tab open so the page can retry with the same task ID after checkout. Only successful tasks consume credits. [Checkout details](docs/guide.en.md#what-happens-at-checkout)

## SDKs and deployment

| Topic | Resources |
| --- | --- |
| Backend | [Node.js SDK](packages/sdk) · [Python SDK](packages/python) · [Fetch / Express](docs/guide.en.md#protect-a-fetch-or-express-route) · [OpenAPI](cloud/openapi.json) |
| Developer tools | [CLI and automation](docs/cli.md) · [MCP server](packages/mcp) · [VS Code](packages/vscode) · [Agent skill](.agents/skills/add-billing/SKILL.md) |
| Self-hosting | [Local API](docs/guide.en.md#run-the-api-demo) · [Portal](docs/guide.en.md#start-the-portal) · [Docker](docs/guide.en.md#self-host-the-simulator) · [Invite-only beta](deploy/beta) |
| Operations | [Merchant onboarding](docs/guide.en.md#test-store-onboarding-and-commission-reporting) · [Statements](docs/settlements.md) · [Fees](docs/fees.md) |

**Can I take real payments?** The public beta only simulates payments. The self-hosted service supports a separate [Creem merchant integration](docs/direct.md) with live mode disabled by default. Merchants verify payments and fulfill orders. OnePay does not automatically transfer or split funds. [Sandbox guide](SANDBOX.md)

[Full English guide](docs/guide.en.md) · [Contributing](CONTRIBUTING.md) · [Report an issue](https://github.com/EthanAlgoX/onepay/issues) · [MIT license](LICENSE)
