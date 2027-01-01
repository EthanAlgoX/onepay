# OnePay Connect · VS Code 插件

在 VS Code 打开现有 Next.js 应用，给出一句报价，预览收费入口和价格。确认后，插件会在原项目旁边生成一个可审阅的独立副本。支持本机模拟和已有 OnePay 测试项目。**全程不发起付款。**

## 从源码安装

在可信的 [OnePay 仓库](https://github.com/EthanAlgoX/onepay) 根目录运行，使用 Node.js 22.13 或更高版本。

```sh
npm ci
npm --prefix packages/vscode test
npm --prefix packages/vscode run package
```

在桌面版 VS Code 1.85 或更高版本打开扩展视图，从「…」菜单选择 **从 VSIX 安装**，选择 `packages/vscode/dist/onepay-connect-0.1.0.vsix`。也可以使用命令行。

```sh
code --install-extension packages/vscode/dist/onepay-connect-0.1.0.vsix
```

插件只包含界面、调用脚本和说明文件，运行时仍需本机的 OnePay 仓库和已安装的 CLI 依赖。打包使用固定文件清单和时间戳，相同源码与锁定依赖能生成相同文件。不会覆盖旧包，再次打包可用 `npm --prefix packages/vscode run package -- /path/to/output` 指定其他输出目录。

## 第一次接入

1. 在本机打开并信任一个带 `typescript` 依赖和 `tsconfig.json` 的 Next.js App Router 项目。工作区目录与接入工具仓库应相互独立，Node 程序需在工作区外。内置示例 `example/copylab` 是唯一例外，可直接打开这个子目录试用。插件不处理远程或虚拟工作区。
2. 从命令面板运行 **OnePay: 一句话接入模拟收费**。首次选择 OnePay 仓库所在目录，核对 Node 程序的绝对路径，确认信任这套工具。更换路径时运行 **OnePay: 配置接入工具**。
3. 选择 **本地模拟**，可直接使用下方报价。只有一个可用的静态 POST 入口时，路由栏可留空。多个入口时输入一个路径，如 `/api/rewrite`。
4. 输入一个尚不存在的同级目录名。插件先调用 `connect --check`。核对弹窗里的原目录、新目录、路由、渠道、额度、价格和购买弹窗接入状态，点 **生成新副本**。取消会保留原项目，预检本身不写入副本。
5. 按新目录中的 `onepay/README.md` 审阅脚本、安装依赖并自行运行。首次精简免费，再次使用时会遇到 HTTP 402。确认模拟支付并继续原任务，20 次还剩 19 次。

> 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

## 云端测试

先在自己的测试服务或[公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)创建测试项目。运行 **OnePay: 保存云端测试项目**，填入服务源地址和项目编号，核对目标，再在密码框中填写项目测试密钥。公网测试站服务源地址为 `https://onepay-beta.firmsaffron7.chatgpt.site`，不带 `/v1`。只允许 HTTPS 或本机环回 HTTP。需要额外站点访问令牌的私有实例请用 [CLI](https://github.com/EthanAlgoX/onepay/blob/main/docs/connect.md)。

再次运行接入命令，选择 **云端测试项目**，粘贴工作台生成的报价。云端预检前会展示目标地址和编号。确认后，CLI 在预检和生成时分别读取 `GET /v1/project`，核对项目编号、报价、渠道和周期。支持月订阅与微信支付的 Sites 测试项目可以使用以下指令。

> 每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。

- 插件只通过 VS Code SecretStorage 持久保存一组云端配置。换项目或工具路径后请重新保存。**OnePay: 清除云端测试项目** 只删除插件保存的记录，若密钥泄露请在工作台轮换。
- 项目测试密钥仅作为环境变量提供给已确认的 OnePay CLI 子进程。用户指令通过标准输入传递。插件不使用 shell，不把密钥放入参数、日志、配置文件或副本。使用前请自行核验工具和服务来源。不要把密钥粘贴进报价或发给 AI。
- 启动已审阅的云端副本时，需自行在后端设置 `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY`。安装依赖时不要提供密钥。模拟订单不能用于真实交付。

插件只做静态接入和校验，不执行项目脚本、不自动安装或启动应用。它以浏览器 Cookie 区分演示用户。已有账号系统需要在服务端提供身份模块时，请通过 CLI 的 `--user-module` 选项配置。支持单个静态 POST 路由和非流式 JSON、纯文本任务，实际生成结果请在运行前审阅。
