import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { executePythonAction } from './python-bridge.js';
import { gatewayAccess, getPublicOceanGptConfig } from './oceangpt-config.js';

const searchModes = ['search_papers', 'search_events', 'search_evidence'];
const jobModes = ['query', 'submit', 'jobs', 'job', 'cancel', 'result'];
const ledgers = new WeakMap();
const maxDownload = 512 * 1024 * 1024;

export function searchParams(args) {
  const query = String(args.query || '').trim();
  const top_k = args.top_k ?? 6;
  if (!query || query.length > 4096 || !Number.isInteger(top_k) || top_k < 1 || top_k > 50) {
    throw new Error('Provide a search query and top_k between 1 and 50.');
  }
  const params = { query, top_k, mode: args.mode };
  for (const field of ['start_date', 'end_date']) {
    if (args[field]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(args[field]) || !Number.isFinite(Date.parse(args[field]))) throw new Error('Expected YYYY-MM-DD.');
      params[field] = args[field];
    }
  }
  if (params.start_date > params.end_date) throw new Error('Reversed dates.');
  return params;
}

export function forecastParams(args, models) {
  const { model, variable, bbox, lead_days = 7 } = args;
  const capability = models.find(m => m.id === model);
  if (!capability?.[args.mode === 'submit' ? 'inference' : 'query'] || !capability.variables.includes(variable)) {
    throw new Error('The selected model, variable or operation is not available.');
  }
  if (!Number.isInteger(lead_days) || lead_days < 1 || lead_days > capability.max_days) throw new Error('Lead exceeds model limits.');
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite) || bbox[0] >= bbox[2] ||
      bbox[1] >= bbox[3] || bbox[0] < -180 || bbox[2] > 360 || bbox[2] - bbox[0] > 360 ||
      bbox[1] < -90 || bbox[3] > 90) throw new Error('Invalid forecast bounds.');
  return { model, variable, bbox, lead_days };
}

function parseJob(raw, expected) {
  if (!raw || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw.id) ||
      (expected && raw.id !== expected) ||
      !['queued','running','succeeded','cancelled','failed'].includes(raw.status)) {
    throw new Error('Unexpected forecast job response.');
  }
  return { id: raw.id, status: raw.status, progress: Number.isFinite(raw.progress) ? Math.max(0, Math.min(100, raw.progress)) : null };
}

async function artifact(cwd, action, params, name, produce) {
  const id = 'run-' + new Date().toISOString().slice(0,19).replace(/[-:]/g, '') + '-' + randomUUID().slice(0,8);
  const root = resolve(cwd, 'artifacts', 'ocean');
  const staging = join(root, '.partial-' + id);
  const run = join(root, id);
  const path = join(run, name);
  await mkdir(root, { recursive: true });
  await mkdir(staging);
  try {
    const { summary, citations, bytes, sha256 } = await produce(join(staging, name));
    const manifest = { schema_version: '2.0', run_id: id, run_dir: run, created_utc: new Date().toISOString(),
      action, params, summary, warnings: [], inputs: [], outputs: [{ name, path, bytes, sha256 }],
      source: { origin: summary.source === 'oceangraph' ? 'oceangraph' : 'gateway' }, software: { node: process.version }, manifest_path: join(run, 'manifest.json') };
    await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2));
    await rename(staging, run);
    return { action, status: 'ok', manifest, summary, warnings: [], citations,
      artifacts: { [action === 'forecast' ? 'dataset_nc' : 'evidence_json']: path } };
  } catch (err) {
    await rm(staging, { recursive: true, force: true });
    throw err;
  }
}

async function knowledge(access, args, { cwd, signal }) {
  if (!access.config.knowledgeReady) throw new Error('Knowledge retrieval is not enabled for this key.');
  const params = searchParams(args);
  const data = await access.call('/knowledge/search', { body: params, signal });
  if (!Array.isArray(data?.evidence)) throw new Error('Expected an evidence list.');
  const citations = data.evidence.slice(0, params.top_k).map(item => {
    const fields = ['id','title','url','doi','snippet','source','date','year'];
    const row = Object.fromEntries(fields.filter(k => ['string','number'].includes(typeof item?.[k]))
      .map(k => [k, String(item[k]).slice(0, k === 'snippet' ? 4000 : 600)]));
    if (!row.title && !row.id && !row.doi) throw new Error('Evidence is missing a title or identifier.');
    if (row.url && !/^https?:\/\//i.test(row.url)) delete row.url;
    return row;
  });
  return artifact(cwd, 'oceangraph', params, 'evidence.json', async file => {
    const bytes = Buffer.from(JSON.stringify(citations, null, 2));
    await writeFile(file, bytes);
    return { citations, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
      summary: { ...params, count: citations.length, source: access.config.provider } };
  });
}

async function importResult(access, job, subprocess, { cwd, signal }) {
  const params = { mode: 'result', model: job.model, job_id: job.id, variable: job.variable, bbox: job.bbox, lead_days: job.lead_days };
  return artifact(cwd, 'forecast', params, job.model + '_forecast.nc', async file => {
    const response = await access.call('/forecasts/jobs/' + job.id + '/result', { binary: true, signal });
    if (Number(response.headers.get('content-length')) > maxDownload) {
      await response.body.cancel();
      throw new Error('Forecast exceeds 512 MiB. Choose a smaller area.');
    }
    let bytes = 0;
    const hash = createHash('sha256');
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) {
        bytes += chunk.length;
        if (bytes > maxDownload) throw new Error('Forecast exceeds 512 MiB. Choose a smaller area.');
        hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(file, { flags: 'wx' }), { signal });
    const sha256 = hash.digest('hex');
    const checksum = response.headers.get('x-checksum-sha256');
    if (checksum && sha256 !== checksum.toLowerCase()) throw new Error('Forecast checksum mismatch.');
    const result = await executePythonAction(subprocess, 'scan_headers', { paths: [file] }, { cwd, signal });
    const header = result.headers?.[file];
    if (!header?.has_latlon || !header.time_coverage?.steps || !header.variables.some(v => v.name === job.variable && v.dims.length >= 3)) {
      throw new Error('Expected gridded NetCDF with time and the requested forecast variable.');
    }
    return { bytes, sha256, summary: { ...params, source: 'gateway', operation: job.operation, time_coverage: header.time_coverage } };
  });
}

async function forecast(access, subprocess, args, options) {
  const { runsStore, cwd, signal, source } = options;
  let ledger = ledgers.get(runsStore);
  if (!ledger || ledger.cwd !== cwd || ledger.id !== access.id) {
    ledger = { cwd, id: access.id, jobs: new Map() };
    ledgers.set(runsStore, ledger);
  }
  const jobs = ledger.jobs;
  const reply = summary => ({ action: 'forecast', status: 'ok', summary, warnings: [] });
  if (args.mode === 'jobs') return reply({ jobs: [...jobs.values()].reverse() });
  if (['query','submit'].includes(args.mode)) {
    const inference = args.mode === 'submit';
    if (inference && (source !== 'studio' || args.confirm !== true)) throw new Error('Confirm new inference in Studio.');
    const params = forecastParams(args, access.config.models);
    const idempotency = args.request_id || randomUUID();
    if (!/^[a-f0-9-]{36}$/i.test(idempotency)) throw new Error('Invalid request identifier.');
    const data = await access.call(inference ? '/forecasts/jobs' : '/forecasts/query', { body: params, signal, idempotency });
    const parsed = parseJob(data);
    const job = { ...params, ...parsed, operation: args.mode };
    jobs.set(job.id, job);
    return reply(job);
  }
  const previous = jobs.get(args.job_id);
  if (!previous) throw new Error('Unknown job for this session and workspace.');
  if (args.mode === 'result') {
    if (previous.status !== 'succeeded') throw new Error('Wait for a successful job before downloading.');
    return importResult(access, previous, subprocess, options);
  }
  const cancel = args.mode === 'cancel';
  if (cancel && source !== 'studio') throw new Error('Cancel the job in Studio.');
  const data = await access.call('/forecasts/jobs/' + previous.id, { signal, method: cancel ? 'DELETE' : 'GET' });
  const updated = { ...previous, ...parseJob(data, previous.id) };
  const latest = jobs.get(previous.id);
  if (!['queued', 'running'].includes(latest.status)) return reply(latest);
  jobs.set(updated.id, updated);
  return reply(updated);
}

// Shared dispatch for chat tools and the sidebar. Explicit local evidence never leaves the machine.
export async function executeOceanAction(subprocess, action, args, options) {
  if (action === 'oceangraph' && args.mode === 'status' && args.provider !== 'cli') {
    const config = getPublicOceanGptConfig();
    if (config.knowledgeReady || args.provider === 'gateway') {
      return { action, status: 'ok', warnings: [], summary: { mode:'status', source:config.provider,
        verified: config.verified, knowledge_access: config.knowledgeReady, models: config.models } };
    }
  }
  if (action === 'oceangraph' && searchModes.includes(args.mode) && !args.evidence_path &&
      (args.provider === 'gateway' || (!args.provider && getPublicOceanGptConfig().knowledgeReady))) {
    return knowledge(gatewayAccess(), args, options);
  }
  if (action === 'forecast' && jobModes.includes(args.mode)) return forecast(gatewayAccess(), subprocess, args, options);
  return executePythonAction(subprocess, action, args, options);
}
