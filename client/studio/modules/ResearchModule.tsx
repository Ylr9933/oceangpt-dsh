import { FormEvent, useState } from 'react';
import { ExternalLink, Code2, FlaskConical, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { handoff, researchKinds, studySources, type ResearchKind } from '../../api/agent';
import { sendToAgent } from '../../api/client';
import { LogbookIcon, SeagullIcon } from '../../components/Icons';
import { LineageStrip } from '../../components/LineageStrip';
import { t, useLocale } from '../../i18n';
import { executeStudioAction, getStudioState, openKeyModal, openRun, patchStudio, showToast, StudioState } from '../../state/studioStore';
import { getDatasetDisplayName } from '../../utils/datasetCatalog';

export function ResearchModule({ state, ctx }: { state: StudioState; ctx: any }) {
  const locale = useLocale();
  const [question, setQuestion] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [reportTitle, setReportTitle] = useState('');
  const scriptRun = state.activeResearchSub === 'code' || state.activeResearchSub === 'reproduce'
    ? Object.values(state.lastResults).filter(r => state.activeResearchSub === 'code'
      ? ['code', 'run_code'].includes(r.action) : r.action === 'reproduce')
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] : null;
  const reportRes = state.lastResults.report;
  const study = studySources(state, reportRes?.summary);
  const product = study?.forecast.summary;
  const measures:Record<string,string> = {sst:t('falcon.sst_png'),thetao:t('falcon.potential'),so:t('falcon.salinity_png'),speed:t('agent.speed')};
  const metrics = (product?.fields || []).filter((row:any) => row.field in measures && 'north' in row);
  const gateway = state.statusInfo?.oceangpt?.knowledgeReady;
  const direct = state.statusInfo?.oceangpt?.provider === 'oceangraph';
  const managed = gateway || (state.statusInfo?.health?.oceangraph_installed && state.statusInfo?.health?.api_key_configured);
  const [provider,setProvider] = useState<'public'|'index'|'managed'>(managed ? 'managed' : 'public');
  const source = provider === 'managed' ? (gateway ? 'gateway' : 'cli') : provider;
  const online = provider !== 'managed' || managed;
  const [requestedCutoff,setCutoff] = useState<string | null>(null);
  const studyEnd = study?.evidence[0]?.summary?.end_date;
  const cutoff = requestedCutoff ?? (studyEnd || '');
  const queryParams = {provider:source,...(cutoff ? {end_date:cutoff} : {})};
  const scientificRuns = state.runs.filter(r => r.action !== 'report' && r.action !== 'sample' && r.status === 'ok');
  const pinnedRuns = scientificRuns.filter(r => state.pinnedRunIds.includes(r.runId));
  const [selection, setSelection] = useState<string[] | null>(null);
  const targets = selection === null ? (study ? scientificRuns.filter(r=>study.ids.includes(r.runId)) :
    pinnedRuns.length ? pinnedRuns : scientificRuns.slice(0, 8))
    : scientificRuns.filter(run => selection.includes(run.runId));
  const targetIds = targets.map(r => r.runId);
  const codeRunsCount = scientificRuns.filter(r => r.action === 'code' || r.action === 'run_code' || r.action === 'reproduce').length;
  const figRunsCount = scientificRuns.filter(r => r.artifactUrls?.figure_png || r.artifactUrls?.ts_figure_png || r.artifactUrls?.macro_png).length;

  async function compileOneClickReport() {
    if (targets.length === 0) {
      showToast(t('reports.toastNeedRun', undefined, locale));
      return;
    }
    const r = await executeStudioAction('report', {
      manifests: targets.map(x => x.manifestPath),
      title: reportTitle.trim() || t('reports.briefPlaceholder', undefined, locale),
      citations: targets.flatMap(x => x.citations || []),
    });
    if (r) showToast(t(r.summary?.all_verified === false ? 'live.integrityFailed' : 'reports.toastCompiled', undefined, locale));
  }


  const [ogScope, setOgScope] = useState<'search_papers' | 'search_events' | 'search_evidence'>('search_evidence');
  const ogRes = state.lastResults.oceangraph;

  const slotBadges = [
    { key: 'visual', label: t('v5.data.slotGrid', undefined, locale), ds: state.datasets.find(d => d.path === state.scopedPaths.visual) },
    { key: 'argo', label: t('v5.data.slotArgo', undefined, locale), ds: state.datasets.find(d => d.path === state.scopedPaths.argo) },
    { key: 'extremes', label: t('v5.data.slotSeries', undefined, locale), ds: state.datasets.find(d => d.path === state.scopedPaths.extremes) },
    { key: 'forecast', label: t('v5.data.slotForecast', undefined, locale), ds: state.datasets.find(d => d.path === state.scopedPaths.forecast) },
  ].filter(item => Boolean(item.ds));

  const primaryContextDs = state.datasets.find(d => d.path === state.activePath) || slotBadges[0]?.ds || state.datasets.find(d => d.path === state.scopedPaths.schema) || null;
  const activeName = primaryContextDs?.path || t('live.unknown');

  const researchKind:ResearchKind = state.researchKind || 'deepresearch';
  const [launching, setLaunching] = useState(false);
  const [submitted, setSubmitted] = useState('');
  const completed = reportRes?.summary?.research;
  async function launchDeepResearch(kind:ResearchKind = researchKind, reuse = false) {
    const q = question.trim();
    if (!q || launching) return;
    setLaunching(true);
    setSubmitted('');
    try {
      const canSearch = Boolean(online || localPath.trim());
      const evidence = reuse ? ogRes : canSearch ? await executeStudioAction('oceangraph', {
        mode:ogScope, ...queryParams, query:q, top_k:6, evidence_path:localPath.trim() || undefined,
      }) : null;
      if (canSearch && !evidence) return;
      const ids = pinnedRuns.filter(r => r.action !== 'report').slice(0,10).map(r => r.runId);
      if (evidence?.manifest?.run_id) ids.unshift(evidence.manifest.run_id);
      const details = [q, t(('agent.method.' + kind) as any), !evidence?.citations?.length ? t('agent.gap') : ''];
      if (provider === 'index' || localPath.trim()) details.push(t('agent.localOnly'));
      const result = await handoff(ctx, state, kind, details.filter(Boolean).join('\n'), ids);
      if (getStudioState().sessionId !== state.sessionId || getStudioState().cwd !== state.cwd) return;
      const feedback = result.sent ? t('toast.askedAgent') : result.ok ? t('toast.stagedPrompt') : result.error || t('toast.noSession');
      setSubmitted(feedback);
      showToast(feedback);
    } finally { setLaunching(false); }
  }

  function handleSearchLit(ev: FormEvent) {
    ev.preventDefault();
    const q = question.trim();
    if (!q || (!online && !localPath.trim())) return;
    void executeStudioAction('oceangraph', { mode: ogScope, ...queryParams, query: q, top_k: 6, evidence_path: localPath.trim() || undefined });
  }

  async function invokeSkill(promptKey: 'v5.skill.qcPrompt' | 'v5.skill.codePrompt' | 'v5.skill.reproPrompt') {
    const prompt = t(promptKey, { file: activeName, variable: state.activeVariable || 'sst' }, locale);
    const res = await sendToAgent(ctx, state.sessionId, prompt, { autoSend: true });
    showToast(res.sent ? t('toast.askedAgent', undefined, locale) : res.ok ? t('toast.stagedPrompt', undefined, locale) : (res.error || t('toast.noSession', undefined, locale)));
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {study && <section className="oc-card">
        <div className="oc-card-h"><strong>{reportRes.summary.title}</strong>
          <a className="ocean-btn ocean-btn-sm" href={reportRes.artifact_urls?.report_html} target="_blank" rel="noreferrer">{t(completed ? 'reports.openHtml' : 'agent.brief')}</a>
        </div>
        <div className="oc-card-b">
          <div className="ocean-muted">{study.forecast.summary.source} &middot; {study.forecast.summary.init_date} {'\u2192'} {study.forecast.summary.target_date} &middot; [{study.forecast.summary.bbox?.join(', ')}]</div>
          {metrics.length > 0 && <>
            <div className="ocean-muted">{t('agent.modelTime',{date:product?.target_date,lat:product?.split_latitude})}</div>
            <div style={{overflowX:'auto'}}><table className="ocean-table" style={{fontVariantNumeric:'tabular-nums'}}>
              <thead><tr><th>{t('falcon.field')}</th><th>{t('falcon.north')}</th><th>{t('falcon.south')}</th><th>{t('agent.delta')}</th></tr></thead>
              <tbody>{metrics.map((row:any) => <tr key={row.field}>
                <td>{measures[row.field]} ({row.unit === 'degrees_C' ? '\u00b0C' : row.unit})</td>
                <td>{row.north ?? '-'}</td><td>{row.south ?? '-'}</td>
                <td>{row.south != null && row.north != null ? (row.south-row.north).toFixed(5) : '-'}</td>
              </tr>)}</tbody>
            </table></div>
          </>}
          <div className="ocean-row" style={{flexWrap:'wrap'}}>
            <button className="ocean-btn ocean-btn-sm" onClick={()=>openRun(study.forecast)}>{t('agent.showCharts')}</button>
            <button className="ocean-btn ocean-btn-sm" onClick={()=>patchStudio({agentRunId:reportRes.manifest?.run_id},{syncToHost:false})}>{t('agent.discussStudy')}</button>
            <span className="ocean-muted">{t('agent.studyPapers',{count:study.evidence.reduce((n,r)=>n+(r.citations?.length || 0),0)})}</span>
          </div>
        </div>
      </section>}
      {completed && <div className="oc-card">
        {!study && <div className="oc-card-h"><strong>{t('agent.report')} · {reportRes.summary.title}</strong>
          <a className="ocean-btn ocean-btn-sm" href={reportRes.artifact_urls.report_html} target="_blank" rel="noreferrer">{t('reports.openHtml')}</a>
        </div>}
        <div className="oc-card-b">
          {completed.findings.map((finding:any, i:number) => <div key={i} className="oc-finding">
            <strong>{t(('agent.verdict.' + finding.assessment) as any)}</strong> {finding.statement}
            <div className="ocean-row">{finding.run_ids.map((id:string) => {
              const run = state.runs.find(r => r.runId === id);
              return run ? <button type="button" className="ocean-btn ocean-btn-sm" key={id} title={id}
                onClick={() => openRun(run)}>{run.humanTitle || run.action}</button> : <small key={id}>{id}</small>;
            })}</div>
          </div>)}
          <div className="ocean-warning-box">{completed.limitations}</div>
        </div>
      </div>}
      {scriptRun && <div className="oc-card">
        <div className="oc-card-h">{scriptRun.humanTitle || scriptRun.action} · {t(scriptRun.status === 'error' ? 'live.error' : 'live.ok')}</div>
        <div className="oc-card-b">
          {scriptRun.warnings?.map((warning: string) => <div key={warning} className="ocean-warning-box">{warning}</div>)}
          <pre style={{overflow: 'auto', maxHeight: 165}}>{JSON.stringify(scriptRun.summary, null, 2)}</pre>
          <div className="ocean-row">
            {Object.entries(scriptRun.artifact_urls || {}).map(([name, url]) =>
              <a key={name} className="ocean-btn ocean-btn-sm" href={String(url)} download>{name}</a>)}
          </div>
        </div>
      </div>}
      <div className="oc-card">
        <div className="oc-card-h">
          <span className="ocean-card-title"><SeagullIcon size={14} /> <span className="oc-heading-mark">{t('v5.res.title', undefined, locale)}</span></span>
          <span className="ocean-pill ocean-pill-accent">{t('v5.res.subtitle', undefined, locale)}</span>
        </div>
        <div className="oc-card-b">
          <div className="oc-chip-group">
            {researchKinds.map(kind => <button key={kind} type="button" className={'oc-chip' + (researchKind === kind ? ' is-on' : '')}
              aria-pressed={researchKind === kind} onClick={() => {patchStudio({researchKind:kind}); setSubmitted('');}}>
              {t(('agent.kind.' + kind) as any)}</button>)}
          </div>
          <div className="ocean-muted">{t(('agent.method.' + researchKind) as any)}</div>
          {!study && <div className="oc-res-ctx-strip">
            <span className="ocean-muted" style={{ fontWeight: 700 }}>{t('v5.res.contextReady', undefined, locale)}:</span>
            <span className="oc-param" style={{ height: 20, fontSize: 10 }}><i>roi</i>[{state.bbox.join(',')}]</span>
            {slotBadges.length > 0 ? (
              slotBadges.map(s => (
                <span key={s.key} className="oc-role-tag" title={s.ds?.name}>
                  {s.label}: <span className="ocean-mono">{getDatasetDisplayName(s.ds)}</span>
                </span>
              ))
            ) : (
              <span className="ocean-muted" style={{ fontSize: 11 }}>{t('v5.res.contextEmpty', undefined, locale)}</span>
            )}
          </div>}

          <div className="oc-chip-group">{(['public','index','managed'] as const).map(id =>
            <button key={id} type="button" className={'oc-chip' + (provider === id ? ' is-on' : '')}
              aria-pressed={provider === id} onClick={() => setProvider(id)}>{t(('graph.'+id) as any)}</button>)}</div>
          <div className="ocean-muted">{localPath.trim() ? t('agent.localOnly') : t(('graph.'+provider+'Hint') as any)}</div>
          <label>{t('graph.cutoff')} <input className="ocean-input" type="date" value={cutoff} disabled={!!localPath.trim()}
            onChange={e => setCutoff(e.target.value)} /></label>
          {!online && <div className="ocean-warning-box">{t('live.connect')} <button type="button"
            className="ocean-btn ocean-btn-sm" onClick={() => openKeyModal()}>{t('graph.settings')}</button></div>}
          <input className="ocean-input" value={localPath} onChange={e => setLocalPath(e.target.value)} aria-label={t('live.evidence')} placeholder={t('live.evidence')} />
          <form onSubmit={handleSearchLit} className="oc-search-pill">
            <Search size={14} style={{ color: 'var(--oc-ink-3)', flexShrink: 0 }} />
            <input value={question} onChange={e => {setQuestion(e.target.value); setSubmitted('');}} placeholder={t('v5.res.placeholder', undefined, locale)} />
            <button type="submit" className="ocean-btn ocean-btn-sm" disabled={!!state.busyAction || !question.trim() || (!online && !localPath.trim())}>
              {t('v5.res.ctaLitSearch', undefined, locale)}
            </button>
          </form>

          <div>
            <div className="oc-chip-label">{t('v5.res.presetsLabel', undefined, locale)}</div>
            <div className="oc-chip-group">
              <button type="button" className="oc-chip tone-sun" onClick={() => setQuestion(t('v5.res.q1Prompt', undefined, locale))}>
                {t('v5.res.q1', undefined, locale)}
              </button>
              <button type="button" className="oc-chip tone-mint" onClick={() => setQuestion(t('v5.res.q2Prompt', undefined, locale))}>
                {t('v5.res.q2', undefined, locale)}
              </button>
              <button type="button" className="oc-chip" onClick={() => setQuestion(t('v5.res.q3Prompt', undefined, locale))}>
                {t('v5.res.q3', undefined, locale)}
              </button>
            </div>
          </div>

          <div className="ocean-row">
            <button type="button" className="ocean-btn ocean-btn-primary" disabled={launching || Boolean(state.busyAction) || !question.trim()} onClick={() => void launchDeepResearch()}>
              <Sparkles size={12} /> {t(launching ? 'agent.sending' : 'agent.launch')}
            </button>
            {pinnedRuns.length > 0 && <span className="ocean-muted">{t('agent.pins', {n:Math.min(10,pinnedRuns.length)})}</span>}
          </div>
          {submitted && <div className="ocean-muted" role="status">{submitted}</div>}
        </div>
      </div>

      {/* Card 2: OceanGraph Citations */}
      <div className="oc-card">
        <div className="oc-card-h">
          <span className="ocean-card-title"><SeagullIcon size={14} /> <span className="oc-heading-mark">{t('v5.res.litTitle', undefined, locale)}</span></span>
          <span className={`ocean-pill ${online ? 'ocean-pill-ok' : state.statusInfo?.health?.oceangraph_installed ? 'ocean-pill-warn' : 'ocean-pill-accent'}`}>
            {provider !== 'managed' ? t(('graph.'+provider) as any) : gateway ? t(direct ? 'graph.direct' : 'gateway.knowledge') : online ? t('lab.ogConnected', undefined, locale) : state.statusInfo?.health?.oceangraph_installed ? t('lab.ogKeyMissing', undefined, locale) : t('lab.ogLocal', undefined, locale)}
          </span>
        </div>
        <div className="oc-card-b">
          <div className="ocean-row" style={{ justifyContent: 'space-between' }}>
            <div className="oc-chip-group">
              {(
                [
                  ['search_papers', t('lab.scopePapers', undefined, locale)],
                  ['search_events', t('lab.scopeEvents', undefined, locale)],
                  ['search_evidence', t('lab.scopeEvidence', undefined, locale)],
                ] as const
              ).map(([sid, slbl]) => (
                <button key={sid} type="button" className={`oc-chip ${ogScope === sid ? 'is-on' : ''}`} onClick={() => setOgScope(sid)}>
                  {slbl}
                </button>
              ))}
            </div>
            <button type="button" className="ocean-btn ocean-btn-sm ocean-btn-blue" disabled={launching || !ogRes?.citations?.length || ogRes.summary?.mode !== ogScope || !question.trim() || ogRes.summary?.query !== question.trim()} onClick={() => void launchDeepResearch('idea-generate', true)}>
              {t('v5.res.ctaHypothesis', undefined, locale)}
            </button>
          </div>
          {ogRes?.summary?.source === 'local_index' && <div className="ocean-muted">
            {ogRes.summary.keywords} · {ogRes.summary.end_date} · {t('graph.coverage',{count:ogRes.summary.indexed,edges:ogRes.summary.edges})}
            {ogRes.warnings?.filter((w:string) => w.includes('unavailable')).map((w:string) => <div key={w}>{w}</div>)}
          </div>}
          {ogRes?.artifact_urls?.workspace_json && <div className="ocean-row">
            <a className="ocean-btn ocean-btn-sm" href={ogRes.artifact_urls.workspace_json} download>OceanGraph Workspace</a>
            <a className="ocean-btn ocean-btn-sm" href={ogRes.artifact_urls.evidence_json} download>evidence.json</a>
          </div>}
          {ogRes?.summary?.count === 0 && <div className="ocean-muted">{t('live.noCitations')}</div>}
          {Array.isArray(ogRes?.citations) && ogRes.citations.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {ogRes.citations.map((cit: any, idx: number) => (
                <div key={idx} className="oc-var-card">
                  <div style={{ fontWeight: 700, fontSize: 12 }}>{cit.title || cit.id || `#${idx + 1}`}</div>
                  <div className="ocean-muted">{[cit.source,cit.date || cit.year,cit.journal,cit.evidence_level].filter(Boolean).join(' · ')}</div>
                  {/^https?:/i.test(cit.url) && <a target="_blank" rel="noreferrer" href={cit.url}>{cit.doi || cit.url}</a>}
                  {(cit.snippet || cit.summary) && <details><summary>{String(cit.snippet || cit.summary).slice(0,110)}…</summary>
                    <div className="ocean-muted">{cit.snippet || cit.summary}</div></details>}
                  {cit.cites?.length > 0 && <div className="ocean-muted">{t('graph.cites')} {cit.cites.join(', ')}</div>}
                  <button className="ocean-btn ocean-btn-sm" onClick={() => void handoff(ctx,state,'claim-check',
                    t('graph.challenge') + ' ' + (cit.doi || cit.id || cit.title) + ' ' + ogRes.summary.query,
                    [ogRes.manifest?.run_id]).then(r => showToast(r.sent ? t('toast.askedAgent') : r.ok ? t('toast.stagedPrompt') : r.error || t('toast.noSession')))}>
                    {t('graph.review')}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>


      {/* Data Lineage & Provenance */}
      <LineageStrip datasets={state.datasets} runs={state.runs} pinnedRunIds={state.pinnedRunIds} defaultExpanded />

      <div className="oc-card">
        <div className="oc-card-h">
          <span className="ocean-card-title"><LogbookIcon size={14} /> <span className="oc-heading-mark">{t('v5.fcst.reportTitle', undefined, locale)}</span></span>
          <span className="ocean-pill ocean-pill-sun">{t('reports.autoPinned', { n: targets.length }, locale)}</span>
        </div>
        <div className="oc-card-b">
          <div className="ocean-pill ocean-pill-accent" style={{ alignSelf: 'flex-start' }}>
            <Code2 size={12} /> {t('reports.evidenceSummary', { data: scientificRuns.length, figs: figRunsCount, code: codeRunsCount }, locale)}
          </div>
          <div className="ocean-field">
            <details>
              <summary>{t('live.targets')}</summary>
              <div className="ocean-row" style={{marginBlock: 6}}>
                <button type="button" className="ocean-btn ocean-btn-sm" onClick={() => setSelection(null)}>{t('live.resetTargets')}</button>
                <button type="button" className="ocean-btn ocean-btn-sm" onClick={() => setSelection([])}>{t('live.clearTargets')}</button>
              </div>
              <div style={{maxHeight: 220, overflowY: 'auto'}}>
                {scientificRuns.map(run => <label key={run.runId} style={{display: 'flex', gap: 6, alignItems: 'center', paddingBlock: 4}}>
                  <input type="checkbox" checked={targetIds.includes(run.runId)} onChange={e =>
                    setSelection(e.target.checked ? [...targetIds, run.runId] : targetIds.filter(id => id !== run.runId))} />
                  <span style={{minWidth: 0, overflowWrap: 'anywhere'}}>{run.humanTitle}
                    <small className="ocean-muted" style={{display: 'block'}}>{run.runId}</small>
                  </span>
                </label>)}
              </div>
            </details>
            <label>{t('reports.briefTitle', undefined, locale)}</label>
            <input className="ocean-input" value={reportTitle} onChange={e => setReportTitle(e.target.value)} placeholder={t('reports.briefPlaceholder', undefined, locale)} />
          </div>
          <div className="ocean-row">
            <button type="button" className="ocean-btn ocean-btn-primary" disabled={!!state.busyAction || !targets.length} onClick={() => void compileOneClickReport()}>
              {t('v5.fcst.ctaReport', undefined, locale)}
            </button>
          </div>
          {reportRes?.artifact_urls?.report_html && (
            <div className="ocean-row" style={{ gap: 6 }}>
              <div className="ocean-muted" style={{width: '100%', overflowWrap: 'anywhere'}}>
                {t('live.last')} · {reportRes.summary?.title} · {reportRes.summary?.manifest_count}
              </div>
              {reportRes.summary?.all_verified === false && <div className="ocean-warning-box">{t('live.integrityFailed')}</div>}
              {reportRes.summary?.code_evidence_count > 0 && (
                <span className="ocean-pill ocean-pill-lilac"><Code2 size={11} /> {t('reports.codeEvidenceReady', { n: reportRes.summary.code_evidence_count }, locale)}</span>
              )}
              <a className="ocean-btn ocean-btn-sm ocean-btn-blue" href={reportRes.artifact_urls.report_html} target="_blank" rel="noreferrer">
                <ExternalLink size={12} /> {t('reports.openHtml', undefined, locale)}
              </a>
              {reportRes.artifact_urls.report_md && (
                <a className="ocean-btn ocean-btn-sm" href={reportRes.artifact_urls.report_md} download="ocean-research-brief.md">
                  {t('reports.exportMd', undefined, locale)}
                </a>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Card 3: Specialist Skills Offloaded From Primary UI */}
      <div className="oc-card">
        <div className="oc-card-h">
          <span className="ocean-card-title"><Sparkles size={14} /> <span className="oc-heading-mark">{t('v5.res.skillsTitle', undefined, locale)}</span></span>
        </div>
        <div className="oc-card-b">
          <div className="ocean-muted" style={{ fontSize: 11.5 }}>{t('v5.res.skillsDesc', undefined, locale)}</div>
          <div className="oc-skill-shelf">
            <button type="button" className="oc-chip tone-mint" onClick={() => void invokeSkill('v5.skill.qcPrompt')}>
              <ShieldCheck size={12} /> {t('v5.skill.qc', undefined, locale)}
            </button>
            <button type="button" className="oc-chip tone-sun" onClick={() => void invokeSkill('v5.skill.codePrompt')}>
              <Code2 size={12} /> {t('v5.skill.code', undefined, locale)}
            </button>
            <button type="button" className="oc-chip" onClick={() => void invokeSkill('v5.skill.reproPrompt')}>
              <FlaskConical size={12} /> {t('v5.skill.repro', undefined, locale)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
