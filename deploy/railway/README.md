# 在 Railway Free 部署 OnePay 演示服务

此配置适用于**新建、独立的 `onepay` 项目**。它管理整个目标环境，可能删除未声明的服务、卷或变量。不要在已有业务的项目中套用。使用 [Railway IaC](https://docs.railway.com/infrastructure-as-code)，配置入口是 [`.railway/railway.ts`](.railway/railway.ts)。

[Free 套餐](https://docs.railway.com/pricing/free-plan)含一个项目、一个默认 0.5 GB 持久卷，每月有 5 美元资源额度。服务空闲会休眠，用完额度会停服。这个配置使用单实例、SQLite 和平台分配的域名，适合演示。开发者可自行注册，项目交易和 Pro 套餐支付均为模拟。

## 1. 本地检查

使用 Node.js 24 和 npm，从仓库根目录进入独立配置目录。以下命令不需要 Railway 账户。

```sh
cd deploy/railway
npm ci --ignore-scripts
npm run check
```

配置默认从 `EthanAlgoX/onepay` 的 `main` 分支构建仓库根目录的 [Dockerfile](../../Dockerfile)。使用自己的分支或仓库时，先修改 `github(...)` 并确保 Railway 有读取权限。部署用的代码必须包含初始化挂载卷后降权到 `node` 的启动逻辑。

## 2. 首次配置

1. 在 Railway Free 工作区新建项目 `onepay`，在 `production` 环境中只新建一个同名的 **Empty Service**。先不接代码。不要另建数据库或手动创建卷。
2. 在该服务的 **Settings → Networking → Public Networking** 点 **Generate Domain**，目标端口填 `8787`。自动分配的域名需[单独生成](https://docs.railway.com/networking/domains/working-with-domains)。配置使用 `https://${{RAILWAY_PUBLIC_DOMAIN}}` 作为浏览器与收银台的源地址。
3. 在该服务的 **Variables** 中将 `ONEPAY_API_KEY` 设置为新生成的独立随机值，格式为 `op_test_` 加 64 位小写十六进制字符。可用密码管理器生成 32 字节随机值的十六进制编码。保存并密封该变量，保留在 Railway。配置通过 [`preserve()`](https://docs.railway.com/infrastructure-as-code/reference) 复用它。不要上传本机的 `.data/cloud.env`，也不需要管理密钥或支付凭据。
4. 确认空服务和变量均已保存。配置会把 `onepay-data` 挂载到 `/data`，按套餐默认大小创建。Railway [以 root 挂载卷](https://docs.railway.com/volumes)，因此仅在此平台设置 `RAILWAY_RUN_UID=0`。启动程序应先初始化权限，再以非 root 用户运行服务。

## 3. 核对目标并发布

安装 [Railway CLI](https://docs.railway.com/cli) 5.42.1 或更高版本，继续在本目录操作。登录后按提示选择刚建的项目和 `production` 环境。配置文件中的项目名不会替你选择部署目标。

```sh
railway login
railway link
railway status
railway config plan
```

只在目标正确、计划复用刚建的空服务、仅创建一个挂载至 `/data` 的卷且无删除操作时，运行 `railway config apply` 并核对确认提示。部署后访问生成域名的 `/healthz`，确认 `ok` 为 `true`、`planMode` 为 `mock`，再打开 `/portal/signup`。创建测试项目后重新部署并登录，核对项目和订单仍然存在。若只想由受邀人员体验，可将 `ONEPAY_REGISTRATION` 改成 `'invite'`，重新核对并应用，再在运行中的服务里[签发一次性邀请码](../../docs/invites.md)。

[计费服务使用指南](../../docs/cloud.md) · [Railway 命令参考](https://docs.railway.com/cli/config)
