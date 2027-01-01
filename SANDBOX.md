# OnePay 0.8.0 · 可选的官方沙箱联调

**默认关闭。体验本地模拟请直接按 [启动说明](README.md) 操作，无需登录支付宝或 Creem，也无需执行下文任何命令。** 这里的联调会访问第三方测试服务，只在今后决定测试某一渠道时配置该渠道。不要向聊天、网页或项目源码提供商户凭据、真实卡号、付款码或支付密码。

## 微信付款码仿真验收

**只想演示微信购买流程时，直接用[公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/)的月订阅示例，无需微信商户账号。** 下列验收工具独立运行，不会切换公网收银台，不会写入订单、佣金或用户余额。

根据[微信支付验收指引](https://pay.wechatpay.cn/doc/v2/merchant/4011984810)，APIv2 仿真环境支持指定的付款码用例，不支持网页收银台所需的统一下单。工具只访问官方仿真密钥、仿真付款码和仿真查单三个固定路径，不跟随重定向。它使用[付款码接口文档](https://pay.wechatpay.cn/doc/v2/merchant/4011937125)的示例码，不能输入个人付款码。示例码能否在你的商户环境通过需实际验证。

1. 在已审核商户的可信后端准备环境变量 `ONEPAY_WECHAT_MCH_ID`、`ONEPAY_WECHAT_APP_ID` 和 `ONEPAY_WECHAT_API_V2_KEY`，分别对应微信商户号、关联的 AppID 和 APIv2 密钥。只在本机私密环境使用，不把密钥写入命令行、代码、截图或日志。仿真签名密钥按次获取，只留在内存。
2. 执行 `npm run sandbox:wechat`，仅离线校验格式。使用 Python 3.9+ 的标准库，无需安装第三方库。
3. 确定要连接官方仿真服务时，先执行 `npm run sandbox:wechat -- --probe`。这一步只验证能否取得仿真密钥。
4. 验收时再设置 `ONEPAY_WECHAT_CLIENT_IP` 为调用端 IP。选择下表的命令。测试结果只用于联调，不作为真实收款或交付凭证。

| 目标 | 命令 |
| --- | --- |
| 仿真 1 分钱的付款码用例，按商户单号查单 | `npm run sandbox:wechat -- --sandbox` |
| 验证 USERPAYING 处理，显示查单状态 | `npm run sandbox:wechat -- --sandbox --userpaying` |
| 只查原仿真订单，避免再次提交 | `npm run sandbox:wechat -- --sandbox --query OPTEST后接24位原单号` |

复查时请将整个示例单号替换为工具输出的 `OPTEST` 开头的单号。复查异常用例时同时传入 `--userpaying`。工具按[微信 APIv2 安全规范](https://pay.wechatpay.cn/doc/v2/merchant/4011985891)核对签名，并检查[查单回包](https://pay.wechatpay.cn/doc/v2/merchant/4011941128)的商户、应用、订单、币种、金额和交易状态。遇到无效签名或不匹配的交易信息会停止，不会切换到正式接口。

在没有微信商户配置的机器上，用 `python3 -B tests-v4/wechat_sandbox_test.py` 运行离线协议测试。它使用本机生成的应答，覆盖异常、超时、验签、订单不匹配和重定向拒绝。离线测试不能证明微信已接受你的商户配置。

## CopyLab 官方测试收银台

这个示例验证的是**已有应用的用户购买次数包**。生成器会保护 [CopyLab](example/copylab) 的 `POST /api/rewrite` 接口，原始工程保持不变。开发者账号升级使用另一套[平台套餐流程](docs/portal.md#联调官方测试环境)。

```sh
npm ci
npm run sandbox:creem
npm run sandbox:copylab
```

1. 在 [CopyLab](http://127.0.0.1:3196/) 点 **精简文案** 消耗 1 次试用，点 **换个示例**，再次精简。第二次请求应返回 `402` 并显示购买弹窗。
2. 选 **Creem** 并打开官方测试收银台。临时测试店铺和工作台共用 4.99 美元商品，名称可能显示为 `Briefly · 20 reports`。先确认页面有测试结账和不会扣款提示，使用虚构的邮箱、姓名及[官方测试卡](https://docs.creem.io/getting-started/test-mode)。保留原标签页。
3. 看到付款成功后，回到原窗口点 **查询付款结果**。OnePay 通过测试接口查单，确认后发放 20 次并重试原请求。进入[次数与订单](http://127.0.0.1:3196/onepay)应显示[剩余 19 次](docs/images/creem-copylab-test.png)。如已关闭弹窗，在原浏览器打开次数与订单，找到原单继续查询，请勿重复付款。
4. 从仓库根目录另开终端执行 `npm run sandbox:copylab:verify`，只读复核最近一笔已付测试订单。若尚未支付，该命令会明确提示。按 Ctrl+C 停服。再次启动时会重新生成临时副本，保留 `.data/copylab-creem.sqlite` 的账本。额度跟随原浏览器的本地身份。
5. 只向应用的运行进程传入 Creem 测试商品和测试密钥。支付宝、独立 API 和工作台同步均关闭。临时店铺的认领和配置见下方 [Creem](#creem) 小节。

## 单独启用 Briefly 工作台的官方沙箱

1. 按下方对应渠道的说明准备测试配置。先停掉本机运行中的演示，确保已在本目录安装依赖并完成 `npm run build`。
2. 在本目录明确执行 `ONEPAY_ALLOW_SANDBOX=1 npm start`，打开 [Briefly 工作台](http://127.0.0.1:3188/)，在顶部切到「官方沙箱」。先确认所选渠道处于测试环境，再进行检查和试购。
3. 结束后按 Ctrl+C 停止服务。使用 `npm run showcase` 重新启动主站和 CopyLab，强制回到本地模拟。控制台、项目买家页与同步订单均用于本地模拟。

本指南只涉及一次性次数包。本机使用主动查单，无需域名或内网穿透。沙箱测试通过不代表获得正式收款权限。

## 支付宝

1. 用开发者支付宝账号登录[开放平台沙箱](https://open.alipay.com/develop/sandbox/app)。选择支持电脑网站支付的沙箱应用，找到沙箱 AppID。在「沙箱账号」中查看商家 PID（卖家用户 ID，16 位数字）与[沙箱买家登录和支付资料](https://aipay.alipay.com/article/3725)。两者用途不同。
2. 在当前项目目录运行 `npm run setup`，选择 1。Mac 工作台也可双击「配置 OnePay 沙箱.command」。新沙箱在控制台选择普通公钥模式 RSA2，粘贴向导显示的整行**应用公钥**。向导会复用本机已有的 .data/alipay-app-private.pem，初次运行自动生成 RSA 2048 密钥对。应用公钥也在 .data/支付宝沙箱应用公钥.txt。
3. 在终端填入沙箱 AppID、商家 PID 和控制台返回的**支付宝公钥**。最后一项是平台公钥，用于验证支付宝签名。不要上传应用私钥。买家账号和密码只用于支付宝沙箱收银台。
4. 若你已经绑定其他应用公钥，请保留原设置，跳过生成向导。将 .env.example 复制为 .env.local，手工填入同一套沙箱的 AppID、商家 PID、配套应用私钥和支付宝公钥，再重启。支持单行 Base64，应用私钥支持 PKCS8 或 PKCS1，公钥使用 SPKI。此版只做普通公钥模式。
5. 按上面的步骤启动并切到「官方沙箱」，打开「沙箱设置 → 刷新配置 → 检查连接」。系统向沙箱查询随机未使用的商户订单号，校验平台响应签名，不会创建交易。点击「接入收费」和「用完免费次数并试购」，选择支付宝，打开收银台。使用沙箱买家完成测试，如提示扫码请使用沙箱客户端。回到原标签页等候查单或点击「我已付款，查询订单」。
6. 出现验签失败时请核对应用和密钥是否全部来自同一个沙箱，沙箱应用是否支持电脑网站支付。若旧链接超时，先查询原订单。确认未付款后重新下单。

本版接入[电脑网站支付](https://aipay.alipay.com/docs/vibe-pay/ai-web-app-payment-qianyi/api-list/alipay-trade-page-pay.html)和[交易查询](https://aipay.alipay.com/docs/vibe-pay/ai-web-app-payment-qianyi/api-list/alipay-trade-query.html)。沙箱网关固定为 https://openapi-sandbox.dl.alipaydev.com/gateway.do 。次数由 OnePay 在查单后记账。第一版「即刻收」仍仅存在于本地模拟模式。

## Creem

- 已配置本地测试店铺时，可直接使用「沙箱设置 → 检查商品」。默认报价为每包 20 次、4.99 美元。更改金额或每包次数后需使用与之匹配的测试商品和配置。
- 在没有本地配置的全新项目中，运行 `npm run sandbox:creem` 可通过[官方免注册沙箱](https://docs.creem.io/ai/for-agents/sandbox)创建临时测试店铺和 4.99 美元的商品。该命令访问官方测试接口，已保存的测试配置不会被替换。请为同一项目复用店铺。
- 若想保留免注册店铺，请在创建后 7 天内登录 [creem.io/claim](https://creem.io/claim)，只粘贴 .data/creem-claim.json 中的 claimToken。expiresAt 为 UTC 截止时间。令牌允许认领店铺，请勿转发、截图或粘贴到聊天。未认领过期后可在向导选 2 改用自有店铺。
- 若已有店铺，打开 [Test Mode](https://docs.creem.io/getting-started/test-mode)，在 Developers 创建测试 Key，确保有读取商品、读写 checkout 的权限。创建已启用、固定 USD 定价的一次性商品，建议含税，关闭优惠码、自定金额和货币转换。运行 `npm run setup` 选 2，输入测试 Key、商品 ID、每包次数。切换配置前先核对旧订单。
- 在「官方沙箱」下选择 Creem，新窗口上方应明确标识测试结账。使用虚构测试邮箱和姓名，填入官方成功测试卡 4111 1111 1111 1111、未来有效期、任意三位测试 CVC。测试拒付可使用 4507 9900 0000 0028。切勿使用真实卡号。返回原窗口等待查单。
- 固定调用 https://test-api.creem.io 。只有 Test Mode 下对应商品、收银台、商户订单、支付币种和实收金额通过校验，才会入账。一次性商品支持含税或另收税费，暂不支持折扣、订阅、部分付款或自动退订。

## 验收与安全边界

- 完成默认演示后，3 次免费用完，第 4 个任务触发付费。付款确认后一次发放 20 次，原窗口自动继续该任务并扣除 1 次，剩 19 次。直接购买不扣次。工作台在付款弹窗可见期间每隔约 5 秒查一次，最多 3 分钟。收银台显示付款成功但页面未更新时，返回原浏览器「交易记录」查原订单，无需再次支付。关闭窗口后需回到原浏览器继续任务。
- 主动查询与通知都走同一笔订单的入账逻辑。可在项目目录运行 `npm run sandbox:verify`，它向官方复核各渠道最近创建的已付订单与本地使用记录，不会再付款或改账。没有订单或未配置时只会提示状态。官方沙箱退款不会自动冲销。控制台的模拟退款仅影响本地模拟订单。
- 终端向导保存到 .data/sandbox.json，按「刷新配置」生效。非空环境变量优先于向导值。使用 .env.local 时修改后需重启服务。不要将 .data、.env.local、私钥、收银台链接或日志发布到代码库。下载的独立工程不带凭证，需要另行配置。
- 账本为单进程 SQLite。沙箱和模拟通过不同的浏览器 Cookie 和账号标识隔离。Cookie 默认有效期 7 天，在其他浏览器或使用不同主机名时看不到旧订单。沙箱重置仅切换演示身份，原记录仍保存在数据库中，无法用新身份取回。正式应用应替换为可靠的账号、订单、对账和权限管理。

## 可选的异步通知

本机主动查单可独立完成付款与发放。若需要验证异步通知，只对外转发以下两个 POST 路径，禁止把整个工作台公开。生产环境没有接入。

| 渠道 | POST 路径 | 额外配置 |
|---|---|---|
| 支付宝 | /api/webhooks/alipay | 在 .env.local 设置 ONEPAY_WEBHOOK_ORIGIN 为 HTTPS 源站，不加路径，重启后新下的订单才携带通知地址 |
| Creem | /api/webhooks/creem | 在测试店铺设置 [checkout.completed](https://docs.creem.io/code/webhooks)，配置完整 HTTPS URL，并在 .env.local 填 CREEM_TEST_WEBHOOK_SECRET 后重启 |

转发时保留原始请求体和 Creem-Signature。支付宝用表单，Creem 用 JSON。服务端首先验签，再向平台查单，未知订单或未完成事件不会获得额度。查单或签名核对失败时不确认到账，仍可从原订单重试。
