# OnePay Connect · VS Code 插件

在已有应用中选择一个 POST 入口，写一句报价，核对预览后得到一份带模拟付费墙的独立副本。**原项目保留，插件不启动应用、不发起付款。**

> 每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。

| 应用                            | 本地模拟 | 云端测试 | 可直接打开的示例                                                          |
| ------------------------------- | -------- | -------- | ------------------------------------------------------------------------- |
| Next.js App Router + TypeScript | 支持     | 支持     | [CopyLab](https://github.com/EthanAlgoX/onepay/tree/main/example/copylab) |
| Express 5 · ESM                 | 支持     | 暂不支持 | [Express](https://github.com/EthanAlgoX/onepay/tree/main/example/express) |
| Hono 4 · ESM                    | 支持     | 暂不支持 | [Hono](https://github.com/EthanAlgoX/onepay/tree/main/example/hono)       |

## 从源码安装

在可信的 [OnePay 仓库](https://github.com/EthanAlgoX/onepay) 根目录运行，使用 Node.js 22.13 或更高版本。

```sh
npm ci
npm --prefix packages/vscode test
npm --prefix packages/vscode run package
```

在桌面版 VS Code 1.85 或更高版本打开扩展视图，从「…」菜单选择 **从 VSIX 安装**，选择 `packages/vscode/dist/onepay-connect-0.2.0.vsix`。也可以使用命令行。

```sh
code --install-extension packages/vscode/dist/onepay-connect-0.2.0.vsix
```

插件只包含界面、调用脚本和说明文件，运行时仍需本机的 OnePay 仓库和已安装的 CLI 依赖。打包使用固定文件清单和时间戳，相同源码与锁定依赖能生成相同文件。不会覆盖旧包，再次打包可用 `npm --prefix packages/vscode run package -- /path/to/output` 指定其他输出目录。

## 第一次接入

1. 用桌面版 VS Code 打开并信任本机应用根目录。首次试用推荐先把示例应用复制到 OnePay 仓库外。也可以直接打开表中的三个示例子目录。不要把工具仓库本身、它的父目录或 Node 程序放进工作区。插件不处理远程或虚拟工作区。
2. 在命令面板运行 **OnePay: 一句话接入模拟收费**。首次选择可信的 OnePay 仓库、核对 Node 程序的绝对路径并确认。插件直接调用仓库的 `bin/onepay.ts`，无需预先构建 CLI。更换工具路径时运行 **OnePay: 配置接入工具**。
3. 单个可用路由会自动选中。多个入口时从列表选择一个，如 `POST /api/rewrite`。Next.js 选择 **本地模拟**，Express 和 Hono 自动使用本地模拟。可直接接受预填报价。
4. 填一个尚不存在的同级目录名，核对只读预检展示的路由、额度、价格、购买弹窗和目标路径。点击 **生成新副本** 才会写入。成功后可看到通过静态验证的接入文件数。
5. 审阅新副本的 `onepay/README.md` 和脚本。按说明在无密钥环境安装依赖并在本机运行。以 CopyLab 为例，第一次精简免费，第二次触发 HTTP 402。确认模拟支付并重试成功后，20 次还剩 19 次。

## 查看结果与排错

| 我想做什么             | 操作                                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 先看看哪些接口能接入   | 在原项目运行 **OnePay: 检查项目与 POST 路由**。只读检查不访问云端，最多预览 12 个入口，接入时能从完整列表选择。                                                                                           |
| 检查生成的文件是否变化 | 打开副本根目录，运行 **OnePay: 验证已有副本**。它按 `onepay/manifest.json` 静态核对接入文件，不改写副本。若直接打开了仓库内置示例，需先将生成的副本移到工具仓库外再单独打开。                             |
| 找不到可选路由         | Next.js 需要 `tsconfig.json`、根布局和 `app/api` 或 `src/app/api` 下导出 POST 的静态 `route.ts`。Express 和 Hono 需要在 ESM 入口顶层用 `const` 创建单一应用，并直接调用 `app.post('/api/...', handler)`。 |
| 检查或验证失败         | 确认项目根目录有 `package.json`，移出硬编码凭据和大型资源。已有支付逻辑请先人工审阅。文件变化时先查看差异，必要时从原项目重新生成另一个副本。                                                             |
| 需要手动接入购买弹窗   | 在副本的 `/onepay` 页面核对报价，按副本说明接入同源弹窗，再测试原任务的重试流程。                                                                                                                         |

静态验证覆盖清单列出的接入文件。运行时行为和支付流程仍需单独测试。检查、预检和验证均不会执行项目脚本。

## 云端测试（仅 Next.js）

先在自己的测试服务或[公网测试站](https://onepay-beta.firmsaffron7.chatgpt.site/merchant)创建测试项目。运行 **OnePay: 保存云端测试项目**，填入服务源地址和项目编号，核对目标，再在密码框中填写项目测试密钥。公网测试站服务源地址为 `https://onepay-beta.firmsaffron7.chatgpt.site`，不带 `/v1`。只允许 HTTPS 或本机环回 HTTP。需要额外站点访问令牌的私有实例请用 [CLI](https://github.com/EthanAlgoX/onepay/blob/main/docs/connect.md)。

再次运行接入命令，选择 **云端测试项目**，粘贴工作台生成的报价。云端预检前会展示目标地址和编号。确认后，CLI 在预检和生成时分别读取 `GET /v1/project`，核对项目编号、报价、渠道和周期。支持月订阅与微信支付的 Sites 测试项目可以使用以下指令。

> 每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。

- 插件只通过 VS Code SecretStorage 持久保存一组云端配置。换项目或工具路径后请重新保存。**OnePay: 清除云端测试项目** 只删除插件保存的记录，若密钥泄露请在工作台轮换。
- 项目测试密钥仅作为环境变量提供给已确认的 OnePay CLI 子进程。用户指令通过标准输入传递。插件不使用 shell，不把密钥放入参数、日志、配置文件或副本。使用前请自行核验工具和服务来源。不要把密钥粘贴进报价或发给 AI。
- 启动已审阅的云端副本时，需自行在后端设置 `ONEPAY_CLOUD_URL` 和 `ONEPAY_CLOUD_KEY`。安装依赖时不要提供密钥。模拟订单不能用于真实交付。

插件只做静态接入和校验，不执行项目脚本、不自动安装或启动应用。它以浏览器 Cookie 区分演示用户。已有账号系统需要在服务端提供身份模块时，请通过 CLI 的 `--user-module` 选项配置。支持单个静态 POST 路由和非流式 JSON、纯文本任务，实际生成结果请在运行前审阅。
