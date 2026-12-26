"""Scientific checks for calendar maps, rolling verification and their evidence."""

from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import xarray as xr

from oceandsh.engine import dispatch_action
from oceandsh.core.validation import open_netcdf_dataset, save_netcdf_dataset


def grid(dates, values):
    samples = np.broadcast_to(np.asarray(values, dtype=float)[:, None, None], (len(values), 2, 2)).copy()
    return xr.Dataset({"sst": (("time", "lat", "lon"), samples, {"units": "K"})},
                      coords={"time": pd.to_datetime(dates), "lat": [24, 25], "lon": [120, 121]})


def test_monthly_coverage(tmp_path):
    a = grid(["2024-01-01", "2024-01-02", "2025-01-01"], [273.15, 277.15, 283.15])
    a.sst.values[1, 0, 0] = np.nan
    save_netcdf_dataset(a, tmp_path / "a.nc")
    save_netcdf_dataset(a.isel(time=[1, 2]), tmp_path / "b.nc")
    save_netcdf_dataset(a.assign_attrs(title="Synthetic example"), tmp_path / "c.nc")
    save_netcdf_dataset(a.assign_coords(lon=[130, 131]), tmp_path / "d.nc")
    save_netcdf_dataset(a.isel(lat=0, lon=0), tmp_path / "series.nc")
    save_netcdf_dataset(a, tmp_path / "artifacts" / "ocean" / "monthly_G1.nc")
    save_netcdf_dataset(a, tmp_path / ".venv" / "never.nc")
    res = dispatch_action("plot", {"kind": "monthly_sst", "path": "."}, cwd=tmp_path)
    s = res["summary"]
    assert s["scanned"] == 6 and s["included"] == 4
    assert len(s["groups"]) == 3 and s["groups"][-1]["synthetic"]
    assert s["groups"][0]["duplicates"] == 2
    assert all(Path(v).is_file() for v in res["artifacts"].values())
    with open_netcdf_dataset(res["artifacts"]["group_1_nc"]) as ds:
        assert ds.sizes["time"] == 2
        np.testing.assert_allclose(ds.sst[:, 1, 1], [2, 10])
        np.testing.assert_allclose(ds.sst[:, 0, 0], [0, 10])
        assert ds.valid_samples[0, 0, 0] == 1
        assert ds.sst.units == "degree_C"
        np.testing.assert_array_equal(ds.sampled_days, [2, 1])
    ledger = pd.read_csv(res["artifacts"]["monthly_csv"])
    assert len(ledger) == 6 and ledger.iloc[0]["last_date"] == "2024-01-02"
    with pytest.raises(ValueError, match="No SST"):
        dispatch_action("plot", {"kind": "monthly_sst", "variable": "other", "path": "a.nc"}, cwd=tmp_path)


def test_backtest_skips_missing_days_and_pairs(tmp_path):
    data = grid(["2025-01-01", "2025-01-02", "2025-01-04"], [275., 277., 282.])
    data.sst.values[1, 0, 0] = np.nan
    path = save_netcdf_dataset(data, tmp_path / "analysis.nc")
    args = {"mode": "backtest", "variable": "sst", "lead_days": 7, "path": str(path)}
    result = dispatch_action("forecast", args, cwd=tmp_path)
    rows = result["summary"]["by_lead"]
    assert [r["n_paired"] for r in rows] == [3, 3, 4]
    assert [r["rmse"] for r in rows] == [2, 5, 7]
    assert [r["bias"] for r in rows] == [-2, -5, -7]
    assert len(pd.read_csv(result["artifacts"]["backtest_csv"])) == 3
    report = dispatch_action("report", {"manifests": [result["manifest"]["manifest_path"]]}, cwd=tmp_path)
    assert "Rolling persistence verification" in Path(report["artifacts"]["report_html"]).read_text(encoding="utf-8")
    save_netcdf_dataset(data.assign_attrs(model="persistence"), path)
    with pytest.raises(ValueError, match="historical"):
        dispatch_action("forecast", args, cwd=tmp_path)


def test_interrupted_download_resume_and_validate(monkeypatch, tmp_path):
    import re
    from oceandsh.data import acquire
    calls = []

    def fetch(mirrors, query, timeout):
        first, last = re.findall(r"\d{4}-\d\d-\d\d", query)
        calls.append(first)
        if len(calls) == 2:
            raise TimeoutError("Offline")
        dates = pd.date_range(first, last)
        ds = grid(dates, range(len(dates)))
        return bytes(ds.to_netcdf(engine="scipy")), "https://example.org/" + first

    monkeypatch.setattr(acquire, "_download_erddap_bytes", fetch)
    args = dict(start="2025-01-01", end="2025-12-31", bbox=[118, 24, 130, 34])
    with pytest.raises(RuntimeError, match="1/5 chunks"):
        dispatch_action("download", args, cwd=tmp_path)
    assert not list(tmp_path.rglob("*.nc"))
    result = dispatch_action("download", args, cwd=tmp_path)
    assert result["summary"]["dimensions"]["time"] == 365
    assert calls.count("2025-01-01") == 1
    assert any("Resumed" in w for w in result["warnings"])
    assert not list(tmp_path.rglob("*.part"))
    with open_netcdf_dataset(result["artifacts"]["dataset_nc"]) as ds:
        assert str(ds.time[-1].values)[:10] == "2025-12-31"
        with pytest.raises(ValueError, match="Incomplete"):
            acquire._validate_days(ds.isel(time=slice(1, None)), args["start"], args["end"])
