"""Standalone XiHe surface salinity renderer run on the model host."""
import base64
import io


def subset(so, bbox):
    import numpy as np

    w, s, e, n = bbox
    lon = next(k for k in ('longitude', 'lon') if k in so.coords)
    lat = next(k for k in ('latitude', 'lat') if k in so.coords)
    for names, index in ((('time', 'valid_time', 'time_counter'), -1),
                         (('depth', 'deptho', 'olevel', 'lev', 'st_ocean', 'z'), 0)):
        for key in names:
            if key in so.dims:
                so = so.isel({key: index})
                break
    if so[lon].ndim != 1 or so[lat].ndim != 1 or so.ndim != 2:
        raise ValueError('Expected rectilinear XiHe surface data.')
    x = (np.asarray(so[lon], dtype=float) - w) % 360 + w
    y = np.asarray(so[lat], dtype=float)
    ix = np.flatnonzero(x <= e)
    iy = np.flatnonzero((y >= s) & (y <= n))
    if len(ix) < 2 or len(iy) < 2:
        raise ValueError('Select a larger ocean region.')
    ix = ix[np.argsort(x[ix])]
    iy = iy[np.argsort(y[iy])]
    dims = (so[lat].dims[0], so[lon].dims[0])
    data = so.transpose(*dims).isel({dims[0]: iy, dims[1]: ix}).values
    if not np.isfinite(data).any():
        raise ValueError('No finite salinity.')
    return x[ix], y[iy], data


def render(path, req):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib.ticker import FuncFormatter
    import numpy as np
    import xarray as xr

    with xr.open_dataset(path, decode_times=False) as ds:
        x, y, grid = subset(ds['so'], req['bbox'])
    fig, ax = plt.subplots(figsize=(9, 6), layout='constrained')
    ax.set_facecolor('#e6ebf0')
    mesh = ax.pcolormesh(x, y, np.ma.masked_invalid(grid), shading='auto', cmap='viridis')
    fig.colorbar(mesh, ax=ax, label='Surface salinity (PSU)', pad=0.025, shrink=0.88)
    ax.set_title('XiHe   /   Surface salinity', loc='left', pad=16, weight='bold', color='#17395b', fontsize=16)
    ax.set_title('Valid ' + req['target_date'] + '    +' + str(req['lead_days']) + ' d', loc='right', pad=16, fontsize=10)
    ax.xaxis.set_major_formatter(FuncFormatter(lambda v, _: f'{(v + 180) % 360 - 180:g}'))
    ax.set(xlabel='Longitude (degrees east)', ylabel='Latitude (degrees north)')
    ax.grid(color='white', linewidth=0.5, alpha=0.35)
    fig.text(0.99, 0.005, 'Init ' + req['init_date'] + '   /   depth index 0   /   gray = missing',
             ha='right', fontsize=8, color='#435568')
    buf = io.BytesIO()
    fig.savefig(buf, format='png', dpi=180)
    plt.close(fig)
    return base64.b64encode(buf.getvalue()).decode('ascii')
