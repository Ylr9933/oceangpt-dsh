import { executeOceanAction } from '../runtime/ocean-services.js';

// Named catalog scopes keep small models from transposing coordinates or passing filenames as queries.
export const studySpec = {
  description:'Prepare a historical regional XiHe study and pre-initialization literature together. Use for a combined forecast and literature report. Choose the basin, initialization date and lead days. Use 2019-01-01 and 3 days for self-hosted outputs. No new inference. Saves a technical brief and returns the original run IDs for ocean_research publish. Search defaults to offline index.',
  properties:{
    basin:{type:'string',description:'baltic or an ocean_catalog basin ID'},
    init_date:{type:'string',description:'Required YYYY-MM-DD, a Tuesday in 2023 or 2024 or 2019-01-01'},
    lead_days:{type:'integer',minimum:1,maximum:10},
    keywords:{type:'string',description:'Optional public English science keywords'},
    refresh:{type:'boolean',description:'Only set true if public literature search requested.'},
  },
  required:['basin','init_date','lead_days'],
};

export async function prepareStudy(subprocess, args, options, save, dispatch = executeOceanAction) {
  const {basin, init_date, lead_days} = args;
  const personal = init_date === '2019-01-01' && lead_days === 3;
  if (!personal && (!Number.isInteger(lead_days) || lead_days < 1 || lead_days > 10 ||
      !/^202[34]-\d\d-\d\d$/.test(init_date) || !Number.isFinite(Date.parse(init_date)) ||
      new Date(init_date).toISOString().slice(0,10) !== init_date || new Date(init_date).getUTCDay() !== 2)) {
    throw Error('Choose init_date on a Tuesday in 2023 or 2024 and lead_days 1-10.');
  }
  const baltic = basin === 'baltic' || basin === 'baltic_sea';
  const region = baltic ? {name:'Baltic Sea',bbox:[9,53,31,66]} :
    (await dispatch(subprocess,'catalog',{},options)).catalog.basins.find(r => r.id === basin);
  if (!region) throw Error('Choose a basin ID from ocean_catalog or baltic.');
  const forecast = {mode:personal ? 'xihe_personal' : 'xihe_archive',init_date,lead_days,bbox:region.bbox,...(baltic ? {region:'baltic'} : {})};
  const end_date = new Date(Date.parse(init_date)-86400000).toISOString().slice(0,10);
  const search = {mode:'search_papers',query:region.name + ' ' + (args.keywords || 'salinity circulation freshwater inflow'),
    provider:args.refresh === true ? 'public' : 'index',end_date,top_k:3};
  const product = await dispatch(subprocess,'forecast',forecast,options);
  const first = save(product,forecast);
  const result = {action:'study',status:'ok',forecast_run_id:first.run.runId,
    presentation:{sessionId:first.run.sessionId,artifactUrls:first.artifact_urls},
    summary:product.summary, warnings:[...product.warnings], citation_cutoff:end_date, next:'Use ocean_research mode=publish kind=deepresearch. Write 2-3 distinct short findings with limitations. Cite forecast_run_id for regional values, evidence_run_id for papers and both for comparisons. Do not assert statistical significance or causal attribution.'};
  const manifests = [first.run.manifestPath];
  let citations = [];
  try {
    const evidence = await dispatch(subprocess,'oceangraph',search,options);
    const second = save(evidence,search);
    manifests.push(second.run.manifestPath);
    citations = evidence.citations || [];
    result.evidence_run_id = second.run.runId;
    result.presentation.evidenceUrl = second.artifact_urls?.evidence_json;
    result.citations = citations.map(c=>({title:c.title,doi:c.doi,date:c.date,url:c.url,source:c.source,
      evidence_level:c.evidence_level,snippet:c.snippet?.slice(0,1000)}));
    result.warnings.push(...evidence.warnings);
    if (!citations.length) result.next='Report the missing evidence. Use only forecast_run_id for model statistics.';
  } catch (error) {
    options.signal?.throwIfAborted();
    result.warnings.push('Search unavailable. Retain the forecast and retry ocean_graph separately. No literature claim is supported.');
    result.next='Use ocean_graph with the stated cutoff or report the gap.';
  }
  // Save a separate, verifiable brief before the model writes its interpretation.
  const brief = {
    title:region.name + ' / XiHe / ' + product.summary.target_date,
    notes:'Technical brief. Model initialization ' + init_date + ', lead ' + lead_days + ' d. ' +
      (citations.length ? 'Candidate literature published by ' + end_date + '. Check each source before attribution.'
        : 'No literature matched. This document contains forecast diagnostics only.'),
    manifests, citations,
  };
  try {
    const doc = await dispatch(subprocess,'report',brief,options);
    if (!doc.summary?.all_verified) throw Error('Unverified brief.');
    const saved = save(doc,brief);
    result.technical_brief = doc.artifacts.report_html;
    result.presentation.briefUrl = saved.artifact_urls?.report_html;
  } catch (error) {
    options.signal?.throwIfAborted();
    result.warnings.push('No verified technical brief could be saved. Check original files before publishing.');
  }
  return result;
}
