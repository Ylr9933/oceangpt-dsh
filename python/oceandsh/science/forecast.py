"""Persistence forecast referenced to a single analysis time."""

import csv
from pathlib import Path

import numpy as np

from ..core.provenance import create_run_dir, write_manifest
from ..core.validation import open_netcdf_dataset, resolve_input_path, save_netcdf_dataset
from ..data.inspect import LAT_ALIASES, LON_ALIASES, TIME_ALIASES, find_coord_name


def forecast_persistence(params: dict, cwd: str | Path | None = None) -> dict:
    """Hold the specified analysis field fixed for each subsequent valid day."""
    if params.get("mode") in ("xihe_archive", "xihe_personal"):
        from ..workflows.xihe_archive import archive_forecast
        return archive_forecast(params, cwd)
    if params.get("mode") in ("falcon_status", "falcon_reuse"):
        from ..workflows.falcon import falcon_forecast
        return falcon_forecast(params, cwd)
    path = resolve_input_path(params["path"], cwd)
    days = int(params.get("lead_days", 7))
    variable = params["variable"]
    if not 1 <= days <= 30:
        raise ValueError("Set lead_days between 1 and 30.")
    warnings = ["Persistence baseline only. No dynamical evolution, forcing or learned model was used."]
    with open_netcdf_dataset(path) as ds:
        time = find_coord_name(ds, TIME_ALIASES, {"time"})
        if variable not in ds.data_vars or not time or time not in ds[variable].dims:
            raise ValueError("Select a field with an explicit time dimension.")
        dates = ds[time].values
        if not np.issubdtype(dates.dtype, np.datetime64) or np.isnat(dates).any() or not np.all(dates[1:] > dates[:-1]):
            raise ValueError("Persistence requires increasing, decoded Gregorian times.")
        if params.get("mode") == "backtest":
            return _backtest(ds, path, time, dates, params, cwd)
        if params.get("mode", "persistence") != "persistence":
            raise ValueError("Choose persistence or backtest.")
        index = int(params.get("time_index", len(dates) - 1))
        if not 0 <= index < len(dates):
            raise ValueError("Invalid initialization index.")
        analysis = ds[variable].isel({time: index}, drop=True)
        if analysis.nbytes * days > 512 * 1024**2:
            raise ValueError("Subset the input first. Forecast exceeds 512 MiB uncompressed.")
        if not np.isfinite(analysis.values).any():
            raise ValueError("No finite values at the selected initialization time.")
        reference = dates[index]
        valid_times = reference + np.arange(1, days + 1).astype("timedelta64[D]")
        synthetic = "synthetic" in str(ds.attrs.get("title", "")).lower()
        if synthetic:
            warnings.append("Synthetic initialization. For workflow checks only.")
        result = analysis.expand_dims({time: valid_times}).to_dataset().drop_encoding()
        result[time].attrs.update(standard_name="time", axis="T")
        result = result.assign_coords(forecast_reference_time=reference)
        result.forecast_reference_time.attrs["standard_name"] = "forecast_reference_time"
        result.attrs.update(title=("Synthetic " if synthetic else "") + "Persistence baseline", model="persistence")
        run_dir = create_run_dir(cwd)
        output = save_netcdf_dataset(result, run_dir / f"persistence_{run_dir.name}.nc")
    summary = dict(model="persistence", variable=variable, lead_days=days, time_index=index,
                   reference_time=str(reference), valid_until=str(valid_times[-1]), synthetic=synthetic)
    manifest = write_manifest(run_dir, "forecast", params, inputs=[path], outputs=[output],
                              summary=summary, warnings=warnings)
    return dict(action="forecast", status="ok", summary=summary, warnings=warnings,
                artifacts={"dataset_nc": str(output.resolve())}, manifest=manifest)

def _backtest(ds, path, time, dates, params, cwd):
    """Verify a lagged analysis against later samples at exact calendar leads."""
    field = ds[params["variable"]]
    lat = find_coord_name(ds, LAT_ALIASES, {"latitude"})
    lon = find_coord_name(ds, LON_ALIASES, {"longitude"})
    if "forecast_reference_time" in ds or ds.attrs.get("model") == "persistence":
        raise ValueError("Use historical analyses, not forecast output, for verification.")
    for dim in set(field.dims) - {lat, lon, time}:
        if field.sizes[dim] != 1:
            raise ValueError(f"Subset {dim} to one layer before verification.")
        field = field.isel({dim: 0})
    if set(field.dims) != {time, lat, lon} or any(ds[d].dims != (d,) for d in (lat, lon)):
        raise ValueError("Backtesting requires a time series of rectilinear lat/lon fields.")
    if field.size > 32_000_000:
        raise ValueError("Subset to at most 32M cells before backtesting.")
    latitude = np.asarray(ds[lat].values, dtype=float)
    if not np.isfinite(latitude).all() or np.any(np.abs(latitude) > 90):
        raise ValueError("Invalid latitude axis.")
    weights = np.cos(np.deg2rad(latitude))[None, :, None]
    values = np.asarray(field.transpose(time, lat, lon).values, dtype=float)
    days = int(params.get("lead_days", 7))
    results = []
    batch = max(1, 500_000 // (values.shape[1] * values.shape[2]))
    for lead in range(1, days + 1):
        targets = dates + np.timedelta64(lead, "D")
        match = np.searchsorted(dates, targets)
        starts = np.flatnonzero(dates[match.clip(max=len(dates)-1)] == targets)
        total = bias = absolute = squared = 0.
        pairs = steps = 0
        for i in range(0, len(starts), batch):
            src = starts[i:i+batch]
            diff = values[src] - values[match[src]]
            valid = np.isfinite(diff)
            pairs += int(valid.sum())
            steps += int(valid.any(axis=(1, 2)).sum())
            diff[~valid] = 0.
            total += float(np.sum(valid * weights))
            bias += float(np.sum(diff * weights))
            absolute += float(np.sum(np.abs(diff) * weights))
            squared += float(np.sum(diff**2 * weights))
        if total > 0:
            results.append(dict(lead_days=lead, starts=steps, n_paired=pairs, bias=round(bias/total, 6),
                                mae=round(absolute/total, 6), rmse=round(float(np.sqrt(squared/total)), 6)))
    if not results:
        raise ValueError("No exact daily pairs. Select a longer daily record or a larger lead.")
    run = create_run_dir(cwd)
    output = run / "backtest.csv"
    with output.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=list(results[0]))
        writer.writeheader()
        writer.writerows(results)
    synthetic = "synthetic" in str(ds.attrs.get("title", "")).lower()
    notes = ["Rolling persistence vs later values in the same data. Pair counts can vary by lead."]
    if synthetic:
        notes.append("Synthetic benchmark. These scores do not measure real model skill.")
    summary = dict(mode="backtest", model="persistence", variable=params["variable"], lead_days=days,
                   start=str(dates[0])[:19], end=str(dates[-1])[:19], synthetic=synthetic,
                   units=field.attrs.get("units", ""), weight_mode="cos(latitude)", by_lead=results)
    manifest = write_manifest(run, "forecast", params, inputs=[path], outputs=[output], summary=summary,
                              warnings=notes)
    return dict(action="forecast", status="ok", summary=summary, warnings=notes,
                artifacts={"backtest_csv": str(output.resolve())}, manifest=manifest)
