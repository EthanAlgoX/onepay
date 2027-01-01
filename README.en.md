[简体中文](README.md) · **English**

# OnePay

[![Verify OnePay](https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/EthanAlgoX/onepay/actions/workflows/verify.yml) [MIT License](LICENSE)

**Add a free trial and paid credits to an AI app with one pricing prompt.** Test the moment a user runs out of credits, buys more and resumes the same task. OnePay can generate a separate copy of your Next.js project or wrap a [Fetch or Express route](#protect-a-fetch-or-express-route) on your Node.js backend.

[Product site](https://onepay.runs-at.dev/) · [Interactive demo](https://onepay.runs-at.dev/demo) · [Public pricing](https://onepay.runs-at.dev/pricing) · [AI tools](https://onepay.runs-at.dev/integrations) · [Referrals](https://onepay.runs-at.dev/referrals)

[![OnePay home with a pricing instruction and a simulated checkout](docs/images/onepay-home.png)](https://onepay.runs-at.dev/)

**Payments are simulated by default.** Pick the environment that supports the offer you want to try.

| Environment | Pricing after the lifetime trial | Simulated checkout |
| --- | --- | --- |
| [Sites public beta](#try-the-public-beta) | One-time pack or manually renewed monthly subscription | Alipay and optional WeChat Pay in CNY, Creem in USD |
| [Self-hosted Node.js credit API](#start-the-portal) | One-time pack | Alipay in CNY, Creem in USD |
| [Local Next.js workbench](#try-the-nextjs-workbench) | One-time pack | Alipay in CNY, Creem in USD |

The self-hosted service also supports [merchant Creem checkout](docs/direct.md) through a separate API and credentials. Live mode is off by default. Enabling it can result in real charges. Operators can invoice verified orders for service fees. OnePay does not transfer funds between merchants and operators.

## Connect an AI coding tool

[Choose a client](https://onepay.runs-at.dev/integrations) to copy a setup command and a pricing prompt. [Download the OnePay source](https://github.com/EthanAlgoX/onepay/archive/refs/heads/main.zip) and open a terminal in the extracted folder. Use Node.js 22.13 or later. Install dependencies once.

```sh
npm ci
npm --prefix packages/mcp ci --ignore-scripts
```

| Client | Configure an existing TypeScript Next.js App Router project | Folder to open |
| --- | --- | --- |
| [Cursor](https://onepay.runs-at.dev/integrations#cursor) | `npm run ai -- cursor --ask` | `build/onepay-cursor` |
| [Claude Code](https://onepay.runs-at.dev/integrations#claude) | `npm run ai -- claude --ask` | `build/onepay-claude` |
| [Codex CLI](https://onepay.runs-at.dev/integrations#codex) | `npm run ai -- codex --ask` | `build/onepay-codex` |
| [Gemini CLI](https://onepay.runs-at.dev/integrations#gemini) | `npm run ai -- gemini --ask` | `build/onepay-gemini` |

With `--ask`, enter your project path. If multiple POST endpoints qualify, select one by number or press Enter to cancel. Omit `--ask` to try the bundled CopyLab example. The command checks your project over local MCP and writes a client-specific workspace. Review the generated configuration and allow `onepay-connect` in that trusted workspace. Paste the prompt from the tool page to generate a separate copy, such as `build/paid-cursor`. Review the changes before running it. The original app and global client profiles stay unchanged.

[![Tool-specific setup command, folder and pricing prompt](docs/images/ai-integrations.png)](https://onepay.runs-at.dev/integrations)

**Check the result.** For the bundled Cursor example, review the generated copy and run `cd build/paid-cursor && npm install && npm run dev` from the OnePay root. Open [CopyLab](http://127.0.0.1:3192/). Click **精简文案**, then **换个示例** and **精简文案** again. Choose a channel and click **确认模拟支付**. The second task resumes and the [orders page](http://127.0.0.1:3192/onepay) shows 19 credits. For your own application, use its own start command and port.

This local flow supports simulated Alipay and Creem packs, with no credentials. To remove the generated configuration while keeping the app copy, use `npm run ai -- cursor --remove`, substituting your client. See the [setup guide](docs/ai-tools.md) or the [cloud integration guide](https://onepay.runs-at.dev/developer) for WeChat Pay and monthly plans. In **接入应用 → AI 助手**, select Cursor, Claude Code, Codex CLI or Gemini CLI. The wizard builds JSON or TOML for your client and can pin one POST route. Keep your key in the private file and send the assistant only the pricing prompt.

## Website and service URLs

[onepay.runs-at.dev](https://onepay.runs-at.dev/) and the [original test service](https://onepay-beta.firmsaffron7.chatgpt.site/) share the same app and project data. Existing apps can keep their API and callback URLs. Payments remain simulated.

Sign in again when switching domains. Bookmarks to a project in the setup guide, usage report or console reopen that project after sign-in. If your account has no access, choose one of your projects or create your first one. You can also start on [developer plans](https://onepay.runs-at.dev/plans), choose **免费注册** and return to plans after registration.

The static mirror `onepay.sitey.my` serves only the home page, pricing calculator and AI tool guides. Its initial term ends **February 1, 2027**. Only this mirror requires monthly renewal.

Run `npm run site:build` to export the same public components to `build/marketing/`. See [hosting and domain setup](deploy/marketing/README.md) for local checks and renewal details.

## Try the public beta

[Preview a pricing prompt](https://onepay.runs-at.dev/demo) · [Open the merchant console](https://onepay.runs-at.dev/merchant) · [View usage](https://onepay.runs-at.dev/usage) · [Sales analytics](https://onepay.runs-at.dev/analytics) · [Developer plans](https://onepay.runs-at.dev/plans) · [Deployment notes in Chinese](deploy/sites/public-beta.md)

Try the checkout in your browser without signing in. Click **免费创建项目** to carry the price into the project form. [Create an email account](https://onepay.runs-at.dev/signup) or sign in with ChatGPT, name the project and confirm the offer. These are separate accounts even when the emails match. Each account has its own ledger and can create 10 test projects on Free or 30 on Pro. The public API uses a server-side project key. Keep it out of prompts and browser code.

[![OnePay public beta with a pricing prompt and an interactive checkout in CNY and USD](docs/images/public-monthly.png)](https://onepay.runs-at.dev/demo)

The hosted beta only simulates payments. Anyone with the full checkout link can confirm or cancel that test order. Use fictional data and never fulfill a real purchase based on a simulated payment.

### Try a monthly subscription with WeChat Pay

Choose **月订阅** on the [demo page](https://onepay.runs-at.dev/demo) or paste this Chinese pricing prompt.

> 每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。

Each customer gets **one lifetime trial credit** and can buy **20 credits per month**. Alipay and WeChat Pay share the ¥19.90 price. Creem uses US$4.99. You can also add WeChat Pay to a one-time pack with **加微信支付** in the project form.

1. Click **免费创建项目** and save the offer. In the merchant console, click **精简文案** twice. The first rewrite uses the trial. The second pauses at checkout.
2. Select **微信支付** and click **确认模拟支付**. The pending rewrite uses one paid credit, leaving **19** in the current period.
3. Choose **期末取消订阅** to cancel at period end. Remaining credits stay available until then. A refund removes unused credits immediately.

Each period starts at payment and lasts **one UTC calendar month**. A subscription purchased on January 31 expires on the last day of February at the same UTC time. Unused credits expire and the trial never resets. Customers must wait until expiry to renew manually, even if they use every credit early. There are no automatic charges.

### See which credits customers use

Open [用量统计 (usage)](https://onepay.runs-at.dev/usage), select a project and switch between the last **7 or 30 days**. Click a bar for daily figures or choose **导出 CSV** to export the selected range. The chart groups completed tasks by their UTC start date. The totals count each active customer once per range and break usage down by trial, channel and plan.

[![One customer completed three tasks with one trial credit and two WeChat Pay subscription credits](docs/images/usage.png)](https://onepay.runs-at.dev/usage)

Only committed tasks count toward usage. Pending, released and expired reservations appear separately. Refunds preserve past usage. The homepage preview and the developer guide's rehearsal use temporary data and stay out of the report.

For the same report on your server, call `client.usage()` or `GET /v1/usage` with a Sites project key. On monthly projects, `client.subscription(customerId)` returns the current status, period and remaining credits. Use `client.cancelSubscription(customerId, orderId)` for period-end cancellation.

### Check what you earned

Open [经营分析 (sales analytics)](https://onepay.runs-at.dev/analytics) for one project or your whole account. The ¥19.90 WeChat Pay order above earns **¥19.70** after a **¥0.20** fee at the default 1% rate. A full refund brings the fee and net amount to zero. Completed tasks still count toward usage.

[![Separate totals for CNY and USD, daily sales, channel breakdown and project rankings](docs/images/merchant-analytics.png)](https://onepay.runs-at.dev/analytics)

Choose the last 7 or 30 UTC days. Refunds appear on the original order date. Switch currency to see channel shares and project rankings. **导出 CSV** exports both currencies for the selected projects and dates, grouped by channel and day. Monetary values use minor units.

### Compare plans and estimate fees

The [public pricing page](https://onepay.runs-at.dev/pricing) lets you compare Free and Pro and estimate fees without signing in. Fees round to the nearest minor unit per order. For 100 orders of ¥19.90 each at 1%, the fee is ¥0.20 per order and the simulated net total is **¥1,970.00**.

[![Free supports 10 projects and a simulated Pro upgrade supports 30](docs/images/onepay-pricing.png)](https://onepay.runs-at.dev/pricing)

### Create an eleventh project

Open [开发者套餐 (developer plans)](https://onepay.runs-at.dev/plans) and select **升级到 Pro → 确认模拟开通**. A one-time simulated **US$9.90** upgrade raises your account limit from **10 to 30 projects**. There is no real payment or renewal. You can cancel a pending order or simulate a refund after activation.

[![Developer plan with remaining project slots and a separate order history](docs/images/developer-plans.png)](https://onepay.runs-at.dev/plans)

Refunding the upgrade restores the Free limit. Existing projects remain usable, even above the limit. You can add projects when you have fewer than 10, or upgrade again. Developer plan orders have their own history and leave customer credits, subscriptions and commission rates unchanged. The self-hosted Node.js portal has separate limits.

### Refer a merchant

Open [邀请返佣 (referrals)](https://onepay.runs-at.dev/referrals) and generate your link. Share the link or 16-character code with a new merchant. They can accept the invitation during email signup. Existing accounts and ChatGPT sign-in cannot claim an invitation.

The first simulated Pro upgrade earns **20% of US$9.90, or US$1.98**. Operators confirm simulated payouts in a separate [operator console](https://onepay-beta.firmsaffron7.chatgpt.site/ops). A refund voids a pending reward. If the reward was already recorded as paid, the operator can confirm a simulated reversal. Buying Pro again earns no additional reward. No emails or funds are sent. Buyer purchases do not count toward referrals.

[![Merchant referral report with a pending reward and masked local test identifiers](docs/images/merchant-referrals.png)](https://onepay.runs-at.dev/referrals)

### Test an integration before you change your app

[Open the developer guide](https://onepay.runs-at.dev/developer) with a test project. Pick **支付演练** to simulate a purchase with any channel enabled on the project. Inspect each request and response from the initial 402 through the retry and balance check. With the 20-credit example, replaying the same task leaves 19 credits. The exercise uses a temporary ledger and leaves project orders, balances and commissions untouched.

Use **API 调试** to inspect your project's settings, a customer balance or recent orders. The browser uses your merchant session. **接入应用** provides MCP configuration, CLI commands, VS Code setup and server-side examples in Python and Node.js for the selected project.

[![A seven-step Creem simulation and the final JSON balance response](docs/images/developer-flow.png)](https://onepay.runs-at.dev/developer)

### Use VS Code or Python

- **VS Code**. [Build and install the extension](packages/vscode) from this repository. Open a trusted TypeScript Next.js App Router project and run **OnePay: 一句话接入模拟收费**. Review the endpoint and offer before generating a separate project copy. Local mode needs no account. Cloud mode keeps the project credential in the editor's SecretStorage.
- **Python 3.9+**. Run `python3 -m pip install ./packages/python` from the repository root. Open **接入应用 → Python SDK** in the [guide](https://onepay.runs-at.dev/developer). Run the read-only sample on your server before trying [reservations, checkout and refunds](packages/python).

[![A server-side Python example for project, credit and usage checks](docs/images/developer-python.png)](packages/python)

The optional [WeChat Pay acceptance tool](SANDBOX.md#微信付款码仿真验收) runs on your machine. The [official test environment](https://pay.wechatpay.cn/doc/v2/merchant/4011984810) covers specific payment-code cases and excludes unified ordering. The public browser demo uses only simulated payments.

### Test store onboarding and commission reporting

For a one-time pack project, open the [merchant console](https://onepay.runs-at.dev/merchant) and submit a sample application or check a Creem test store with an active, one-time USD product. OnePay verifies the price and store identity through read-only requests and discards the test key. Approval keeps checkout in simulation mode.

The [operator console](https://onepay-beta.firmsaffron7.chatgpt.site/ops) uses a separate credential. Operators can review applications, pause projects, close statements and export fee balances. A simulated $4.99 sale incurs a $0.05 fee at 1%. After recording receipt and refunding the sale, close the next statement to see a $0.05 credit. Credits stay in their original currency. Filter outstanding work, switch between loaded and filtered totals, and export two currency rows per matching project.

[![Test store application and simulated CNY and USD fees in the operator console](docs/images/merchant-operations.png)](deploy/sites/public-beta.md)

Select **调整费率** on a project to preview a new commission rate from 0% to 10% in 0.01% increments. At 2.50%, a new $4.99 order incurs a $0.12 fee. Existing orders, including pending checkouts and later refunds, retain their original rates. The operator history records both rates.

<a href="docs/images/project-rate.png"><img src="docs/images/project-rate.png" width="520" alt="Commission preview at 1% and 2.50% for CNY and USD"></a>

### Save a recovery code after your first email sign-in

Open [Account security](https://onepay.runs-at.dev/security), enter your current password and click **生成恢复码**. Save the code in your password manager while it is visible. The [password reset page](https://onepay.runs-at.dev/recover) asks for your email, saved code and new password.

Changing or resetting your password signs this email account out on every device and invalidates its old recovery code. Sign in again to generate a new one. Projects, orders and API keys stay intact. If you use ChatGPT sign-in, continue with ChatGPT.

**The public beta has no email delivery.** If you lose your password without saving a code first, you cannot recover the account yourself. Operators can [enable verified email recovery on their own deployment](deploy/sites/public-beta.md#可选的邮件验证和找回).

<details>
<summary>View the account security screen</summary>

[![Active sessions, one-time code, password change and sign-out controls](docs/images/merchant-security.png)](https://onepay.runs-at.dev/security)

</details>

## Connect an existing app with one prompt

[Configure the dedicated MCP server](packages/mcp/README.md#一句话改造已有项目) with a trusted Next.js project and a new output path. Ask your assistant to run `onepay_check_connect` first. If it reports `ready: true`, call `onepay_connect` with the same pricing prompt to generate a separate copy. Both tools take only the prompt. The guide sets `ONEPAY_CONNECT_PROJECT_ID` so that a key belonging to a different project is rejected even if prices match. You can also run the same workflow from the OnePay repository.

```sh
npm ci
npm run onepay -- connect '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元' \
  --project example/copylab --out build/copylab-paid
```

This command creates a local-only copy. It grants one free use, then offers 20 credits for CNY 19.90 or USD 4.99. Review the generated copy before starting it.

**For monthly plans or WeChat Pay**, use [`connect --cloud`](docs/connect.md) with a matching Sites project. Copy the project's pricing prompt and configure `ONEPAY_CLOUD_URL` and `ONEPAY_CLOUD_KEY` on your server. Connect checks the billing period, enabled channels, trial, allowance and both prices. It pins the generated copy to that project and service origin.

| What you can do in 0.8 | How to try it |
| --- | --- |
| Host an invite-only beta | [Run the HTTPS gateway and initialize an independent operator account](deploy/beta/README.md) |
| Pay a test invoice online | [Configure a dedicated Creem test catalog and verify receipts](docs/fee-checkout.md) |
| Onboard a test merchant | [Set up a separate operator account](docs/merchant-setup.md), review a test product and let the developer generate a server key |
| Invoice verified orders | [Check fees and refund credits](docs/fees.md), download CSV or call `OnePayDirect.fees()` |
| Invite developers to a private beta | [Issue, expire or revoke a single-use invitation](docs/invites.md) |
| Connect your own Creem store | [Set up the test store](docs/direct.md) and call [`OnePayDirect`](packages/sdk/README.md) on your server |
| Reconcile simulated orders in CNY and USD | [Create a statement and export CSV](docs/settlements.md). Refunds after closing appear in the next batch |
| Review the latest statement with an agent | Use the read-only [`onepay_settlements` MCP tool](packages/mcp/README.md) |

[![The operator dashboard shows a five-cent test invoice for CopyLab](docs/images/operations.png)](docs/fees.md)

## Watch a developer and an operator work together

With Node.js 22.13+ and Google Chrome, run these commands from the repository root.

```sh
npm --prefix tests-v4 ci --ignore-scripts
npm run cloud:saas-demo
```

Two browser sessions walk through an invitation, project creation, test product review and key issuance. A local Creem fixture lets the SDK verify a $4.99 order. The operator issues a $0.05 fee invoice at 1%. The developer downloads the CSV and simulates payment. A refund creates a $0.05 credit for a future invoice. Press Enter to close the demo and remove its temporary database.

<a href="docs/images/merchant-setup.png"><img src="docs/images/merchant-setup.png" width="76%" align="top" alt="Merchant test product setup"></a>
<a href="docs/images/merchant-mobile.png"><img src="docs/images/merchant-mobile.png" width="19%" align="top" alt="Developer invoice on a phone"></a>

Self-service applications accept Creem test products only. Live stores require separate configuration. An operator can record a live fee receipt after independently confirming payment outside OnePay.

[Try the interactive tutorial](https://ethanalgox.github.io/onepay/) · [Start the portal](#start-the-portal) · [Run the API demo](#run-the-api-demo) · [SDK and MCP](#connect-your-tools) · [Next.js workbench](#try-the-nextjs-workbench) · [Supported projects](#supported-projects)

[![OnePay developer portal with project pricing, simulated orders and separate CNY and USD totals](docs/images/portal.png)](docs/portal.md)

Run `npm run cloud:fees-demo` after installing the browser dependencies to test a hosted checkout with local fixtures, including a pending invoice and a refund. For an actual test store, the product price must match the amount due. Return to the invoice to request server-side verification.

[![A verified test fee receipt in the merchant portal](docs/images/fee-receipt.png)](docs/fee-checkout.md)

## Try it on your phone

Open the [interactive tutorial](https://ethanalgox.github.io/onepay/). Click **精简文案** twice. The first rewrite uses the free trial. The second pauses until you choose Alipay or Creem and click **确认模拟支付**. The rewrite resumes and the pack has **19 credits** left. Use **模拟退款** to revoke the unused credits.

Click **复制接入指令** to copy an agent prompt using your applied prices. Paste it into a coding assistant with OnePay Connect configured. It contains only the pricing numbers and the fixed instructions.

The [educational example](docs/playground) runs in your browser and clears all data on reload. It uses the project's pricing parser and CopyLab rewrite function. It has no login, payment gateway or server-side API. For a persistent ledger and the developer API, choose a deployment.

| Goal | Sign-in and storage | Guide |
| --- | --- | --- |
| Create a merchant project and test public checkout without hosting a server | Email or ChatGPT and an isolated D1 ledger | [Public beta](https://onepay.runs-at.dev/) |
| Test a pricing prompt on your phone and inspect orders on another device | ChatGPT account and D1 | [Private Sites workspace](deploy/sites/README.md) |
| Let developers register, manage plans and export CSV files | Instance accounts and a persistent SQLite volume | [Self-hosted portal](#start-the-portal) |

Each deployment has its own ledger. All three support the SDK, MCP and generated apps. A private Site also requires service access for external clients and browser access for checkout.

<details>
<summary>Private workspace on desktop and mobile</summary>

<a href="docs/images/sites-console.png"><img src="docs/images/sites-console.png" width="76%" align="top" alt="Test balance, separate currency totals and orders"></a>
<a href="docs/images/sites-mobile.png"><img src="docs/images/sites-mobile.png" width="20%" align="top" alt="Mobile workspace with simulated payments and a refund"></a>

</details>

## Start the portal

Use Node.js 22.13 or newer and npm. The portal, API, SDK and command-line demo use only Node.js built-ins.

```sh
git clone https://github.com/EthanAlgoX/onepay.git
cd onepay
npm run cloud:init
npm run cloud
```

Leave the [service](http://127.0.0.1:8787/) running. Keep `.data/cloud.env` private. It contains the default project key and the admin key.

1. [Create a developer account](http://127.0.0.1:8787/portal/signup) on your local instance. Choose a username of 3–40 letters (A–Z or a–z), digits, underscores or hyphens and a unique password of 12–128 characters. The UI and pricing prompt are in Simplified Chinese.
2. Name your project `CopyLab`, keep the sample offer and click **创建项目** (create project). Each user gets one free use and can buy 20 more for ¥19.90 or US$4.99.
3. **Save the project key before leaving the page.** The portal shows it once. Store the two configuration lines in the [generated copy](#connect-a-generated-copy-to-the-billing-service) or a private secret store. Rotating the key immediately revokes the old one.
4. Choose **模拟支付宝支付** or **模拟 Creem 支付**, then **确认模拟支付** in the new tab. Return to the [dashboard](http://127.0.0.1:8787/portal) and click **刷新订单** to see the 20-credit purchase. CNY and USD totals include separate fee estimates.
5. Click **导出 CSV** to download the project’s orders. The dashboard shows the latest 20. CSV exports support up to 10,000 orders, with amounts in fen or cents. Use [API pagination](docs/cloud.md) for larger exports.

### Try a Pro upgrade

On the self-hosted Node.js portal, Free accounts can create **1 project**. Pro raises the limit to **10 projects** for a one-time **US$9.90** by default. In `mock` mode, select **模拟升级 Pro** → **打开模拟收银台** → **确认模拟升级**. Return to the portal and refresh to see the new limit. No money changes hands.

| Platform plan mode | How the operator sells Pro |
| --- | --- |
| `mock` (default) | Local simulation with no provider calls |
| `test` | Opt-in Creem test checkout with test credentials |
| `live` | Real charges for Pro only. Requires explicit live enablement, HTTPS and live credentials. |

**Check your upgrade under 套餐订单 (plan orders).** The portal shows the last five purchases for your account in the current mode. Creem test and live checkouts are rechecked automatically for 24 hours. If a payment is still pending, use **查询付款结果** to refresh its status before trying again. [View a simulated receipt](docs/images/portal-plan.png).

Each mode tracks Pro access separately. A [Creem test purchase](docs/images/creem-pro-test.png) verified both checkout and transaction status. The test account retained Pro after a restart and created a second project. Refunds and disputes are covered by offline fixtures. No live charges have been made. OnePay does not process payouts or collect commissions. See the [portal deployment and configuration guide in Chinese](docs/portal.md) for registration, credentials and webhooks.

To host your own demo, follow the [Docker Compose instructions](docs/cloud.md#自托管与数据持久化) or the [Railway setup guide](deploy/railway/README.md). Use a dedicated Railway project. The example manages the full environment and keeps both project and plan payments simulated.

### Try the official Creem test checkout

After `npm ci`, run the following from the repository root. The first command reuses your test configuration or provisions a temporary Creem test store and product. The second generates and starts a standalone CopyLab project with only Creem test payments enabled.

```sh
npm run sandbox:creem
npm run sandbox:copylab
```

Open [CopyLab](http://127.0.0.1:3196/), click **精简文案**, then **换个示例** and **精简文案** again. Choose Creem. Check the test banner and use only a [Creem test card](https://docs.creem.io/getting-started/test-mode). Return to the app and click **查询付款结果**. Run `npm run sandbox:copylab:verify` from another terminal to compare the provider receipt and local credits.

We verified a US$4.99 test purchase for 20 credits. The original request resumed and [19 credits remained](docs/images/creem-copylab-test.png). The generated app talks directly to Creem's test API. This flow is separate from the simulated credit API, the merchant direct API and the Pro upgrade.

## Run the API demo

Check [service health](http://127.0.0.1:8787/healthz), then run the demo in a second terminal at the repository root. It uses the local default project, whose orders are separate from your portal projects.

```sh
npm run cloud:demo
```

The demo spends one free credit, receives HTTP `402`, simulates a 20-credit Creem purchase and resumes the blocked task. It commits the same reservation twice. The expected final balance is **19 credits**.

**Try the same flow in a browser.** Run `npm ci` followed by `npm run cloud:showcase`. Open [CopyLab](http://127.0.0.1:3193/) and click **精简文案**, then **换个示例** and **精简文案** again. Choose a channel, open the simulator and click **确认模拟支付**. Return to CopyLab and click **查询付款结果**. The rewrite resumes and the [orders page](http://127.0.0.1:3193/onepay) shows 19 credits.

## Connect your tools

```mermaid
flowchart LR
    Developer["Developer"] --> Portal["Self-hosted portal"]
    Portal --> DB[("SQLite")]
    App["Your backend"] --> SDK["Node.js SDK"]
    Agent["Coding agent"] -->|stdio| MCP["MCP server"]
    MCP --> SDK
    SDK --> API["OnePay REST API"]
    Client["Other server clients"] -->|HTTP| API
    Buyer["Buyer"] -->|Simulated checkout| API
    API --> DB
```

| If you want to… | Start here |
| --- | --- |
| Call the service from any backend | [OpenAPI 3.1](cloud/openapi.json) and [API guide in Chinese](docs/cloud.md) |
| Use JavaScript or TypeScript | [Node.js SDK](packages/sdk/README.md) with built-in `fetch` and type declarations |
| Ask an agent about balances and orders | [MCP server](packages/mcp/README.md) with six read-only tools by default |
| Self-host the simulator | [Deployment guide in Chinese](docs/cloud.md), [Dockerfile](Dockerfile) and [Compose](compose.yaml) |

Use **project keys** only on the server. Keep the admin key out of apps and agent configurations. To use a portal project with the SDK or MCP, map `ONEPAY_CLOUD_URL` to `ONEPAY_BASE_URL` and `ONEPAY_CLOUD_KEY` to `ONEPAY_API_KEY`.

To check a balance on the default project, run this SDK example from the repository root in Bash or Zsh.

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

### Protect a Fetch or Express route

The [Node.js SDK middleware](packages/sdk/README.md#express-和-fetch-路由接入) wraps short `POST` tasks. [Install the local SDK package](packages/sdk/README.md#使用本地包) and create a `OnePay` client for a simulated project. Your `identify` callback must verify the session and task ownership before returning `{ customerId, taskId }`. Your `run` callback returns a Web `Response` in both frameworks.

```js
import { billFetch, billExpress } from '@onepay-dev/sdk/middleware';

// Choose the registration for your server.
export const POST = billFetch({ client, identify }, run);           // Fetch
app.post('/api/rewrite/:id', billExpress({ client, identify }, run)); // Express
```

The wrapper reserves a credit before running the task and returns HTTP `402` if none are available. It buffers JSON or text up to 1 MiB, commits before sending a successful response and attempts to release the credit on failure. Store results in your app for repeat requests. A completed task returns `409` on replay. Across multiple workers, provide a [shared atomic claim](packages/sdk/README.md#express-和-fetch-路由接入) to prevent concurrent execution.

### Connect an MCP client

Run `npm --prefix packages/mcp ci` and configure your client to launch `node /absolute/path/to/onepay/packages/mcp/index.js` over stdio. Pass `ONEPAY_BASE_URL` and `ONEPAY_API_KEY` through the client's environment. Try a read-only request first.

> Check the balance for demo-user without creating an order.

Set `ONEPAY_MCP_ALLOW_WRITES=1` only if you want to enable simulated checkout creation and reservation changes. The MCP server exposes no payment confirmation, refund or admin tools.

### Self-host the simulator

To use Docker locally, stop the Node.js service on port 8787, keep the generated environment file and run the following command.

```sh
docker compose --env-file .data/cloud.env up -d --build --wait
```

Compose binds to loopback and stores the SQLite database in a named volume. It has a separate ledger from the direct Node.js process. For remote hosting, use HTTPS, set `ONEPAY_PUBLIC_URL` to the service origin, configure `ONEPAY_REGISTRATION` explicitly and mount persistent storage at `/data`. Run a single replica. Keep the Next.js workbench private.

## Try the Next.js workbench

![CopyLab opens checkout and resumes the pending rewrite after a simulated payment](docs/images/checkout.en.gif)

[52-second walkthrough](docs/onepay-demo.mp4) · [Workbench guide in Chinese](docs/guide.md)

The workbench runs independently of the standalone API. Install and build it from the repository root.

```sh
npm ci
npm run build
npm run showcase
```

Wait for the workbench and CopyLab to start. The showcase disables provider sandboxes. Press Ctrl+C to stop it.

Try the bundled writing app without typing anything.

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

These steps apply to a copy created with `apply` or the local wizard. A copy generated with `connect` without `--cloud` is locked to local simulation. To see the app’s orders in the [portal](http://127.0.0.1:8787/portal), keep `npm run cloud` running and use the two lines you saved when creating the portal project.

1. Check that the free allowance, pack size and both prices match the generated copy.
2. Copy `ONEPAY_CLOUD_KEY` and `ONEPAY_CLOUD_URL` into the copy’s `.env.local`. Keep these values on the server.
3. Remove `ONEPAY_LOCAL_KEY` and disable provider sandbox mode before restarting the copy. Both settings are incompatible with cloud billing.

**CLI alternative for operators.** To create a separate test project without a portal account, run this command at the OnePay repository root.

```sh
npm run cloud:project -- CopyLab '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'
```

The command targets only `http://127.0.0.1:8787`. Use the two lines in `.data/<projectId>.env` for the same setup. Manage this project through the API.

## What happens at checkout?

In a generated Next.js app, the server checks credits before calling your handler. An empty balance returns HTTP `402` with code `ONEPAY_REQUIRED`. When the plan shows `bridge: true`, the generated UI handles same-origin `fetch` calls, opens checkout and retries once after payment. Other clients can send users to `/onepay` and retry the same request with the original `Idempotency-Key`.

OnePay deducts one credit on success. Replaying a completed request with the same identity and key returns the saved result without spending another credit.

## Review orders and refunds in the local workbench

Register a local test account in the [developer console](http://127.0.0.1:3188/console). Create a project and click **打开付款页** (open checkout) to try it as a separate buyer. The console tracks both currencies separately, estimates fees, exports CSV and simulates refunds.

**The local console has a separate ledger from the cloud service.** To sync simulated orders from a local copy, create a console project with matching prices and credits. Expand **连接独立应用** (connect app), generate a key and copy the `ONEPAY_LOCAL_KEY` line into the copy's `.env.local`. Restart the copy and keep the console running. Sync starts a fresh project ledger. Refunds remove unused credits when the buyer next connects.

| Choose the route and review the price | Compare simulated orders and fees |
| :---: | :---: |
| [![Connect a Next.js project](docs/images/connect.png)](docs/images/connect.png) | [![Local developer console](docs/images/console.png)](docs/images/console.png) |

## Supported projects

| Area | OnePay 0.8.0 project generator |
| --- | --- |
| Framework | Next.js App Router, TypeScript, Node.js runtime |
| Endpoint | One static `POST` route under `app/api` or `src/app/api` |
| Payload | Non-streaming JSON or plain text, up to 1 MiB each way |
| Identity | Browser cookie or a server-side `userFor(req)` that returns a verified ID or `null`. Pass `--user-module src/lib/server-user.ts` to both `plan` and `apply` for the latter. |
| Pricing | One lifetime trial plus a one-time pack locally or on the Node.js credit API. A copy bound to a Sites project with `connect --cloud` can also use [monthly subscriptions and WeChat Pay](#try-a-monthly-subscription-with-wechat-pay). |

Keep the workbench and generated demos on your machine. The local workbench stores orders and task results on disk. Never publish credentials or ledger files. [Provider sandbox testing](SANDBOX.md) is an optional, separate workflow for CopyLab and Briefly.

## Development

Install dependencies and run the checks from the repository root.

```sh
npm ci
npm --prefix packages/mcp ci
npm run test:cloud-stack
npm run check
npm test
npm run build
```

The earlier `npm run test:v4` command remains available. With the showcase running, `npm run verify` exercises both simulated checkout paths in the bundled Briefly app. See the [verification workflow](.github/workflows/verify.yml) for the Docker restart and persistence check.

[Contributing (Chinese)](CONTRIBUTING.md) · [Report an issue](https://github.com/EthanAlgoX/onepay/issues) · [MIT License](LICENSE)
