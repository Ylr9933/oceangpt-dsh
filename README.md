<div align="center">
  <h1>OceanGPT for DeepSeek Harness</h1>
  <p>Choose a region, map the ocean, and ask about the evidence behind a result.</p>
  <p>
    <a href="#quick-start"><strong>Install in DSH</strong></a> ·
    <a href="https://www.npmjs.com/package/oceangpt-dsh">npm</a> ·
    <a href="https://github.com/Ylr9933/oceangpt-dsh/releases/latest/download/oceangpt-dsh.zip">Download ZIP</a> ·
    <a href="#first-map">First map</a> ·
    <a href="./README_zh.md" lang="zh-Hans">&#31616;&#20307;&#20013;&#25991;</a>
  </p>
  <p>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/Ylr9933/oceangpt-dsh?color=087e85"></a>
    <a href="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Ylr9933/oceangpt-dsh/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-255779"></a>
  </p>
</div>

OceanGPT adds a marine science workbench to your **standard DSH conversation**. Open a NetCDF file, inspect units and missing values, compare forecasts, or connect a figure to the papers that might explain it. You can start with synthetic data and make a local map without a model or an OceanGPT key.

## Quick start

**Before installing** · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) CLI (tested with `0.3.0-rc.3`) · [Node.js](https://nodejs.org/) `^24.22.3 || >=26.13.1` · [pnpm](https://pnpm.io/installation) · Python 3.11–3.13 or [uv](https://docs.astral.sh/uv/).

### Add the plugin in DSH

1. In DSH, open **Plugins → Add plugin** and enter `oceangpt-dsh`.
2. Click **Install**, then **Enable now**.
3. Start a standard conversation in a writable workspace. Click **OceanGPT** above the input box and choose **One-Click Setup** to download the Python dependencies.

If the mirror cannot find the package, select **Official npm registry** in the dialog and try again. You can also download the `.tgz` file from the [latest GitHub release](https://github.com/Ylr9933/oceangpt-dsh/releases/latest) and paste its full local path in step 1. Keep the file compressed.

### Use the ZIP installer for the web profile

1. Download the [prebuilt ZIP](https://github.com/Ylr9933/oceangpt-dsh/releases/latest/download/oceangpt-dsh.zip) and extract it to a writable folder you plan to keep. Close DSH before updating.
2. **Windows** — double-click `install.cmd`. **macOS or Linux** — open the extracted `oceangpt-dsh` folder in a terminal and run `sh install.sh`.
3. Wait for **Ready**, then run `dsh web`. Start a standard conversation in a writable workspace and click **OceanGPT** above the input box. The workbench opens beside the conversation.

The installer creates an isolated Python environment, registers the folder, and checks that DSH includes the plugin. Keep the folder in place while it is linked. [Release files and checksums](https://github.com/Ylr9933/oceangpt-dsh/releases/latest)

<details>
<summary>Local folders, source installs, updates and removal</summary>

- **Local folder** — in a DSH installation that supports local plugins, open **Plugins → Add plugin** and select the extracted folder containing `package.json`. Enable it and reopen DSH. In OceanGPT, choose a package index and click **One-Click Setup**. You can expand the installation log.
- **From source** — clone this repository and run the following in the checkout. The installer builds the frontend with npm before setting up Python and registering the plugin.

```sh
git clone https://github.com/Ylr9933/oceangpt-dsh.git
cd oceangpt-dsh
npm run install:plugin
```

- **Update in DSH** — if you installed by package name or from a `.tgz` file, uninstall the previous version in **Plugins**, then add `oceangpt-dsh` by name as described above. Run **One-Click Setup** again if prompted.
- **Update with the ZIP** — extract a fresh ZIP into a new folder, run its installer and restart DSH. Check the new installation before removing an old folder. When the installer finds the previous `oceandsh` plugin in this profile it replaces that registration. Python imports, saved workspace records and existing configuration paths remain compatible.
- **Remove** — run `dsh plugin --profile web remove oceangpt-dsh`, then restart DSH. The workspace and any settings in `~/.oceangpt` remain on disk.

</details>

<a id="first-map"></a>
## Make your first map

In **Data**, select **Plot offline example**. OceanGPT creates or reuses a synthetic South China Sea dataset and opens **Plot**. The map shows sea surface temperature in °C. Triangles flag two deliberately inserted outliers. Export PNG or PDF, or click **Discuss** to send the figure to your configured DSH model.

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

## Troubleshooting

| Symptom | What to check |
|---|---|
| Installer cannot find DSH | Run `dsh --version` and `pnpm --version` in the same terminal. Set `DSH_BIN` to a CLI path if needed. |
| Studio is missing | Restart the same DSH profile. The installer defaults to `web` and respects `DSH_HOME`. Set `OCEANGPT_DSH_PROFILE` before installing for another existing profile. |
| Python setup stalls | Expand **Installation log**, check the package index and retry. Set `OCEANDSH_PYTHON` to an existing compatible interpreter with all dependencies, or unset it to use the private environment. |
| Plot works but chat does not | Configure a model in DSH and open a standard conversation in the workspace. |

## Development

Use `npm ci`, `npm run build` and `npm run setup` in a source checkout. Run `npm run typecheck`, `npm test` and `npm run test:py`. Set `OCEANDSH_LIVE=1` to include live NOAA and Argo checks. `python scripts/release.py` builds the ZIP, tarball and checksums under `artifacts/release`.

[Architecture](./docs/architecture.md) · [OceanGraph](https://github.com/OceanGPT/OceanGraph) · [Report an issue](https://github.com/Ylr9933/oceangpt-dsh/issues) · [MIT license](./LICENSE) · [Third-party notices](./NOTICE)
