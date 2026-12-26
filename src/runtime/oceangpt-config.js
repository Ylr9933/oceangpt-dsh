import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { normalizeBase, request } from './service-http.js';
import { search } from './graph-search.js';

let verification;
let generation = 0;
const configPath = () => process.env.OCEANGPT_CONFIG_PATH || join(homedir(), '.oceangpt', 'config.json');
const env = name => String(process.env[name] || '').trim();

function stored() {
  if (!existsSync(configPath())) return {};
  try { return JSON.parse(readFileSync(configPath(), 'utf8')) || {}; }
  catch { throw new Error('Cannot read OceanGPT settings. Check the local config file.'); }
}

function credentials(file = stored()) {
  const fromEnv = env('OCEANGPT_API_KEY');
  const key = fromEnv || String(file.apiKey || '').trim();
  const override = env('OCEANGPT_API_BASE');
  const base = fromEnv ? override : file.provider === 'oceangraph' && override ? '' : override || String(file.apiBase || '').trim();
  const provider = !fromEnv && !env('OCEANGPT_API_BASE') && file.provider === 'oceangraph' ? 'oceangraph' : 'gateway';
  const id = createHash('sha256').update(JSON.stringify([base, key, provider])).digest('hex');
  return { key, base, id, provider, source: fromEnv ? 'env' : key ? 'file' : 'none' };
}

export function getPublicOceanGptConfig() {
  const { key, base, source, id, provider } = credentials();
  const verified = verification?.id === id && verification.expires > Date.now();
  const models = verified ? verification.models : [];
  return {
    mode: key ? 'oceangpt' : 'byok', configured: !!key, source, verified, provider,
    keyPreview: !key ? '' : key.length <= 12 ? '••••' : key.slice(0, 5) + '••••' + key.slice(-4),
    apiBase: base && safeBase(base), baseLocked: !!env('OCEANGPT_API_BASE') || source === 'env',
    knowledgeReady: verified && verification.knowledge, models, forecastBackendReady: !!models.length,
    verifiedUntil: verified ? verification.expires : null,
  };
}

function safeBase(base) {
  try { return normalizeBase(base); } catch { return ''; }
}

function prepare(input) {
  if (input.clear) return {};
  const file = stored();
  const apiKey = String(input.apiKey ?? file.apiKey ?? '').trim();
  const raw = String(input.apiBase ?? file.apiBase ?? '').trim();
  const provider = input.provider ?? file.provider ?? 'gateway';
  if (!['gateway', 'oceangraph'].includes(provider)) throw new Error('Unknown service type.');
  if (provider === 'oceangraph' && env('OCEANGPT_API_BASE')) throw new Error('The gateway URL is locked by the environment.');
  let apiBase = raw ? normalizeBase(raw) : '';
  if (provider === 'oceangraph' && apiBase && !apiBase.endsWith('/v1')) apiBase += '/v1';
  if (file.apiKey && (apiBase !== (file.apiBase || '') || provider !== (file.provider || 'gateway')) && !String(input.apiKey || '').trim() && !env('OCEANGPT_API_KEY')) {
    throw new Error('Enter the key again to authorize a different gateway.');
  }
  return { apiKey, apiBase, provider };
}

function persist(file) {
  const path = configPath();
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, JSON.stringify(file, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(tmp, path);
}

export function saveOceanGptConfig(input = {}) {
  persist(prepare(input));
  generation++;
  verification = undefined;
  return getPublicOceanGptConfig();
}

export async function verifyOceanGpt(input, signal) {
  const fromEnv = !!env('OCEANGPT_API_KEY');
  const file = fromEnv ? {} : prepare(input);
  const auth = credentials(file);
  const currentId = credentials().id;
  if (!auth.key || !auth.base) throw new Error('Set both the gateway API base and key before verification.');
  auth.base = normalizeBase(auth.base);
  const seq = ++generation;
  let caps;
  try {
    if (auth.provider === 'oceangraph') {
      const { evidence } = await search(auth, { mode:'search_papers', query:'Baltic Sea salinity', top_k:1 }, signal);
      if (!evidence.some(item => item.title || item.id || item.doi)) {
        throw new Error('OceanGraph returned no identifiable papers for the test search.');
      }
      caps = { knowledge:true, models:[] };
    } else {
      caps = await request(auth, '/capabilities', { signal });
    }
  } catch (err) {
    if (seq === generation && auth.id === verification?.id) verification = undefined;
    throw err;
  }
  if (typeof caps?.knowledge !== 'boolean' || !Array.isArray(caps.models)) {
    throw new Error('Expected gateway capabilities with knowledge and models.');
  }
  const models = caps.models.map(m => {
    if (!['xihe', 'wenhai'].includes(m?.id) || !(m.query === true || m.inference === true) ||
        !Array.isArray(m.variables) || !m.variables.length || m.variables.length > 32 ||
        !m.variables.every(v => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(v)) ||
        !Number.isInteger(m.max_days) || m.max_days < 1 || m.max_days > 365) {
      throw new Error('Invalid forecast model capabilities.');
    }
    return { id: m.id, variables: [...new Set(m.variables)], max_days: m.max_days, query: m.query === true, inference: m.inference === true };
  });
  if (new Set(models.map(m => m.id)).size !== models.length) throw new Error('Duplicate model capabilities.');
  if (seq !== generation || currentId !== credentials().id) throw new Error('Settings changed. Verify again.');
  if (!fromEnv) persist(file);
  verification = { id: auth.id, knowledge: caps.knowledge, models, expires: Date.now() + 3600_000 };
  return getPublicOceanGptConfig();
}

export function gatewayAccess() {
  const config = getPublicOceanGptConfig();
  if (!config.verified) throw new Error('Verify your OceanGPT gateway in settings first.');
  const auth = { ...credentials(), base: config.apiBase };
  return { id: auth.id, config, async call(path, options) {
    try {
      if (auth.provider === 'oceangraph' && path !== '/knowledge/search') {
        throw new Error('OceanGraph direct access supports retrieval only.');
      }
      const result = auth.provider === 'oceangraph'
        ? await search(auth, options.body, options.signal) : await request(auth, path, options);
      if (auth.id !== credentials().id) throw new Error('Gateway changed during the request.');
      return result;
    } catch (err) {
      if (err.status === 401 && verification?.id === auth.id) verification = undefined;
      throw err;
    }
  } };
}
