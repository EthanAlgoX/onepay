# 用 AI 助手接入、验证和修复 OnePay

适用于 **Next.js App Router、Express 5、Hono 4** 的本机模拟收费。助手只能提供定价。你在 MCP 客户端预设原项目、收费副本和可选的恢复目录。工具不会安装依赖、启动用户应用、登录支付宝或发起真实交易。

已有正常的云端测试项目时，继续使用 [Connect](../packages/mcp/README.md#一句话改造已有项目)。本页使用 v1.4 **源码版**的独立入口，已发布的 CLI v1.2.0 工作区只有原来的两个 Connect 工具。

## 1. 配置本机服务

准备 Node.js 22.13+。下载 [OnePay 源码](https://github.com/EthanAlgoX/onepay)，在仓库根目录执行下面两条命令。

```sh
npm ci
npm --prefix packages/mcp ci --ignore-scripts
```

将下方配置合并到支持 stdio 的 MCP 客户端，替换为你电脑上的绝对路径。可先用仓库自带的 `example/copylab` 试用。只指定可信的项目和输出父目录。

```json
{
  "mcpServers": {
    "onepay-workflow": {
      "command": "node",
      "args": ["/absolute/path/onepay/packages/mcp/workflow.js"],
      "env": {
        "ONEPAY_CONNECT_PROJECT": "/absolute/path/onepay/example/copylab",
        "ONEPAY_CONNECT_OUT": "/absolute/path/copylab-paid",
        "ONEPAY_CONNECT_RECOVERY_OUT": "/absolute/path/copylab-recovered"
      }
    }
  }
}
```

| 环境变量 | 如何选择 |
| --- | --- |
| `ONEPAY_CONNECT_PROJECT` | 有正常源码、依赖清单与静态 POST 入口的原项目 |
| `ONEPAY_CONNECT_OUT` | 首次接入使用尚不存在的目录。复核时保持指向已有收费副本 |
| `ONEPAY_CONNECT_RECOVERY_OUT` | 可选。旧副本损坏时，在这个新目录从原项目重建。如果已生成恢复副本，后续验证也会识别它 |
| `ONEPAY_CONNECT_ROUTE` | 多个候选入口时预选一个，例如 `/api/rewrite` |
| `ONEPAY_CONNECT_USER_MODULE` | 仅 Next.js 可选，填写项目内定义服务端 `userFor` 的 TypeScript 文件。默认使用浏览器演示身份 |

三个目录必须互相独立，禁止嵌套或使用链接作为目录。输出父目录需预先存在。不要向此服务传递云端配置、支付账号或密钥。运行期间请勿并发移动或修改项目目录。

## 2. 给助手一句话

重启助手，确认看到了下方四个工具。如果只想看报价，请只让助手调用 `onepay_plan`。

> 用 onepay_plan 检查这个项目。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。预检通过后按 next 工具生成或验证副本。若原收费副本损坏，允许用 onepay_repair 在新的恢复目录重建。请保留原项目和旧副本，汇报路由、价格、演练结果，不要执行项目脚本。

四个工具接收相同参数。金额以分、美分返回。请在各次调用中使用同一句定价。

```json
{"prompt":"每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。"}
```

| 工具 | 行为 | 何时写文件 |
| --- | --- | --- |
| `onepay_plan` | 预检原项目和已有副本。根据 `state` 给出下一步 `next` | 只读 |
| `onepay_apply` | 重新检查后生成、验证并演练 | 首次生成到空闲的主输出路径 |
| `onepay_verify` | 复核现有副本，执行两渠道计费演练 | 只读 |
| `onepay_repair` | 从原项目重建，再次验证并演练 | 副本不存在时新建主副本。接入文件损坏时只能新建独立恢复副本 |

`state` 为 `missing` 时使用 `onepay_apply`，为 `verified` 时使用 `onepay_verify`。状态为 `damaged` 且 `ready: true` 时才请求重建。读写工具都会重新检查目录。若已有匹配且通过验证的副本，重复调用会返回 `written: false`。

## 3. 读懂验收结果

| 返回字段 | 如何核对 |
| --- | --- |
| `copy` | `primary` 表示主副本，`recovery` 表示恢复副本 |
| `verified`、`verifiedFiles` | 核对受保护的路由、计费清单、报价和运行时模板，返回通过检查的文件数 |
| `simulations` | `alipay` 与 `creem` 应均为 `passed`。两个隔离的内存账本使用项目报价演练免费额度、402、模拟购买、重复提交、扣次、退款和服务费冲销 |
| `executedApplication`、`productionReady` | 两者一直为 `false`。还需自行审阅安装脚本、依赖、身份隔离和业务流程 |

**恢复不会合并旧副本的改动、密钥或本地账本。** 保留旧目录供你比较。清单检查只覆盖接入文件，不能判断所有业务源码是否与原项目最新版本一致，也无法证明一份不可信副本安全。原项目业务逻辑有更新时，请改用新的主输出路径生成副本。确认副本可信后，可以按其 `onepay/README.md` 做浏览器验收。

## 常见阻塞

- `source_blocked` 表示原项目未通过诊断。检查 `error.checks`。遇到 `route` 时确认选择了静态 POST。遇到 `source-secrets` 时先移除硬编码凭据。遇到 `simulation` 时关闭正式、直连或沙箱配置。
- `wrong_copy` 或 `unsafe_copy` 表示现有目录与报价、路由、身份模块或本机模式不匹配，或存在无法安全读取的文件。请核对预设路径及原始报价。
- `recovery_required` 表示需要未使用的恢复目录。修改客户端中的 `ONEPAY_CONNECT_RECOVERY_OUT` 并重启服务。旧副本保留原状。

要在临时项目中复现副本损坏、修复和复验，在 OnePay 仓库根目录运行 `node --test packages/mcp/test/workflow.test.js`。测试使用真实 MCP stdio 客户端和临时目录，无需登录。
