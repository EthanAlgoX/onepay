# OnePay Checkout · React 和 Vue 3

把 OnePay 的模拟收银台嵌入已有网站。买家可在站内选择渠道、输入优惠码、核对折后价，再到独立的 OnePay 页面确认模拟支付。预览不占名额，不登录支付宝，不会真实扣款。

## 1. 获取支付链接

进入[商户工作台](https://onepay.runs-at.dev/merchant#links)，选择项目，展开 **支付链接与优惠码**，点 **创建支付链接** 和 **复制链接**。把完整的 `https://onepay.runs-at.dev/pay/…` 地址作为 `link`。品牌和主题色在[收银台品牌设置](https://onepay.runs-at.dev/merchant#brand)中管理。

链接公开可见，持有人可创建模拟订单。请勿将项目密钥、单笔订单地址、买家信息或支付平台凭据放入页面。

## 2. 安装

下载 [OnePay 源码](https://github.com/EthanAlgoX/onepay)，在自己的应用目录中安装本地包。组件使用 ESM，已有 React 18.2 / 19 或 Vue 3.3+ 项目只需安装对应的框架。

```sh
npm install /absolute/path/to/onepay/packages/checkout
```

需要可复制安装包时，在 OnePay 仓库根目录执行 `npm pack ./packages/checkout`，再到应用目录执行 `npm install /absolute/path/to/onepay-dev-checkout-0.1.0.tgz`。本地安装无需 npm 发布权限。

## 3. 选择框架

在下列示例中将占位文字替换为第 1 步复制的完整支付链接。

### React

```jsx
import { OnePayCheckout } from '@onepay-dev/checkout/react';

export default function Pricing() {
  const paymentLink = '在这里粘贴完整支付链接';
  return <OnePayCheckout link={paymentLink} />;
}
```

### Vue 3

```vue
<script setup>
import { OnePayCheckout } from '@onepay-dev/checkout/vue';

const paymentLink = '在这里粘贴完整支付链接';
</script>

<template>
  <OnePayCheckout :link="paymentLink" />
</template>
```

## 4. 核对结果

用默认价格和减免 20% 的优惠码测试，模拟支付宝 ¥19.90 应显示 ¥15.92，Creem $4.99 应显示 $3.99。点 **前往 OnePay 确认**，在新页面点 **确认模拟支付**。回商户工作台刷新订单并核对订单号。停用支付链接也会停用对应组件。

| 配置项 | 作用 |
| --- | --- |
| `link` | 必填。工作台产生的公开 `/pay/` 地址，不接受附加参数、片段、内嵌用户名或密码 |
| `origin` | 选填。指定一个可信的自托管源，例如 `https://billing.example.com`。使用小写规范地址，不带路径和末尾斜杠。指定后只信任这个源 |

默认只接受 `https://onepay.runs-at.dev` 和 `https://onepay-beta.firmsaffron7.chatgpt.site`。自托管请在应用代码里固定 `origin`，不要从待验证的链接、URL 参数或买家输入推断。本地调试可指定 `http://127.0.0.1:5185`、`http://localhost:5185` 或 `http://[::1]:5185`，端口须匹配。公网网页使用 HTTPS。

组件自动将支付链接转换为同源的 `/embed/` 预览页。需要自行判断地址是否可用时，导入 `import { getEmbedUrl } from '@onepay-dev/checkout'`，调用 `getEmbedUrl(link, origin)`。格式或源校验失败会返回 `null`，组件展示提示且不会加载 iframe。过期、停用和名额不足由服务端判断。

- 收银台宽度自适应，最大 460 像素，高 680 像素。定位、背景和间距请在外层容器设置。组件不转发未知属性。
- 如果有内容安全策略，在 `frame-src` 中允许收银台地址的源。父页面需允许打开独立确认页。预览不依赖第三方 Cookie。
- 这条路径面向匿名模拟买家。组件不提供客户端付款回调。需要给已登录用户增加测试额度时，请使用[服务端 API](https://onepay.runs-at.dev/docs#api)建单、核验归属和状态。

## 本地验证

在 OnePay 仓库根目录执行。前两项测试覆盖地址校验、两种框架的服务端渲染、打包安装和 TypeScript 类型检查。浏览器测试还需要仓库依赖、本机 Chrome 和测试依赖。

```sh
npm --prefix packages/checkout ci --ignore-scripts
npm --prefix packages/checkout test
npm --prefix packages/checkout run test:pack

npm ci
npm --prefix tests-v4 ci --ignore-scripts
npm --prefix packages/checkout run test:browser
```

浏览器测试在环回地址使用临时项目和内存数据库，不需要线上账号或支付配置。
