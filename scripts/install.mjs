import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const dsh = process.env.DSH_BIN || 'dsh';
const profile = process.env.OCEANGPT_DSH_PROFILE || 'web';
const profilePath = join(resolve(process.env.DSH_HOME || join(homedir(), '.dsh')), 'profiles', profile, 'package.json');

function run(exe, args, label, capture = false) {
  const opts = { cwd: root, windowsHide: true, stdio: capture ? 'pipe' : 'inherit', encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 };
  let result;
  if (/\.[cm]?js$/i.test(exe)) {
    result = spawnSync(process.execPath, [exe, ...args], opts);
  } else if (process.platform === 'win32' && !/\.exe$/i.test(exe)) {
    // Windows npm shims run in cmd. Expand quoted arguments only once, including paths with spaces.
    const env = { ...process.env };
    const parts = [exe, ...args].map((part, i) => {
      if (/["\r\n]/.test(part)) throw new Error('Invalid path or argument.');
      env['OCEAN_ARG_' + i] = part;
      return '"%OCEAN_ARG_' + i + '%"';
    });
    result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/v:off', '/s', '/c', '"' + parts.join(' ') + '"'],
      { ...opts, env, windowsVerbatimArguments: true });
  } else result = spawnSync(exe, args, opts);
  if (result.status !== 0) throw new Error(label + ' failed (' + (result.error?.code || 'exit ' + result.status) + ').');
  return result.stdout;
}

function install() {
  const [major, minor, patch] = process.versions.node.split('.').map(Number);
  const supported = major === 24 ? minor > 22 || (minor === 22 && patch >= 3)
    : major > 26 || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1)));
  if (!supported) throw new Error('Use Node.js 24.22.3+ within 24.x or Node.js 26.13.1+.');
  if (!/^[\w-]+$/.test(profile)) throw new Error('Invalid DSH profile name.');
  console.log('OceanGPT for DSH ' + version + ' | ' + profile);
  console.log('[1/4] Checking DeepSeek Harness');
  try { run(dsh, ['--version'], 'DSH', true); }
  catch { throw new Error('DSH CLI unavailable. Install DeepSeek Harness or set DSH_BIN to the full path of its CLI.'); }
  const existing = existsSync(profilePath) ? JSON.parse(readFileSync(profilePath, 'utf8')) : {};
  console.log('[2/4] Preparing Ocean Studio');
  if (existsSync(join(root, 'client/entry.tsx'))) {
    const npm = process.env.npm_execpath || 'npm';
    if (!existsSync(join(root, 'node_modules/esbuild/package.json'))) {
      run(npm, ['ci', '--no-audit', '--no-fund'], 'Installing frontend dependencies');
    }
    run(process.execPath, ['scripts/build.mjs'], 'Building Ocean Studio');
  }
  if (!existsSync(join(root, 'client/dist/panel.js'))) throw new Error('Missing Ocean Studio. Extract the full release ZIP or use the source checkout.');
  console.log('[3/4] Preparing the private Python environment');
  run(process.execPath, ['scripts/setup.mjs'], 'Scientific Python setup');
  console.log('[4/4] Registering the plugin and verifying DSH');
  const plugin = (...args) => run(dsh, ['plugin', '--profile', profile, ...args], 'DSH plugin ' + args[0]);
  plugin('add', root);
  if (existing.dependencies?.oceandsh && existing.dsh?.profile?.bundles?.includes('oceandsh')) {
    console.log('Replacing the previous oceandsh registration in this profile.');
    plugin('remove', 'oceandsh');
  }
  // The dump may contain private provider settings. Never print or save it.
  const config = run(dsh, ['--profile', profile, '--dump-config'], 'Verifying DSH profile', true);
  const active = JSON.parse(readFileSync(profilePath, 'utf8')).dsh?.profile?.bundles || [];
  if (!active.includes(name) || active.includes('oceandsh') || !/^- id: oceangpt-dsh\s*$/m.test(config)) {
    throw new Error('DSH could not activate OceanGPT. Check the DSH version and the enabled plugins for ' + profile + '.');
  }
  console.log('Ready. Restart DSH and open a standard conversation. Keep this plugin folder in place.');
  console.log('Try: Create a synthetic ocean dataset and map surface temperature. Label it as synthetic.');
  console.log('View results in OceanGPT Studio. No OceanGPT service key is needed for this example.');
}

try { install(); }
catch (error) {
  console.error('Installation stopped. ' + error.message);
  console.error('Help: https://github.com/Ylr9933/oceangpt-dsh#troubleshooting');
  process.exitCode = 1;
}
