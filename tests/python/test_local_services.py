from contextlib import closing
import io
import json

import numpy as np
from numcodecs import Blosc
import pytest
import requests
import xarray as xr

from oceandsh.engine import dispatch_action
from oceandsh.workflows import evidence_index as index
from oceandsh.workflows import graph_server, xihe_archive, xihe_personal, xihe_worker


def _fill(path):
    with closing(index.connect(path)) as db:
        index.ingest(db, 'Crossref', [
            dict(doi='10.1234/1', title='Baltic Sea salinity', snippet='Freshwater inflow', date='2017-09-06',
                 references=['10.1234/2', '10.1234/2']),
            dict(doi='10.1234/2', title='Baltic Sea salinity and exchange', snippet='', date='2018'),
            dict(doi='10.1234/3', title='Baltic Sea salinity', snippet='Later analyses', date='2019'),
            dict(doi='10.1234/4', title='North Sea salinity and inflow', snippet='Freshwater', date='2017'),
        ])
        index.ingest(db, 'Europe PMC', [
            dict(doi='10.1234/1', title='Baltic Sea salinity', snippet='', date='2017')])
        index.ingest(db, 'NOAA PMEL', [
            dict(url='https://example.org/ocean', title='Ocean news', snippet='Research', date='2018-01-01')])


def test_evidence_cutoff_and_edges(tmp_path, monkeypatch):
    path = tmp_path / 'index.sqlite'
    _fill(path)
    monkeypatch.setattr(index, 'fetch', lambda *a: pytest.fail('offline retrieval made a network request'))
    params = dict(query='\u6ce2\u7f57\u7684\u6d77\u76d0\u5ea6', mode='search_papers', provider='index')
    result = index.retrieve(dict(params, end_date='2018-12-31'), tmp_path, path)
    assert result['summary']['edges'] == 1
    assert result['summary']['indexed'] == 5
    hits = {c['doi']: c for c in result['citations']}
    assert set(hits) == {'10.1234/1', '10.1234/2'}
    assert hits['10.1234/1']['cites'] == ['10.1234/2']
    assert hits['10.1234/1']['date'] == '2017-09-06'
    assert hits['10.1234/2']['evidence_level'] == 'metadata'
    early = index.retrieve(dict(params, end_date='2018-01-01'), tmp_path, path)
    assert [c['doi'] for c in early['citations']] == ['10.1234/1']
    if early['summary']['normalizer'] == 'OceanGraph':
        assert early['artifacts']['workspace_json']
        assert early['summary']['workspace_id']


def test_cli_adapter_and_access_scope(tmp_path):
    path = tmp_path / 'index.sqlite'
    _fill(path)
    with graph_server.local_api(path) as config, requests.Session() as client:
        client.trust_env = False
        url = config['OCEANGRAPH_API_BASE_URL'] + '/v1/search'
        assert client.post(url, json={}).status_code == 401
        client.headers['Authorization'] = 'Bearer ' + config['OCEANGRAPH_API_KEY']
        data = client.post(url, json=dict(query='Baltic Sea salinity', top_k=4,
                                         time_range='2017/2019', end_date='2018-01-03')).json()
        assert data['route'] == 'selected_evidence'
        assert data['evidence'][0]['paper']['doi'] == '10.1234/1'
        assert data['meta']['selected_count'] == 1
        news = client.post(url + '/news', json={'query':'ocean'}).json()
        assert news['news'][0]['source'] == 'NOAA PMEL'
        assert client.post(url, json=dict(query='ocean', time_range='bad')).status_code == 400


def test_xihe_worker_and_readback(tmp_path, monkeypatch):
    monkeypatch.setattr(xihe_personal.Path, 'home', lambda: tmp_path)
    stem = '20190101_lead3d_20190104'
    box = [9, 53, 31, 66]
    coords = dict(latitude=59.5+np.arange(-2, 3)/12, longitude=13+np.arange(-1, 4)/12,
                  time=[np.datetime64('2019-01-04', 'ns')])
    with pytest.raises(FileNotFoundError):
        xihe_worker.extract(tmp_path, box)
    for i, name in enumerate(xihe_personal.UNITS):
        a = np.full((1, 5, 5), i+1., dtype='f4')
        a[:, :2] += 1
        ar = xr.DataArray(a, coords=coords, dims=['time','latitude','longitude'])
        if name not in ('sst', 'zos'):
            ar = ar.expand_dims(depth=[.494], axis=1)
        ar.to_dataset(name=name).to_netcdf(tmp_path / f'{stem}_{name}.nc')
    (tmp_path / f'{stem}.complete').touch()
    data = xihe_worker.extract(tmp_path, box)
    data['so'][0, 1] = np.nan
    data['so'][1, 1] = -.6
    packet = io.BytesIO()
    np.savez_compressed(packet, **data)
    monkeypatch.setattr(xihe_personal, 'fetch', lambda bounds: packet.getvalue())
    args = dict(mode='xihe_personal', region='baltic', init_date='2019-01-01', lead_days=3)
    product = dispatch_action('forecast', args, tmp_path)
    assert product['summary']['target_date'] == '2019-01-04'
    assert len([k for k in product['artifacts'] if k.endswith('_png')]) == 5
    fields = {r['field']:r for r in product['summary']['fields']}
    assert fields['sst']['valid_count'] == 18 and fields['zos']['valid_count'] == 18
    screen = product['summary']['screening']
    assert screen['excluded_ssh_outside_ocean'] == screen['excluded_negative_salinity'] == 1
    monkeypatch.setattr(xihe_personal, 'fetch', lambda bounds: pytest.fail('Expected local copy'))
    assert xihe_personal.regional_packet(box)[1]
    assert fields['sst']['north'] == 2 and fields['sst']['south'] == 3
    assert fields['thetao']['north'] == 1
    with pytest.raises(ValueError, match='3-day'):
        dispatch_action('forecast', dict(args, lead_days=2), tmp_path)
    with pytest.raises(ValueError, match='artifact_invalid'):
        xihe_personal.unpack(packet.getvalue(), [0,0,10,10])
    with pytest.raises(ValueError, match='artifact_invalid'):
        xihe_personal.unpack(b'bad', box)


def test_xihe_archive_encoding_and_time(tmp_path):
    raw = np.arange(100, dtype='<f4').reshape((10,10))
    spec = dict(chunks=[10,10], dtype='<f4', compressor={'id':'blosc'})
    buf = Blosc().encode(raw)
    np.testing.assert_array_equal(xihe_archive._decode(buf, spec), raw)
    with pytest.raises(ValueError):
        xihe_archive._decode(buf[:-1], spec)
    with pytest.raises(ValueError, match='Tuesday'):
        dispatch_action('forecast', dict(mode='xihe_archive', init_date='2023-01-02',
                                         lead_days=3, region='baltic'), tmp_path)
    key = tmp_path/'20230104.zarr'
    key.mkdir()
    (key/'.zmetadata').write_text(json.dumps(dict(metadata={'.zattrs': dict(challenger='other')})))
    with pytest.raises(ValueError, match='reference time'):
        xihe_archive.load_region(dict(init_date='2023-01-03'), tmp_path)
