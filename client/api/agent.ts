import { t, type MessageKey } from '../i18n';
import { sendToAgent } from './client';
import { getStudioState, normalizeStudioTab, type StudioState } from '../state/studioStore';

export const researchKinds = ['deepresearch','idea-grounding','idea-generate','claim-check'] as const;
export type ResearchKind = typeof researchKinds[number];

// On a study brief or interpretation, preserve links to the original data and evidence.
export function studySources(state:StudioState, summary:any) {
  const ids = new Set<string>(summary?.source_run_ids ||
    summary?.research?.findings?.flatMap((f:any) => f.run_ids) || []);
  const rows = (state.runs || []).filter(r => ids.has(r.runId) && r.status === 'ok');
  const forecasts = rows.filter(r => r.action === 'forecast' &&
    ['xihe_archive','xihe_personal','falcon_reuse'].includes(r.summary?.mode));
  if (forecasts.length !== 1 || rows.some(r => !['forecast','oceangraph'].includes(r.action))) return;
  return { forecast:forecasts[0], evidence:rows.filter(r => r.action === 'oceangraph'), ids:rows.map(r=>r.runId) };
}

// Attach only a result still visible for the active dataset. History stays opt-in.
export function visibleEvidence(state: StudioState) {
  const tab = normalizeStudioTab(state.activeTab);
  const last = state.lastResults;
  if (!last) return undefined;
  const lens = state.activeSubLab;
  const keys = tab === 'forecast' ? ['forecast','evaluate']
    : tab === 'research' ? ['oceangraph','report']
    : tab === 'analysis' ? lens === 'argo' ? ['argo'] : lens === 'extremes' ? ['events'] : ['quality','summary','inspect']
    : tab === 'data' ? ['download','float','subset'] : [];
  const shown = new Set(keys.map(k => last[k]?.manifest?.run_id).filter(Boolean));
  return state.runs.find(run => {
    if (!shown.has(run.runId) || run.status !== 'ok') return false;
    if (tab === 'forecast') return run.action === 'forecast'
      ? ['xihe_archive','xihe_personal','falcon_reuse','backtest'].includes(run.summary.mode)
      : run.inputPath === state.scopedPaths.forecast;
    if (tab === 'research') return run.action === 'report' ? !!run.summary.research || !!studySources(state,run.summary) : !!run.citations?.length;
    const path = tab === 'data' ? state.dataMapPath || state.scopedPaths.visual :
      lens === 'argo' ? state.scopedPaths.argo : lens === 'extremes' ? state.scopedPaths.extremes : state.scopedPaths.schema;
    return !!path && (run.inputPath === path || run.primaryDatasetPath === path);
  });
}

export function selection(state: StudioState) {
  const tab = normalizeStudioTab(state.activeTab);
  const scopes = state.scopedPaths;
  const lens = state.activeSubLab === 'argo' || state.activeSubLab === 'extremes' ? state.activeSubLab : 'schema';
  const path = tab === 'visual' ? scopes.visual : tab === 'analysis' ? scopes[lens]
    : tab === 'forecast' ? scopes.forecast : tab === 'data' ? state.dataMapPath || scopes.visual || state.activePath : state.activePath;
  const variables = state.datasets.find(d => d.path === path)?.header?.variables;
  const variable = path && (!variables || variables.some(v => v.name === state.activeVariable)) ? state.activeVariable : undefined;
  const figure = tab === 'visual' ? state.runs.find(r => r.runId === state.featuredRunId && r.action === 'plot' &&
    (r.primaryDatasetPath === path || r.inputPath === path)) : undefined;
  return {
    tab, region:state.bbox, file:path || undefined,
    variable: tab === 'forecast' ? undefined : variable,
    analysis:tab === 'analysis' ? lens : undefined,
    acquisition:tab === 'data' ? state.dataSelection : undefined,
    forecast:tab === 'forecast' ? state.forecastSelection : undefined,
    plot:tab === 'visual' ? { kind:state.plotKind, time_index:state.activeTimeIndex, depth_index:state.activeDepthIndex,
      displayed_runs:state.displayedPlot?.file === path ? state.displayedPlot.runIds : figure ? [figure.runId] : [],
      pending_control_changes:state.displayedPlot?.file === path && state.displayedPlot?.dirty } : undefined,
  };
}

export function buildTask(state: StudioState, skill: string, question: string, ids: string[] = []) {
  const refs = [...new Set(ids.filter(Boolean))];
  const attached = refs.map(id => state.runs?.find(r => r.runId === id)).filter(Boolean);
  const forecast = attached.find(r => r?.action === 'forecast') || state.lastResults?.forecast;
  const cached = ['forecast', ...researchKinds].includes(skill) &&
    ['falcon_reuse','xihe_archive','xihe_personal'].includes(forecast?.summary?.mode) &&
    refs.includes(forecast.runId || forecast.manifest?.run_id);
  const own = attached.length === 1 && attached[0];
  const data = cached ? { tab:'forecast', region:forecast.summary.bbox, forecast:{
        mode:forecast.summary.mode,init_date:forecast.summary.init_date,target_date:forecast.summary.target_date,
        lead_days:forecast.summary.lead_days, source:forecast.summary.source, region:forecast.summary.region,
      } }
    : own && own.action !== 'plot' ? {tab:normalizeStudioTab(state.activeTab), action:own.action, file:own.primaryDatasetPath || own.inputPath,
      variable:own.summary?.variable, region:own.summary?.bbox, parameters:own.params} : selection(state);
  const evidence = attached.map(r => ({id:r!.runId,action:r!.action,variable:r!.summary?.variable,
    file:r!.primaryDatasetPath || r!.inputPath, source:r!.summary?.source, region:r!.summary?.bbox}));
  return [
    question.trim(),
    t('agent.skillHint', { skill: 'ocean-' + skill }),
    t('agent.scope') + ' ' + JSON.stringify(data),
    evidence.length && (!cached || refs.length > 1) ? t('agent.sources') + ' ' + JSON.stringify(evidence) : '',
    refs.length ? t('agent.read') + ' ' + JSON.stringify(refs) : '',
    researchKinds.some(k => k === skill) ? t('agent.deliver', { kind:skill }) : '',
  ].filter(Boolean).join('\n');
}

export async function handoff(ctx:any, state:StudioState, skill:string, question:string, ids:string[], send=true) {
  const now = getStudioState();
  if (now.sessionId !== state.sessionId || state.cwd !== now.cwd) {
    return { ok:false, sent:false, error:t('toast.needSessionChat') };
  }
  const message = buildTask(state, skill, question, ids);
  return sendToAgent(ctx, state.sessionId, message, { autoSend:send });
}

export function suggestions(state: StudioState) {
  const tab = normalizeStudioTab(state.activeTab);
  const list: Record<string,string[]> = {
    data:['acquire','inventory'], visual:['interpret','improve'], analysis:['diagnose','validate'],
    forecast:['verify','forecast'], research:['investigate','check'],
  };
  return list[tab].map(key => ({ label:t(('agent.' + key) as MessageKey), text:t(('agent.' + key + 'Task') as MessageKey) }));
}
