[简体中文](README.md) · **English**

# OnePay

**Add a paywall to one Next.js endpoint and test it locally.** Give users a free rewrite, then offer a pack of credits when they run out. OnePay generates a separate copy of your app with a checkout dialog, a server-side balance check and an order history.

OnePay 0.3 simulates **Alipay in CNY** and **Creem in USD**. You can test a purchase, retry and refund without a merchant account, API keys or a card. No money moves.

![CopyLab opens checkout and resumes the pending rewrite after a simulated payment](docs/images/checkout.en.gif)

[52-second walkthrough](docs/onepay-demo.mp4) · [Integration guide in Chinese](docs/guide.md) · [Supported projects](#supported-projects)

## Try it locally

Use Node.js 22.13 or newer and npm.

```sh
git clone https://github.com/EthanAlgoX/onepay.git
cd onepay
npm ci
npm run build
npm run showcase
```

Wait for both servers to start. The showcase disables provider sandboxes. Press Ctrl+C to stop it.

The UI and pricing parser use Simplified Chinese. Try the bundled writing app without typing anything.

1. Open [CopyLab](http://127.0.0.1:3192/) and click **精简文案** (shorten text) to use your free credit.
2. Click **换个示例** (another example), then **精简文案** again. Choose **支付宝** (Alipay) or **Creem** and click **确认模拟支付** (confirm simulated payment).
3. Keep the page open. The pending rewrite finishes automatically. Check [credits and orders](http://127.0.0.1:3192/onepay) for **19 remaining credits** from the 20-credit pack.

Use a private browser window for a fresh demo identity.

## Add billing to an app

Pick one of the three methods below. The example grants one free use per user, then offers 20 credits for ¥19.90 or US$4.99. Keep the Chinese wording and change the numbers to experiment.

### Coding agent

Open this repository in an assistant that supports [project skills](.agents/skills/add-billing/SKILL.md) and paste this prompt.

> Use $add-billing on example/copylab to protect POST /api/rewrite with this offer — 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。 Generate a separate copy and test it locally with simulated payments only.

### Browser

Open the [project wizard](http://127.0.0.1:3188/connect). Select **我的项目** (my project), choose a folder and click **检查项目** (inspect). Pick a route, review the offer, then click **预览改动** (preview) and **下载收费副本** (download the copy).

The browser sends up to 600 filtered files totaling 12 MiB to the local server. Remove secrets and symlinks first. Review the exported files and installation scripts before running or sharing them.

### Command line

Run these commands from the repository root. For your own app, replace the project path and route. Choose a new output directory outside the source project.

```sh
offer='每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
npm run onepay -- inspect --project example/copylab
npm run onepay -- plan "$offer" --project example/copylab --route /api/rewrite
npm run onepay -- apply "$offer" --project example/copylab --route /api/rewrite --out build/copylab-paid
npm run onepay -- verify --project build/copylab-paid
```

`verify` checks file integrity. To try [the generated CopyLab app](http://127.0.0.1:3193/), review its `onepay/README.md` and run it on a separate port.

```sh
cd build/copylab-paid
npm install
npx --no-install next dev --webpack -H 127.0.0.1 -p 3193
```

## What happens at checkout?

The server checks credits before calling your handler. An empty balance returns HTTP `402` with code `ONEPAY_REQUIRED`. When the plan shows `bridge: true`, the generated UI handles same-origin `fetch` calls, opens checkout and retries once after payment. Other clients can send users to `/onepay` and retry the same request with the original `Idempotency-Key`.

OnePay deducts one credit on success. Replaying a completed request with the same identity and key returns the saved result without spending another credit.

## Review orders and refunds

Register a local test account in the [developer console](http://127.0.0.1:3188/console). Create a project and click **打开付款页** (open checkout) to try it as a separate buyer. The console tracks both currencies separately, estimates fees, exports CSV and simulates refunds.

**Generated apps have separate ledgers.** To sync a copy, create a console project with matching prices and credits. Expand **连接独立应用** (connect app), generate a key and copy the configuration line into the copy's `.env.local`. Restart the copy and keep the console running. Sync starts a fresh project ledger. Refunds remove unused credits when the buyer next connects.

| Choose the route and review the price | Compare simulated orders and fees |
| :---: | :---: |
| [![Connect a Next.js project](docs/images/connect.png)](docs/images/connect.png) | [![Local developer console](docs/images/console.png)](docs/images/console.png) |

## Supported projects

| Area | OnePay 0.3 |
| --- | --- |
| Framework | Next.js App Router, TypeScript, Node.js runtime |
| Endpoint | One static `POST` route under `app/api` or `src/app/api` |
| Payload | Non-streaming JSON or plain text, up to 1 MiB each way |
| Identity | Browser cookie or a server-side `userFor(req)` that returns a verified ID or `null`. Pass `--user-module src/lib/server-user.ts` to both `plan` and `apply` for the latter. |
| Pricing | One lifetime trial and one credit pack. No subscriptions or periodic resets. |

Keep this single-process SQLite demo local. It stores orders and task results on disk. Never publish credentials or ledger files. [Provider sandbox testing](SANDBOX.md) is optional. Live payments, payouts and commission collection are outside the scope of this release.

## Development

Run `npm run check` and `npm test`. With the showcase running, `npm run verify` tests both simulated checkout paths in the bundled Briefly app.

[Contributing (Chinese)](CONTRIBUTING.md) · [Report an issue](https://github.com/EthanAlgoX/onepay/issues) · [MIT License](LICENSE)
