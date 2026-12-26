"""Offline checks only. No SSH or forecast infrastructure required."""
import base64
import io
import json
from pathlib import Path
from types import SimpleNamespace

from PIL import Image
import pytest

from oceandsh.engine import dispatch_action
from oceandsh.workflows import falcon

ARGS = dict(mode='falcon_reuse', init_date='2023-01-03', lead_days=3, bbox=[9, 53, 31, 66])


def sample_reply():
    png = io.BytesIO()
    Image.new('RGB', (4, 3)).save(png, format='PNG')
    doc = dict(init_date=ARGS['init_date'], lead_days=3, target_date='2023-01-06',
               schema_version='ocean_field_summary.v1',
               scope={'bbox': dict(lon_min=9, lon_max=31, lat_min=53, lat_max=66)},
               variables={f: dict(unit=falcon.FIELDS[f], statistics=dict(valid_count=5, min=0, mean=1, max=2))
                          for f in falcon.FIELDS})
    files = [png.getvalue()] * 4 + [json.dumps(doc).encode(), b'Notes']
    return dict(prediction='ready', fingerprint='a' * 64,
                files=[base64.b64encode(f).decode() for f in files])


def test_ssh_boundary(monkeypatch, tmp_path):
    def fake(cmd, **kw):
        assert cmd[-2] == 'falcon' and 'StrictHostKeyChecking=yes' in cmd and 'BatchMode=yes' in cmd
        assert b'run_xihe' not in kw['input'] and b'private-param' not in kw['input']
        return SimpleNamespace(returncode=0, stdout=b'{"prediction":"public_key_required"}', stderr=b'private-log')

    monkeypatch.setattr(falcon.subprocess, 'run', fake)
    status = dispatch_action('forecast', dict(mode='falcon_status', path='private-param'), tmp_path)
    assert not status['summary']['forecast_ready'] and 'manifest' not in status
    assert 'private-log' not in str(status)
    with pytest.raises(ValueError, match='public_key_required'):
        dispatch_action('forecast', dict(ARGS, host='private-param', token='private-param'), tmp_path)
    assert not list(tmp_path.rglob('*'))


@pytest.mark.parametrize('args', [dict(lead_days=0), dict(lead_days=True), dict(lead_days=11),
                                  dict(init_date='2023-02-29'), dict(bbox=[9, 53, 31, float('nan')]),
                                  dict(bbox=[9, 53, 31, 20]), dict(model='wenhai')])
def test_bad_request_before_ssh(monkeypatch, tmp_path, args):
    monkeypatch.setattr(falcon, 'invoke', lambda req: pytest.fail('unexpected SSH'))
    with pytest.raises(ValueError):
        dispatch_action('forecast', {**ARGS, **args}, tmp_path)


def test_reuse_and_report(monkeypatch, tmp_path):
    monkeypatch.setattr(falcon, 'invoke', lambda req: sample_reply())
    result = dispatch_action('forecast', dict(ARGS, path='private-param'), tmp_path)
    assert len(result['summary']['fields']) == 7
    assert 'private-param' not in json.dumps(result)
    assert result['summary']['target_date'] == '2023-01-06'
    assert set(result['artifacts']) == set(falcon.OUTPUTS)
    report = dispatch_action('report', {'manifests': [result['manifest']['manifest_path']]}, tmp_path)
    html = Path(report['artifacts']['report_html']).read_text(encoding='utf8')
    assert 'XiHe regional statistics' in html and html.count('data:image/png;base64,') == 4
    assert "dispatch_action('forecast'" not in html


@pytest.mark.parametrize('bad', ['date', 'bbox', 'invalid_png', 'empty', 'missing'])
def test_invalid_result_not_saved(monkeypatch, tmp_path, bad):
    reply = sample_reply()
    args = dict(ARGS)
    if bad == 'date':
        args['init_date'] = '2023-01-04'
    elif bad == 'bbox':
        args['bbox'] = [10, 52, 30, 66]
    elif bad == 'invalid_png':
        reply['files'][0] = 'AA=='
    elif bad == 'empty':
        reply['files'][-1] = ''
    else:
        reply['prediction'] = 'cache_missing'
    monkeypatch.setattr(falcon, 'invoke', lambda req: reply)
    with pytest.raises(ValueError, match='artifact_invalid|cache_missing'):
        dispatch_action('forecast', args, tmp_path)
    assert not list(tmp_path.rglob('*'))


def test_salinity_map_and_axis_order(tmp_path):
    import numpy as np
    import xarray as xr
    from oceandsh.workflows.salinity_map import subset, render

    field = xr.DataArray(np.arange(48).reshape(2, 2, 3, 4),
                         coords=dict(time=[0, 1], depth=[0, 5], lat=[61, 60, 59], lon=[0, 1, 2, 359]),
                         dims=('time', 'depth', 'lat', 'lon'), name='so')
    req = falcon.request(dict(ARGS, bbox=[-1, 59, 1, 60]))
    x, y, values = subset(field, req['bbox'])
    assert x.tolist() == [-1, 0, 1] and y.tolist() == [59, 60]
    assert values.tolist() == [[35, 32, 33], [31, 28, 29]]
    path = tmp_path / 'so.nc'
    field.to_netcdf(path)
    data = base64.b64decode(render(path, req))
    with Image.open(io.BytesIO(data)) as image:
        assert image.width > 1000
        image.verify()
