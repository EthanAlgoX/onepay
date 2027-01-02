# 安装 OnePay SDK 和收银台组件

先选与你的项目对应的包。已有 React 或 Vue 网站只想嵌入模拟收银台时，安装第二行即可。Node.js 和 Python SDK 运行在服务端，项目密钥请留在服务端。

| 使用场景                                                   | 包和运行环境                                         | [v2.0.0 发布附件](https://github.com/EthanAlgoX/onepay/releases/tag/v2.0.0)                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [查询额度、扣次、选渠道和验签](../packages/sdk/README.md)  | `@onepay-dev/sdk` · Node.js 22.13+ · ESM             | [onepay-dev-sdk-0.11.0.tgz](https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-sdk-0.11.0.tgz)                   |
| [嵌入匿名收银台](../packages/checkout/README.md)           | `@onepay-dev/checkout` · React 18.2 / 19 或 Vue 3.3+ | [onepay-dev-checkout-0.1.0.tgz](https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-checkout-0.1.0.tgz)         |
| [为 Python 应用接入模拟计费](../packages/python/README.md) | `onepay-dev` · Python 3.9+ · 导入名 `onepay`         | [onepay_dev-0.10.0-py3-none-any.whl](https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay_dev-0.10.0-py3-none-any.whl) |
| 审阅或自行构建 Python 包                                   | 同一版本的源码归档                                   | [onepay_dev-0.10.0.tar.gz](https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay_dev-0.10.0.tar.gz)                     |

`v2.0.0` 是 OnePay 仓库的版本号。各包独立编号。下方命令直接使用 GitHub 附件，无需 npm 或 PyPI 账号。若附件还未上传，可按下文从源码构建。仅凭包名无法确认公共仓库中的发布者，请优先使用这里的固定版本链接。

## 在已有项目中安装

在项目目录下选择一条命令。需要先核对文件时，请先看[完整性校验](#完整性校验)。

**Node.js 服务端**

```sh
npm install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-sdk-0.11.0.tgz
node --input-type=module -e "import { OnePay } from '@onepay-dev/sdk'; console.log(OnePay.name)"
```

**React 或 Vue 3 前端**

```sh
npm install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay-dev-checkout-0.1.0.tgz
```

从商户工作台复制公开的 `/pay/` 链接，用它设置 [React 或 Vue 组件](../packages/checkout/README.md#3-选择框架)的 `link` 属性。组件只展示模拟收银台，买家确认时会打开独立页面。

**Python 服务端**

在项目虚拟环境中执行。尚无虚拟环境时，可先运行 `python3 -m venv .venv` 和 `source .venv/bin/activate`。

```sh
python3 -m pip install https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/onepay_dev-0.10.0-py3-none-any.whl
python3 -c 'from onepay import OnePay; print(OnePay.__name__)'
```

## 完整性校验

从同一个 Release 下载四个附件和 [SHA256SUMS](https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0/SHA256SUMS)。下面的命令在项目的 `vendor/onepay` 子目录内核对文件，成功时应看到四行 `OK`。如果任一文件缺失或校验失败，请停止安装，核对仓库、版本号和下载来源。

```sh
(
  set -eu
  base=https://github.com/EthanAlgoX/onepay/releases/download/v2.0.0
  mkdir -p vendor/onepay
  cd vendor/onepay
  for file in onepay-dev-sdk-0.11.0.tgz onepay-dev-checkout-0.1.0.tgz \
    onepay_dev-0.10.0-py3-none-any.whl onepay_dev-0.10.0.tar.gz SHA256SUMS
  do
    curl --fail --show-error --location --output "$file" "$base/$file"
  done
  test "$(wc -l < SHA256SUMS)" -eq 4
  if command -v sha256sum >/dev/null
  then
    sha256sum -c SHA256SUMS
  else
    shasum -a 256 -c SHA256SUMS
  fi
)
```

校验后从项目目录选择所需的本地包安装。若使用本地路径生成 npm 锁文件，请让 CI 也能访问相同路径。

```sh
npm install ./vendor/onepay/onepay-dev-sdk-0.11.0.tgz
npm install ./vendor/onepay/onepay-dev-checkout-0.1.0.tgz
python3 -m pip install ./vendor/onepay/onepay_dev-0.10.0-py3-none-any.whl
```

## 从源码构建

在 OnePay 仓库根目录使用 Bash、Node.js 22.13+ 和带 `venv` 的 Python。以下工具组合已在 Python 3.12 上验证。首次安装构建工具需要联网。

```sh
python3 -m venv build/distributions-tools
build/distributions-tools/bin/python -m pip install build==1.6.1 setuptools==84.2.1 wheel==0.48.0 twine==7.0.0
PATH="$PWD/build/distributions-tools/bin:$PATH" bash bin/distributions.sh v2.0.0
```

脚本先在临时目录打包两个 npm 包，执行离线 `npm publish --dry-run` 和独立应用安装。预演使用本机回环地址，可能出现未登录提示，无需登录。随后从 Python 源码包生成 wheel，用 `twine check --strict` 检查两种归档，在新虚拟环境用 wheel 运行单元测试，并单独安装源码包验证导入。四个校验和全部通过后，才会写入 Git 忽略的 `build/distributions-v2.0.0/`。可用上面的本地安装命令，将路径换成构建目录的绝对路径。

若要测试两种前端框架的实际渲染和跨站确认，请按[组件验证步骤](../packages/checkout/README.md#本地验证)安装依赖并运行浏览器测试。

## 维护者手动发布

构建脚本只在本地运行。安装、接入和模拟购买都不需要执行本节操作。

1. 核对待发布提交、Git 标签、四个包的版本和文件内容，确认测试通过且没有夹带密钥。若修改了包内文件，请重新构建整组附件。
2. 在 `EthanAlgoX/onepay` 的 `v2.0.0` Release 草稿上传构建目录中的四个包和同批 `SHA256SUMS`。复核目标提交后再发布。按上文下载并校验一次，确认外部用户可以安装。
3. 如需额外分发到公共仓库，先确认获准公开发布、持有对应 npm 组织和 PyPI 项目权限、版本尚未占用，并完成账户验证。不要把访问令牌、验证码或配置文件写入仓库。
4. 在仓库根目录进入下方目录，逐条核对目标后执行。每条发布命令都会对外公开文件。仅上传已校验的安装包，避免重新打包后与 GitHub 附件不一致。

<details>
<summary>仅限已获授权的维护者，展开公共仓库发布命令</summary>

```sh
cd build/distributions-v2.0.0
npm publish ./onepay-dev-sdk-0.11.0.tgz --access public --registry=https://registry.npmjs.org/
npm publish ./onepay-dev-checkout-0.1.0.tgz --access public --registry=https://registry.npmjs.org/
../distributions-tools/bin/python -m twine upload --repository-url https://upload.pypi.org/legacy/ \
  onepay_dev-0.10.0-py3-none-any.whl onepay_dev-0.10.0.tar.gz
```

发布后核对各自的项目页、所有者和版本，在独立项目中按包名安装并检查导入，再更新用户安装说明。若某一步失败，请先核对已上线的版本和校验和，仅重试尚未发布的文件。

</details>
