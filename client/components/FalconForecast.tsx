import { useEffect, useState } from 'react';
import { handoff } from '../api/agent';
import { oceanApi } from '../api/client';
import { t, type MessageKey } from '../i18n';
import { executeStudioAction, showToast, togglePinRun, type StudioState } from '../state/studioStore';
import { FigureStage } from './FigureStage';

type Status = { prediction:string; forecast_ready:boolean; retrieval_https?:boolean; retrieval_configured?:boolean };
const gallery = ['sst_png', 'macro_png', 'salinity_png', 'dynamics_png', 'height_png', 'hazard_png'];
const msg = (key:string) => t(('falcon.' + key) as MessageKey);

export function FalconForecast({state, ctx}: {state:StudioState; ctx:any}) {
  const [status, setStatus] = useState<Status>();
  const [checking, setChecking] = useState(false);
  const [date, setInit] = useState('2023-01-03');
  const [mode, setMode] = useState('xihe_archive');
  const [duration, setDays] = useState('3');
  const archive = mode === 'xihe_archive';
  const personal = mode === 'xihe_personal';
  const team = mode === 'falcon_reuse';
  const init = personal ? '2019-01-01' : date;
  const days = personal ? '3' : duration;
  const [area, setArea] = useState<'map'|'baltic'|'original'>('baltic');
  const baltic = area === 'baltic';
  const [chart, setChart] = useState({runId:'',id:''});
  const [asking, setAsking] = useState(false);
  const latest = state.lastResults.forecast;
  const result = ['falcon_reuse','xihe_archive','xihe_personal'].includes(latest?.summary?.mode) ? latest : undefined;
  const runId = result?.manifest?.run_id;
  const original = result?.summary?.bbox;
  const differentArea = !!original && result.summary.region !== 'baltic' && original.join(',') !== state.bbox.join(',');
  const bbox = baltic ? [9, 53, 31, 66] : area === 'original' && original ? original : state.bbox;
  useEffect(() => {
    const prior = result?.summary;
    if (!runId || !prior) return;
    setMode(prior.mode);
    // Keep the archive date independent of the fixed self-hosted initial state.
    if (prior.mode !== 'xihe_personal') {
      setInit(prior.init_date);
      setDays(String(prior.lead_days));
    }
    setArea(prior.region === 'baltic' ? 'baltic' : differentArea ? 'original' : 'map');
  }, [runId]);
  const lead = Number(days);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(init) && Number.isFinite(Date.parse(init)) && Number.isInteger(lead) && lead >= 1 && lead <= 10;
  const target = valid ? new Date(Date.parse(init) + lead * 86400000).toISOString().slice(0, 10) : '';
  const supported = !archive || (init >= '2023-01-03' && init <= '2024-12-31' && new Date(init).getUTCDay() === 2);
  const urls = result?.artifact_urls || {};
  const weighted = result?.summary?.mode !== 'falcon_reuse';
  const params = {mode, init_date:init, lead_days:lead, bbox,
    ...(!team && baltic ? {region:'baltic'} : {})};
  const active = runId === chart.runId && urls[chart.id] ? chart.id : gallery.find(id => urls[id]) || gallery[0];
  const caption = (id:string) => msg(weighted && id === 'macro_png' ? 'potential' : weighted && id === 'dynamics_png' ? 'current' : id);
  const failure = state.error?.match(/Falcon: ([a-z_]+)/)?.[1];

  async function ask(task:'ask'|'analyze'|'compare') {
    if (asking) return;
    setAsking(true);
    try {
      const selected = task === 'analyze';
      const scope = selected ? bbox : result.summary.bbox;
      const snapshot = {...state, bbox:scope, scopedPaths:{...state.scopedPaths,forecast:''}, forecastSelection:undefined};
      const study = selected && !team && baltic;
      const prompt = study ? msg('plan') + ' ocean_study(' + JSON.stringify({basin:'baltic',init_date:init,lead_days:lead}) + ')' :
        msg(task) + (selected ? ' ocean_forecast(' + JSON.stringify(params) + ')' : '');
      const r = await handoff(ctx,snapshot,task === 'compare' || study ? 'deepresearch' : 'forecast',
        prompt,selected ? [] : [runId]);
      showToast(r.sent ? t('toast.askedAgent') : r.ok ? t('toast.stagedPrompt') : r.error || t('toast.noSession'));
    } finally { setAsking(false); }
  }

  async function check() {
    setChecking(true);
    setStatus(undefined);
    try {
      const res = await oceanApi('run', {sessionId:state.sessionId, body:{action:'forecast', cwd:state.cwd, mode:'falcon_status'}});
      setStatus(res.summary);
    } catch {
      setStatus({prediction:'falcon_unavailable', forecast_ready:false});
    } finally { setChecking(false); }
  }

  return <section className="oc-card">
    <div className="oc-card-h">
      <strong>XiHe</strong>
      <div className="oc-chip-group">
        <button className={'oc-chip' + (archive ? ' is-on' : '')} aria-pressed={archive} onClick={() => setMode('xihe_archive')}>OceanBench</button>
        <button className={'oc-chip' + (personal ? ' is-on' : '')} aria-pressed={personal} onClick={() => setMode('xihe_personal')}>{msg('personal')}</button>
        <button className={'oc-chip' + (team ? ' is-on' : '')} aria-pressed={team} onClick={() => setMode('falcon_reuse')}>{msg('team')}</button>
      </div>
    </div>
    <div className="oc-remote oc-card-b">
      <div className="ocean-muted">{msg(archive ? 'archive' : personal ? 'selfInfo' : 'intro')}</div>
      {team && <button className="ocean-btn ocean-btn-sm" disabled={checking || !!state.busyAction}
        onClick={() => void check()}>{msg(checking ? 'checking' : 'check')}</button>}
      {team && status && <div role="status" className={status.forecast_ready ? 'oc-var-card' : 'ocean-warning-box'}>
        <div>{msg(status.prediction)}</div>
        {status.retrieval_https != null && <div>Falcon · OceanGraph · {msg(status.retrieval_https ? 'https' : 'http')}
          {' · '}{msg(status.retrieval_configured ? 'configured' : 'empty')}</div>}
      </div>}
      {(!team || status?.forecast_ready) && <>
        <div className="oc-chip-group">
          {differentArea && <button className={'oc-chip' + (area === 'original' ? ' is-on' : '')}
            onClick={() => setArea('original')}>{msg('original')}</button>}
          <button className={'oc-chip' + (area === 'map' || (area === 'original' && !differentArea) ? ' is-on' : '')} onClick={() => setArea('map')}>{msg('roi')}</button>
          <button className={'oc-chip' + (baltic ? ' is-on' : '')}
            onClick={() => {setArea('baltic');}}>{msg('baltic')}</button>
        </div>
        <div className="ocean-row" style={{flexWrap:'wrap'}}>
          <label>{msg('init')} <input disabled={personal} type="date" min={archive ? '2023-01-03' : undefined} max={archive ? '2024-12-31' : undefined}
            step={archive ? 7 : 1} className="ocean-input" value={init} onChange={e => setInit(e.target.value)} /></label>
          <label>{personal ? msg('lead') : t('gateway.days', {max:10})} <input disabled={personal} type="number" min={1} max={10} className="ocean-input"
            style={{width:68}} value={days} onChange={e => setDays(e.target.value)} /></label>
        </div>
        <div className="ocean-mono">[{bbox.join(', ')}] {target && ' → ' + target}</div>
        {!supported && <div role="alert" className="ocean-warning-box">{msg('tuesday')}</div>}
        {!team && baltic && <small className="ocean-muted">{msg('mask')}</small>}
        <div className="ocean-row" style={{flexWrap:'wrap'}}>
          <button className="ocean-btn ocean-btn-primary" disabled={asking || !!state.busyAction || !valid || !supported}
            onClick={() => void ask('analyze')}>{msg('agent')}</button>
          <button className="ocean-btn" disabled={asking || !!state.busyAction || !valid || !supported}
            onClick={() => void executeStudioAction('forecast', params)}>{msg(archive ? 'load' : personal ? 'extract' : 'reuse')}</button>
        </div>
      </>}
      {failure && <div role="alert" className="ocean-warning-box">{msg(failure)}</div>}
      {result && <>
        {(mode !== result.summary.mode || init !== result.summary.init_date || lead !== result.summary.lead_days ||
          bbox.join(',') !== result.summary.bbox.join(',')) && <small className="ocean-muted">{msg('previous')}</small>}
        <strong>XiHe · {result.summary.source || 'Falcon'} · {result.summary.init_date} → {result.summary.target_date} · [{result.summary.bbox.join(', ')}]</strong>
        <div className="oc-chip-group">{gallery.filter(id => urls[id]).map(id => <button key={id} className={'oc-chip' + (active === id ? ' is-on' : '')}
          aria-pressed={active === id} onClick={() => setChart({runId,id})}>{caption(id)}</button>)}</div>
        <FigureStage imageUrl={urls[active]} caption={caption(active)} runId={runId}
          pinned={state.pinnedRunIds.includes(runId)} onPin={() => void togglePinRun(runId)} onDiscuss={() => void ask('ask')} />
        <div className="ocean-muted">{msg(weighted ? 'weighted' : 'stats')} {weighted && Math.abs(result.summary.split_latitude) + '°' + (result.summary.split_latitude < 0 ? 'S' : 'N')}</div>
        {result.summary.screening?.excluded_ssh_outside_ocean > 0 && <small className="ocean-muted">
          {t('falcon.waterMask',{count:result.summary.screening.excluded_ssh_outside_ocean})}
        </small>}
        {result.warnings?.filter((w:string)=>/^(Excluded |Review )/.test(w)).map((w:string)=>
          <div role="status" key={w} className="ocean-warning-box">{w}</div>)}
        <div style={{overflowX:'auto'}}><table className="ocean-table">
          <thead><tr>{['field','min','mean','max',...(weighted ? ['north','south'] : [])].map(k => <th key={k}>{msg(k)}</th>)}</tr></thead>
          <tbody>{result.summary.fields.map((row:any) => <tr key={row.field}>
            <td>{row.field} ({row.unit})</td><td>{row.min}</td><td>{row.mean}</td><td>{row.max}</td>
            {weighted && <><td>{row.north ?? '-'}</td><td>{row.south ?? '-'}</td></>}
          </tr>)}</tbody>
        </table></div>
        <div className="ocean-row" style={{flexWrap:'wrap'}}><a className="ocean-btn" download href={urls.fields_json}>{msg('json')}</a>
          {urls.dataset_nc && <a className="ocean-btn" download href={urls.dataset_nc}>NetCDF</a>}
          {urls.interpretation_md && <a className="ocean-btn" download href={urls.interpretation_md}>{msg('notes')}</a>}
          <button className="ocean-btn" disabled={asking} onClick={() => void ask('compare')}>{msg('study')}</button>
        </div>
      </>}
    </div>
  </section>;
}
