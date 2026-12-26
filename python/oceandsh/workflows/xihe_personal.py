"""Regional access to the independently deployed XiHe CPU model on Falcon."""
from hashlib import sha256
import io
import json
from uuid import uuid4
import os
from pathlib import Path
import subprocess
import zipfile

import numpy as np

UNITS = dict(thetao='degrees_C', sst='degrees_C', so='1e-3', uo='m s-1', vo='m s-1', zos='m')


def fetch(box):
    ssh = str(Path(os.environ['SystemRoot']) / 'System32/OpenSSH/ssh.exe') if os.name == 'nt' else 'ssh'
    command = [ssh, '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
               '-o', 'ConnectTimeout=15', '-o', 'ForwardAgent=no', 'falcon',
               'cd "/mnt/40t/$(id -un)/oceandsh" && exec xihe-env/bin/python -IB -']
    worker = Path(__file__).with_name('xihe_worker.py').read_text(encoding='utf-8-sig')
    try:
        response = subprocess.run(command, input=(worker + '\nmain(' + repr(box) + ')\n').encode(),
                                  capture_output=True, cwd=Path.home(), timeout=150)
    except subprocess.TimeoutExpired:
        raise ValueError('Falcon: timeout') from None
    except OSError:
        raise ValueError('Falcon: falcon_unavailable') from None
    if response.returncode == 21:
        raise ValueError('Choose a region containing 2 x 2 to 1.5 million grid cells.')
    if response.returncode == 20:
        raise ValueError('Falcon: cache_missing')
    if response.returncode:
        raise ValueError('Falcon: falcon_unavailable' if response.returncode == 255 else 'Falcon: worker_failed')
    return response.stdout


def unpack(raw, box):
    west, south, east, north = box
    try:
        if len(raw) > 40 << 20:
            raise ValueError()
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            entries = z.infolist()
            if len(entries) != 8 or sum(item.file_size for item in entries) > 40 << 20:
                raise ValueError()
        with np.load(io.BytesIO(raw), allow_pickle=False) as a:
            x, y = a['longitude'], a['latitude']
            for values, lo, hi in ((x, west, east), (y, south, north)):
                if (values.ndim != 1 or values.size < 2 or not lo <= values[0] < values[-1] <= hi
                        or not np.allclose(np.diff(values), 1/12, atol=.00005)):
                    raise ValueError()
            grids = {name: a[name] for name in UNITS}
            if x.size*y.size > 1_500_000 or any(v.shape != (y.size, x.size) or v.dtype != '<f4'
                                                or np.isinf(v).any() for v in grids.values()):
                raise ValueError()
    except Exception:
        raise ValueError('Falcon: artifact_invalid') from None
    return x, y, grids


def regional_packet(box):
    # Only cache this immutable initialization + lead. Re-check the digest and the grid on every read.
    root = Path.home() / '.oceangpt' / 'xihe' / '20190101-lead3-v1'
    key = sha256(json.dumps(box).encode()).hexdigest()
    data, checksum = root / (key + '.npz'), root / (key + '.sha256')
    if data.is_file() and checksum.is_file() and data.stat().st_size <= 40 << 20:
        raw = data.read_bytes()
        if checksum.read_text(encoding='ascii', errors='replace') == sha256(raw).hexdigest():
            return raw, True
    raw = fetch(box)
    unpack(raw, box)
    try:
        root.mkdir(parents=True, exist_ok=True)
        for dest, content in [(data, raw), (checksum, sha256(raw).hexdigest().encode())]:
            temp = root / (uuid4().hex + '.part')
            temp.write_bytes(content)
            temp.replace(dest)
    except OSError:
        pass
    return raw, False


def personal_forecast(req):
    from .xihe_archive import assemble
    if req['init_date'] != '2019-01-01' or req['lead_days'] != 3:
        raise ValueError('The self-hosted XiHe deployment has 2019-01-01 initial fields and 3-day weights only.')
    raw, cached = regional_packet(req['bbox'])
    x, y, grids = unpack(raw, req['bbox'])
    attrs = {name: dict(units=unit) for name, unit in UNITS.items()}
    attrs.update(latitude=dict(units='degrees_north'), longitude=dict(units='degrees_east'),
                 depth=dict(units='m', positive='down'))
    source = dict(origin='xihe_personal', local_cache=cached, runtime='ONNX Runtime CPU', packet_sha256=sha256(raw).hexdigest(),
                  repository='https://github.com/Ocean-Intelligent-Forecasting/XiHe-GlobalOceanForecasting',
                  revision='b05812f5f2573d3d2ebb5c48440ceec60f4ccf75')
    return assemble(req, grids, x, y, .494, attrs, 'Falcon / XiHe CPU'), source
