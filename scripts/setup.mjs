import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const cwd = join(import.meta.dirname, '..');
const windows = process.platform === 'win32';
const python = join(cwd, '.venv', windows ? 'Scripts/python.exe' : 'bin/python');
const env = { ...process.env, PYTHONUTF8: '1', PYTHONPATH: join(cwd, 'python') };
const probe = 'import sys; sys.exit(0 if (3,11) <= sys.version_info[:2] < (3,14) else 1)';
const check = 'import oceandsh, numpy, scipy, xarray, netCDF4, h5netcdf, h5py, gsw, cmocean, matplotlib, pandas, numcodecs, requests, defusedxml; print("OceanGPT scientific environment verified.")';
function invoke(cmd, args, quiet = false) {
  const result = spawnSync(cmd, args, { cwd, env, windowsHide: true, stdio: quiet ? 'ignore' : 'inherit' });
  if (quiet) return result.status === 0;
  if (result.status !== 0) throw new Error(result.error?.message || cmd + ' failed (exit ' + result.status + ').');
}

function setup() {
  if (env.OCEANDSH_PYTHON) {
    if (!existsSync(env.OCEANDSH_PYTHON) || !invoke(env.OCEANDSH_PYTHON, ['-c', probe], true)) {
      throw new Error('OCEANDSH_PYTHON must point to Python 3.11, 3.12 or 3.13. Unset it to create a private environment.');
    }
    invoke(env.OCEANDSH_PYTHON, ['-c', check]);
    return;
  }
  const uv = invoke('uv', ['--version'], true);
  if (!existsSync(python)) {
    if (uv) {
      invoke('uv', ['venv', '--python', '3.12', '.venv']);
    } else {
      const candidates = windows
        ? [['python'], ['py', '-3.12'], ['py', '-3.13'], ['py', '-3.11']]
        : [['python3'], ['python3.12'], ['python3.13'], ['python3.11'], ['python']];
      const found = candidates.find(([cmd, ...args]) => invoke(cmd, [...args, '-c', probe], true));
      if (!found) throw new Error('Install Python 3.11-3.13 or uv (https://docs.astral.sh/uv/) and run setup again.');
      invoke(found[0], [...found.slice(1), '-m', 'venv', '.venv']);
    }
  }
  if (!invoke(python, ['-c', probe], true)) {
    throw new Error('The existing .venv is incompatible. Move it aside and retry with Python 3.11-3.13.');
  }
  const dev = process.argv.includes('--dev');
  const extras = process.argv.slice(2).filter(x => x !== '--dev');
  const args = ['install', '-e', dev ? '.[test]' : '.', ...extras];
  if (uv) invoke('uv', ['pip', ...args, '--python', python]);
  else invoke(python, ['-m', 'pip', ...args]);
  invoke(python, ['-c', check]);
}

try { setup(); }
catch (error) {
  console.error('OceanGPT setup failed. ' + error.message);
  process.exitCode = 1;
}
