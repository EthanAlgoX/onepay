# 用邀请码开放开发者注册

适用于自托管 Node.js 版。想让几位开发者先试用时，运营者可以给每人签发一个限时、单次有效的邀请码。开发者注册后使用自己的账号和密码登录。这个设置不改变私有 Sites 工作台的访问权限。

## 选择注册方式

| `ONEPAY_REGISTRATION` | 新开发者                           | 已有开发者 |
| --------------------- | ---------------------------------- | ---------- |
| `invite`              | 填写有效邀请码后注册               | 正常登录   |
| `0`                   | 关闭注册                           | 正常登录   |
| `1`                   | 开放注册                           | 正常登录   |
| 未设置                | 本机 HTTP 默认开放，HTTPS 默认关闭 | 正常登录   |

在仓库根目录执行以下命令。已有实例只需把 `ONEPAY_REGISTRATION=invite` 加入服务端环境并重启。请继续使用相同的 SQLite 文件和数据卷。

```sh
npm run cloud:init
ONEPAY_REGISTRATION=invite npm run cloud
```

在另一个终端进入同一仓库，生成一个有效期为 24 小时的邀请码。

```sh
node cloud/invite.mjs create 24
```

运营命令直接使用本机 SQLite。它读取与服务相同的 `ONEPAY_DB`，默认路径为 `.data/cloud.sqlite`。使用自定义路径时请在两个终端设置同一个值。请先启动一次新版服务初始化数据表。

## 让开发者完成注册

1. 命令输出中，`code` 是只显示这一次的注册凭据，`id` 是方便查找、撤销的编号。仅向预期接收者私下提供 `code` 和服务的 `/portal/signup` 地址。不要将邀请码拼到网址、写进日志或提交到仓库。
2. 开发者打开注册页，输入邀请码、用户名和独立密码。首次注册成功后会自动登录，随后即可[创建项目并获取项目密钥](portal.md#用一句话建项目)。邀请码不能用于访问项目 API。
3. 如果用户名重复或注册未完成，邀请码仍可在有效期内重试。两个请求同时使用同一个邀请码，最多只有一个能完成注册。后续登录不再需要邀请码。

## 查看和撤销

```sh
node cloud/invite.mjs list
node cloud/invite.mjs revoke inv_0123456789abcdef01234567
```

请把第二条命令中的 `inv_0123456789abcdef01234567` 整体替换为列表中以 `inv_` 开头的编号。列表只显示编号、状态和 UTC 时间，状态为可用 `active`、已用 `used`、已过期 `expired` 或已撤销 `revoked`。数据库只保存邀请码的摘要。遗失时可撤销仍有效的编号，再用 `create` 生成一个新码。有效期可选 1 到 720 个整小时，省略时默认 24 小时。

撤销仅适用于仍有效且未使用的邀请码。关闭注册不会撤销未用邀请码，也不会注销已注册的账号。需要使旧邀请失效时，请逐一撤销或等它们到期后再恢复邀请注册。

## 使用 Docker Compose

将 `ONEPAY_REGISTRATION=invite` 加到 Compose 使用的环境文件中。使用当前版本的镜像启动服务，并在运行中的容器内执行管理命令。

```sh
docker compose --env-file .data/cloud.env up -d --build
docker compose --env-file .data/cloud.env exec api node cloud/invite.mjs create 24
docker compose --env-file .data/cloud.env exec api node cloud/invite.mjs list
```

[返回开发者控制台指南](portal.md) · [自托管部署说明](cloud.md#自托管与数据持久化)
