<div align="center">
  <h1>OceanGPT for DeepSeek Harness</h1>
  <p>Choose a region, map the ocean, and ask about the evidence behind a result.</p>
  <p>
    <a href="./README_zh.md" lang="zh-Hans"><strong>&#31616;&#20307;&#20013;&#25991;</strong></a> ·
    <a href="#quick-start"><strong>Install in DSH</strong></a> ·
    <a href="#get-dsh">Get DSH</a> ·
    <a href="#other-installs">Other methods</a> ·
    <a href="https://www.npmjs.com/package/oceangpt-dsh">npm</a> ·
    <a href="#first-map">First map</a> ·
    <a href="#maintenance">Update or remove</a> ·
    <a href="#troubleshooting">Help</a>
  </p>
  <p>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/Ylr9933/oceangpt-dsh?color=087e85"></a>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-255779"></a>
  </p>
</div>

OceanGPT adds a marine science workbench to your **standard DSH conversation**. Open a NetCDF file, inspect units and missing values, compare forecasts, or connect a figure to the papers that might explain it.

<a id="install"></a>
## Quick start

**Already in DeepSeek Harness?** Copy this package name. No npm sign-in or source download is needed. [Set up DSH first](#get-dsh) if you don't have it yet.

```text
oceangpt-dsh
```

1. Select **Plugins** in the sidebar, then **Add plugin** at the top right. If you opened the dropdown, choose **Install a third-party plugin**.
2. Paste the name into the text box, check the spelling and click **Install**. Choose **Enable now** when offered. Restart DSH if prompted.
3. [Open OceanGPT and make a map](#open-ocean). You only need one installation method.

<details>
<summary>Show the Add plugin window</summary>

![DSH Add plugin dialog with oceangpt-dsh entered above the Install button](./docs/screenshots/install-en.png)

</details>

> Package missing? In the same dialog, select **Registry → Official npm registry** and retry, or [use the GitHub release](#other-installs).

<a id="open-ocean"></a>
### Open OceanGPT for the first time

1. Select a workspace where you can save files. Click **New Session**, keep the standard mode and click **OceanGPT** above the message box. The workbench opens beside the conversation.
2. If asked to set up Python, select a download source and click **One-Click Setup**. You need either [Python](https://www.python.org/downloads/) 3.11–3.13 or [uv](https://docs.astral.sh/uv/getting-started/installation/). Wait for the dependencies to install. Skip this step if the environment is ready.
3. Once you see **Local tools ready**, select **Data → Plot offline example**. The [South China Sea temperature map](#first-map) confirms the installation. This synthetic example needs no model or API key.

<a id="get-dsh"></a>
### New to DSH?

1. Install [Node.js](https://nodejs.org/en/download) (24.x from 24.22.3, or 26.13.1 and later). For plotting, install [uv](https://docs.astral.sh/uv/getting-started/installation/) or [Python](https://www.python.org/downloads/) 3.11–3.13. On Windows, select **Add python.exe to PATH** if offered.
2. Open **Command Prompt** on Windows or **Terminal** on macOS or Linux. Run each line separately. You only need the first line once.

```sh
npm install -g pnpm@11 @deepseek-ai/dsh@0.3.0-rc.3
dsh web
```

3. Keep the terminal open. If your browser doesn't open, visit the local URL printed in the terminal. Follow any first-run prompts, then [add the plugin by name](#install). Next time, just run `dsh web`.

[DSH launch instructions](https://github.com/deepseek-ai/deepseek-harness#run-from-npm) · [OceanGPT 0.3.0](https://www.npmjs.com/package/oceangpt-dsh/v/0.3.0) declares DSH `^0.3.0-rc.3`. The command pins the version tested here. DSH 0.4.x is outside that range.

<a id="other-installs"></a>
### Other ways to install (choose one)

<details>
<summary><strong>Install by npm name in a terminal</strong> · You already have the dsh command</summary>

Stop the running DSH server. Run these commands in a terminal for the default `web` profile.

```sh
dsh plugin --profile web add oceangpt-dsh
dsh web
```

To pin a version, replace the package name at the end of the first line with `oceangpt-dsh@0.3.0`. DSH manages the plugin, so it needs no global npm install. [Open OceanGPT](#open-ocean).

</details>

<details>
<summary><strong>Install a .tgz file</strong> · Your registry is unavailable or you need a specific release</summary>

Download [oceangpt-dsh-0.3.0.tgz](https://github.com/Ylr9933/oceangpt-dsh/releases/download/v0.3.0/oceangpt-dsh-0.3.0.tgz) or pick a `.tgz` from [Releases](https://github.com/Ylr9933/oceangpt-dsh/releases/latest). **Keep it compressed.** Open **Plugins → Add plugin** and paste the full path to the file, such as `C:\Downloads\oceangpt-dsh-0.3.0.tgz`. Remove any surrounding quotes. Click **Install**, enable the plugin and [open OceanGPT](#open-ocean). Initial Python setup still requires internet access.

If npm is reachable, you can also paste this versioned tarball URL directly into **Add plugin**.

```text
https://registry.npmjs.org/oceangpt-dsh/-/oceangpt-dsh-0.3.0.tgz
```

</details>

<details>
<summary><strong>Run the ZIP installer</strong> · Set up Python and register the plugin together</summary>

1. [Set up the command-line tools](#get-dsh) and stop DSH. [Download the prebuilt oceangpt-dsh.zip](https://github.com/Ylr9933/oceangpt-dsh/releases/latest/download/oceangpt-dsh.zip). Extract it to a writable folder you plan to keep. GitHub's **Code → Download ZIP** contains source code.
2. **Windows** — double-click `install.cmd` inside the extracted folder. **macOS or Linux** — open a terminal in the folder containing `install.sh` and run `sh install.sh`.
3. Wait for **Ready**, run `dsh web` and [open OceanGPT](#open-ocean). Keep the folder in place because DSH links to it. [Release files and SHA-256 checksums](https://github.com/Ylr9933/oceangpt-dsh/releases/latest)

</details>

<details>
<summary><strong>Add a local folder in DSH</strong> · You already extracted the prebuilt ZIP</summary>

1. Locate the plugin folder that contains both `package.json` and `client/dist/panel.js`.
2. In **Plugins → Add plugin**, paste the full path to that folder. Click **Install**, enable the plugin and restart DSH if prompted.
3. Keep the folder in place and [finish setup in OceanGPT](#open-ocean). You can skip the ZIP installer.

</details>

<details>
<summary><strong>Build from source</strong> · For development or testing the main branch</summary>

Install [Git](https://git-scm.com/downloads) and the [command-line tools](#get-dsh). Stop DSH, open a terminal where you want to keep the project and run these commands.

```sh
git clone https://github.com/Ylr9933/oceangpt-dsh.git
cd oceangpt-dsh
npm run install:plugin
dsh web
```

The script downloads build dependencies, compiles the frontend, prepares Python and registers the checkout. Keep it in place. The repository does not include the compiled frontend. [Open OceanGPT](#open-ocean).

</details>

<a id="first-map"></a>
## Make your first map

In **Data**, select **Plot offline example**. OceanGPT creates or reuses a synthetic South China Sea dataset and opens **Plot**. The map shows sea surface temperature in °C. Triangles mark extreme values. The number of flags can vary with the dataset. Export PNG or PDF, or click **Discuss** to send the figure to your configured DSH model.

| Pick a region and inspect the data | Inspect the map and its flagged values |
| :---: | :---: |
| [![OceanGPT Data tab with the South China Sea selection](./docs/screenshots/start-en.png)](./docs/screenshots/start-en.png) | [![Synthetic sea surface temperature map with two flagged outliers](./docs/screenshots/plot-en.png)](./docs/screenshots/plot-en.png) |

The example uses synthetic values for demonstration. A map baselayer can still request online tiles. Your own NetCDF analysis and plotting run locally.

## Continue in chat

**Ask OceanGPT** carries the current region, file and selected results into the conversation. Preview the context, add a comparison or pin a record, then send or save a draft. The assistant can use **8 skills and 24 ocean tools** alongside DSH's usual tools.

| Goal | Try asking |
|---|---|
| Check the sample | Which cells look suspicious? Report the quality rules, units and number of flagged cells. Keep the original file intact. |
| Work with real data | Download NOAA OISST for 115–120°E, 10–16°N on 1–2 January 2020. Map the two days with a shared color scale. |
| Evaluate a forecast | Backtest a three-day persistence forecast on my daily SST series. Report the valid pairs and RMSE for each lead. |
| Check a scientific claim | Use my pinned papers to test whether river discharge explains the observed salinity difference. Separate evidence, counterexamples and missing observations. |

**Research** supports literature reviews, comparing a proposal with previous work, generating hypotheses and checking claims. The DSH model selects the steps. Inspect run IDs, sources and date ranges before relying on an interpretation.

## What needs a connection?

| Capability | Requirements |
|---|---|
| Local data, plots, TEOS-10, QARTOD checks, backtests and reports | Scientific Python environment. MATLAB execution additionally needs MATLAB. |
| Chat and research synthesis | A DSH model. Attached context goes to the configured model provider when sent. |
| NOAA and Argo downloads | Internet access to the data provider. |
| Literature and news | **Research → Public** sends search terms to public providers. **Local index** searches previously collected records. The local dataset is limited to indexed material. [OceanGraph options](./docs/oceangraph.md) |
| XiHe and forecasts | Local forecast files, an accessible archive, or a separately deployed model or service. Archive retrieval does not run fresh inference. Weights and private servers are excluded. [Available dates and deployment](./docs/self-hosted.md) |

Optional service credentials saved through the plugin are stored in plaintext under `~/.oceangpt/config.json`. Keep that file private. See the [gateway guide](./docs/gateway.md) for environment variables and the [scientific methods](./docs/methods.md) for assumptions.

<a id="maintenance"></a>
## Update or remove OceanGPT

- **Package name or .tgz** — Find `oceangpt-dsh` under **Plugins**, uninstall it, then [install by name](#install) or use a specific release tarball. Repeat Python setup if prompted.
- **ZIP or local folder** — Stop DSH, extract the new ZIP to a new folder and run its installer. Verify the map after restarting before removing the old folder. The installer replaces a legacy `oceandsh` registration in the same profile.
- **Source checkout** — If you have no local changes, run `git pull --ff-only` and `npm run install:plugin` in the checkout, then restart DSH.
- **Remove** — Choose **Uninstall** under **Plugins** or run the command below, then restart DSH. Workspace files and settings under `~/.oceangpt` stay on disk.

```sh
dsh plugin --profile web remove oceangpt-dsh
```

## Troubleshooting

| Symptom | What to check |
|---|---|
| pnpm is missing | Run `npm install -g pnpm@11` in a terminal and restart DSH. |
| Incompatible version | Check `node -v` and `dsh --version` against the [tested versions](#get-dsh). |
| Installer cannot find DSH | Run `dsh --version` and `pnpm --version` in the same terminal. Set `DSH_BIN` to a CLI path if needed. |
| OceanGPT is missing | Check that `oceangpt-dsh` is enabled under **Plugins**, then restart the same DSH profile. The installer defaults to `web` and respects `DSH_HOME`. Set `OCEANGPT_DSH_PROFILE` before installing for another existing profile. |
| Python setup stalls | Expand **Installation log**, try a different package index and click **Re-check** after setup. Set `OCEANDSH_PYTHON` to an existing compatible interpreter with all dependencies, or unset it to use the private environment. |
| Plot works but chat does not | Configure a model in DSH and open a standard conversation in the workspace. |

## Development

Use `npm ci`, `npm run build` and `npm run setup` in a source checkout. Run `npm run typecheck`, `npm test` and `npm run test:py`. Set `OCEANDSH_LIVE=1` to include live NOAA and Argo checks. `python scripts/release.py` builds the ZIP, tarball and checksums under `artifacts/release`.

[Architecture](./docs/architecture.md) · [OceanGraph](https://github.com/OceanGPT/OceanGraph) · [Report an issue](https://github.com/Ylr9933/oceangpt-dsh/issues) · [MIT license](./LICENSE) · [Third-party notices](./NOTICE)
