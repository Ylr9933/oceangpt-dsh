# OceanGraph & XiHe Forecast Integration

OceanGPT connects directly to [OceanGraph](https://github.com/OceanGPT/OceanGraph) for traceable ocean literature/news retrieval, research workflows, and **XiHe** forecast field inspection.

## Setup

Local search works with the plugin alone. To add the optional upstream CLI, install it from a trusted checkout into the plugin environment. For a virtual environment created with uv, run `uv pip install --python .venv/bin/python -e /path/to/OceanGraph/OceanGraph/oceangraph`. With pip, run the following from the plugin directory.

```sh
.venv/bin/python -m pip install -e /path/to/OceanGraph/OceanGraph/oceangraph
```

To enable hosted paper and maritime news retrieval, export your personal credentials before launching `dsh web`:

```sh
export OCEANGRAPH_API_BASE_URL=https://oceangraph.zjukg.cn
export OCEANGRAPH_API_KEY=your_personal_token
```

Keep credentials in the process environment and out of prompts, script text and manifest parameters. For offline searches supply an evidence JSON array or an object with an `evidence` or `results` array. The local search matches all query terms case-insensitively.

## Capabilities in OceanGPT

1. **Literature & Event Retrieval (`ocean_graph`)**: Query peer-reviewed oceanography papers and maritime/policy news, returning normalized citations and `evidence.json` SHA-256 hashes that can be pinned directly into **Research**.
2. **Research Workflows (`ocean-deepresearch` skill)**: Launch Idea Grounding, Hypothesis Generation, and Claim Verification inside the live DSH conversation while inspecting local NetCDF datasets side-by-side in Ocean Studio.
3. **XiHe Forecast Analysis**: Inspect fields in existing NetCDF outputs (`ocean_graph(mode="xihe_forecast_inspect")`), render regional `cmocean` SST/SSH/current maps (`ocean_plot`), and benchmark XiHe against observations and baseline models (`ocean_evaluate`).

Field inspection cannot verify checkpoint compatibility, model provenance or a successful inference run. OceanGPT does not ship WenHai or XiHe weights.
