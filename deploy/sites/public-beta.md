# OnePay 多商户公网测试站

[邮箱注册](https://onepay-beta.firmsaffron7.chatgpt.site/signup) · [商户登录](https://onepay-beta.firmsaffron7.chatgpt.site/login) · [账号安全](https://onepay-beta.firmsaffron7.chatgpt.site/security) · [找回密码](https://onepay-beta.firmsaffron7.chatgpt.site/recover) · [平台运营后台](https://onepay-beta.firmsaffron7.chatgpt.site/ops) · [产品官网](https://onepay-beta.firmsaffron7.chatgpt.site/) · [体验一句话定价](https://onepay-beta.firmsaffron7.chatgpt.site/demo) · [公开定价](https://onepay-beta.firmsaffron7.chatgpt.site/pricing) · [AI 工具](https://onepay-beta.firmsaffron7.chatgpt.site/integrations) · [邀请返佣](https://onepay-beta.firmsaffron7.chatgpt.site/referrals) · [商户工作台](https://onepay-beta.firmsaffron7.chatgpt.site/merchant) · [接入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer) · [用量统计](https://onepay-beta.firmsaffron7.chatgpt.site/usage) · [开发者套餐](https://onepay-beta.firmsaffron7.chatgpt.site/plans) · [经营分析](https://onepay-beta.firmsaffron7.chatgpt.site/analytics) · [查看服务状态](https://onepay-beta.firmsaffron7.chatgpt.site/healthz) · [返回项目首页](../../README.md)

这个站点供独立开发者和小团队测试按次收费。可以试用两种货币、验证付费后继续任务、核对退款和服务费试算（默认 1%）。**支付宝、微信支付和 Creem 全程模拟，不会向支付网关提交订单。可选的店铺绑定仅访问 Creem 测试环境的只读接口，不收钱、不转账。** 请使用虚构的数据。完整收银台链接的持有人可以确认或取消该笔待付订单，不能据此交付真实商品、付费内容或有成本的 AI 调用。

[![一句话设定双币价格并预览收费流程](../../docs/images/public-beta.png)](https://onepay-beta.firmsaffron7.chatgpt.site/demo)

## 用一分钟试一次购买

1. 在[官网](https://onepay-beta.firmsaffron7.chatgpt.site/)点击 **体验模拟收银台**，进入[交互演示](https://onepay-beta.firmsaffron7.chatgpt.site/demo)。点击 **使用 1 次**，再选支付宝或 Creem，点 **确认模拟支付**。预览在浏览器内运行，刷新即重置。
2. 点 **免费创建项目**，在同一标签页用邮箱注册或选择 ChatGPT 登录。只将解析后的免费次数、付费额度、两种价格、周期和微信选项临时存入该标签页，登录后首次进入建项表单即可带入，10 分钟过期。若浏览器阻止存储，可重新填写。点击 **登录控制台** 会跳过报价带入。
3. 输入项目名并确认报价。创建时显示的密钥只保存在应用后端，页面 60 秒后隐藏。遗失时在 **项目设置与 API 密钥** 轮换，旧密钥随即失效。
4. 使用下面这条报价，在工作台连点两次 **精简文案**。第二次会遇到付费墙。模拟付款后原任务继续，剩 19 次。在订单里退款，剩余 19 次会被收回。需要测试跨批抵扣时，先出账，让平台运营员登记模拟收讫，再退款并对账。

> 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

## 用微信支付试月订阅

在[交互演示](https://onepay-beta.firmsaffron7.chatgpt.site/demo)选择 **月订阅**，或在工作台创建项目时使用下面的报价。

> 每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。

[![月订阅的模拟收银台和三种支付方式](../../docs/images/public-monthly.png)](https://onepay-beta.firmsaffron7.chatgpt.site/demo)

- **渠道**　支付宝与微信支付共用人民币价格，Creem 使用美元价格。将“每月”换成“每包”可单独测试微信次数包。保留“每月”并删除“和微信支付”即可试两渠道月订阅。
- **购买**　先用完终身免费额度，再次精简时选 **微信支付 → 确认模拟支付**。原任务成功后月订阅还剩 19 次。支付宝与微信支付的佣金都按人民币核算，本例各为 ¥0.20。
- **期限**　从确认支付时起算一个 UTC 日历月，例如 1 月 31 日购买，到 2 月最后一天同一 UTC 时刻结束。用完后须等期满再手动续订。未用额度不累积，免费次数不重置。没有自动扣款。
- **取消和退款**　点 **期末取消订阅** 后本期仍能使用。按订单退款则立即收回未用额度。存在未结清的任务预留时，请先完成或释放再退款。
- **接入**　在[接入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer)复制项目指令，让 Agent 核对渠道和计费周期。价格相同、项目配置不一致也会拒绝生成。月订阅和微信模拟需要当前 Sites 服务，使用 [`connect --cloud`](../../docs/connect.md) 绑定项目。单独运行本机工作台或 Node.js 门户仅支持支付宝和 Creem 次数包。

## 公开定价与开发工具

[定价页](https://onepay-beta.firmsaffron7.chatgpt.site/pricing)可以比较套餐，并按单价、数量和费率试算模拟净额。单价以元或美元输入，最多两位小数，佣金先逐笔取整，再乘以订单数。试算不会保存到商户项目。新项目默认费率为 1%，实际设定请在工作台核对。

[AI 工具接入页](https://onepay-beta.firmsaffron7.chatgpt.site/integrations)可以选择 Cursor、Claude Code、Codex CLI 或 Gemini CLI。首次使用时在新解压的 OnePay 目录安装依赖，后续可直接执行单条配置命令。配置生成后，开发者仍需在客户端信任本地工作区、允许 MCP 服务并发送收费指令。该入口只使用本机模拟账本。详细步骤见[本地 AI 工具接入](../../docs/ai-tools.md)。

## 开发者套餐和项目额度

在[开发者套餐](https://onepay-beta.firmsaffron7.chatgpt.site/plans)查看当前额度和最近 20 笔套餐订单。按账号计算项目数，含已暂停项目。商户在这里测试平台升级，买家仍在各项目自己的收银台购买次数或月订阅。

| 操作 | 账号状态 | 对项目的影响 |
| --- | --- | --- |
| 注册成功或取消待付订单 | Free | 最多 10 个项目 |
| 选择 **升级到 Pro → 确认模拟开通** | Pro | 一次性模拟 US$9.90，上限提高到 30 个，不续费 |
| 选择 **申请模拟退款 → 确认模拟退款** | Free | 上限恢复为 10 个。原项目、密钥、买家额度和订单仍可用，达到或超过上限时无法新建 |

套餐订单不产生项目佣金，不计入经营分析。重复提交同一次升级只生成一张订单。每个账号最多一笔待付或已开通的升级。如页面提示状态已变化，请刷新套餐查看结果。

[![项目数和套餐订单](../../docs/images/developer-plans.png)](https://onepay-beta.firmsaffron7.chatgpt.site/plans)

## 邀请返佣

1. 通过邮箱或 ChatGPT 登录[邀请返佣](https://onepay-beta.firmsaffron7.chatgpt.site/referrals)，点击 **生成邀请链接**。重复生成会返回同一邀请码。自行把链接或 16 位邀请码分享给受邀人。平台不会发送邀请邮件。
2. 受邀人用新邮箱打开注册链接，核对预填的邀请码。可以清空后独立注册，也可以在注册页手动输入邀请码。使用 ChatGPT 登录不会绑定邀请关系。相同邮箱重复注册、已有账号补填和同一登录身份自邀均不可用。
3. 受邀人首次确认模拟开通 Pro 后，邀请人的账本记入 US$1.98（US$9.90 × 20%）。未支付或已取消的套餐订单不会计佣。首次开通退款后再购买不重复计佣。
4. 独立运营员打开[运营后台](https://onepay-beta.firmsaffron7.chatgpt.site/ops)的 **邀请返佣**，按邀请编号核对金额后确认模拟发放。如买家退回的是项目次数包或月订阅，商户的套餐返佣保持不变。

| 记录状态 | 含义 | 后续处理 |
| --- | --- | --- |
| 已注册 | 通过邀请码创建新邮箱商户 | 等待首次 Pro 开通 |
| 待发放 | 首次模拟开通成功 | 运营员确认模拟发放，或在退款时自动撤销 |
| 已发放 | 已登记一笔模拟发放 | 若套餐退款则进入待冲回 |
| 已撤销 | 确认发放前已退款 | 无需处理 |
| 待冲回 | 确认发放后退款 | 运营员核对后点 **模拟冲回** |
| 已冲回 | 运营员登记了冲回 | 不再发放 |

邀请方只看自己邀请的记录，运营端可按脱敏邀请方编号核对。汇总涵盖所有页，明细和 CSV 每页最多 50 条。金额单位为美分，时间导出为 UTC。CSV 不含注册邮箱、邀请码、会员订单号或支付凭据。**仅用于测试流程，不提供提现、转账或抵扣。** 当前公网版没有做实名验证，不能区分同一人名下的所有邮箱。

[![商户邀请记录和分状态返佣统计](../../docs/images/merchant-referrals.png)](https://onepay-beta.firmsaffron7.chatgpt.site/referrals)

## 按项目查看收入和退款

打开[经营分析](https://onepay-beta.firmsaffron7.chatgpt.site/analytics)，选择全部项目或单个项目，查看近 7 天或 30 天的成交额、退款额、佣金和净额。点击柱形图查看当日汇总。切换币种查看对应的渠道占比和项目排名。

| 指标 | 计算方法 |
| --- | --- |
| 成交额 | 统计已支付及后来退款的订单，排除待付款和取消单。按 UTC 下单日归组，含今天 |
| 退款额 | 回计至原订单日期。在所选日期之前创建的订单即使今天退款，也不出现在此范围内 |
| 佣金 | 每笔按下单时的费率四舍五入到分，已退款的订单归零 |
| 模拟净额 | 成交额减退款额和佣金。人民币、美元分别计算，不换汇 |

**导出 CSV** 按日期、项目编号、渠道和币种汇总，以分或美分计。切换图表币种不改变导出的币种。表内没有客户标识、项目名称、收银台链接或单笔订单号。对账单按出账批次记录退款抵扣，核对某次出账时请查看对应的对账单。

[![微信支付成交 19.90 元，默认费率下净额 19.70 元](../../docs/images/merchant-analytics.png)](https://onepay-beta.firmsaffron7.chatgpt.site/analytics)

## 查看项目用量

打开[用量统计](https://onepay-beta.firmsaffron7.chatgpt.site/usage)，选择项目和近 7 天或 30 天。点击日期查看当日明细，**导出 CSV** 下载当前时间范围的每日汇总。每个时间范围包含今天，以任务首次预留的 UTC 日期分组。只有确认扣次的任务计入已完成，活跃客户按整个所选范围去重。退款保留此前的用量，未完成的预留单列。首页预览和接入向导演练都不写入项目用量。

[![示例数据，免费使用一次，微信支付订阅后使用两次](../../docs/images/usage.png)](https://onepay-beta.firmsaffron7.chatgpt.site/usage)

业务后端也可以用[项目 SDK](../../packages/sdk/README.md#sites-月订阅和用量)查询同一份报告。按日汇总不包含原文、客户编号或订单链接。

## 创建商户账号

[邮箱注册](https://onepay-beta.firmsaffron7.chatgpt.site/signup)不需要 ChatGPT 账号。用密码管理器保存 15 至 128 个字符的独立密码。用 [ChatGPT 登录](https://onepay-beta.firmsaffron7.chatgpt.site/login) 创建的项目请继续使用原登录方式。两种账号即便邮箱相同，也分别记账。

邮箱账号登录有效期为 12 小时。退出会撤销当前会话。使用公共设备时，请同时退出所用的 ChatGPT 账号。运营口令和项目测试密钥都不能代替商户密码。

### 保存恢复码和找回密码

**公网测试站尚未开通邮件服务。** 邮箱只作登录名。请在还记得密码时生成恢复码。如果密码和恢复码同时丢失，当前无法自助找回。

1. 使用邮箱账号登录，从工作台打开[账号安全](https://onepay-beta.firmsaffron7.chatgpt.site/security)。确认页面上的邮箱，输入当前密码，点 **生成恢复码**。
2. 把完整恢复码存进密码管理器。页面仅显示一次，2 分钟后自动隐藏。重新生成会立即替换旧码。请勿粘贴到聊天、工单或代码里。
3. 忘记密码时，点登录页的 **忘记密码？**，在[找回密码](https://onepay-beta.firmsaffron7.chatgpt.site/recover)输入邮箱、恢复码和新密码。成功后用新密码重新登录，再生成新的恢复码。

| 操作 | 该邮箱账号的登录状态 | 旧恢复码 |
| --- | --- | --- |
| 退出登录 | 退出当前设备的当前会话 | 继续有效 |
| 退出所有设备 | 撤销全部会话 | 继续有效 |
| 修改密码或重设密码 | 撤销全部会话 | 失效 |

以上操作保留项目、订单、店铺绑定、账单和项目密钥。若项目密钥可能泄露，请在项目设置中单独轮换。ChatGPT 登录不受这些操作影响。

[![商户账号安全，可生成恢复码、修改密码或退出所有设备](../../docs/images/merchant-security.png)](https://onepay-beta.firmsaffron7.chatgpt.site/security)

## 绑定测试店铺

打开 [商户工作台](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)，选择启用中的次数包项目，展开 **绑定 Creem 测试店铺**。月订阅项目仅支持平台模拟，不能绑定一次性商品。

- 选择 **提交示例申请** 可以体验审核。该选项使用虚构店铺，不向 Creem 发送请求。
- 选择 **绑定我的测试店铺** 时，请在 Creem 测试环境选择启用中的一次性固定美元商品，金额与当前项目的美元报价一致。输入 `prod_` 商品编号和 `creem_test_` 测试密钥，再点 **核验并提交审核**。请勿在聊天、代码或日志中填写密钥。
- 平台只对 `test-api.creem.io` 发起两次 GET，读取[测试商品](https://docs.creem.io/api-reference/endpoint/get-product)并从[统计摘要](https://docs.creem.io/api-reference/endpoint/get-stats-summary)取得店铺标识。密钥需要这两项读取权限。正式密钥不予接收。原始密钥、完整商品编号、店铺编号与统计数据均不写入业务数据库。
- 工作台会显示待审、通过、拒绝或暂停。点击 **刷新绑定状态** 查看审核结果。拒绝后可以重填。解绑保留模拟账本，只删除本站绑定。一个商户可以在多个项目中使用同一家测试店铺，其他商户不能同时占用它。

**审核仅记录提交时的测试店铺归属及商品匹配结果。** 没有持续读取权限，价格变更后需重新绑定。它不会生成 Creem 收银台，不会自动把 SDK 的模拟下单改成真实支付，也不会代收资金。

## 平台审核与佣金管理

在独立浏览器窗口打开 [运营后台](https://onepay-beta.firmsaffron7.chatgpt.site/ops)，使用部署者保管的运营口令。商户不能自行确认收讫。运营员不能在同一登录身份下审核该商户自己的申请。平台暂停项目后，商户不能自行恢复。平台解除限制时仍保留商户自己设置的暂停状态。

1. 按申请状态筛选或按项目名搜索，核对测试店铺来源、脱敏编号、项目报价和商品金额，再决定 **通过申请** 或 **拒绝申请**。已通过的绑定可以单独暂停。
2. 在商户工作台模拟 $4.99 的 Creem 订单。商户或运营员可生成对账单，按每笔订单的默认费率 1% 四舍五入到分。本例佣金为 $0.05。
3. 运营员核对金额后点击 **模拟收款 USD**。系统只记录收据，未调用支付网关。若有新的待对账交易，请先重新对账。重复或过期的确认不会重复登记。
4. 商户退款后再生成一批对账单。已模拟收取的 $0.05 记作美元抵扣，不抵人民币佣金。¥19.90 的订单按同样规则产生 ¥0.20 佣金。
5. 列表按每页 10 个项目加载。先看 **待对账**，处理完新增交易和退款后，再看 **待收讫**。只要该项目有待对账变动，即使净额为零，两种币种都要等对账后才能登记收款。**有应收** 统计已出账的应收金额，**有抵扣** 可以查看同项目、同币种可用的余额。
6. **已加载** 汇总当前加载的所有项目，**筛选结果** 只汇总符合搜索词和筛选条件的项目。可以按待办优先、人民币应收、美元应收排序。刷新会重新读取已加载的页数。CSV 始终导出当前筛选结果，每项目两行，金额单位为分。需要完整报表时先加载全部项目并清除筛选。

### 调整单个项目的模拟佣金

选中项目后点 **调整费率**，输入 0 至 10 的百分数，最多两位小数。核对人民币和美元示例，点 **保存费率** 后再次确认。新的百分比只影响后续创建的订单，改价前的待付款、已付款和退款订单沿用原费率。旧页面提交修改时若费率已变化，刷新后重新核对。最近运营记录可查看调整前后的费率。

| 项目单价 | 默认 1.00% | 调整到 2.50% |
| --- | --- | --- |
| ¥19.90 | ¥0.20 | ¥0.50 |
| US$4.99 | US$0.05 | US$0.12 |

![试算区同时显示调整前后的单笔佣金](../../docs/images/project-rate.png)

![示例项目的运营审核、分币种汇总与佣金账单](../../docs/images/merchant-operations.png)

## 开发者接入向导

选好项目后，点击工作台的 **接入向导与 API 调试**。也可以[直接进入向导](https://onepay-beta.firmsaffron7.chatgpt.site/developer)。未登录时先登录，暂无项目时请返回工作台创建。

- **支付演练** 使用独立的内存账本。项目启用的每个渠道都能复现额度不足、购买、继续任务和重复请求。关闭页面后无需清理订单。
- **API 调试** 只读查询当前商户所选项目的配置、余额和订单。调试器不会接收任意网址、API 路径或项目密钥。浏览器里的结果会去掉完整收银台链接。
- **接入应用** 提供当前项目的 MCP 配置、VS Code 绑定信息、只读 CLI 预检命令和 Node.js、Python 查询代码。请把密钥留在自己的服务端，按[向导使用说明](../../docs/connect.md#使用公网接入向导)检查项目编号和定价。

## 接到自己的应用

服务地址为 `https://onepay-beta.firmsaffron7.chatgpt.site`。请使用自己的 `op_test_` 项目密钥。公网版不需要 `ONEPAY_SITES_TOKEN`，不要将其他部署的凭据传给本站。

| 用途 | 配置 |
| --- | --- |
| [生成 Next.js 项目副本](../../docs/connect.md#连接已有云端测试项目) | 服务端注入 `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY`，执行 `connect --cloud` |
| [让 AI 改造已有项目](../../packages/mcp/README.md#一句话改造已有项目) | 配置源目录和新目录，给 Connect 进程传入上述两个变量以及 `ONEPAY_CONNECT_CLOUD=1`，再粘贴工作台的 **复制接入指令** |
| [VS Code 扩展](../../packages/vscode) | 配置可信工具仓库，保存服务地址、项目编号和密钥。在命令面板粘贴报价并预检 |
| [Python SDK](../../packages/python) | 使用 `OnePay(base_url=..., api_key=...)`，先查 `project()`，核对编号后调用 `balance()` 和 `usage()` |
| [Node.js SDK](../../packages/sdk/README.md) | 构造 `OnePay` 时传入 `baseUrl` 与 `apiKey`，从后端读取。服务地址不带 `/v1` |
| [MCP 查账](../../packages/mcp/README.md) | 给账本进程传入 `ONEPAY_BASE_URL` 和 `ONEPAY_API_KEY`，值对应同一项目地址和密钥 |

已在可信服务端设置工作台给出的两个环境变量后，可在 OnePay 仓库根目录执行下方只读检查。它会显示报价、渠道和项目启用状态，不会发起支付。

```sh
node --input-type=module <<'JS'
import { OnePay } from './packages/sdk/index.js';
const client = new OnePay({
  baseUrl: process.env.ONEPAY_CLOUD_URL,
  apiKey: process.env.ONEPAY_CLOUD_KEY,
});
const { offer, channels, enabled } = await client.project();
console.log({ offer, channels, enabled });
JS
```

## 数据与权限

- 每个登录账号对应独立商户。Free 商户可创建 10 个项目，Pro 商户可创建 30 个项目，各自有独立的密钥、订单、余额、对账批次和测试账单。不同商户可以使用相同项目名。同一商户内不能重名。
- 用 `/merchant` 登录管理项目。`/console/*` 使用邮箱会话或托管平台提供的账号身份，写操作还校验来源。`/v1/*` 项目 API 只供服务端调用，浏览器页面不应持有密钥。请勿在工单、日志或聊天中粘贴密钥或完整收银台链接。
- 邮箱账号保存规范化邮箱、独立随机盐、口令校验值和会话摘要。恢复码只保存摘要，邮件验证码只保存带密钥的校验值及验证所需的状态。D1 保存账号标识摘要、项目名、报价、项目密钥摘要、测试用户标识和账本。CopyLab 预演会将文案发到站点处理，账本使用任务摘要。请勿输入个人信息或生产数据。单项目快照大小上限 1,000,000 字节。此服务用于小规模联调，不承诺永久保留数据。
- 自托管版的邀请注册、商户直连、Pro 套餐和真实支付凭据均未在此开放。需要这些能力可查看 [Node.js 部署指南](../beta/README.md)。

## 官网域名与服务地址

[官网](https://onepay.runs-at.dev/) 与[原站](https://onepay-beta.firmsaffron7.chatgpt.site/) 直连同一个公网测试项目。用下面的命令可以同时检查两个入口。

```sh
npm run site:check -- https://onepay.runs-at.dev https://onepay-beta.firmsaffron7.chatgpt.site
```

只展示产品和试算价格时，可以按[静态官网部署步骤](../marketing/README.md)绑定独立地址。原服务继续负责账号、项目、模拟收银台和 API。不要把短期展示域名用作应用的 API 地址。

若要把完整服务绑定到另一个长期域名，在 [Sites 设置](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites) 中为同一站点添加域名，按当次提示配置 CNAME 和全部验证 TXT。等域名和证书都生效后，用实际地址替换下面的示例。检查只发匿名 GET，不登录、不创建订单，也不会自动跟随跨域跳转。

```sh
npm run site:check -- https://app.example.com https://original.example.com
```

也可手动运行 [Check public OnePay domains](https://github.com/EthanAlgoX/onepay/actions/workflows/public-domains.yml)，从 GitHub 托管的环境检查这两个域名，并在 Chrome 中拦截写请求，验证官网交互和工具接入页。

该命令仅适用于完整的公网模拟服务。两个域名下的浏览器登录会话相互独立。保留旧域名以兼容现有项目、邀请和回调，避免为 API 或收银台设置全站跳转。切换前另用测试账号确认登录、回跳和退出。

## 部署自己的公开测试实例

使用单独的 Sites Vinext 工程和 D1 数据库，保留平台自带的登录机制。按照 [Sites 初始化步骤](README.md#部署自己的实例) 绑定 `DB`，第二步改用以下命令。脚本会覆盖目标工程中的应用文件，默认生成私有工作台。不要把已有的私有站点或本地 Next.js 工作台直接公开。

```sh
node deploy/sites/sync.mjs /absolute/path/to/new-site --public-beta
```

如已确定长期主域名，在同步命令前加 `ONEPAY_PUBLIC_ORIGIN=https://app.example.com`。使用实际的 HTTPS 域名，不带路径或查询参数。它会为首页、定价页和工具页指定规范链接与分享地址，并生成 `/robots.txt` 和 `/sitemap.xml`。默认不指定主域名。此配置不会修改 DNS、重定向用户或开启真实支付。

在目标站点运行 `npm run db:generate`，审阅新生成的迁移。从已经有[套餐表](../../cloud/edge/plan-schema.sql)的实例升级时，本版只新增[邀请码、邀请关系、模拟发放与冲回记录三张表及其索引](../../cloud/edge/referral-schema.sql)。保留既有迁移记录及项目数据，应用到本地 D1 后启动开发预览。发布时确保新迁移与代码一同上线。运行下面的测试时使用本地模拟登录，会在本地数据库中建一个项目。用实际预览端口替换 `5185`。

```sh
npm --prefix tests-v4 ci --ignore-scripts
npm run test:edge-browser -- 5185 --public-beta
node tests-v4/security-browser.mjs http://127.0.0.1:5185
node tests-v4/developer-browser.mjs http://127.0.0.1:5185
node tests-v4/period-browser.mjs http://127.0.0.1:5185
node tests-v4/growth-browser.mjs http://127.0.0.1:5185
node tests-v4/marketing-browser.mjs http://127.0.0.1:5185
node tests-v4/integrations-browser.mjs http://127.0.0.1:5185
python3 -B tests-v4/python-sites.py http://127.0.0.1:5185
npm --prefix packages/mcp ci --ignore-scripts
node --experimental-strip-types tests-v4/agent-onboarding.mjs http://127.0.0.1:5185
node --experimental-strip-types tests-v4/agent-onboarding.mjs http://127.0.0.1:5185 --monthly
```

`growth-browser.mjs` 会创建虚构商户，测试取消升级、确认开通、模拟微信订单、分析和导出、两类退款及项目保留，最后暂停项目并退出。默认仅限本机预览。脚本只允许维护者显式传入 `--hosted-test` 在本仓库指定的公网测试站验收。多次连续验收触发注册限流时，请等 10 分钟再试。

`python-sites.py` 仅接受本机环回预览。脚本通过 Python SDK 验证模拟购买、任务重试、用量和退款，结束时暂停合成项目并退出账号。

`period-browser.mjs` 会创建一个虚构邮箱账号和月订阅项目，验证微信模拟付款、任务重试、期末取消、用量导出、退款和登录回跳，最后暂停项目并退出。仅在自己的 HTTPS 测试站上额外使用 `--hosted-test`。`agent-onboarding.mjs --monthly` 会另外检查同价但周期或渠道不同的项目，且不会运行生成的应用。

账号测试脚本会创建一个虚构邮箱账号，验证双会话、恢复码单次使用、密码变更、退出所有设备与重新登录。脚本会阻止发信请求。仅在自己管理的 HTTPS 实例上验收时，替换为站点源地址并明确附加 `--hosted-test`。测试账号会保留，不创建支付订单。

开发者浏览器测试会创建一个独立账号和测试项目，核对两渠道演练、只读查询、登录回跳和暂停状态。仅在自己的 HTTPS 测试站上额外使用 `--hosted-test`。Agent 联调脚本仅支持本机环回预览，通过 MCP 调用真实预检和生成工具，验证报价、项目绑定和重复写入保护。两个脚本均会留下一个暂停的测试项目，不向支付平台下单。

新站点通过 Sites 发布后，将受众设为公开。已有站点按原受众发布。已有邮箱账号的版本升级时，应只给 `merchant_accounts` 增加 `epoch`、`recovery`、`verified` 三列，并新建 `merchant_challenges` 及索引。保留原有账号、会话、店铺与 `projects` 账本。`/healthz` 应显示 `mode=test`、`planMode=mock`、`storage=d1`。未登录时，`/merchant` 应跳转至 `/login`，`/console/projects` 与 `/v1/project` 应返回 401。

### 可选的邮件验证和找回

此选项只适用于独立邮箱商户。仓库和公网测试站默认关闭发信，恢复码可单独使用。

1. 在 Resend [验证发信域名](https://resend.com/docs/dashboard/domains/introduction)，为该域名准备能[发送邮件](https://resend.com/docs/api-reference/emails/send-email)的专用 API 密钥。
2. 在站点服务端配置两个运行时机密。`ONEPAY_RESEND_KEY` 填发信密钥，`ONEPAY_MAIL_FROM` 填该域名下的纯邮箱地址，不带显示名称。不要使用 `NEXT_PUBLIC_` 前缀，也不要把值写入仓库或聊天。
3. 重新部署后，用自己的测试邮箱登录，在 **账号安全 → 邮箱验证** 输入当前密码并发送验证邮件。在同一登录会话中输入 8 位验证码。刷新后可选 **已有本次登录的验证码**。
4. 只有完成验证的邮箱才能通过邮件重置密码。打开 **找回密码**，输入邮箱并点 **发送验证码**。使用新收到的验证码设置新密码。验证码 15 分钟内有效，发送成功后需至少间隔 60 秒才能重发，重发后旧码失效。

邮件流程会把收件地址和验证码交给 Resend 投递。公开的找回接口对未注册、未验证和已验证邮箱显示相同提示。提示只表示请求已受理。上线前请实测收信，检查发信域名、权限和投递状态。轮换发信密钥会使当前邮件验证码失效，已保存的一次性恢复码仍可使用。

### 为自己的部署启用运营员

在可信设备上生成独立的 256 位运营口令。下方命令使用独占创建，不会覆盖已有文件。终端只显示给 Worker 配置的 SHA-256 校验值。

```sh
node deploy/sites/operator.mjs "$HOME/.config/onepay/your-site-operator.key"
```

将输出的 `ONEPAY_OPS_HASH` 配为该站点的运行时机密，部署后才生效。口令原文保存在指定文件，文件权限为 `0600`，请单独备份。不得把原文或校验值放进浏览器代码或仓库。运营会话有效期一小时。需要轮换时使用新文件，更新校验值并重新部署，确认旧口令和会话均已失效。未配置校验值时无法进入运营后台。

本地完整验收用单独的临时口令。为本地预览的 `.dev.vars` 配置对应的校验值后重启。下面的脚本在本地创建邮箱账号、模拟店铺申请和订单，验证审核、对账、模拟收款、CSV、退款抵扣、重新登录、解绑和项目暂停。

```sh
node tests-v4/merchant-browser.mjs http://127.0.0.1:5185 /private/path/local-operator.key
```

邀请验收使用两个新的虚构邮箱账号和独立的本机测试运营口令。只在本地使用 `--operator`，测试将模拟开通、发放、退款、冲回，最后退出所有会话。维护者在指定公网测试站加 `--hosted-test` 验收时，脚本不会读取运营口令，只检查确认发放前退款自动撤销。

```sh
node tests-v4/referral-browser.mjs http://127.0.0.1:5185 --operator /path/to/local-operator.key
```

店铺验收默认使用示例申请。测试将新项目费率从 1% 调整到 2.50%，检查旧订单仍按 1% 出账并抵扣。仅对本地环回预览可附加 `--local-creem`，读取已有 `.data/sandbox.json` 中的测试商品和密钥，实际核对官方测试接口。`--hosted-test` 是显式允许在自己管理的 HTTPS 测试实例上用示例申请写入新账本的选项。该脚本会留下已暂停的模拟项目。请核对站点域名和运营口令文件，切勿用于第三方站点。

<details>
<summary>可选的双商户公网验收，仅限自己管理的模拟实例</summary>

普通部署无需此功能。额外传入 `--public-beta --service-grants` 才会让构建读取 `ONEPAY_SERVICE_GRANTS`。每个临时服务商户使用独立的 `op_service_` 密钥，后接密码学随机生成的 32 字节小写十六进制字符串。把两把完整密钥的 SHA-256 小写十六进制摘要以英文逗号分隔，作为该变量的值。原始密钥仅由验收进程保管。

通过服务端 Bearer 认证，服务商户可以列出或创建自己的 `/v1/merchant/projects`，查看 `/:id`，以及通过 POST 调用对应项目的 `/rotate` 和 `/status`。其身份与浏览器账号独立，不能进入其他商户的后台。更换服务密钥会创建不同身份。

将两把临时密钥通过安全环境注入为 `ONEPAY_SMOKE_MERCHANT_A` 和 `ONEPAY_SMOKE_MERCHANT_B`。用自己的测试地址运行下方命令。需要 Chrome 和 `tests-v4` 依赖，测试会写入两组模拟账本。

```sh
node tests-v4/edge-public-smoke.mjs https://your-test-site.example --create-test-projects
```

脚本会核对跨商户隔离、两种模拟付款、任务扣次、退款和服务费，最后暂停新建的项目并轮换项目密钥。移除服务密钥不会使项目密钥自动失效。中断时先检查测试项目状态、暂停项目并轮换密钥，再移除授权配置。重新运行仅带 `--public-beta` 的同步命令，构建发布新版本，确认两把旧服务密钥访问项目列表均返回 401。

</details>
