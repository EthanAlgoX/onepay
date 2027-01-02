# 自助部署 OnePay 模拟 API

[打开部署向导](https://onepay.runs-at.dev/deploy) · [开发者接入](connect.md) · [邀请制服务器配置](../deploy/beta/README.md) · [回到首页](../README.md)

想在自己的电脑验证收费流程？使用 **本机运行**。想重启后保留后台服务？选 **Docker 部署**。需要邀请其他开发者使用自己的服务器？选择 **独立域名**。向导只在浏览器生成命令，需要由你在可信终端执行。请勿输入密钥、密码或私有地址。

![选择本机 Docker 端口并生成部署命令](images/self-deploy.png)

三个模式都运行单机 OnePay API、开发者控制台和独立 SQLite 账本。次数包与 Pro 全程模拟，禁止真实扣款。自建控制台入口为 `/portal`，使用独立开发者账号。托管站的 D1 账号、商户报表、运营设置和密钥不会自动复制过来。

## 1. 准备源码

需要 Node.js 22.13+ 和 Git。Docker 模式另需在目标主机启动本机 Docker Engine 与 Docker Compose v2。请在可信终端确认 Docker 使用本机上下文。初次构建会下载基础镜像。下方命令在源码根目录执行，已检出 v2.0.0 的用户可跳过克隆。

```sh
git clone --branch v2.0.0 --depth 1 https://github.com/EthanAlgoX/onepay.git
cd onepay
```

自助部署脚本使用内置模块，无需先安装整个 Next.js 工作台。若需要更换端口，请在后续每条命令中保留相同的 `--port` 参数。相同模式和地址复用同一个实例目录。变更模式、端口或域名会使用不同目录。

## 2. 选择一个模式

### A. 本机运行

```sh
npm run deploy:self -- serve --port 8787
```

看到「本机模拟服务已就绪」，打开 [本机控制台](http://127.0.0.1:8787/portal) 注册开发者账号。新建项目，保管好只显示一次的测试密钥。打开另一个终端运行下方命令，成功时应看到 `healthy: true`、`mode: test`、`planMode: mock` 对应的 JSON 字段。按 Ctrl+C 停止前台服务，数据仍保留。

```sh
npm run --silent deploy:self -- status --node --port 8787 --json
```

### B. 本机 Docker

```sh
npm run deploy:self -- up --port 18888
npm run deploy:self -- status --port 18888
```

访问 [Docker 控制台](http://127.0.0.1:18888/portal)。API 端口只绑定 127.0.0.1，容器以普通用户运行，挂载独立数据卷。再次执行 `up` 时 Compose 会重新构建并沿用该实例的数据。停止时执行 `npm run deploy:self -- stop --port 18888`，保留数据卷。

### C. 自有服务器与 HTTPS 邀请注册

先将你管理的专用域名解析到服务器，确认防火墙、端口和证书签发条件。下方域名仅为示例。主机、带宽和域名可能由供应商收费。

```sh
npm run deploy:self -- up --domain billing.example.org
npm run deploy:self -- status --domain billing.example.org
```

首次启动离线生成运营账号、初始化邀请制数据库和内部 API。重复执行会验证原始配置。此模式下 `status` 仅验证容器内部服务，未检查外部 DNS、证书或网关。**首次对外开放需要单独执行下面的命令**，它会启动 Caddy 并监听公网 80、443 端口，尝试自动申请证书。已发布实例再次执行 `up` 不会关闭正在运行的网关。

```sh
npm run deploy:self -- publish --domain billing.example.org
```

最后在可信 HTTPS 地址打开 `/healthz` 核对模拟状态。通过 `/portal/login` 登录运营账号，在运营中心签发一次性邀请码。受邀者从 `/portal/signup` 注册。独立域名模式沿用[邀请制配置](../deploy/beta/README.md)，支持按需接入 Creem 测试店铺，无需登录支付宝。自助脚本不使用共享的 `.data/beta.env`，不要混用两种部署命令。

## 3. 私有文件与日常维护

每次成功执行都会显示实例路径。可先执行 `prepare` 初始化本机文件，再运行 `check` 检查配置。Docker 模式还会用 Compose 检查最终配置，两步都不会启动服务。自动化程序可加 `--json` 获取结果并检查进程退出码。

| 私有文件                          | 用途                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| `.data/self/<实例>/instance.json` | 服务端测试项目密钥、Compose 项目标识与实例地址。邀请模式还含商户凭据保管密钥。请加密备份 |
| `operator.json`                   | 仅邀请模式生成。首次登录后移入密码管理器，保留原凭据。文件不会自动重建                   |
| `cloud.sqlite`                    | 本机前台模式的数据库。Docker 模式写入专用数据卷                                          |
| `backups/*.sqlite`                | 含账本和账号数据的快照。请加密保存，和私有配置分开保管                                   |

这些文件只供管理者使用。不要把文件、数据库、密钥、原始 Compose 展开结果或 Docker 环境输出粘贴到 AI 对话、提交至 Git 或打包到前端。部署脚本不读取已有 `.data/cloud.env`，自助实例使用单独生成的配置。

## 4. 快照与恢复

保持正在运行的模拟服务，执行与启动时相同的模式和地址。例如本机前台模式的备份命令如下。Docker 则省略 `--node`，域名模式使用 `--domain` 替代端口。命令生成一致的 SQLite 快照，并检查数据库和实例密钥。Docker 备份需要 API 容器正在运行。

```sh
npm run deploy:self -- backup --node --port 8787
```

**恢复只允许空目标。** 请在全新主机或全新隔离目录使用同一个源码版本，将可信的原始实例配置和目标快照放回相同相对目录，沿用地址和密钥。不要删除原账本。Docker 模式请确认使用全新的 Docker 数据目录，具有相同项目名的旧卷仍可能包含数据库。先执行 `check`，再按下列格式运行恢复命令，文件名换为备份输出值。恢复前不要运行 `up` 或 `serve`，否则它们会先初始化新数据库。

```sh
npm run deploy:self -- check --node --port 8787
npm run deploy:self -- restore --node --port 8787 --snapshot 1798870000000-0123abcd.sqlite
npm run deploy:self -- serve --port 8787
```

登录控制台核对项目、余额和订单后再切换。快照不包含网关配置或证书卷。恢复 HTTPS 实例时还要按[网关备份说明](../deploy/beta/README.md#升级和恢复)处理这些数据。

## 常见问题

| 现象                 | 排查方式                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| 启动提示端口被占用   | 查看原有实例是否已经运行。新实例可指定一个未占用的 1024–65535 端口                                   |
| 配置权限错误         | 检查目录归属与符号链接。类 Unix 系统下实例目录和备份目录权限应为 0700，配置和快照为 0600             |
| 找不到配置或原有数据 | 核对当前源码目录、模式和地址。确认实例目录与原始数据卷匹配，保留现有文件，找回原始密钥               |
| Docker 检查失败      | 确认 Docker 服务和 Compose v2 可用，镜像可拉取，本机端口未被占用                                     |
| HTTPS 检查失败       | 确认 DNS、80/443、证书状态。网关可能已经启动，未准备好公开时请用 `stop --domain 你的域名` 停止该实例 |
