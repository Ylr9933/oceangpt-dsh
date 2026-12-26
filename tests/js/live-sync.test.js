import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { apply } from '../../src/index.js';
import { createContextStore } from '../../src/api/context-store.js';
import { saveOceanGptConfig } from '../../src/runtime/oceangpt-config.js';
import { createRunsStore } from '../../src/api/runs-store.js';

function harness(cwd, testContext) {
  const tools = {}, routes = {}, prompts = {};
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') testContext.after(dispose); },
    inject(_deps, cb) { cb(ctx); },
    tools: { register(tool) { tools[tool.name] = tool; } },
    skills: { register() {} },
    systemPrompt: { section(prompt) { prompts[prompt.name] = prompt; } },
    workingDirectory: { ensure: async () => cwd },
    connection: { fetch: { register(route) { routes[route.path] = route; } } },
  };
  apply(ctx);
  const session = id => ({ header: { id } });
  return {
    execute: (name, params) => tools[name].execute(params, {
      agent: { session: session('A') }, signal: new AbortController().signal,
    }),
    prompt: id => prompts['oceandsh:live-context'].text({ session: session(id) }),
    fetch(url, init) {
      const req = new Request(new URL(url, 'http://localhost'), init);
      return routes[new URL(req.url).pathname].fetch(req);
    },
  };
}

test('DSH tool callbacks, Python, session prompts, SSE, artifacts and restored pins agree', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ocean-live-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const { fetch, execute, prompt } = harness(cwd, t);
  const api = async (endpoint, body, id = 'A') => {
    const res = await fetch('/api/oceandsh/' + endpoint + '?sessionId=' + id,
      body ? { method: 'POST', body: JSON.stringify(body) } : undefined);
    assert.equal(res.status, 200);
    return (await res.json()).data;
  };
  await api('context', { cwd, bbox: [112, 12, 118, 18], activeVariable: 'oxygen', activeTimeIndex: 6 });
  assert.match(prompt('A'), /112, 12, 118, 18/);
  assert.match(prompt('A'), /variable=oxygen, time_index=6/);
  assert.doesNotMatch(prompt('B'), /oxygen/);
  const response = await fetch('/api/oceandsh/events?sessionId=A');
  const reader = response.body.getReader();
  const events = [];
  const drain = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const [name, data] = new TextDecoder().decode(value).trim().split('\n');
      if (data) events.push([name.slice(7), JSON.parse(data.slice(6))]);
    }
  })();
  try {
    const sample = await execute('ocean_sample', {});
    const path = sample.summary.files.spatial_field;
    const args = { path, kind: 'map', variable: 'temp', time_index: 1, depth_index: 1 };
    const { run } = await execute('ocean_plot', args);
    assert.equal(run.params.depth_index, 1);
    assert.equal(run.source, 'agent');
    assert.match(prompt('A'), /variable=temp, time_index=1, depth_index=1/);
    assert.match(prompt('A'), /Ready Workbench Datasets by Module:/);
    assert.match(prompt('A'), /argo=.*argo/i);
    assert.match(prompt('A'), /forecast=.*hindcast/i);
    const savedOverlay = (await api('context')).mapOverlayUrl;
    assert.ok(savedOverlay, 'plot run should record mapOverlayUrl');
    await api('context', { activePath: sample.summary.files.argo_profile });
    assert.equal((await api('context')).mapOverlayUrl, savedOverlay, 'switching activePath must preserve mapOverlayUrl');
    const png = await fetch(run.artifactUrls.figure_png);
    assert.equal(png.status, 200);
    assert.ok((await png.arrayBuffer()).byteLength > 500);
    await api('pin', { runId: run.runId, pinned: true });
    const restored = createRunsStore('A');
    restored.hydrateFromDisk(cwd);
    assert.equal(restored.getPinned()[0].source, 'agent');
    assert.equal(restored.getPinned()[0].runId, run.runId);
    const atlas = await execute('ocean_plot', { path: '.', kind: 'monthly_sst' });
    assert.equal(atlas.run.primaryDatasetPath, path);
    const backtest = await execute('ocean_forecast', { path, mode: 'backtest', variable: 'sst', lead_days: 7 });
    assert.equal(backtest.summary.by_lead.length, 2);
    const disk = createRunsStore('A');
    disk.hydrateFromDisk(cwd);
    const loaded = disk.list().find(r => r.runId === atlas.run.runId);
    assert.ok(loaded.artifactUrls.group_1_nc && loaded.artifactUrls.monthly_csv);
    assert.ok(disk.list().find(r => r.runId === backtest.run.runId).artifactUrls.backtest_csv);
    assert.ok(prompt('A').includes(run.runId));
    assert.ok(!prompt('B').includes(run.runId));
    await execute('ocean_studio_focus', { run_id:run.runId });
    assert.equal((await api('context')).focusRunId, run.runId);
    await api('context', { followAgent:false });
    const paused = await execute('ocean_studio_focus', { run_id:backtest.run.runId });
    assert.equal(paused.summary.follow_enabled, false);
    assert.equal((await api('context')).focusRunId, run.runId);
    await api('context', { followAgent:true });
    const refs = [run.runId, backtest.run.runId];
    const read = await execute('ocean_research', { mode:'read', run_ids:refs });
    assert.deepEqual(read.records.map(r => r.run_id), refs);
    assert.equal(read.records[1].summary.by_lead.length, 2);
    assert.equal(read.records[0].pinned, true);
    assert.ok(!JSON.stringify(read).includes('data:image'));
    await assert.rejects(execute('ocean_research', { mode:'read', run_ids:['unknown'] }), /Unknown evidence/);
    const publish = { mode:'publish', title:'Test research', kind:'claim-check',
      findings:[{ assessment:'insufficient', statement:'No operational ranking <demo>', run_ids:refs }],
      limitations:'Synthetic inputs only' };
    const brief = await execute('ocean_research', publish);
    assert.equal(brief.action, 'report');
    assert.equal(brief.summary.all_verified, true);
    assert.equal((await api('context')).activeTab, 'research');
    const html = readFileSync(brief.artifacts.report_html, 'utf8');
    assert.ok(html.includes('No operational ranking &lt;demo&gt;') && html.includes('#source-' + refs[0]));
    assert.ok(readFileSync(brief.artifacts.report_md, 'utf8').includes(publish.limitations));
    const replay = createRunsStore('A');
    replay.hydrateFromDisk(cwd);
    assert.deepEqual(replay.list().find(r => r.runId === brief.run.runId).summary.research.findings, publish.findings);
    writeFileSync(backtest.artifacts.backtest_csv, 'changed after analysis');
    await assert.rejects(execute('ocean_research', publish), /Evidence files changed/);
    await api('context', { cwd }, 'B');
    assert.deepEqual((await api('runs', null, 'B')).runs, []);
    await execute('ocean_studio_focus', { tab: 'analysis', sub_lab: 'argo', active_path: sample.summary.files.argo_profile });
    assert.equal((await api('context')).activeSubLab, 'argo');
    await assert.rejects(execute('ocean_studio_focus', { bbox: [0, 5, 3, -4] }), /bounds/);
    assert.ok(events.some(([name, value]) => name === 'activity' && value.some(a => a.status === 'running' && a.action === 'plot')));
    assert.ok(events.some(([name, value]) => name === 'run' && value.run.runId === run.runId));
    assert.ok(events.some(([name, value]) => name === 'activity' && value.some(a => a.status === 'error')));
  } finally {
    await reader.cancel();
    await drain;
  }
});

test('Studio follows new plot runs, respects pause and ignores late events after switching sessions', async () => {
  const { outputFiles } = buildSync({
    entryPoints: ['client/state/studioStore.ts'], platform: 'node', bundle: true, format: 'cjs', write: false,
  });
  let stream;
  class EventSource {
    constructor() { stream = this; }
    addEventListener(name, handler) { this[name] = value => handler({ data: JSON.stringify(value) }); }
    close() { this.closed = true; }
  }
  const module = {};
  const mockDatasets = [
    { path: 'o.nc', name: 'o.nc', kind: 'grid_4d', modifiedAt: '2026-01-01T00:00:00Z', header: { kind: 'grid_4d', has_latlon: true, variables: [{ name: 'temp', dims: ['time', 'lat', 'lon'] }] } },
    { path: 'orig.nc', name: 'orig.nc', kind: 'grid_4d', modifiedAt: '2026-01-01T00:00:00Z', header: { kind: 'grid_4d', has_latlon: true, variables: [{ name: 'sst', dims: ['time', 'lat', 'lon'] }] } },
  ];
  const fetch = async () => Response.json({ ok: true, data: { updatedBy: 'init', datasets: mockDatasets } });
  new Function('module', 'EventSource', 'fetch', outputFiles[0].text)(module, EventSource, fetch);
  const studio = module.exports;
  studio.connectStudio('A');
  await new Promise(resolve => setImmediate(resolve));
  const run = { action: 'plot', source: 'agent', createdAt: '2026-01-01', runId: 'r1', cwd: '', primaryDatasetPath: 'o.nc',
    params: { time_index: 4, depth_index: 2 }, summary: { variable: 'temp', kind: 'map',
      spatial_bounds: { west: 110, south: 10, east: 120, north: 20 } },
    artifactUrls: { overlay_png: '/api/oceandsh/artifact?runId=r1&file=overlay.png' } };
  stream.run({ run, runs: [run] });
  const state = studio.getStudioState();
  assert.equal(state.activeTab, 'visual');
  assert.equal(state.scopedPaths.visual, 'o.nc');
  assert.equal(state.activeTimeIndex, 4);
  assert.equal(state.activeDepthIndex, 2);
  assert.equal(state.mapOverlayByPath['o.nc']?.url, run.artifactUrls.overlay_png);
  assert.equal(state.dataMapPath, 'o.nc');
  studio.patchStudio({ activeTab:'research' });
  stream.context({ updatedBy:'focus', focusRunId:'r1' });
  assert.equal(studio.getStudioState().activeTab, 'visual');
  studio.patchStudio({ activeTab:'research', followAgent:false });
  stream.context({ updatedBy:'focus', focusRunId:'r1' });
  assert.equal(studio.getStudioState().activeTab, 'research');
  studio.patchStudio({ activeTab:'visual', followAgent:true });
  studio.selectScopedDataset('schema', 'other.nc');
  assert.equal(studio.getStudioState().mapOverlayUrl, run.artifactUrls.overlay_png, 'switching scoped dataset must preserve map overlay');
  studio.patchStudio({ mapOverlayUrl: '', mapOverlayBounds: null, activePath: 'other.nc' });
  studio.openRun(run, false);
  assert.equal(studio.getStudioState().mapOverlayUrl, run.artifactUrls.overlay_png, 'openRun must restore cached map overlay');
  studio.patchStudio({ lastAutoSwitch: { slot: 'visual', previousPath: 'orig.nc', nextPath: 'fcst.nc', action: 'forecast' } });
  assert.equal(studio.getStudioState().lastAutoSwitch?.previousPath, 'orig.nc');
  await studio.undoLastAutoSwitch();
  assert.equal(studio.getStudioState().lastAutoSwitch, null);
  assert.equal(studio.getStudioState().scopedPaths.visual, 'orig.nc');
  studio.patchStudio({ followAgent: false, activeTab: 'research' });
  const next = { ...run, runId: 'r2' };
  stream.run({ run: next, runs: [next, run] });
  assert.equal(studio.getStudioState().activeTab, 'research');
  assert.equal(studio.getStudioState().runs.length, 2);
  assert.equal(studio.getStudioState().lastResults.plot.runId, 'r1');
  studio.patchStudio({ followAgent: true });
  const missed = { ...run, runId: 'r3', createdAt: '2026-01-02' };
  stream.runs({ runs: [missed, next, run] });
  assert.equal(studio.getStudioState().lastResults.plot.runId, 'r3');
  const prev = stream;
  studio.connectStudio('B');
  prev.run({ run, runs: [run] });
  assert.ok(prev.closed);
  assert.equal(studio.getStudioState().runs.length, 0);
  studio.connectStudio('B', '/next');
  const stale = { ...run, cwd: '/previous' };
  stream.run({ run: stale, runs: [stale], pinned: [stale] });
  stream.runs({ runs: [stale], pinned: [stale] });
  assert.equal(studio.getStudioState().runs.length, 0);
  assert.equal(studio.getStudioState().pinnedRunIds.length, 0);
  studio.disconnectStudio();
});

test('Changing workspaces clears stale data only after context validation', () => {
  const ctx = createContextStore('/a');
  ctx.update({ activePath: 'old.nc', scopedPaths: { visual: 'old.nc' }, featuredRunId: 'r' });
  assert.throws(() => ctx.update({ cwd: '/b', bbox: [0, 2, 1, 1] }), /bounds/);
  assert.equal(ctx.get().activePath, 'old.nc');
  ctx.update({ cwd: '/b', scopedPaths: { argo: 'new.nc' } });
  assert.equal(ctx.get().activePath, '');
  assert.equal(ctx.get().scopedPaths.visual, '');
  assert.equal(ctx.get().scopedPaths.argo, 'new.nc');
  assert.equal(ctx.get().featuredRunId, '');
});

test('Key previews stay masked and setting an endpoint cannot enable an absent adapter', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ocean-key-'));
  for (const key of ['OCEANGPT_CONFIG_PATH', 'OCEANGPT_API_KEY', 'OCEANGPT_FORECAST_URL']) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    delete process.env[key];
  }
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  process.env.OCEANGPT_CONFIG_PATH = join(cwd, 'test.json');
  const saved = saveOceanGptConfig({ apiKey: 'ogpt-demo-test-123456', forecastEndpoint: 'https://example.org' });
  assert.equal(saved.forecastBackendReady, false);
  assert.ok(!JSON.stringify(saved).includes('ogpt-demo-test'));
  assert.equal(saveOceanGptConfig({ apiKey: 'x' }).keyPreview, '••••');
  assert.throws(() => saveOceanGptConfig({ apiBase: 'https://user:pass@example.org' }), /credentials/);
  assert.equal(saveOceanGptConfig({ clear: true }).configured, false);
});

test('Studio targets the retained session, preserves drafts and rejects late cross-session sends', async () => {
  const { outputFiles } = buildSync({
    stdin: { contents: "export * from './client/api/client'; export * from './client/api/agent';",
      resolveDir: process.cwd() }, platform:'node', bundle:true, format:'cjs', write:false,
  });
  const module = {};
  new Function('module', outputFiles[0].text)(module);
  const api = module.exports;
  const sent = [], drafts = [];
  let releases = 0;
  const scope = { conversation: { send: async prompt => sent.push(prompt) } };
  const ctx = {
    sessions: {
      scope: id => id === 'A' ? scope : undefined,
      retain: id => ({ binding:{ id, ctx:scope }, release:() => releases++ }),
    },
    conversation: { send: () => assert.fail('Root conversation cannot send'),
      input:{ requestDraftInitialization(binding, options) { drafts.push([binding.id,options]); return 'applied'; } } },
    flushContext: async () => {},
  };
  api.setApiSession('A');
  const snapshot = { activeTab:'visual', scopedPaths:{visual:'field.nc'}, datasets:[], runs:[],
    bbox:[121,29,125,32], activeVariable:'sst', plotKind:'map', activeTimeIndex:5, activeDepthIndex:2 };
  const prompt = api.buildTask(snapshot, 'visualization', 'Refine', ['r1','r1']);
  assert.ok(prompt.includes('field.nc') && prompt.includes('"time_index":5') && prompt.includes('["r1"]'));
  const xihe = api.buildTask({...snapshot, activeTab:'forecast', scopedPaths:{forecast:'other.nc'},
    lastResults:{forecast:{manifest:{run_id:'x1'},summary:{mode:'falcon_reuse',bbox:[9,53,31,66],target_date:'2023-01-06'}}}},
    'forecast', 'Discuss', ['x1']);
  assert.ok(xihe.includes('[9,53,31,66]') && xihe.includes('2023-01-06'));
  assert.ok(!xihe.includes('other.nc') && !xihe.includes('[121,29,125,32]'));
  const compare = api.buildTask({ ...snapshot, displayedPlot:{file:'field.nc',runIds:['r1','r2'],dirty:true} }, 'visualization', 'Compare');
  assert.ok(compare.includes('["r1","r2"]') && compare.includes('"pending_control_changes":true'));
  assert.equal((await api.sendToAgent(ctx,'A',prompt)).sent, true);
  assert.deepEqual(sent,[prompt]);
  assert.equal((await api.sendToAgent(ctx,'A','draft',{autoSend:false})).sent, false);
  assert.equal(drafts[0][1].whenDraftExists, 'append');
  scope.conversation.send = async () => { throw Error('busy'); };
  assert.equal((await api.sendToAgent(ctx,'A','recover')).sent, false);
  assert.equal(drafts[1][1].prompt, 'recover');
  ctx.flushContext = () => api.setApiSession('B');
  assert.equal((await api.sendToAgent(ctx,'A','stale')).ok, false);
  assert.equal(releases, 3);
  assert.equal(drafts.length, 2);

  api.setApiSession('');
  let captured='', submitCount=0;
  const current = {phase:'plain',draft:'',attachments:0,actions:{
    captureInsertion:()=>1, insertText:(value,revision)=>{ captured = value; return revision===1; },
    submit:()=>submitCount++,
  }};
  const mounted = {composers:new Map([['',current]])};
  assert.equal((await api.sendToAgent(mounted,undefined,'ocean task')).sent,true);
  assert.equal(captured,'ocean task');
  current.draft='ongoing note';
  assert.equal((await api.sendToAgent(mounted,undefined,'replace me')).ok,false);
  current.draft='';current.attachments=1;
  assert.equal((await api.sendToAgent(mounted,undefined,'attachment test')).ok,false);
  assert.equal(submitCount,1);
  const runs = [
    {action:'forecast',status:'ok',runId:'F',summary:{mode:'xihe_personal',bbox:[9,53,31,66],target_date:'2019-01-04'}},
    {action:'oceangraph',status:'ok',runId:'E',summary:{}},
    {action:'forecast',status:'ok',runId:'unrelated',summary:{mode:'xihe_archive'}},
  ];
  const summary = {source_run_ids:['F','E']};
  const pair = api.studySources({...snapshot,runs},summary);
  assert.deepEqual(pair.ids,['F','E']);
  const request = api.buildTask({...snapshot,runs},'deepresearch','Discuss',pair.ids);
  assert.ok(request.includes('2019-01-04') && !request.includes('unrelated') && !request.includes('field.nc'));
});

test('Research results, provenance, and the agent dock render in both locales', () => {
  const { outputFiles } = buildSync({ stdin: { loader:'tsx', resolveDir:process.cwd(), contents:
    "import {renderToStaticMarkup} from 'react-dom/server';" +
    "import {AgentDock} from './client/components/AgentDock';" +
    "import {ResearchModule} from './client/studio/modules/ResearchModule';" +
    "import {getStudioState} from './client/state/studioStore';" +
    "import {setLocale} from './client/i18n';" +
    "export function render(lang,report) {setLocale(lang); const state={...getStudioState(),activeTab:'research',lastResults:{report}};" +
    "return renderToStaticMarkup(<><ResearchModule ctx={{}} state={state}/><AgentDock ctx={{}} state={state}/></>);}" },
    bundle:true, jsx:'automatic', platform:'node', packages:'external', format:'cjs', write:false });
  const module = {};
  new Function('module','require',outputFiles[0].text)(module, createRequire(import.meta.url));
  const report = { artifact_urls:{ report_html:'/example.html' }, summary:{ title:'Study A',
    research:{findings:[{statement:'Less than <2 days', assessment:'insufficient', run_ids:['r1']}],limitations:'Short window'} } };
  for (const lang of ['zh','en']) {
    const html = module.exports.render(lang,report);
    assert.ok(html.includes('Study A') && html.includes('Less than &lt;2 days') && html.includes('Short window'));
    assert.ok(html.includes('oc-agent-toggle') && html.includes('/example.html'));
    assert.ok(!html.includes('agent.kind.') && !html.includes('agent.verdict.'));
    if (lang === 'en') assert.ok(html.includes('Claim check') && html.includes('Prior work'));
  }
});

test('Falcon history restores all regional artifacts in the forecast tab without changing the map', t => {
  const root = mkdtempSync(join(tmpdir(), 'falcon-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const dir = join(root, 'artifacts', 'ocean', 'runA');
  mkdirSync(dir, {recursive:true});
  const outputs = ['macro.png','salinity.png','dynamics.png','hazard.png','fields.json','interpretation.md'].map(name => {
    const path = join(dir,name);
    writeFileSync(path, 'fixture');
    return {path};
  });
  const summary = {mode:'falcon_reuse', model:'xihe', init_date:'2023-01-03', target_date:'2023-01-06',
    lead_days:3, bbox:[9,53,31,66], fields:[{field:'so',unit:'PSU',mean:7,min:6,max:8}]};
  writeFileSync(join(dir,'manifest.json'), JSON.stringify({run_id:'runA',run_dir:dir,action:'forecast',outputs,summary}));
  const ledger = createRunsStore('A');
  ledger.hydrateFromDisk(root);
  const run = ledger.list()[0];
  assert.equal(Object.keys(run.artifactUrls).length, 6);
  assert.ok(run.artifactUrls.salinity_png.includes('salinity.png'));
  assert.ok(!run.artifactUrls.figure_png);
  const {outputFiles} = buildSync({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:
    "import {renderToStaticMarkup} from 'react-dom/server';" +
    "import {FalconForecast} from './client/components/FalconForecast';" +
    "import {openRun,getStudioState} from './client/state/studioStore';" +
    "import {setLocale} from './client/i18n';" +
    "export function render(lang,run){ setLocale(lang); openRun(run,true); const state=getStudioState();" +
    "return {tab:state.activeTab,html:renderToStaticMarkup(<FalconForecast state={state} ctx={{}}/>)}; }"},
    bundle:true,jsx:'automatic',platform:'node',packages:'external',format:'cjs',write:false});
  const module = {};
  new Function('module','require',outputFiles[0].text)(module,createRequire(import.meta.url));
  for (const lang of ['zh','en']) {
    const {tab,html} = module.exports.render(lang,run);
    assert.equal(tab,'forecast');
    for (const label of ['2023-01-06','macro.png','fields.json','interpretation.md','PSU']) assert.ok(html.includes(label));
    assert.ok(!html.includes('falcon.'));
  }
});
