# 用独立域名邀请开发者试用 OnePay

适合在一台自有服务器上邀请小团队体验商户接入、测试结账和服务费出账。一个 Node.js 进程管理同一份 SQLite 数据。每位开发者用自己的账号和项目密钥，运营者离线创建，注册只接受一次性邀请码。

**默认没有真实扣款。** 次数包和 Pro 升级使用模拟支付。商户只能申请绑定 Creem 测试店铺。本部署关闭正式收款、管理员 API 和静态商户配置。支付宝无需登录。不要在测试环境保存真实买家数据。

```mermaid
flowchart LR
  Visitor[受邀开发者与业务后端] -->|HTTPS| Proxy[Caddy]
  Proxy -->|内部网络| API[OnePay 服务]
  API --> Ledger[(独立 SQLite 数据卷)]
  API -.按需验证测试订单.-> Test[Creem 测试接口]
  Owner[运营者] -->|审核和出账| Proxy
```

## 准备主机和域名

- 一台可运行 Docker Engine、Docker Compose v2 和 Node.js 22.13+ 的主机。以下命令从仓库根目录执行。选用干净的终端，避免已导出的 `ONEPAY_*` 或 `COMPOSE_*` 变量覆盖本实例的配置。
- 一个专用域名。将其公网 DNS 记录指向这台主机，确保发布的 IPv4 和 IPv6 记录均可达。允许公网访问 TCP 80 和 443。以下示例中的 `billing.example.org` 应换成自己控制的域名。
- [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https) 会在启动网关后为公网域名申请并续签证书，HTTP 会重定向到 HTTPS。申请证书前请确认主机和域名归属。主机、网络和域名可能产生供应商费用。

[Compose 配置](compose.yaml)使用独立的 `onepay-beta` 项目和持久卷。只有 Caddy 映射主机端口，API 的 8787 仅用于内部网络。保持 Caddy 为直接接收访客请求的入口。[代理配置](Caddyfile)按连接来源覆盖 `X-Forwarded-For`，并清除其他来源地址头，详见 [Caddy 反向代理请求头说明](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)。前面再加其他代理会让多个访客共享限流额度。不要发布 API 容器端口或将无关容器接入该网络。

## 首次启动

在新实例上生成配置。此步只写本机文件。传入由小写英文字母、数字、连字符和点组成的域名，省略协议、端口和路径。

```sh
node deploy/beta/configure.mjs billing.example.org
```

| 私有文件                   | 用途                                                                             |
| -------------------------- | -------------------------------------------------------------------------------- |
| `.data/beta.env`           | 域名、预置测试项目密钥和商户凭据保管密钥。将原始配置加密备份，和数据库分开存放。 |
| `.data/beta-operator.json` | 随机运营账号名和密码。仅供初始化和本人登录，单独保存在密码管理器。               |

任一文件已存在时，命令会退出。不要在共享日志中输出这些文件、执行不带 `--quiet` 的 `docker compose config`，或将文件发给 AI。初始化过程从标准输入读取账号文件，密码不会被写到 Compose 环境变量或初始化日志。

定义仅在本终端生效的辅助函数，检查配置并构建 API。以下步骤不会发布端口。

```sh
onepay_beta() {
  docker compose --env-file .data/beta.env -f deploy/beta/compose.yaml "$@"
}

onepay_beta config --quiet
onepay_beta build api
onepay_beta run --rm --no-deps -T api node cloud/beta-init.mjs < .data/beta-operator.json
onepay_beta up -d --wait api
onepay_beta ps
```

**仅在新卷上执行一次 `beta-init.mjs`。** 初始化脚本先创建运营者、撤销初始化会话，再把完整数据库放入专用卷。重复执行会退出。服务会验证运营者与域名、项目密钥、保管密钥的绑定。旧数据库或不匹配的配置将阻止启动，不会把运营权限分配给首位注册用户。

确认 API 健康后发布网关。以下命令会对外开放端口并尝试申请证书。将地址替换成实际域名，首次签发可能需要等待。

```sh
onepay_beta up -d --wait
curl -fsS https://billing.example.org/healthz
```

检查响应中的 `ok` 为 `true`、`mode` 为 `test`、`planMode` 为 `mock`。请使用受信任的 HTTPS 地址登录，证书报错时先检查 DNS、端口和证书签发状态。

## 邀请第一位开发者

1. 使用已保存的运营账号登录 `/portal/login`，在「运营中心」生成一次性邀请码。登录成功并确认凭据已保存后，移除服务器上的临时 `.data/beta-operator.json`。**该文件只在首次初始化时使用，账号密码仍然有效。**
2. 将 `/portal/signup` 地址和单次邀请码安全交给受邀者。由开发者自行设置密码、创建项目、保存仅显示一次的项目密钥。
3. 按[商户接入说明](../../docs/merchant-setup.md#开发者提交和接入)提交自己的 Creem 测试商品。运营者审核后，开发者可生成专用直连密钥。请跳过本机版 `cloud:operator` 命令，本部署已经创建运营账号。
4. 先按[服务费账单](../../docs/fees.md)验证模拟缴费。如需在 Creem 测试收银台缴费，可在 `.data/beta.env` 中按[测试缴费说明](../../docs/fee-checkout.md)成对配置 `ONEPAY_FEE_TEST_API_KEY` 和 `ONEPAY_FEE_TEST_PRODUCTS`。使用运营者自己的独立测试凭据，执行 `onepay_beta up -d --wait` 重新加载配置。

## 升级和恢复

每次新开终端都要重新定义上面的 `onepay_beta` 函数。升级前先停止写入，再对 `beta-data` 卷做一致性快照。`caddy-data` 与 `caddy-config` 保存网关数据，其中含证书私钥，也应限制访问并单独备份。保留原始 `.data/beta.env` 与运营账号凭据。不要将开发、内测和正式环境共用一个卷。

```sh
onepay_beta stop
# 此时完成卷备份并更新仓库版本
onepay_beta up -d --build --wait
```

恢复时使用原有域名、密钥、完整的数据库卷和相同的 Compose 项目名。无需再次执行初始化。避免使用 `down -v`，它会移除持久卷。若密钥遗失或域名需要迁移，请先保留现有卷与配置，当前版本不支持自行改绑运营者或更换已绑定的域名和密钥。
