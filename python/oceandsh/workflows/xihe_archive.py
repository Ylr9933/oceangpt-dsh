"""Read regional XiHe challenger fields directly from OceanBench Zarr v2 chunks."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from hashlib import sha256
import json
import math
from pathlib import Path
import struct
from uuid import uuid4

import numpy as np
import requests
import xarray as xr
from numcodecs import blosc

from ..core.provenance import create_run_dir, write_manifest
from ..core.validation import save_netcdf_dataset

ROOT = "https://s3.waw3-1.cloudferro.com/oceanbench-bucket/public/ml-forecast-outputs/xihe/"
FIELDS = ("thetao", "so", "uo", "vo", "zos")
CHARTS = (("thetao", "macro", "Surface potential temperature", "thermal"),
          ("so", "salinity", "Surface salinity", "haline"),
          ("speed", "dynamics", "Surface current speed and direction", "speed"),
          ("zos", "height", "Sea surface height", "balance"))


def _fetch(url):
    from time import sleep
    for attempt in range(3):
        try:
            with requests.get(url, stream=True, timeout=(6, 18), allow_redirects=False) as r:
                if r.status_code == 404:
                    raise ValueError("No XiHe archive for that date or chunk. Select another Tuesday in 2023-2024.")
                r.raise_for_status()
                if r.status_code != 200:
                    raise ValueError("Unexpected OceanBench response.")
                buf = bytearray()
                for block in r.iter_content(65536):
                    buf.extend(block)
                    if len(buf) > 2**20:
                        raise ValueError("Unexpected OceanBench chunk size.")
                return bytes(buf)
        except requests.RequestException:
            if attempt == 2:
                raise ValueError("OceanBench could not be reached. Try cached dates or retry later.") from None
            sleep(attempt + 1)


def _decode(data, spec):
    size = int(math.prod(spec['chunks'])) * np.dtype(spec['dtype']).itemsize
    if (len(data) < 16 or size > 2**20 or spec['compressor']['id'] != 'blosc' or
            struct.unpack_from('<I', data, 4)[0] != size or struct.unpack_from('<I', data, 12)[0] != len(data)):
        raise ValueError("Invalid compressed OceanBench chunk.")
    values = np.frombuffer(blosc.decompress(data), dtype=spec['dtype'])
    return values.reshape(spec['chunks'])


def load_region(req, cache):
    init = date.fromisoformat(req['init_date'])
    first = init + timedelta(days=1)
    key = first.strftime('%Y%m%d') + '.zarr'
    remote = ROOT + key + '/'
    folder = Path(cache) / key
    folder.mkdir(parents=True, exist_ok=True)
    hashes = {}

    def read(name, spec=None):
        dst = folder / name.replace('/', '_')
        raw = dst.read_bytes() if dst.exists() else _fetch(remote + name)
        try:
            result = json.loads(raw)['metadata'] if not spec else _decode(raw, spec)
        except Exception:
            dst.unlink(missing_ok=True)
            raise ValueError("Bad XiHe archive chunk. Retry to refresh it.") from None
        hashes[name] = sha256(raw).hexdigest()
        if not dst.exists():
            tmp = dst.with_suffix('.' + uuid4().hex + '.part')
            tmp.write_bytes(raw)
            tmp.replace(dst)
        return result

    meta = read('.zmetadata')
    if meta['.zattrs'].get('forecast_reference_time') != init.isoformat() or meta['.zattrs'].get('challenger') != 'xihe':
        raise ValueError("Model name or reference time differs from the request.")
    index = req['lead_days'] - 1
    specs = {k: meta[k + '/.zarray'] for k in (*FIELDS, 'time', 'longitude', 'latitude', 'depth')}
    attrs = {k: {a: b for a, b in meta[k+'/.zattrs'].items() if not a.startswith('_')} for k in specs}
    for name, spec in specs.items():
        if spec['dtype'] != ('<i8' if name == 'time' else '<f4') or spec['order'] != 'C' or spec.get('filters'):
            raise ValueError('Unexpected OceanBench archive encoding.')
        if name in FIELDS:
            prefix = [1] if name == 'zos' else [1, 1]
            if spec['chunks'] != prefix + [256, 512] or spec['shape'][-2:] != [2041, 4320]:
                raise ValueError('Unexpected XiHe grid.')
    with ThreadPoolExecutor(5) as pool:
        def coord(name):
            return read(name + '/' + (str(index) if name == 'time' else '0'), specs[name])
        lon, lat, depth, time = pool.map(coord, ('longitude', 'latitude', 'depth', 'time'))
        if (not attrs['time']['units'].startswith('days since ' + first.isoformat()) or int(time[0]) != index
                or not 0 <= depth[0] < 1 or not np.all(np.diff(lat) > 0) or not np.all(np.diff(lon) > 0)):
            raise ValueError('Unexpected time or coordinate in XiHe product.')
        west, south, east, north = req['bbox']
        x = (lon.astype(float) - west) % 360 + west
        ix = np.flatnonzero(x <= east)
        ix = ix[np.argsort(x[ix])]
        iy = np.flatnonzero((lat >= south) & (lat <= north))
        if min(ix.size, iy.size) < 2 or ix.size * iy.size > 1_500_000:
            raise ValueError('Choose a region containing 2 x 2 to 1.5 million grid cells.')
        tiles = [(a, b) for a in np.unique(iy // 256) for b in np.unique(ix // 512)]
        if len(tiles) > 24:
            raise ValueError('Reduce the geographic extent to at most 24 spatial tiles.')
        grids = {v: np.full((len(iy), len(ix)), np.nan, dtype='f4') for v in FIELDS}

        def tile(task):
            name, (a, b) = task
            suffix = f'{index}.' + ('' if name == 'zos' else '0.') + f'{a}.{b}'
            array = read(name + '/' + suffix, specs[name]).reshape(256, 512)
            rows, cols = np.flatnonzero(iy // 256 == a), np.flatnonzero(ix // 512 == b)
            grids[name][np.ix_(rows, cols)] = array[np.ix_(iy[rows] % 256, ix[cols] % 512)]

        list(pool.map(tile, [(field, p) for field in FIELDS for p in tiles]))
    return (assemble(req, grids, x[ix], lat[iy], depth[0], attrs, remote),
            dict(origin='oceanbench', url=remote, chunk_hashes=hashes))


def assemble(req, grids, x, lat, depth, attrs, remote):
    if req.get('region') == 'baltic':
        # A reproducible approximation, excluding Skagerrak and the Norwegian coast.
        mask = (x[None, :] >= 13) | ((x[None, :] >= 9.4) & (lat[:, None] <= 55.65))
        for field in grids.values():
            field[~mask] = np.nan
    # Some raw XiHe products carry finite SSH over every land cell. Use the
    # hydrographic footprint for all fields and preserve the original model files.
    ocean = np.isfinite(grids['so']) & np.isfinite(grids['thetao'])
    land_ssh = int((~ocean & np.isfinite(grids['zos'])).sum())
    invalid_so = int((ocean & (grids['so'] < 0)).sum())
    ocean &= grids['so'] >= 0
    for field in grids.values():
        field[~ocean | ~np.isfinite(field)] = np.nan
    grids['speed'] = np.hypot(grids['uo'], grids['vo'])
    attrs['speed'] = dict(units='m s-1', long_name='Surface current speed')
    if any(not np.isfinite(field).any() for field in grids.values()):
        raise ValueError('No valid regional forecast. Check land coverage and date.')
    ds = xr.Dataset(coords={'time': [np.datetime64(req['target_date'], 'ns')],
                            'latitude': ('latitude', lat, attrs['latitude']),
                            'longitude': ('longitude', x, attrs['longitude']),
                            'depth': ((), depth, attrs['depth']),
                            'forecast_reference_time': np.datetime64(req['init_date'], 'ns')},
                    attrs=dict(title='XiHe forecast / ' + remote, model='xihe', source=remote,
                               Conventions='CF-1.8', lead_days=req['lead_days'],
                               mask_rule='Finite near-surface salinity and potential temperature, salinity >= 0',
                               excluded_negative_salinity=invalid_so, excluded_ssh_outside_ocean=land_ssh))
    if req.get('region') == 'baltic':
        ds.attrs['region_mask'] = 'East of 13E or east of 9.4E and south of 55.65N, inclusive'
    for field, data in grids.items():
        ds[field] = (('time', 'latitude', 'longitude'), data[None], attrs[field])
    return ds


def stats(ds):
    rows = []
    lat = ds.latitude.values
    weights = np.cos(np.radians(lat.astype(float)))[:, None]
    mid = (lat[0] + lat[-1]) / 2
    for name in ds.data_vars:
        values = ds[name].values[0]
        valid = np.isfinite(values)

        def mean(mask):
            sel = valid & mask
            if not sel.any():
                return None
            return round(float(np.average(values[sel], weights=np.broadcast_to(weights, sel.shape)[sel])), 5)

        rows.append(dict(field=name, unit=ds[name].attrs['units'], valid_count=int(valid.sum()),
                         min=round(float(np.nanmin(values)), 5), max=round(float(np.nanmax(values)), 5),
                         mean=mean(True), north=mean(lat[:, None] >= mid), south=mean(lat[:, None] < mid)))
    return rows


def charts(ds, req, run):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib.ticker import FuncFormatter
    import cmocean

    x, y = ds.longitude.values, ds.latitude.values
    cosine = max(0.18, math.cos(math.radians(float(y.mean()))))
    artifacts = {}
    personal = req['mode'] == 'xihe_personal'
    label = 'Falcon / XiHe CPU' if personal else 'OceanBench'
    panels = (('sst', 'sst', 'Sea surface temperature', 'thermal'), *CHARTS) if personal else CHARTS
    for field, filename, title, cmap in panels:
        fig, ax = plt.subplots(figsize=(9, 6.3), facecolor='#fbfcfe')
        ax.set_facecolor('#dce3e8')
        ax.set_aspect(1 / cosine)
        fig.subplots_adjust(left=.10, right=.91, top=.82, bottom=.155)
        mesh = ax.pcolormesh(x, y, ds[field].values[0], shading='auto', cmap=getattr(cmocean.cm, cmap))
        bar = fig.colorbar(mesh, ax=ax, pad=.04, shrink=.94, aspect=27)
        bar.set_label(ds[field].attrs['units'])
        if field == 'speed':
            stride = max(1, int(max(len(y), len(x)) / 25))
            cut = np.s_[::stride, ::stride]
            u, v = ds.uo.values[0][cut], ds.vo.values[0][cut]
            speed = np.hypot(u, v)
            denom = np.where(speed > .001, speed, np.nan)
            ax.quiver(x[::stride], y[::stride], u/denom, v/denom, angles='uv', scale=34,
                      width=.003, color='white', alpha=.88, pivot='mid')
        for axis, pos, neg in ((ax.xaxis, 'E', 'W'), (ax.yaxis, 'N', 'S')):
            axis.set_major_formatter(FuncFormatter(lambda v, _, p=pos, n=neg: f'{abs(v):g}°{p if v>=0 else n}'))
        ax.grid(color='white', alpha=.26, lw=.6)
        fig.text(.065, .91, title, fontsize=17, weight='bold', color='#102b48')
        fig.text(.065, .858, f"XiHe    /    Init {req['init_date']}     +{req['lead_days']} d     /    Valid {req['target_date']}",
                 fontsize=11, color='#226b78')
        depth = 'Surface' if field in ('sst', 'zos') else f"{float(ds.depth.values):.3f} m"
        fig.text(.065, .047, f'{label}   /   {depth}   /   Gray indicates missing cells' +
                 ('   /   Arrows show direction only' if field == 'speed' else ''), color='#526476', fontsize=9)
        out = run / (filename + '.png')
        fig.savefig(out, dpi=162)
        plt.close(fig)
        artifacts[filename + '_png'] = str(out)
    return artifacts


def archive_forecast(params, cwd):
    from .falcon import request
    if params.get('region') == 'baltic' and 'bbox' not in params:
        params = dict(params,bbox=[9,53,31,66])
    req = request({**params, 'mode':'falcon_reuse'})
    req['mode'] = params['mode']
    if params.get('region') == 'baltic':
        if req['bbox'] != [9,53,31,66]:
            raise ValueError('For the Baltic preset use bbox [9,53,31,66].')
        req['region'] = 'baltic'
    init = date.fromisoformat(req['init_date'])
    personal = req['mode'] == 'xihe_personal'
    if personal:
        from .xihe_personal import personal_forecast
        ds, source = personal_forecast(req)
    else:
        if init.weekday() != 1 or init.year not in (2023, 2024):
            raise ValueError("Use a Tuesday initialization in the 2023-2024 OceanBench XiHe archive.")
        ds, source = load_region(req, Path.home() / '.oceangpt' / 'oceanbench' / 'xihe')
    rows = stats(ds)
    run = create_run_dir(cwd)
    artifacts = charts(ds, req, run)
    out = save_netcdf_dataset(ds, run / 'xihe.nc')
    artifacts['dataset_nc'] = str(out)
    summary = dict(req, model='xihe', variable='sst' if personal else 'thetao', depth_m=round(float(ds.depth.values), 4),
                   source='Falcon / XiHe CPU' if personal else 'OceanBench', split_latitude=float((ds.latitude.values[0]+ds.latitude.values[-1])/2),
                   fields=rows, weighting='cos(latitude)')
    summary['screening'] = {k: ds.attrs[k] for k in ('mask_rule', 'excluded_negative_salinity', 'excluded_ssh_outside_ocean')}
    info = run / 'fields.json'
    artifacts['fields_json'] = str(info)
    warnings = ['Archived model forecast, not an observation or new inference. Surface potential temperature is not skin SST.',
                'Rectangular bounds include adjacent waters. North/south means use finite cells and cosine latitude weights.']
    if req.get('region') == 'baltic':
        summary['region_mask'] = ds.attrs['region_mask']
        warnings[1] = 'Approximate Baltic mask. North/south split at 59.5 N. Cosine-latitude weighted finite cells only.'
    if personal:
        warnings[0] = 'Historical XiHe CPU inference, retrieved from validated model output. SST and potential temperature are separate variables.'
    if ds.attrs['excluded_ssh_outside_ocean']:
        warnings.append(f"Masked {ds.attrs['excluded_ssh_outside_ocean']} SSH cells outside the surface temperature/salinity footprint.")
    if ds.attrs['excluded_negative_salinity']:
        warnings.append(f"Excluded {ds.attrs['excluded_negative_salinity']} cells with negative model salinity from all regional fields.")
    for key in ('sst','thetao'):
        if key in ds:
            flagged = int(((ds[key] < -3) | (ds[key] > 40)).sum())
            if flagged:
                warnings.append(f"Review {flagged} {key} values outside the -3 to 40 degC screening interval. Values retained.")
    info.write_text(json.dumps(summary, indent=2, allow_nan=False), encoding='utf-8')
    manifest = write_manifest(run, 'forecast', req, outputs=list(artifacts.values()), summary=summary,
                              warnings=warnings, source_meta=source)
    return dict(action='forecast', status='ok', summary=summary, manifest=manifest, warnings=warnings, artifacts=artifacts)
