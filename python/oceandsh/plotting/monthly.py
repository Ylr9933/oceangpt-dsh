"""Monthly SST atlas for heterogeneous workspaces, with an auditable input ledger."""

from __future__ import annotations

import csv
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import xarray as xr
from matplotlib.backends.backend_pdf import PdfPages
from matplotlib.ticker import MaxNLocator

from ..core.provenance import create_run_dir, write_manifest
from ..core.validation import open_netcdf_dataset, save_netcdf_dataset
from ..data.inspect import (LAT_ALIASES, LON_ALIASES, TIME_ALIASES, discover_netcdf,
                            find_coord_name)
from .coastlines import draw_land_mask
from .style import apply_editorial_style, apply_geo_ticks, pick_cmap


def _source(ds, path, variable):
    candidates = [v for v in ds.data_vars if v.lower() in {"sst", "analysed_sst", "sea_surface_temperature", "tos"}
                  or ds[v].attrs.get("standard_name") == "sea_surface_temperature"]
    name = variable or next((v for v in candidates if v.lower() == "sst"), next(iter(candidates), None))
    if not name or name not in candidates:
        raise ValueError("No SST variable")
    if "forecast_reference_time" in ds or ds.attrs.get("model") == "persistence":
        raise ValueError("Forecast product")
    axes = [find_coord_name(ds, names, {standard}) for names, standard in
            [(TIME_ALIASES, "time"), (LAT_ALIASES, "latitude"), (LON_ALIASES, "longitude")]]
    da = ds[name]
    if not all(k in da.dims and k in ds.coords and ds[k].dims == (k,) for k in axes):
        raise ValueError("Requires 1-D time, latitude and longitude axes")
    for dim in set(da.dims) - set(axes):
        if da.sizes[dim] != 1:
            raise ValueError(f"Select a surface layer first ({dim})")
        da = da.isel({dim: 0})
    times, lat, lon = (ds[k].values for k in axes)
    if not np.issubdtype(times.dtype, np.datetime64) or not times.size or np.isnat(times).any():
        raise ValueError("Requires decoded calendar times")
    if any(len(a) < 2 or not np.isfinite(a).all() or not
           (np.all(np.diff(a) > 0) or np.all(np.diff(a) < 0)) for a in (lat, lon)):
        raise ValueError("Requires finite monotonic grid coordinates")
    units = str(da.attrs.get("units", "")).lower().replace(" ", "").replace("_", "")
    kelvin = units in {"k", "kelvin", "degreek", "degreeskelvin"}
    if not kelvin and units not in {"c", "°c", "degc", "degreec", "degreesc", "celsius",
                                    "degreecelsius", "degreescelsius"}:
        raise ValueError(f"Unknown SST units ({units or 'missing'})")
    title = str(ds.attrs.get("title", ""))
    synthetic = "synthetic" in (title + path.name).lower()
    product = tuple(str(ds.attrs.get(k, "")) for k in ("institution", "source", "title", "id"))
    key = (synthetic, product, name, tuple(lat), tuple(lon))
    return key, da.transpose(*axes), times, 273.15 if kelvin else 0.0


def _atlas(pdf, output, group_id, data, synthetic, counts, day_sets):
    values = data.sst.values
    lo, hi = np.nanpercentile(values, [2, 98])
    if hi <= lo:
        lo, hi = lo - .5, hi + .5
    x, y = data.lon.values, data.lat.values
    for start in range(0, len(values), 12):
        page = values[start:start + 12]
        cols = min(3, len(page))
        rows = (len(page) + cols - 1) // cols
        fig, axes = plt.subplots(rows, cols, squeeze=False, figsize=(4.1 * cols + .8, 3.1 * rows + .8),
                                 layout="constrained")
        try:
            for i, ax in enumerate(axes.flat):
                if i >= len(page):
                    ax.set_visible(False)
                    continue
                mesh = ax.pcolormesh(x, y, page[i], cmap=pick_cmap("sst"), shading="auto",
                                     vmin=lo, vmax=hi, rasterized=True)
                draw_land_mask(ax, x.min(), x.max(), y.min(), y.max())
                ax.set(xlim=(x.min(), x.max()), ylim=(y.min(), y.max()))
                apply_geo_ticks(ax, float(y.mean()))
                ax.xaxis.set_major_locator(MaxNLocator(4))
                ax.yaxis.set_major_locator(MaxNLocator(4))
                ax.tick_params(labelsize=8)
                days = day_sets[start+i]
                ax.set_title(f"{min(days)} to {max(days)}   /   n = {counts[start+i]}", fontsize=8.5)
            label = "Synthetic SST" if synthetic else "SST"
            fig.suptitle(f"{label}  |  Sample means  /  G{group_id}", fontsize=13, weight="bold")
            fig.colorbar(mesh, ax=list(axes.flat), label="°C", shrink=.83, extend="both")
            pdf.savefig(fig, dpi=175)
            if start == 0 and group_id == 1:
                fig.savefig(output, dpi=210)
        finally:
            plt.close(fig)


def monthly_sst(params, cwd=None):
    """Aggregate unique time samples by year-month on each native grid."""
    root = (Path(cwd or ".") / params.get("path", ".")).resolve()
    if params.get("input_files"):
        files = [(Path(cwd or ".") / p).resolve() for p in params["input_files"]]
    else:
        files = list(discover_netcdf(root)) if root.is_dir() else [root]
    groups, skipped = {}, []
    total_cells = 0
    for path in files:
        if not params.get("input_files") and root.is_dir() and (
                ("artifacts" in path.relative_to(root).parts and (path.parent / "manifest.json").exists())
                or path.name.startswith(("qc_", "monthly_G", "subset_", "persistence_"))):
            skipped.append([str(path), "Derived output"])
            continue
        processing = False
        try:
            with open_netcdf_dataset(path) as ds:
                key, field, times, offset = _source(ds, path, params.get("variable"))
                processing = True
                group = groups.setdefault(key, {"files": [], "times": set(), "months": {}, "duplicates": 0})
                # Bound peak memory per read even when the source spans decades.
                for i, stamp in enumerate(times):
                    instant = np.datetime_as_string(stamp, unit="us")
                    if instant in group["times"]:
                        group["duplicates"] += 1
                        continue
                    month = instant[:7]
                    if month not in group["months"]:
                        total_cells += field.shape[1] * field.shape[2]
                        if total_cells > 16_000_000:
                            raise RuntimeError("Monthly grids exceed 16M cells. Subset the region or directory first.")
                        group["months"][month] = [np.zeros(field.shape[1:]), np.zeros(field.shape[1:], "i4"), 0, set()]
                    arr = np.asarray(field[i].values, dtype=float) - offset
                    valid = np.isfinite(arr)
                    bucket = group["months"][month]
                    bucket[0][valid] += arr[valid]
                    bucket[1] += valid
                    bucket[2] += 1
                    bucket[3].add(instant[:10])
                    group["times"].add(instant)
                group["files"].append(path)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            if processing or params.get("input_files"):
                raise
            skipped.append([str(path), str(exc)[:200]])

    if not groups:
        reason = skipped[0][1] if skipped else "Empty directory"
        raise ValueError(f"No usable gridded SST. {reason}. Select a time/lat/lon SST dataset with Celsius or Kelvin units.")
    run = create_run_dir(cwd)
    apply_editorial_style()
    png, pdf_path, ledger = run / "figure.png", run / "figure.pdf", run / "monthly.csv"
    inputs, rows, notes = [], [], []
    artifacts = dict(figure_png=str(png), figure_pdf=str(pdf_path), monthly_csv=str(ledger))
    with PdfPages(pdf_path) as pdf, ledger.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.writer(stream)
        writer.writerow(["group", "synthetic", "month", "samples", "valid_cells", "total_cells", "min_C", "max_C",
                         "first_date", "last_date", "sampled_days"])
        for index, (key, g) in enumerate(sorted(groups.items(), key=lambda item: item[0][0]), 1):
            synthetic, _, _, lat, lon = key
            months = sorted(g["months"])
            sums, count, n, day_sets = zip(*(g["months"][m] for m in months))
            count = np.stack(count)
            means = np.divide(np.stack(sums), count, where=count > 0, out=np.full(count.shape, np.nan))
            if not np.isfinite(means).any():
                raise ValueError(f"No finite SST in {g['files'][0]}. Check missing values and region.")
            for month, samples, grid, days in zip(months, n, means, day_sets):
                valid = grid[np.isfinite(grid)]
                writer.writerow([index, synthetic, month, samples, valid.size, grid.size,
                                 valid.min() if valid.size else "", valid.max() if valid.size else "",
                                 min(days), max(days), len(days)])
            dims = ("time", "lat", "lon")
            data = xr.Dataset({"sst": (dims, means, {"units": "degree_C", "standard_name": "sea_surface_temperature",
                                                      "cell_methods": "time: mean"}),
                               "valid_samples": (dims, count), "samples": ("time", list(n)),
                               "sampled_days": ("time", [len(d) for d in day_sets])},
                              coords={"time": np.array(months, dtype="datetime64[s]"),
                                      "lat": np.array(lat), "lon": np.array(lon)},
                              attrs={"title": ("Synthetic " if synthetic else "") + "Monthly mean SST"})
            data.lat.attrs.update(units="degrees_north", standard_name="latitude")
            data.lon.attrs.update(units="degrees_east", standard_name="longitude")
            target = save_netcdf_dataset(data, run / f"monthly_G{index}.nc")
            artifacts[f"group_{index}_nc"] = str(target)
            _atlas(pdf, png, index, data, synthetic, n, day_sets)
            inputs.extend(g["files"])
            rows.append(dict(group=index, synthetic=synthetic, start=min(day_sets[0]), end=max(day_sets[-1]),
                             months=len(months), samples=len(g["times"]), duplicates=g["duplicates"],
                             files=[str(p) for p in g["files"]]))
    if any(r["synthetic"] for r in rows):
        notes.append("Synthetic groups are workflow checks only.")
    if any(r["duplicates"] for r in rows):
        notes.append("Overlapping timestamps counted once, first file in scan order wins.")
    notes.append("Equal weights per unique timestamp. Sparse months are not full-month estimates. PNG previews page 1.")
    summary = dict(kind="monthly_sst", variable="sst", units="degree_C", groups=rows, skipped=skipped,
                   primary_path=str(inputs[0]), included=len(inputs), scanned=len(files))
    manifest = write_manifest(run, "plot", params, inputs=inputs, outputs=list(map(Path, artifacts.values())),
                              summary=summary, warnings=notes)
    return dict(action="plot", status="ok", artifacts=artifacts, summary=summary, warnings=notes, manifest=manifest)
