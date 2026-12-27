<div align="center">
  <h1>OceanGPT 海洋工作台</h1>
  <p>在 DeepSeek Harness 的同一段对话里选海区、画海图、核查数据和文献。</p>
  <p>
    <a href="#install"><strong>在 DSH 中安装</strong></a> ·
    <a href="https://www.npmjs.com/package/oceangpt-dsh">npm</a> ·
    <a href="https://github.com/Ylr9933/oceangpt-dsh/releases/latest/download/oceangpt-dsh.zip">下载 ZIP</a> ·
    <a href="#first-map">画第一张图</a> ·
    <a href="./README.md">English</a>
  </p>
  <p>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/Ylr9933/oceangpt-dsh?color=087e85"></a>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml"><img alt="自动化检查" src="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <a href="./LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/license-MIT-255779"></a>
  </p>
</div>

在 DSH **标准会话**里直接提问，或打开旁边的海洋工作台。你可以检查 NetCDF 文件、对比不同日期的海温、评估预报，也可以把一张图和几篇论文交给助手一起分析。第一次体验只需合成示例数据，本地出图无需配置模型或 OceanGPT 密钥。

<a id="install"></a>
## 一键安装

先准备 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 命令行工具（实测 `0.3.0-rc.3`）、[Node.js](https://nodejs.org/)（建议 24.x，至少 24.22.3，也支持 26.13.1 及以上）、[pnpm](https://pnpm.io/installation) 和 Python 3.11–3.13。安装了 [uv](https://docs.astral.sh/uv/) 也可以由它准备 Python。

### 从 DSH 添加插件

1. 在 DSH 中打开 **插件 → 添加插件**，输入 `oceangpt-dsh`。
2. 点击 **安装**，完成后选择 **立即启用**。
3. 在可写工作区新建标准会话，点击输入框上方的 **OceanGPT 海洋助手**。首次使用时，点击 **一键配置环境** 下载科学计算依赖。

如果镜像源找不到包，在添加插件窗口将 **安装源** 切换为 **npm 官方源** 再试。也可以从 [GitHub 发行页](https://github.com/Ylr9933/oceangpt-dsh/releases/latest) 下载 `.tgz` 文件，无需解压，在第 1 步粘贴文件的完整本地路径。

### 用 ZIP 安装器安装

1. [下载预编译安装包](https://github.com/Ylr9933/oceangpt-dsh/releases/latest/download/oceangpt-dsh.zip)，完整解压到一个可写、准备长期保留的文件夹。更新前先关闭 DSH。
2. **Windows** 双击解压后的 `install.cmd`。**macOS 或 Linux** 在解压后的 `oceangpt-dsh` 目录中打开终端，运行 `sh install.sh`。
3. 安装器会联网下载科学计算依赖，创建独立 Python 环境，注册插件并检查配置。看到 **Ready** 后运行 `dsh web`。在可写工作区新建标准会话，点击输入框上方的 **OceanGPT 海洋助手**。

默认安装到 DSH 的 `web` 配置。DSH 会链接这个目录，请保留解压文件夹。[查看发行文件和 SHA-256 校验值](https://github.com/Ylr9933/oceangpt-dsh/releases/latest)

<details>
<summary>从本地目录或源码安装、更新和卸载</summary>

- **在 DSH 内添加**　如果你的版本支持本地插件，在「插件 → 添加插件」里选择含有 `package.json` 的解压目录。启用插件并重启 DSH，打开海洋工作台，选择下载源并点击「一键配置环境」。安装过程中可以展开日志。
- **从源码安装**　以下命令会额外安装前端构建依赖并编译界面。

```sh
git clone https://github.com/Ylr9933/oceangpt-dsh.git
cd oceangpt-dsh
npm run install:plugin
```

- **在 DSH 内更新**　如果按包名或 `.tgz` 文件安装，先在「插件」中卸载旧版，再按上面的步骤输入 `oceangpt-dsh` 安装新版。打开海洋助手后，若提示需要配置，点击「一键配置环境」。
- **用 ZIP 更新**　将新版完整解压到新目录，重新运行安装器。确认重启后可以出图，再处理旧目录。安装器会替换当前配置中旧的 `oceandsh` 插件注册，保留工作区记录、配置路径和 Python 导入名。
- **卸载**　运行 `dsh plugin --profile web remove oceangpt-dsh`，重启 DSH。工作区成果和 `~/.oceangpt` 中的个人设置会保留。

</details>

<a id="first-map"></a>
## 画第一张图

在 **数据** 页点击 **用示例数据出图**。插件会生成或复用南海合成数据，自动转到 **绘图** 页。图上颜色表示海表温度，单位为 °C。两个三角标记是示例中刻意加入的异常值。你可以下载 PNG 或 PDF，也可以点 **讨论图件**，交给已配置的 DSH 模型继续分析。

| 查看数据和选区 | 检查温度分布和异常值 |
| :---: | :---: |
| [![南海选区及海温图层](./docs/screenshots/start-zh.png)](./docs/screenshots/start-zh.png) | [![南海合成海表温度图及两处异常标记](./docs/screenshots/plot-zh.png)](./docs/screenshots/plot-zh.png) |

这张图只用于演示。科学计算和绘图在本机执行，地图底图可能访问在线瓦片服务。

## 接着问助手

点工作台底部的 **问海洋助手**，可预览要发送的选区、文件和结果，附上对照记录或收藏，再发送或放进草稿。标准会话可同时使用 DSH 原有工具和插件的 **8 个专业技能、24 个海洋工具**。

| 想做的事 | 可以直接这样问 |
|---|---|
| 检查示例 | 这张图上哪两个位置可疑？说明用到了哪些质控规则、变量单位和异常网格数，保留原始文件。 |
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

## 常见问题

| 现象 | 解决办法 |
|---|---|
| 安装器找不到 DSH | 在同一终端检查 `dsh --version` 和 `pnpm --version`。可用 `DSH_BIN` 指定命令行程序的完整路径。 |
| 安装后找不到工作台 | 确认重启的是同一份 DSH 配置。安装器读取 `DSH_HOME`，默认配置名为 `web`，其他已有配置可在安装前设置 `OCEANGPT_DSH_PROFILE`。 |
| Python 安装失败 | 展开「查看安装日志」，检查网络或改用清华镜像重试。若已有满足依赖的解释器，可设置 `OCEANDSH_PYTHON` 指向其绝对路径，取消该变量即可恢复使用独立环境。 |
| 能画图但助手没有回答 | 检查 DSH 模型是否可用，并在工作区内新建标准会话。 |

[开发与测试](./README.md#development) · [架构](./docs/architecture.md) · [OceanGraph](https://github.com/OceanGPT/OceanGraph) · [反馈问题](https://github.com/Ylr9933/oceangpt-dsh/issues) · [MIT 许可证](./LICENSE) · [第三方声明](./NOTICE)
