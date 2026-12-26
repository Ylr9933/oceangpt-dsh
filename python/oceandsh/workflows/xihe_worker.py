"""Read a validated Falcon product; send only the requested surface rectangle to DSH."""
import io
from pathlib import Path
import sys

import numpy as np
import xarray as xr


def extract(folder, bbox):
    stem = '20190101_lead3d_20190104'
    if not (folder / (stem + '.complete')).is_file():
        raise FileNotFoundError('Missing completed forecast')
    west, south, east, north = bbox
    data = {}
    for var in ('thetao', 'so', 'uo', 'vo', 'zos', 'sst'):
        with xr.open_dataset(folder / f'{stem}_{var}.nc') as ds:
            if ds.sizes['time'] != 1 or str(ds.time.values[0])[:10] != '2019-01-04':
                raise ValueError('Unexpected product time')
            field = ds[var].isel(time=0)
            if var not in ('zos', 'sst'):
                if abs(float(ds.depth.values[0]) - 0.494) > .001:
                    raise ValueError('Unexpected depth')
                field = field.isel(depth=0)
            if field.dims != ('latitude', 'longitude'):
                raise ValueError('Unexpected dimensions')
            if not data:
                lat, lon = field.latitude.values, field.longitude.values
                x = (lon.astype(float) - west) % 360 + west
                ix = np.flatnonzero(x <= east)
                iy = np.flatnonzero((lat >= south) & (lat <= north))
                if min(ix.size, iy.size) < 2 or ix.size * iy.size > 1_500_000:
                    raise OverflowError('Invalid grid size')
                ix = ix[np.argsort(x[ix])]
                iy = iy[np.argsort(lat[iy])]
                data.update(latitude=lat[iy], longitude=x[ix])
            elif not (np.array_equal(lat, field.latitude) and np.array_equal(lon, field.longitude)):
                raise ValueError('Product grids differ')
            data[var] = field.isel(latitude=iy, longitude=ix).values.astype('<f4')
    return data


def main(bbox):
    try:
        arrays = extract(Path('XiHe-GlobalOceanForecasting/output_data'), bbox)
    except FileNotFoundError:
        sys.exit(20)
    except OverflowError:
        sys.exit(21)
    packet = io.BytesIO()
    np.savez_compressed(packet, **arrays)
    sys.stdout.buffer.write(packet.getvalue())
