import { useEffect, useRef, useState } from 'react';
import { oceanApi } from '../api/client';
import { t, type MessageKey } from '../i18n';
import { executeStudioAction, patchStudio, type StudioState } from '../state/studioStore';

type Model = { id: string; variables: string[]; max_days: number; query: boolean; inference: boolean };
type Job = { id: string; model: string; variable: string; lead_days: number; bbox: number[];
  status: 'queued' | 'running' | 'failed' | 'cancelled' | 'succeeded'; progress?: number; operation: string };
const pending = (job: Job) => ['queued', 'running'].includes(job.status);
const label = (id: string) => id === 'xihe' ? 'XiHe' : 'WenHai';

export function RemoteForecast({ state }: { state: StudioState }) {
  const models: Model[] = state.statusInfo.oceangpt.models;
  const [selected, select] = useState('');
  const [field, setField] = useState('');
  const [lead, setLead] = useState(String(Math.min(7, models[0].max_days)));
  const [confirm, setConfirm] = useState('');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = useRef({ signature: '', id: '' });
  const model = models.find(m => m.id === selected) || models[0];
  const variable = model.variables.includes(field) ? field : model.variables[0];
  const days = Number(lead);
  const valid = Number.isInteger(days) && days >= 1 && days <= model.max_days;
  const params = { model: model.id, variable, lead_days: days, bbox: state.bbox };
  const signature = JSON.stringify(params);
  const last = state.lastResults.forecast;
  const agentJob = state.activity.find(a => a.action === 'forecast' && a.source === 'agent' && a.status === 'ok')?.id;

  async function call(mode: string, args: object, signal?: AbortSignal) {
    const res = await oceanApi('run', { sessionId: state.sessionId, signal,
      body: { action: 'forecast', cwd: state.cwd, mode, ...args } });
    return res.summary;
  }
  useEffect(() => {
    const controller = new AbortController();
    void call('jobs', {}, controller.signal).then(s => {
      if (!controller.signal.aborted) setJobs(old => [...s.jobs, ...old.filter(j => !s.jobs.some((x: Job) => x.id === j.id))]);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [state.sessionId, state.cwd, agentJob]);

  useEffect(() => {
    if (busy || error || !jobs.some(pending)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const updates: Job[] = await Promise.all(jobs.filter(pending).map(j => call('job', { job_id: j.id }, controller.signal)));
        if (!controller.signal.aborted) setJobs(jobs.map(j => updates.find(x => x.id === j.id) || j));
      } catch (e: any) { if (!controller.signal.aborted) setError(e.message); }
    }, 5000);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [jobs, busy, error]);

  async function run(mode: 'query' | 'submit' | 'job' | 'cancel', job?: Job) {
    if (busy) return;
    if (mode === 'submit' && confirm !== signature) { setConfirm(signature); return; }
    setConfirm('');
    setBusy(true);
    setError('');
    try {
      if (mode === 'submit' && retry.current.signature !== signature) {
        retry.current = { signature, id: crypto.randomUUID() };
      }
      const updated = await call(mode, job ? { job_id: job.id } : { ...params,
        ...(mode === 'submit' ? { confirm: true, request_id: retry.current.id } : {}) });
      if (mode === 'submit') retry.current = { signature: '', id: '' };
      setJobs(old => [updated, ...old.filter(j => j.id !== updated.id)]);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  return <div className="oc-remote">
    <div className="oc-chip-group">{models.map(m =>
      <button key={m.id} type="button" className={'oc-chip' + (model.id === m.id ? ' is-on' : '')}
        onClick={() => { select(m.id); setLead(String(Math.min(7, m.max_days))); setConfirm(''); }}>{label(m.id)}</button>)}</div>
    <div className="oc-chip-group">{model.variables.map(v =>
      <button key={v} type="button" className={'oc-chip' + (variable === v ? ' is-on' : '')}
        onClick={() => { setField(v); setConfirm(''); }}>{v}</button>)}</div>
    <div className="ocean-row">
      <label>{t('gateway.days', { max: model.max_days })} <input className="ocean-input" style={{width:72}}
        type="number" min={1} max={model.max_days} value={lead} onChange={e => { setLead(e.target.value); setConfirm(''); }} /></label>
      <span className="ocean-mono">ROI [{state.bbox.join(', ')}]</span>
    </div>
    {confirm === signature && <div role="alert" className="ocean-warning-box">{t('gateway.cost')}</div>}
    <div className="ocean-row">
      {model.query && <button className="ocean-btn ocean-btn-primary" disabled={busy || !valid} onClick={() => void run('query')}>{t('gateway.query')}</button>}
      {model.inference && <button className="ocean-btn" disabled={busy || !valid}
        onClick={() => void run('submit')}>{t(confirm === signature ? 'gateway.confirm' : 'gateway.submit')}</button>}
      {confirm === signature && <button className="ocean-btn" onClick={() => setConfirm('')}>{t('live.close')}</button>}
      {busy && <span role="status">{t('gateway.wait')}</span>}
    </div>
    {error && <div role="alert" className="ocean-error-box">{error}</div>}
    <div className="oc-remote-jobs" aria-live="polite">{jobs.map(j =>
      <div key={j.id} className="oc-var-card">
        <strong>{label(j.model)} · {j.variable} · +{j.lead_days}d · {t(('gateway.' + j.status) as MessageKey)}</strong>
        <div className="ocean-muted">{t(j.operation === 'submit' ? 'gateway.submit' : 'gateway.query')} · {j.id} · [{j.bbox.join(', ')}]</div>
        {pending(j) && <div className="ocean-row">
          {j.progress != null && <progress max={100} value={j.progress} />}
          <button className="ocean-btn ocean-btn-sm" disabled={busy} onClick={() => void run('job', j)}>{t('gateway.refresh')}</button>
          <button className="ocean-btn ocean-btn-sm" disabled={busy} onClick={() => void run('cancel', j)}>{t('gateway.cancel')}</button>
        </div>}
        {j.status === 'succeeded' && (last?.summary?.job_id === j.id && last?.artifact_urls?.dataset_nc
          ? <div className="ocean-row"><a className="ocean-btn" download href={last.artifact_urls.dataset_nc}>NetCDF</a>
            <button className="ocean-btn" onClick={() => patchStudio({ activeTab:'visual', featuredRunId:'', plotKind:'map',
              activeVariable:j.variable, scopedPaths:{ ...state.scopedPaths, visual:last.artifacts.dataset_nc } })}>{t('v5.data.toVisual')}</button></div>
          : <button className="ocean-btn" disabled={!!state.busyAction}
            onClick={() => void executeStudioAction('forecast', { mode:'result', job_id:j.id })}>{t('gateway.import')}</button>)}
      </div>)}</div>
  </div>;
}
