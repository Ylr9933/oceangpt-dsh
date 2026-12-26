import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareStudy } from '../../src/tools/study.js';
import { checkReferences, reviewFindings } from '../../src/tools/research.js';

test('A named study respects the initialization cutoff and records independent outputs', async () => {
  const run = async (args, fail = false) => {
    const recorded = [];
    const result = await prepareStudy(null, {basin:'baltic',lead_days:3,...args}, {},
      (r,p) => { recorded.push(p); return {run:{runId:r.action,manifestPath:r.action},artifact_urls:{report_html:"/brief.html"}}; },
      async (_,action,params) => {
        if (action === 'oceangraph' && fail) throw new Error('offline');
        if (action === 'report') return {action,summary:{all_verified:true},artifacts:{report_html:'brief.html'}};
        return {action,summary:params,warnings:[],citations:[]};
      });
    return {recorded,result};
  };
  const {recorded,result} = await run({init_date:'2019-01-01'});
  assert.equal(recorded[0].mode,'xihe_personal');
  assert.equal(recorded[1].end_date,'2018-12-31');
  assert.equal(recorded[1].provider,'index');
  assert.equal(result.evidence_run_id,'oceangraph');
  assert.equal(result.forecast_run_id,'forecast');
  const archive = await run({init_date:'2023-01-03',refresh:true});
  assert.equal(archive.recorded[0].mode,'xihe_archive');
  assert.equal(archive.recorded[1].provider,'public');
  const partial = await run({init_date:'2023-01-03'},true);
  assert.equal(partial.result.evidence_run_id,undefined);
  assert.equal(partial.recorded.length,2);
  assert.deepEqual(partial.recorded[1].manifests,['forecast']);
  assert.deepEqual(recorded[2].manifests,['forecast','oceangraph']);
  assert.equal(result.technical_brief,'brief.html');
  await assert.rejects(() => run({init_date:'2023-01-02'}),/Tuesday/);
});

test('Model values and literature DOIs cannot be attributed to one another', () => {
  const sources = [{runId:'A', action:'forecast',summary:{fields:[{field:'so',north:4.79356}]}},
    {runId:'B',action:'oceangraph',citations:[{doi:'10.1029/2003jc001799'}]}];
  function verify(statement, ...run_ids) {
    checkReferences([{statement,run_ids,assessment:'supported'}], sources);
  }
  assert.throws(() => verify('Northern salinity 4.79356','B'),/forecast source/);
  assert.throws(() => verify('See 10.1029/2003JC001799.','A'),/literature/);
  verify('Northern salinity 4.79356','A');
  verify('See 10.1029/2003JC001799.','B');
});

test('Repeated claims are collapsed and forecast-only causal statements are flagged', () => {
  const item = {statement:'The gradient is driven by wind.',run_ids:['F'],assessment:'supported'};
  const numerical = {...item,statement:'The simulated difference is 1 degree.'};
  const result = reviewFindings([item,item,numerical],[{action:'forecast',runId:'F',summary:{fields:[]}}]);
  assert.equal(result.caution,true);
  assert.deepEqual(result.findings.map(f=>f.assessment),['hypothesis','supported']);
});
