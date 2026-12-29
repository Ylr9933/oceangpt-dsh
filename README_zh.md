<div align="center">
  <h1>OceanGPT 海洋工作台</h1>
  <p>在 DeepSeek Harness 的同一段对话里选海区、画海图、核查数据和文献。</p>
  <p>
    <a href="#install"><strong>在 DSH 中安装</strong></a> ·
    <a href="#get-dsh">安装 DSH</a> ·
    <a href="#other-installs">其他安装方式</a> ·
    <a href="https://www.npmjs.com/package/oceangpt-dsh">npm</a> ·
    <a href="#first-map">画第一张图</a> ·
    <a href="#maintenance">更新与卸载</a> ·
    <a href="#troubleshooting">常见问题</a> ·
    <a href="./README.md">English</a>
  </p>
  <p>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/Ylr9933/oceangpt-dsh?color=087e85"></a>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml"><img alt="自动化检查" src="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <a href="./LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/license-MIT-255779"></a>
  </p>
</div>

在 DSH **标准会话**里直接提问，或打开旁边的海洋工作台。你可以检查 NetCDF 文件、对比不同日期的海温、评估预报，也可以把一张图和几篇论文交给助手一起分析。

<a id="install"></a>
## 在 DSH 里安装（推荐）

**已经打开 DeepSeek Harness？** 复制下面的包名即可，无需登录 npm 或下载源码。还没有 DSH 可以[从这里开始](#get-dsh)。

```text
oceangpt-dsh
```

1. 点击左侧 **插件** → 右上角 **添加插件**。如果打开的是下拉菜单，选 **安装第三方插件**。
2. 在输入框里粘贴上面的包名，核对后点 **安装**。安装完成后点击 **立即启用**。如果提示重启，请重启 DSH。
3. [打开海洋助手，画第一张图](#open-ocean)。无需再走其他安装流程。

<details>
<summary>查看「添加插件」窗口截图</summary>

![在 DSH 添加插件窗口中输入 oceangpt-dsh，点击下方的安装按钮](./docs/screenshots/install-zh.png)

</details>

> 找不到包？在添加插件窗口将 **安装源** 切换为 **npm 官方源** 再试，或[用 GitHub 发行包安装](#other-installs)。

<a id="open-ocean"></a>
### 第一次打开海洋助手

1. 选择一个能保存文件的工作区，点 **新会话**，保留默认的 **标准模式**。点击输入框上方的 **OceanGPT 海洋助手**，工作台会在会话旁打开。
2. 如果出现环境配置提示，选择下载源，点 **一键配置环境**，等依赖安装完成。需要 [Python](https://www.python.org/downloads/) 3.11–3.13 或 [uv](https://docs.astral.sh/uv/getting-started/installation/)，任选其一。环境已就绪可跳过。
3. 看到 **本地工具就绪** 后，点 **数据 → 用示例数据出图**。出现[南海海表温度图](#first-map)就装好了。示例使用合成数据，无需配置模型或 API Key。

<a id="get-dsh"></a>
### 还没有 DSH？

1. 安装 [Node.js](https://nodejs.org/en/download)（推荐 24.x，至少 24.22.3，也支持 26.13.1 及以上）。出图还要准备 [uv](https://docs.astral.sh/uv/getting-started/installation/) 或 [Python](https://www.python.org/downloads/) 3.11–3.13，任选其一。Windows 安装 Python 时如有 **Add python.exe to PATH**，请勾选。
2. 打开 Windows 的**命令提示符**或 macOS、Linux 的**终端**，逐行执行。第一行只需执行一次。

```sh
npm install -g pnpm@11 @deepseek-ai/dsh@0.3.0-rc.3
dsh web
```

3. 保持终端打开。如果浏览器没有自动打开，访问终端显示的本机地址。按提示完成首次启动引导，然后[按包名安装插件](#install)。以后只需运行 `dsh web`。

[DSH 启动说明](https://github.com/deepseek-ai/deepseek-harness#run-from-npm) · [OceanGPT 0.3.0](https://www.npmjs.com/package/oceangpt-dsh/v/0.3.0) 声明支持 DSH `^0.3.0-rc.3`。上面固定了实测版本，DSH 0.4.x 暂未包含在该范围内。

<a id="other-installs"></a>
### 其他安装方式（任选一种）

<details>
<summary><strong>在终端按 npm 包名安装</strong> · 已经有 dsh 命令</summary>

关闭正在运行的 DSH，在终端执行以下命令。默认网页配置名是 `web`。

```sh
dsh plugin --profile web add oceangpt-dsh
dsh web
```

如需指定版本，把第一行末尾的包名换成 `oceangpt-dsh@0.3.0`。插件由 DSH 管理，无需全局安装插件。启动后[打开海洋助手](#open-ocean)。

</details>

<details>
<summary><strong>用 .tgz 安装</strong> · npm 源不可用，或需要指定发行版</summary>

下载 [oceangpt-dsh-0.3.0.tgz](https://github.com/Ylr9933/oceangpt-dsh/releases/download/v0.3.0/oceangpt-dsh-0.3.0.tgz)，也可在 [Releases](https://github.com/Ylr9933/oceangpt-dsh/releases/latest) 选择其他版本的 `.tgz`。**保持压缩**，打开 **插件 → 添加插件**，在输入框粘贴完整文件路径，例如 `C:\Downloads\oceangpt-dsh-0.3.0.tgz`。请换成实际路径，去掉首尾引号。点击 **安装** 并启用，然后[打开海洋助手](#open-ocean)。首次配置 Python 依赖仍需联网。

如果可以访问 npm，也可以直接将以下固定版本的下载地址粘贴到「添加插件」的输入框。

```text
https://registry.npmjs.org/oceangpt-dsh/-/oceangpt-dsh-0.3.0.tgz
```

</details>

<details>
<summary><strong>用 ZIP 安装器</strong> · 自动配置 Python 并注册插件</summary>

1. 先准备好[上面的命令行环境](#get-dsh)，关闭 DSH。[下载预编译的 oceangpt-dsh.zip](https://github.com/Ylr9933/oceangpt-dsh/releases/latest/download/oceangpt-dsh.zip)，完整解压到可写且准备长期保留的目录。GitHub 的 **Code → Download ZIP** 是源码包。
2. **Windows** 双击解压目录中的 `install.cmd`。**macOS / Linux** 在含有 `install.sh` 的目录打开终端，运行 `sh install.sh`。
3. 等安装器显示 **Ready**，在终端运行 `dsh web`，然后[打开海洋助手](#open-ocean)。DSH 会链接解压目录，请保留它。[发行文件及 SHA-256 校验值](https://github.com/Ylr9933/oceangpt-dsh/releases/latest)

</details>

<details>
<summary><strong>在 DSH 中添加本地目录</strong> · 已有解压好的预编译插件</summary>

1. 找到同时包含 `package.json` 和 `client/dist/panel.js` 的插件根目录。
2. 在 **插件 → 添加插件** 的输入框中粘贴该目录的完整路径。点 **安装** 并启用，按提示重启。
3. 保留该目录，按[首次使用步骤](#open-ocean)配置环境。无需再运行 ZIP 安装器。

</details>

<details>
<summary><strong>从源码安装</strong> · 希望修改代码或试用 main 分支</summary>

准备好 [Git](https://git-scm.com/downloads) 和[上述命令行环境](#get-dsh)，关闭 DSH。在准备存放项目的目录运行以下命令。

```sh
git clone https://github.com/Ylr9933/oceangpt-dsh.git
cd oceangpt-dsh
npm run install:plugin
dsh web
```

安装脚本会安装前端依赖、编译界面、配置 Python 并注册当前目录。请保留源码目录。仓库中没有预编译界面，请使用上述构建命令。完成后[打开海洋助手](#open-ocean)。

</details>

<a id="first-map"></a>
## 画第一张图

在 **数据** 页点击 **用示例数据出图**。插件会生成或复用南海合成数据，自动转到 **绘图** 页。图上颜色表示海表温度，单位为 °C。三角标记表示绘图时标出的极端值，数量可能因数据而异。你可以下载 PNG 或 PDF，也可以点 **讨论图件**，交给已配置的 DSH 模型继续分析。

| 查看数据和选区 | 检查温度分布和异常值 |
| :---: | :---: |
| [![南海选区及海温图层](./docs/screenshots/start-zh.png)](./docs/screenshots/start-zh.png) | [![南海合成海表温度图及两处异常标记](./docs/screenshots/plot-zh.png)](./docs/screenshots/plot-zh.png) |

这张图只用于演示。科学计算和绘图在本机执行，地图底图可能访问在线瓦片服务。

## 接着问助手

点工作台底部的 **问海洋助手**，可预览要发送的选区、文件和结果，附上对照记录或收藏，再发送或放进草稿。标准会话可同时使用 DSH 原有工具和插件的 **8 个专业技能、24 个海洋工具**。

| 想做的事 | 可以直接这样问 |
|---|---|
| 检查示例 | 这张图上哪些位置可疑？说明用到了哪些质控规则、变量单位和异常网格数，保留原始文件。 |
| 获取实测资料 | 下载 2020 年 1 月 1 日至 2 日、东经 115–120°、北纬 10–16° 的 NOAA OISST，用相同色标画两天的海温图。 |
| 评估预报 | 对我的逐日海温序列做 3 天持续性预报回测，逐个时效列出有效样本对数和均方根误差。 |
| 核查文献 | 结合我收藏的论文，判断河流径流能否解释这次盐度差异，分别列出支持证据、反例和仍缺少的观测。 |

在 **研究** 页可以选择深度研究、选题查重、生成假设和论断核验。具体步骤由当前 DSH 模型选择。使用结论前，请检查原始记录、资料来源和数据时间范围。

## 哪些功能需要联网或额外配置

| 功能 | 使用条件 |
|---|---|
| 本地数据检查、制图、TEOS-10、QARTOD 质控、回测和报告 | 安装好科学计算环境即可。运行 MATLAB 脚本还需本机已有 MATLAB。 |
| 对话和研究解读 | 需要 DSH 模型。发送后，附带的上下文会交给所配置的模型服务。 |
| NOAA 和 Argo 数据 | 需要能连接相应的公开数据源。 |
| 论文与资讯 | 「研究 → 公开资料」会向公开服务发送检索词。「离线索引」只检索已收录的记录，覆盖范围取决于本地数据。[OceanGraph 接入](./docs/oceangraph.md) |
| XiHe 等预报 | 可分析本机文件、读取可访问的历史预报，或连接另行部署的模型和服务。历史预报与新起报推理有区别，安装包不含模型权重和私有服务。[可用日期及部署边界](./docs/self-hosted.md) |

通过界面保存的可选服务凭据会以明文保存在本机 `~/.oceangpt/config.json`，请勿分享该文件。环境变量见[网关文档](./docs/gateway.md)，分析假设见[科学方法](./docs/methods.md)。

<a id="maintenance"></a>
## 更新与卸载

- **包名或 .tgz 安装**　打开 **插件 → 已安装插件**，找到 `oceangpt-dsh`，卸载旧版后[按包名重装](#install)。若想锁定某个版本，改用对应的 `.tgz`。按提示重新配置 Python。
- **ZIP 或本地目录**　关闭 DSH，将新版解压到新目录，运行新安装器。重启验证出图后再处理旧目录。安装器会替换当前配置中的旧版 `oceandsh` 注册。
- **源码安装**　如果没有本地改动，在源码目录依次执行 `git pull --ff-only` 和 `npm run install:plugin`，然后重启 DSH。
- **卸载**　在 **插件** 中选择 **卸载**，或在终端执行下方命令，然后重启 DSH。工作区成果和 `~/.oceangpt` 中的个人设置会保留。

```sh
dsh plugin --profile web remove oceangpt-dsh
```

<a id="troubleshooting"></a>
## 常见问题

| 现象 | 解决办法 |
|---|---|
| 找不到 pnpm | 在终端运行 `npm install -g pnpm@11`，关闭并重新启动 DSH。 |
| 提示版本不兼容 | 运行 `node -v` 和 `dsh --version`，对照[实测版本](#get-dsh)。 |
| 安装器找不到 DSH | 在同一终端检查 `dsh --version` 和 `pnpm --version`。可用 `DSH_BIN` 指定命令行程序的完整路径。 |
| 安装后找不到工作台 | 在「插件」里确认 `oceangpt-dsh` 已启用，再重启同一份 DSH 配置。安装器读取 `DSH_HOME`，默认配置名为 `web`，其他已有配置可在安装前设置 `OCEANGPT_DSH_PROFILE`。 |
| Python 安装失败 | 展开「查看安装日志」，在「官方 PyPI」和「清华镜像」之间切换后重试。安装完成后可点「重新检测」。若已有满足依赖的解释器，可设置 `OCEANDSH_PYTHON` 指向其绝对路径，取消该变量即可恢复使用独立环境。 |
| 能画图但助手没有回答 | 检查 DSH 模型是否可用，并在工作区内新建标准会话。 |

[开发与测试](./README.md#development) · [架构](./docs/architecture.md) · [OceanGraph](https://github.com/OceanGPT/OceanGraph) · [反馈问题](https://github.com/Ylr9933/oceangpt-dsh/issues) · [MIT 许可证](./LICENSE) · [第三方声明](./NOTICE)
