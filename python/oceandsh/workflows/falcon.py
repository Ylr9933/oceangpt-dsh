"""Explicit, cache-only XiHe integration via the user's verified Falcon alias."""
import base64
from datetime import date, timedelta
import io
import json
import math
import os
from pathlib import Path
import re
import subprocess

from ..core.provenance import create_run_dir, write_manifest

OUTPUTS = {'macro_png': 'macro.png', 'dynamics_png': 'dynamics.png', 'hazard_png': 'hazard.png',
           'salinity_png': 'salinity.png',
           'fields_json': 'fields.json', 'interpretation_md': 'interpretation.md'}
FIELDS = dict(sst='degC', so='PSU', surface_current_speed='m/s', zos='m', thetao='degC', uo='m/s', vo='m/s')
REASONS = {'ready', 'key_missing', 'public_key_required', 'host_unverified', 'unreachable',
           'paths_missing', 'config_mismatch', 'skill_missing', 'worker_failed', 'cache_missing',
           'cache_invalid', 'artifact_invalid', 'render_failed', 'falcon_unavailable', 'timeout'}


def request(params):
    if params['mode'] == 'falcon_status':
        return {'mode': 'falcon_status'}
    if params['mode'] != 'falcon_reuse' or params.get('model', 'xihe') != 'xihe':
        raise ValueError('Only cached XiHe forecasts are supported on Falcon.')
    lead, box = params.get('lead_days'), params.get('bbox')
    if type(lead) is not int or not 1 <= lead <= 10:
        raise ValueError('Choose a lead of 1 to 10 days.')
    if not (isinstance(box, list) and len(box) == 4 and
            all(type(x) in (int, float) and -180 <= x <= 360 for x in box) and
            box[0] < box[2] <= box[0] + 360 and -90 <= box[1] < box[3] <= 90):
        raise ValueError('Expected [west, south, east, north] bounds.')
    try:
        init = date.fromisoformat(params.get('init_date', ''))
        target = init + timedelta(days=lead)
    except (TypeError, OverflowError, ValueError):
        raise ValueError('Choose a valid initialization date (YYYY-MM-DD).') from None
    return dict(mode='falcon_reuse', init_date=init.isoformat(), target_date=target.isoformat(),
                lead_days=lead, bbox=box)


def invoke(req):
    source = Path(__file__).with_name('falcon_worker.py').read_text(encoding='utf-8-sig')
    if req['mode'] == 'falcon_reuse':
        renderer = Path(__file__).with_name('salinity_map.py').read_text(encoding='utf-8-sig')
        source += '\nSALINITY_SOURCE = ' + repr(renderer) + '\n'
    ssh = str(Path(os.environ['SystemRoot']) / 'System32/OpenSSH/ssh.exe') if os.name == 'nt' else 'ssh'
    cmd = [ssh, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
           '-o', 'ConnectTimeout=12', '-o', 'ForwardAgent=no', 'falcon',
           'exec "$HOME/.venvs/og-forecast/bin/python" -IB -']
    try:
        result = subprocess.run(cmd, input=(source + '\nmain(' + repr(req) + ')\n').encode(),
                                cwd=Path.home(), capture_output=True,
                                timeout=45 if req['mode'] == 'falcon_status' else 285)
        if result.returncode == 127:
            return dict(prediction='skill_missing')
        if not result.returncode and len(result.stdout) < 57 << 20:
            reply = json.loads(result.stdout)
            if isinstance(reply, dict) and reply.get('prediction') in REASONS:
                return reply
    except subprocess.TimeoutExpired:
        return dict(prediction='timeout')
    except (OSError, ValueError, TypeError):
        pass
    return dict(prediction='falcon_unavailable')


def validate(req, reply):
    from PIL import Image
    if not re.fullmatch('[0-9a-f]{64}', reply['fingerprint']) or len(reply['files']) != len(OUTPUTS):
        raise ValueError()
    files = [base64.b64decode(value, validate=True) for value in reply['files']]
    for data in files[:4]:
        with Image.open(io.BytesIO(data), formats=['PNG']) as image:
            if image.width * image.height > 60_000_000:
                raise ValueError()
            image.verify()
    doc = json.loads(files[4])
    w, s, e, n = req['bbox']
    if (doc['schema_version'] != 'ocean_field_summary.v1'
            or any(doc[k] != req[k] for k in ('target_date', 'init_date', 'lead_days'))
            or doc['scope']['bbox'] != dict(lon_min=w, lat_min=s, lon_max=e, lat_max=n)
            or not files[5].decode().strip()):
        raise ValueError()
    rows = []
    for field in FIELDS:
        item = doc['variables'][field]
        stats = item['statistics']
        if not (item['unit'] == FIELDS[field] and type(stats['valid_count']) is int
                and stats['valid_count'] > 0 and all(math.isfinite(stats[k]) for k in ('min', 'mean', 'max'))
                and stats['min'] <= stats['mean'] <= stats['max']):
            raise ValueError()
        rows.append(dict(field=field, unit=item['unit'], **{k: stats[k] for k in ('valid_count', 'min', 'mean', 'max')}))
    return files, rows


def falcon_forecast(params, cwd):
    req = request(params)
    reply = invoke(req)
    reason = reply['prediction']
    if req['mode'] == 'falcon_status':
        summary = dict(mode=req['mode'], prediction=reason, forecast_ready=reason == 'ready',
                       retrieval_https=reply.get('retrieval_https'), retrieval_configured=reply.get('retrieval_configured'))
        return dict(action='forecast', status='ok', summary=summary, warnings=[])
    if reason != 'ready':
        raise ValueError(f'Falcon: {reason}. No new inference was started.')
    try:
        files, rows = validate(req, reply)
    except Exception:
        raise ValueError('Falcon: artifact_invalid. Check the region, dates and cached fields.') from None
    run = create_run_dir(cwd)
    artifacts = {}
    for (key, name), data in zip(OUTPUTS.items(), files):
        output = run / name
        output.write_bytes(data)
        artifacts[key] = str(output.resolve())
    summary = dict(req, model='xihe', fields=rows)
    warnings = ['Cached XiHe model output. Regional statistics use finite grid cells without area weighting.']
    manifest = write_manifest(run, 'forecast', req, outputs=list(artifacts.values()), summary=summary,
                              warnings=warnings, source_meta=dict(origin='falcon', header_fingerprint=reply['fingerprint']))
    return dict(action='forecast', status='ok', summary=summary, manifest=manifest, warnings=warnings, artifacts=artifacts)
