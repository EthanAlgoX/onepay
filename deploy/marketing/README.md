# OnePay 独立官网

[源码](../../cloud/edge/Marketing.tsx) · [静态发布仓库](https://github.com/EthanAlgoX/onepay-site) · [完整测试站](https://onepay-beta.firmsaffron7.chatgpt.site/) · [接入已有项目](../../docs/ai-tools.md)

同一组 React 组件可随测试站运行，也可以导出成三个静态页面。静态版只展示开源项目和模拟示例，访问者无需登录。

| 页面 | 能做什么 |
| --- | --- |
| `/` | 切换支付宝、微信支付和 Creem，预览买包后剩余的次数 |
| `/pricing/` | 对比测试套餐，按交易额和费率试算净额 |
| `/integrations/` | 选择 Cursor、Claude Code、Codex CLI 或 Gemini CLI，复制配置命令 |

**登录、演示、注册、邀请与商户操作都在原测试站完成。** 静态版没有账号表单或服务端接口。页面只从本站加载资源，浏览器策略禁止连接 API 和提交表单。切换域名不影响原有项目、API 地址或回调。收藏登录页时请直接保存[原站地址](https://onepay-beta.firmsaffron7.chatgpt.site/login)。

## 本地构建与验收

在项目根目录用 Node.js 22.13 或更高版本运行以下命令。浏览器验收还需要本机 Chrome 和 Python 3。

```sh
npm ci
npm run site:build
python3 -m http.server 5197 --bind 127.0.0.1 --directory build/marketing
```

在另一个终端执行以下命令。第一项检查会阻止站外资源和写请求。第二项匿名访问完整测试站，检查网页标题、登录回跳、未登录时的 API 保护和模拟支付状态。

```sh
npm --prefix tests-v4 ci --ignore-scripts
node tests-v4/marketing-static.mjs http://127.0.0.1:5197
npm run site:check -- https://onepay-beta.firmsaffron7.chatgpt.site
```

## 绑定自己的域名

1. 在 [Site.tsx](Site.tsx) 中核对 `app`。它应指向自己控制的长期 HTTPS 服务，用于登录、应用功能与搜索引擎的规范网址。更改后同步调整浏览器测试期望，重新构建。
2. 用全新的构建目录发布 `build/marketing/`，只上传生成的网页、脚本、样式、站标、许可证和 `.nojekyll`，不要上传项目根目录。需部署在域名根路径。静态站更新需重新构建和发布。
3. 本项目用独立的 GitHub Pages 仓库从 `main` 根目录发布，原交互教程保持独立。先在 Pages 设置中添加自己控制的域名，再按 [GitHub 的配置步骤](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)设置 CNAME，目标为 `账号名.github.io`，不带路径。分支发布要保留仓库根目录中的 `CNAME` 文件。
4. 等待 DNS 验证和证书签发，开启 **Enforce HTTPS**。检查三个页面和手机端导航。确认登录链接指向长期服务，静态域名上的 `/login`、`/healthz` 和 `/console/referrals` 均不提供服务。

## 免费地址的使用期限

本次为展示页绑定的 `onepay.sitey.my` 是借用的子域名，父域由服务商管理。首次使用期至 **2027 年 2 月 1 日 20:28（北京时间）**。在 [Sitey 的续期窗口](https://sitey.my/blog/free-subdomain-without-signup)内，所有者可在到期前 7 天登录管理页，导入记录并手动续一个月。管理凭据只由域名所有者本地保存，不能写入 Git、工单或浏览器代码。

如果决定停用，应在仍控制该名称时先移除公开入口和 DNS 记录，再解除 Pages 绑定。过期后先核实所有权再使用。长期集成只使用[完整测试站](https://onepay-beta.firmsaffron7.chatgpt.site/)或自己持续控制的域名。
