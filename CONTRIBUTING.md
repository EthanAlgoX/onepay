# 参与 OnePay 开发

欢迎改进接入检查、补充示例、修复计费边界问题，或帮助完善中英文文档。提问题前可先看 [适用范围](README.md#我的项目能用吗) 和 [常见问题](docs/guide.md#常见问题)。

## 在本机验证

使用 Node.js 22.13 或以上版本，在仓库根目录运行以下命令。

```sh
npm ci
npm --prefix packages/mcp ci --ignore-scripts
npm run test:cli
npm run test:cloud-stack
npm run check
npm test
npm run build
npm run showcase
```

等工作台和 CopyLab 启动后，另开终端运行 `npm run verify`，验证 Briefly 的两条本地模拟链路。修改接入生成器时，请同时用 [CopyLab](example/copylab) 验证新副本的购买和重试。常规贡献无需支付账号、官方沙箱或商户配置。

修改发布包时，可运行 `npm run cli:pack` 在 `build/` 生成独立的 `.tgz`。用 `node build/cli/bin/onepay.mjs --help` 查看选项。打包只读取指定的模板和构建依赖，新增模板请同步检查生成清单及第三方许可证。

修改服务或生成副本时，按 [v0.8.0 运行检查](docs/cloud.md#运行检查) 在 Chrome 里验证两个模拟渠道。GitHub Actions 还会重建容器，检查持久卷中的剩余次数。

| 你要修改的内容 | 相关目录 |
| --- | --- |
| 指令与价格解析 | [lib/prompt.ts](lib/prompt.ts)、[tests/prompt.test.ts](tests/prompt.test.ts) |
| 独立 CLI 及发布包 | [packages/cli](packages/cli)、[本地 MCP 配置](packages/mcp/setup.js) |
| 项目识别与生成 | [lib/integration](lib/integration)、[bin/onepay.ts](bin/onepay.ts) |
| 买家弹窗和业务路由 | [adapter](adapter)、[tests/adapter.test.ts](tests/adapter.test.ts) |
| 下单、扣次、退款、同步 | [lib/ledger.ts](lib/ledger.ts)、[lib/platform.ts](lib/platform.ts)、[tests](tests) |
| 独立服务、订单与预留 | [cloud](cloud)、[OpenAPI](cloud/openapi.json)、[服务集成测试](tests-v4) |
| 门户、套餐与模拟升级 | [门户指南](docs/portal.md)、[套餐状态](cloud/plans.mjs)、[浏览器测试](tests-v4/portal-browser.mjs) |
| SDK 与编程助手工具 | [Node.js SDK](packages/sdk)、[MCP Server](packages/mcp) |

## 提交问题或改动

- 报告问题时提供系统、Node.js 版本、最小复现步骤和预期结果。优先使用仓库里的示例或虚构数据。
- 请勿在公开 Issue、日志、截图或 PR 中包含凭据、真实订单、支付链接、Cookie、`.data` 或用户源码。
- 每个 PR 聚焦一项改动，附验证步骤。修复计费问题时，补充能复现原问题的回归测试。涉及页面改动时，附一张用模拟数据生成的截图。
- 保持本地模拟为默认选项。自动化测试应使用临时数据和模拟响应，避免对支付平台发起真实请求。
