# Optional team XiHe forecasts through Falcon

For the independent CPU deployment or historical OceanBench data use the [self-hosted guide](self-hosted.md). These paths do not contact the team prediction machine.

This optional integration runs only when a user selects Falcon or explicitly requests Falcon in chat. Local analysis, the OceanGPT gateway and OceanGraph retrieval work independently. No private key or service token belongs in the plugin.

## Setup

1. Configure the local OpenSSH alias `falcon` for the DSH host account. Verify its host key before connecting. On Windows the bridge uses the system OpenSSH client.
2. On Falcon, use the team's installer to install the personal `oceangraph-forecast` skill and set up Python 3.10+ with requests in `~/.venvs/og-forecast`. Use the default Codex skills directory or set CODEX_HOME for noninteractive SSH sessions.
3. Have the XiHe administrator authorize the Falcon user's public key. Verify the XiHe host key against a trusted fingerprint on Falcon. Ensure the predictor and visualizer use the same authorized identity, Python executable and output directory. SSH uses batch mode with strict host verification.
4. In Forecast, choose **XiHe / Team** and **Check access**. This checks SSH access and remote paths. It does not validate individual forecasts or send any OceanGraph credentials. The retrieval indicators only describe the personal skill configuration.

## Example

Choose the Baltic Sea preset, then load the existing maps. The preset uses a rectangular envelope that also includes adjacent waters. It leaves the workspace map unchanged. A chat request for the same task can use the following parameters with `ocean_forecast` after `{"mode":"falcon_status"}` reports `forecast_ready`.

```json
{"mode":"falcon_reuse","init_date":"2023-01-03","lead_days":3,"bbox":[9,53,31,66]}
```

The valid date is 2023-01-06. Bounds are west, south, east and north. Use 1 to 10 lead days. The skill validates six cached NetCDF fields and writes its validation manifest on the model server. An incomplete or invalid cache stops the task. No model inference is submitted.

The bridge renders four maps and returns regional statistics and figure notes. The notes describe the three team charts. The additional salinity map uses the last time index and the first depth index of the rectilinear salinity field. Means use finite cells without area weighting. Thresholds are model diagnostics, not operational alerts. Check the recorded dates and region before interpreting any result.

Pin a result to include the charts and statistics in a report. Opening history and exporting the report use saved artifacts and do not reconnect. Discussion sends the selected forecast scope to the active DSH agent. Scientific evidence retrieval requires a separately configured provider. Use only sources available by the initialization date for forecast-time reasoning.

## Troubleshooting

- `public_key_required` means Falcon connected but XiHe rejected the configured public key. Ask the XiHe administrator to authorize the public key for the configured user.
- `host_unverified` requires verification of the model server host key. Keep strict checking enabled.
- `cache_missing` or `cache_invalid` means the requested date and lead could not be reused. Check the product inventory with the operator.
- `worker_failed` can indicate incompatible versions of the team skill, missing scientific libraries or validation manifest permissions. This bridge depends on the team's Python validation and rendering helpers. Repeat the checks after upgrading the skill.
