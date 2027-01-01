# OnePay 交互教程

[打开演示](https://ethanalgox.github.io/onepay/) · [开发者 API](../cloud.md) · [官方测试环境](../../SANDBOX.md)

面向开源项目读者的静态教学示例，展示一句话定价、试用耗尽、模拟支付、任务重试和退款。页面不会注册账号、读取密钥、调用支付渠道或访问业务后端。刷新即清空。请只用示例文本。

- 点击「应用定价」后，可在「让 AI 接入已有项目」里复制指令，交给[已配置的 onepay_connect 工具](../../packages/mcp/README.md)。指令仅由四个定价数字和固定模板生成。编辑中的草稿不会替换已应用的报价。浏览器不允许写入剪贴板时，可手动选取指令。[查看接入步骤](../connect.md)。
- 构建时复用 [定价解析器](../../lib/prompt.ts) 和 [CopyLab](../../example/copylab/app/api/rewrite/route.ts) 的文本精简函数。
- [模拟账本](session.mjs) 只在当前页面存在，用连续相同文本演示幂等重试。实际 API 使用任务编号和幂等键。记录中的 402 和 200 说明对应阶段的响应含义，浏览器不会向公网发送这些请求。
- [对照测试](session.test.mjs) 使用一次性 SQLite 内存数据库，逐步比较两个渠道的余额、费用和退款。[浏览器测试](../../tests-v4/playground-browser.mjs) 检查手机与桌面交互，阻止向其他站点发起请求。

用 Node.js 24 和 Chrome 在仓库根目录运行以下命令。

```sh
npm --prefix tests-v4 ci --ignore-scripts
npm run test:playground
python3 -m http.server 8080 --bind 127.0.0.1 --directory build/pages
```

打开 [本地预览](http://127.0.0.1:8080/)。只构建静态文件可运行 `npm run docs:build`。发布后运行 `node tests-v4/playground-browser.mjs --public` 验证线上版本。

[发布工作流](../../.github/workflows/pages.yml) 仅在上游仓库的 main 分支发布经过测试的七个文件。Fork 默认只运行测试。发布目录不包含 Node 服务、环境变量、订单、截图或本机数据。
