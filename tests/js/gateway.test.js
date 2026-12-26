import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createGateway } from '../../scripts/oceangpt-gateway.mjs';
import { createOceanApiHandlers } from '../../src/api/routes.js';
import { createRunsStore } from '../../src/api/runs-store.js';
import { createContextStore } from '../../src/api/context-store.js';
import { executeOceanAction } from '../../src/runtime/ocean-services.js';
import { getPublicOceanGptConfig, verifyOceanGpt, saveOceanGptConfig } from '../../src/runtime/oceangpt-config.js';

async function listen(t, server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port + '/v1';
}
const key = 'test-gateway-secret-1234';
const graph = 'test-knowledge-secret-1234';
const forecast = 'test-forecast-secret-1234';
function isolated(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'ogw-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const k of ['OCEANGPT_API_KEY','OCEANGPT_API_BASE','OCEANGPT_CONFIG_PATH']) {
    const prev = process.env[k];
    delete process.env[k];
    t.after(() => { if (prev === undefined) delete process.env[k]; else process.env[k] = prev; });
  }
  process.env.OCEANGPT_CONFIG_PATH = join(cwd, 'settings.json');
  return cwd;
}

test('One verified key routes search, job controls and validated NetCDF to distinct providers', async t => {
  const cwd = isolated(t);
  const runsStore = createRunsStore('session');
  const contextStore = createContextStore(cwd);
  const handlers = createOceanApiHandlers({ cwd, runsStore, contextStore });
  const post = (path, body) => handlers[path].handler(new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) }));
  const calls = [];
  let file, malformed = false;
  const provider = await listen(t, createServer(async (req, res) => {
    const text = [];
    for await (const chunk of req) text.push(chunk);
    const body = JSON.parse(Buffer.concat(text).toString() || '{}');
    calls.push({ path: req.url, key: req.headers.authorization, method: req.method, idempotency: req.headers['idempotency-key'], body });
    const send = value => res.end(JSON.stringify(value));
    if (req.url === '/v1/capabilities') return send({ models: [{ id:'xihe', variables:['sst'], query:true, inference:true, max_days:7 }] });
    if (req.url === '/v1/search') return send({ data: { items: [{ title:'Ocean', summary:'Paper', score:0.9 }] } });
    if (req.url === '/v1/search/news') return send({ results:[{ title:'Event', snippet:'News' }] });
    if (req.url.endsWith('/result')) return res.end(malformed ? Buffer.from('invalid') : readFileSync(file));
    if (req.method === 'POST') return send({ id:req.url.endsWith('query') ? 'cached' : 'inference', status:'queued' });
    return send({ id:req.url.split('/').pop(), status:req.method === 'DELETE' ? 'cancelled' : 'succeeded' });
  }));
  const apiBase = await listen(t, createGateway({ OCEANGPT_GATEWAY_KEY:key, OCEANGRAPH_API_BASE_URL:provider,
    OCEANGRAPH_API_KEY:graph, OCEANGPT_FORECAST_BASE:provider, OCEANGPT_FORECAST_KEY:forecast }));
  await assert.rejects(post('config', { verify:true, apiBase, apiKey:'invalid-key' }), /401/);
  assert.equal(getPublicOceanGptConfig().configured, false);
  const cfg = await post('config',{ verify:true, apiBase, apiKey:key });
  assert.ok(cfg.verified && cfg.knowledgeReady && cfg.forecastBackendReady);
  assert.ok(!JSON.stringify(cfg).includes(key));
  await assert.rejects(verifyOceanGpt({ apiBase:provider }), /again/);
  const knowledge = await post('run', { action:'oceangraph', query:'Kuroshio', mode:'search_evidence', top_k:5, path:'private.nc' });
  assert.equal(knowledge.citations[0].snippet, 'Paper');
  assert.equal(knowledge.citations.length, 2);
  assert.ok(knowledge.artifact_urls.evidence_json);
  assert.ok(!readFileSync(knowledge.manifest.manifest_path, 'utf8').includes(key));
  const query = { action:'forecast', mode:'query', model:'xihe', variable:'sst', lead_days:3, bbox:[120,22,130,32] };
  const action = body => post('run', { action:'forecast', ...body });
  await assert.rejects(action({ ...query, model:'wenhai' }), /not available/);
  await assert.rejects(action({ ...query, lead_days:8 }), /limits/);
  await assert.rejects(action({ ...query, mode:'submit' }), /Confirm/);
  await assert.rejects(executeOceanAction(null, 'forecast', { ...query, mode:'submit', confirm:true },
    { cwd, runsStore, source:'agent' }), /Confirm/);
  const job = (await action(query)).summary;
  assert.equal(job.status, 'queued');
  const inference = (await action({ ...query, mode:'submit', confirm:true })).summary;
  assert.equal((await action({mode:'cancel', job_id:inference.id})).summary.status, 'cancelled');
  assert.equal((await action({mode:'jobs'})).summary.jobs.length, 2);
  const get = mode => action({ mode, job_id:job.id });
  await assert.rejects(get('result'), /successful/);
  await assert.rejects(executeOceanAction(null, 'forecast', { mode:'job', job_id:job.id },
    { cwd, runsStore:createRunsStore('other'), source:'agent' }), /Unknown job/);
  assert.equal((await get('job')).summary.status, 'succeeded');
  const sample = await post('run', { action:'sample' });
  file = sample.summary.files.spatial_field;
  malformed = true;
  await assert.rejects(get('result'), /gridded NetCDF/);
  malformed = false;
  const product = await get('result');
  assert.equal(product.summary.model, 'xihe');
  assert.ok(product.artifact_urls.dataset_nc);
  assert.deepEqual(readFileSync(product.artifacts.dataset_nc), readFileSync(file));
  const disk = createRunsStore('session');
  disk.hydrateFromDisk(cwd);
  assert.ok(disk.list().some(r => r.artifactUrls.evidence_json));
  assert.ok(disk.list().some(r => r.summary.model === 'xihe' && r.artifactUrls.dataset_nc));
  const report = await post('run', { action:'report', manifests:[knowledge.manifest.manifest_path,product.manifest.manifest_path] });
  assert.equal(report.summary.all_verified, true);
  for (const c of calls) {
    assert.equal(c.key, 'Bearer ' + (c.path.includes('/search') ? graph : forecast));
    assert.ok(!('path' in c.body));
    if (c.method === 'POST' && c.path.includes('forecasts')) assert.equal(c.idempotency.length, 36);
  }
  saveOceanGptConfig({ clear:true });
  await assert.rejects(get('job'), /Verify/);
});

test('No implicit destination, no redirects, no credential echoes, no false readiness', async t => {
  isolated(t);
  let follow = 0;
  const apiBase = await listen(t, createServer((req,res) => {
    if (req.url === '/v1/capabilities') { res.writeHead(302, { location:'/unknown' }); res.end(); }
    else { follow++; res.end(); }
  }));
  await assert.rejects(verifyOceanGpt({ apiKey:key }), /both/);
  await assert.rejects(verifyOceanGpt({ apiKey:key, apiBase:'http://example.org' }), /HTTPS/);
  await assert.rejects(verifyOceanGpt({ apiKey:key, apiBase }), /Connection/);
  assert.equal(follow, 0);
  const echo = await listen(t, createServer((_req,res) => res.end(JSON.stringify({ key, knowledge:true, models:[] }))));
  await assert.rejects(verifyOceanGpt({ apiKey:key, apiBase:echo }), /sensitive/);
  const onlyGraph = await listen(t, createServer((_req,res) => res.end(JSON.stringify({ knowledge:true, models:[] }))));
  const config = await verifyOceanGpt({ apiKey:key, apiBase:onlyGraph });
  assert.ok(config.knowledgeReady && !config.forecastBackendReady);
  process.env.OCEANGPT_API_KEY = 'env-override';
  assert.equal(getPublicOceanGptConfig().apiBase, '');
  assert.equal(getPublicOceanGptConfig().verified, false);
});

test('Direct OceanGraph only enables knowledge after a paper search, without any forecast requests', async t => {
  const cwd = isolated(t);
  const calls = [];
  let empty = true;
  const base = await listen(t, createServer(async (req,res) => {
    const bytes = [];
    for await (const b of req) bytes.push(b);
    const body = JSON.parse(Buffer.concat(bytes).toString());
    calls.push({url:req.url, body});
    assert.equal(req.headers.authorization, 'Bearer ' + graph);
    const paper = {paper:{title:'Baltic salinity',id:'p1'}, section:{summary:'Field observations'}};
    const news = {article_id:'e1', title:'Baltic event'};
    res.end(JSON.stringify({results:empty ? [] : [req.url.endsWith('/news') ? news : paper]}));
  }));
  const cfg = {provider:'oceangraph',apiBase:base.slice(0,-3),apiKey:graph};
  await assert.rejects(verifyOceanGpt(cfg), /no identifiable/);
  assert.equal(getPublicOceanGptConfig().configured,false);
  empty = false;
  const result = await verifyOceanGpt(cfg);
  assert.ok(result.knowledgeReady && !result.forecastBackendReady);
  assert.equal(result.apiBase,base);
  assert.equal(result.provider,'oceangraph');
  assert.equal(calls[0].body.top_k,1);
  assert.equal(calls[0].url,'/v1/search');
  await assert.rejects(verifyOceanGpt({provider:'gateway',apiBase:base}), /again/);
  await verifyOceanGpt({provider:'oceangraph',apiBase:base});
  const options = {cwd,runsStore:createRunsStore('a'),source:'agent'};
  const r = await executeOceanAction(null,'oceangraph',{mode:'search_evidence',query:'Baltic',path:'private.nc'},options);
  assert.equal(r.citations[0].snippet,'Field observations');
  assert.equal(r.citations[1].id,'e1');
  assert.equal(r.manifest.source.origin,'oceangraph');
  assert.ok(!JSON.stringify(r).includes(graph));
  assert.ok(calls.every(c => !c.body.path && ['/v1/search','/v1/search/news'].includes(c.url)));
  assert.ok(calls.some(c => c.url === '/v1/search/news'));
  saveOceanGptConfig({clear:true});
});
