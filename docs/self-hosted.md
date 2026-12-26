# Ocean Studio with local evidence and self-hosted forecasts

## What runs where

The DSH model selects tools and writes the interpretation. Studio sends the active selection and explicit source IDs to the mounted conversation. A user can stage a draft, remove a proposed reference, pin a record or compare records. Existing text and attachments in the composer prevent automatic submission. The host tracks progress and source files for the active workspace. Following an agent is optional.

The plugin registers 24 marine tools and eight skills directly with DSH. Start a normal conversation with the standard agent. It keeps the workspace tools and other plugins available. Ocean Studio is optional. The skills guide data acquisition, analysis, visualization, forecasting, deep research, idea grounding, idea generation and claim checking. Detailed scientific instructions load with the relevant skill. Model computation, inspection, retrieval and validation run in separate tools. An LLM key alone does not provide forecast weights or an index.

## OceanGraph integration

[OceanGraph](https://github.com/OceanGPT/OceanGraph/tree/c032ff1bce050cfd538a1c019b5eb68efed667d0) includes a client, workspace and agent skills. The upstream hosted search database is a separate service. OceanGPT provides a smaller independent SQLite FTS5 index with DOI citation edges, plus an optional loopback compatibility adapter. There is no claim of identical recall, knowledge graph coverage or ranking.

* Use **Research → Public** with non-confidential keywords to populate `~/.oceangpt/papers-v1.sqlite3`. Query terms go to Crossref and Europe PMC. News uses WHOI, NOAA PMEL and NASA Earth Observatory feeds. Results can include titles without abstracts. Query/source refreshes are cached for six hours. RSS does not supply a historical news archive.
* Use **Local index** for an offline query. Missing evidence means coverage is insufficient. Partial publication dates must fit entirely inside the requested time window. A combined study sets the upper bound to the day before initialization. Date filters use publisher metadata and cannot establish when a record first became discoverable.
* With the upstream Python package installed, the plugin uses its evidence normalizer, records a run in WorkspaceStore and exports the workspace, metadata and evidence. Existing CLI, evidence file, direct service and [gateway](gateway.md) options remain separate.
* To use the upstream CLI against the local index, run these commands from the plugin root in its Python environment. Install the upstream package from a trusted checkout if needed. The adapter binds a temporary loopback port, uses an ephemeral per-process credential and closes at CLI exit. Only paper and news search are implemented.

```sh
python -m pip install -e ../OceanGraph/OceanGraph/oceangraph
python -m oceandsh.workflows.graph_server --runs-dir ./evidence-runs search-papers --query "Baltic Sea salinity" --end-date 2023-01-02 --top-k 3
python -m oceandsh.workflows.graph_server --runs-dir ./evidence-runs search-events --query ocean --top-k 3
python scripts/check-graph-skill.py --upstream ../OceanGraph
```

The integration check imports the Forecast Skill's own retriever. First populate the index with the paper and news queries above through Studio. Searches respect `time_range=YYYY/YYYY` from that skill. Only a local API process is created. The index and workspaces are local files, outside the npm bundle.

## XiHe products

| Choice | Tool mode | Coverage |
| --- | --- | --- |
| Self-hosted | `xihe_personal` | A validated CPU run using public 2019-01-01 initial fields and both three-day ONNX weights. Target 2019-01-04. |
| OceanBench | `xihe_archive` | Historical regional extracts from selected Tuesdays in 2023 and 2024. Archive availability varies by date and lead. |
| Team | `falcon_status`, `falcon_reuse` | Optional, requires [separate team access](falcon.md). |
| Gateway | `query`, `job`, `result` | Requires a configured provider. New submissions use explicit Studio controls. |

The personal route reads the six verified NetCDF files under `/mnt/40t/<login>/oceandsh/XiHe-GlobalOceanForecasting/output_data` on the verified SSH alias `falcon`. It expects `xihe-env/bin/python` under the same deployment root. A completed product requires the matching `.complete` marker. The plugin never starts a global run merely to display a map. The server crops the six fields. The laptop validates the grid, hashes the response and caches the immutable crop in `~/.oceangpt/xihe`. Remove that crop if intentionally replacing a deployment with new weights. Other dates require matching input tensors, weights and a corresponding adapter configuration.

The [published XiHe resources](https://github.com/Ocean-Intelligent-Forecasting/XiHe-GlobalOceanForecasting/blob/2df64a13d0e08f08d238e33ae3e9be30519d329a/README.md) supply model assets. [OceanBench challenger products](https://oceanbench.edito.eu/documentation/api/datasets/challenger/) use a different route. Archive chunks are cached under `~/.oceangpt/oceanbench/xihe`. Initialization and valid time are checked separately. Near-surface potential temperature and SST are separate variables. Surface maps mask values outside the finite non-negative salinity and finite potential temperature footprint. Negative salinity exclusions and suspect temperature values are reported. The raw global product is preserved. Currents use component-wise finite cells, with speed computed per cell before cosine-latitude weighting. The Baltic preset applies a reproducible approximate marine mask. No observation verification is implied.

## Reproducible study

```json
{"basin":"baltic","init_date":"2019-01-01","lead_days":3}
```

Pass the object to `ocean_study`. For the archive example change the initialization to `2023-01-03`. Each study saves the forecast, pre-initialization evidence and a separate technical brief. By default the study reads only the local literature index. Set `refresh=true` to search public sources. The research tools support inspection and publication of a separate interpretation. HTML embeds charts. Keep the run directories together for the relative Markdown links.

Publication verifies file hashes and source IDs. It detects selected mismatches in exact numerical references and DOIs, collapses identical statements and flags some unsupported causal or significance claims. These checks cannot establish that a paper supports every sentence. Review the original work and validate against independent observations before scientific or operational use.

## Checks

Run `npm run typecheck`, `npm run build`, `npm run check:english`, `npm test` and `npm run test:py`. Set `OCEANDSH_LIVE=1` for opt-in network tests. The generic package excludes models, private settings, generated evidence, SSH material and the local launcher.
