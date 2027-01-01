[简体中文](README.md) · **English**

# OnePay

[![Verify OnePay](https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml) [MIT License](LICENSE)

**Give users a free trial, then offer a pack of credits when they run out.** OnePay 0.4 lets you test usage-based billing with a self-hosted API, a Node.js SDK and an MCP server for coding agents. For an existing Next.js app, the generator adds a checkout dialog, a server-side balance check and an order page to a separate copy of your project.

**All payments in the billing service are simulated.** Try Alipay in CNY or Creem in USD without a merchant account or card. You run the service on your own machine or server. This repository provides no hosted SaaS endpoint, live payments, payouts or commission collection.

[Run the API](#run-the-api) · [Try the Next.js workbench](#try-the-nextjs-workbench) · [Connect a generated copy](#connect-a-generated-copy-to-the-billing-service) · [Supported projects](#supported-projects)

![CopyLab opens checkout and resumes the pending rewrite after a simulated payment](docs/images/checkout.en.gif)

[52-second walkthrough](docs/onepay-demo.mp4) · [Workbench guide in Chinese](docs/guide.md)

## Run the API

Use Node.js 22.13 or newer and npm. The standalone billing service, SDK and command-line demo use only Node.js built-ins. You can run them before installing the Next.js or MCP dependencies.

```sh
git clone https://github.com/EthanAlgoX/onepay.git
cd onepay
npm run cloud:init
npm run cloud
```

`npm run cloud:init` generates local project and admin keys in `.data/cloud.env`. Keep that file private. Open the [service homepage](http://127.0.0.1:8787/) or [health check](http://127.0.0.1:8787/healthz). Keep the server running and open a second terminal in the repository root.

```sh
npm run cloud:demo
```

The demo spends a free credit, receives HTTP `402` on the next task, simulates a 20-credit Creem purchase and resumes the blocked task. It commits the same reservation twice. The expected final balance is **19 credits**. The script runs only against the local default test project on port 8787.

**Try the billing service in your browser.** With the API running, use `npm ci` followed by `npm run cloud:showcase`. Open [CopyLab](http://127.0.0.1:3193/) and click **精简文案**, then **换个示例** and **精简文案** again. Choose a channel, open the simulator and click **确认模拟支付**. Return to CopyLab and click **查询付款结果**. The rewrite resumes and the [orders page](http://127.0.0.1:3193/onepay) shows 19 credits.

## Connect your tools

```mermaid
flowchart LR
    App["Your backend"] --> SDK["Node.js SDK"]
    Agent["Coding agent"] -->|stdio| MCP["MCP server"]
    MCP --> SDK
    SDK --> API["OnePay REST API"]
    Client["Other server clients"] -->|HTTP| API
    Buyer["Buyer"] -->|Simulated checkout| API
    API --> DB[("SQLite")]
```

| If you want to… | Start here |
| --- | --- |
| Call the service from any backend | [OpenAPI 3.1](cloud/openapi.json) and [API guide in Chinese](docs/cloud.md) |
| Use JavaScript or TypeScript | [Node.js SDK](packages/sdk/README.md) with built-in `fetch` and type declarations |
| Ask an agent about balances and orders | [MCP server](packages/mcp/README.md) with five read-only tools by default |
| Self-host the simulator | [Deployment guide in Chinese](docs/cloud.md), [Dockerfile](Dockerfile) and [Compose](compose.yaml) |

The developer API is server-to-server. Use a **project key** in your backend and keep the admin key separate. To check an example customer's balance with the SDK, run the following at the repository root in Bash or Zsh.

```sh
node --env-file=.data/cloud.env --input-type=module <<'JS'
import { OnePay } from './packages/sdk/index.js';

const client = new OnePay({
  baseUrl: process.env.ONEPAY_BASE_URL,
  apiKey: process.env.ONEPAY_API_KEY,
});

const balance = await client.balance('demo-user');
console.log(balance.available);
JS
```

To track usage, reserve a credit with a stable customer ID and task ID. Commit after success or release on failure. On a timeout, check the existing reservation before retrying. The API manages credits. Your app still needs to prevent duplicate business operations and retain their results.

### Connect an MCP client

Run `npm --prefix packages/mcp ci` and configure your client to launch `node /absolute/path/to/onepay/packages/mcp/index.js` over stdio. Pass `ONEPAY_BASE_URL` and `ONEPAY_API_KEY` through the client's environment. Try a read-only request first.

> Check the balance for demo-user without creating an order.

Set `ONEPAY_MCP_ALLOW_WRITES=1` only if you want to enable simulated checkout creation and reservation changes. The MCP server exposes no payment confirmation, refund or admin tools.

### Self-host the simulator

To use Docker locally, stop the Node.js service on port 8787, keep the generated environment file and run the following command.

```sh
docker compose --env-file .data/cloud.env up -d --build --wait
```

Compose binds to loopback and stores the SQLite database in a named volume. It has a separate ledger from the direct Node.js process. For a remote installation, use HTTPS, set `ONEPAY_PUBLIC_URL` to the service origin, mount persistent storage at `/data` and run a single replica. Keep the Next.js workbench private.

## Try the Next.js workbench

From the repository root, install and build the workbench. It runs independently of the standalone API.

```sh
npm ci
npm run build
npm run showcase
```

Wait for the workbench and CopyLab to start. The showcase disables provider sandboxes. Press Ctrl+C to stop it.

The UI and pricing parser use Simplified Chinese. Try the bundled writing app without typing anything.

1. Open [CopyLab](http://127.0.0.1:3192/) and click **精简文案** (shorten text) to use your free credit.
2. Click **换个示例** (another example), then **精简文案** again. Choose **支付宝** (Alipay) or **Creem** and click **确认模拟支付** (confirm simulated payment).
3. Keep the page open. The pending rewrite finishes automatically. Check [credits and orders](http://127.0.0.1:3192/onepay) for **19 remaining credits** from the 20-credit pack.

Use a private browser window for a fresh demo identity.

## Add billing to a Next.js app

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

### Connect a generated copy to the billing service

By default, the generated app stores credits locally. To use a dedicated project on your local OnePay service, keep `npm run cloud` running and execute this command from the OnePay repository root.

```sh
npm run cloud:project -- CopyLab '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

This creates an isolated test project and saves its configuration in `.data/<projectId>.env`. The command only works with the local service at `http://127.0.0.1:8787`.

1. Check that the free allowance, pack size and both prices match the generated copy.
2. Copy the two lines for `ONEPAY_CLOUD_KEY` and `ONEPAY_CLOUD_URL` into the copy's `.env.local`. Keep these values on the server.
3. Remove `ONEPAY_LOCAL_KEY` and disable provider sandbox mode before restarting the copy. Both settings are incompatible with cloud billing.

## What happens at checkout?

The server checks credits before calling your handler. An empty balance returns HTTP `402` with code `ONEPAY_REQUIRED`. When the plan shows `bridge: true`, the generated UI handles same-origin `fetch` calls, opens checkout and retries once after payment. Other clients can send users to `/onepay` and retry the same request with the original `Idempotency-Key`.

OnePay deducts one credit on success. Replaying a completed request with the same identity and key returns the saved result without spending another credit.

## Review orders and refunds in the local workbench

Register a local test account in the [developer console](http://127.0.0.1:3188/console). Create a project and click **打开付款页** (open checkout) to try it as a separate buyer. The console tracks both currencies separately, estimates fees, exports CSV and simulates refunds.

**The local console has a separate ledger from the cloud service.** To sync simulated orders from a local copy, create a console project with matching prices and credits. Expand **连接独立应用** (connect app), generate a key and copy the `ONEPAY_LOCAL_KEY` line into the copy's `.env.local`. Restart the copy and keep the console running. Sync starts a fresh project ledger. Refunds remove unused credits when the buyer next connects.

| Choose the route and review the price | Compare simulated orders and fees |
| :---: | :---: |
| [![Connect a Next.js project](docs/images/connect.png)](docs/images/connect.png) | [![Local developer console](docs/images/console.png)](docs/images/console.png) |

## Supported projects

| Area | OnePay 0.4 project generator |
| --- | --- |
| Framework | Next.js App Router, TypeScript, Node.js runtime |
| Endpoint | One static `POST` route under `app/api` or `src/app/api` |
| Payload | Non-streaming JSON or plain text, up to 1 MiB each way |
| Identity | Browser cookie or a server-side `userFor(req)` that returns a verified ID or `null`. Pass `--user-module src/lib/server-user.ts` to both `plan` and `apply` for the latter. |
| Pricing | One lifetime trial and one credit pack. No subscriptions or periodic resets. |

Keep the workbench and generated demos on your machine. The local workbench stores orders and task results on disk. Never publish credentials or ledger files. [Provider sandbox testing](SANDBOX.md) is an optional, separate workflow for the Briefly demo.

## Development

Run the checks from the repository root after installing the workbench and MCP dependencies.

```sh
npm ci
npm --prefix packages/mcp ci
npm run test:v4
npm run check
npm test
npm run build
```

With the showcase running, `npm run verify` exercises both simulated checkout paths in the bundled Briefly app. See the [verification workflow](.github/workflows/verify.yml) for the Docker restart and persistence check.

[Contributing (Chinese)](CONTRIBUTING.md) · [Report an issue](https://github.com/EthanAlgoX/onepay/issues) · [MIT License](LICENSE)
