"""Executed by the personal Falcon venv on stdin. Only selected artifacts leave Falcon."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit


class Connection:
    def __init__(self, cfg):
        self.remote = cfg['user'] + '@' + cfg['host']
        self.options = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
                        '-o', 'ConnectTimeout=12', '-o', 'IdentitiesOnly=yes',
                        '-i', str(Path(cfg['key_path']).expanduser()), '-o', 'Port=' + str(cfg['port'])]

    def run(self, command, timeout=25):
        return subprocess.run(['ssh', *self.options, '--', self.remote, command],
                              stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)

    def exec(self, command, timeout=180):
        result = self.run(command, min(timeout, 200))
        result.check_returncode()
        return result.stdout.decode().strip()

    def transfer(self, *args):
        subprocess.run(['scp', *self.options, '--', *args], stdin=subprocess.DEVNULL,
                       capture_output=True, check=True, timeout=90)
        return True

    def upload(self, local, remote):
        return self.transfer(local, self.remote + ':' + remote)

    def download(self, remote, local):
        return self.transfer(self.remote + ':' + remote, local)


def dispatch(req):
    scripts = Path(os.getenv('CODEX_HOME', Path.home() / '.codex')) / 'skills/oceangraph-forecast/scripts'
    sys.path.insert(0, str(scripts))
    import predictor_runtime
    import visualizer_runtime
    import visualizer
    import xihe_inference_engine as xihe
    from ocean_context_retriever import _load_oceangraph_config
    graph = _load_oceangraph_config()
    status = dict(prediction='config_mismatch', retrieval_https=urlsplit(graph['base_url']).scheme == 'https',
                  retrieval_configured=bool(graph['token']))
    cfg = predictor_runtime.get_ssh_config()
    server = xihe._get_server_paths()
    root = Path(server['base_dir']) / 'XiHe-GlobalOceanForecasting/output_data'
    if (cfg != visualizer_runtime.get_ssh_config() or root != Path(visualizer.SERVER_DATA_DIR)
            or server['python_path'] != visualizer.SERVER_PYTHON):
        return status
    if not Path(cfg['key_path']).expanduser().is_file():
        return dict(status, prediction='key_missing')
    conn = Connection(cfg)
    probe = conn.run('test -x ' + shlex.quote(server['python_path']) + ' && test -r ' +
                     shlex.quote(str(root)) + ' && test -x ' + shlex.quote(str(root)) + ' && echo READY')
    if probe.returncode or probe.stdout.strip() != b'READY':
        reason = 'unreachable' if probe.returncode == 255 else 'paths_missing'
        if b'Permission denied (publickey' in probe.stderr:
            reason = 'public_key_required'
        elif b'Host key verification failed' in probe.stderr:
            reason = 'host_unverified'
        return dict(status, prediction=reason)
    if req['mode'] == 'falcon_status':
        return dict(status, prediction='ready')

    init, lead, target = req['init_date'], req['lead_days'], req['target_date']
    west, south, east, north = req['bbox']
    box = dict(lon_min=west, lon_max=east, lat_min=south, lat_max=north)
    with tempfile.TemporaryDirectory(prefix='dsh-xihe-') as work:
        folder = Path(work)
        (folder / 'execution_plan.md').write_text(
            f'# XiHe regional reuse\nInit {init}, lead {lead}, valid {target}, bounds {box}.\n'
            'Validate six cached fields. Stop on gaps. Render regional figures and statistics. '
            'Export PNG, JSON and interpretation only. No inference or literature retrieval.\n')
        check = xihe._check_output_files(conn, root, init.replace('-', ''), lead,
                                         target.replace('-', ''), reuse_policy='validated')
        validation = check.get('structural_validation', {})
        if not check['success'] or not validation.get('success') or len(check['files']) != 6:
            return dict(status, prediction='cache_missing' if check['missing_files'] else 'cache_invalid')
        # The upstream renderer expects a connector factory. This process serves one request.
        visualizer._get_connector = lambda: conn
        rendered = visualizer.visualize_ocean_data(
            init, lead, target, local_output_dir=work, region_bbox=box, region_name='Study area',
            region_slug='study', include_bboxes=[[west, east, south, north]], exclude_bboxes=[])
        if not rendered['success'] or len(rendered['figures']) != 3:
            return dict(status, prediction='render_failed')
        paths = [*rendered['figures'], rendered['ocean_field_summary_path'], rendered['figure_interpretation_path']]
        files = []
        for name, cap in zip(paths, [10 << 20] * 3 + [256 << 10] * 2):
            if not name or Path(name).resolve().parent != folder or not 0 < Path(name).stat().st_size <= cap:
                return dict(status, prediction='artifact_invalid')
            files.append(base64.b64encode(Path(name).read_bytes()).decode('ascii'))
        salinity = next(name for name in check['files'] if name.endswith('_so.nc'))
        script = SALINITY_SOURCE + '\nprint(render(' + repr(str(root / salinity)) + ', ' + repr(req) + '))'
        payload = base64.b64encode(script.encode()).decode('ascii')
        encoded = conn.exec('echo ' + payload + ' | base64 -d | ' + shlex.quote(server['python_path']) + ' -')
        if not encoded or len(encoded) > 14 << 20:
            return dict(status, prediction='render_failed')
        files.insert(3, encoded)
        return dict(status, prediction='ready', files=files, fingerprint=validation['header_fingerprint'])


def main(req):
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            reply = dispatch(req)
    except ImportError:
        reply = dict(prediction='skill_missing')
    except Exception:
        reply = dict(prediction='worker_failed')
    print(json.dumps(reply, allow_nan=False))
