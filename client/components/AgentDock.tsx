import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Send, Sparkles } from 'lucide-react';
import { buildTask, handoff, selection, suggestions, visibleEvidence, studySources } from '../api/agent';
import { t, useLocale } from '../i18n';
import { getStudioState, patchStudio, showToast, type StudioState } from '../state/studioStore';
import { formatToolTitle } from '../utils/formatters';

export function AgentDock({ ctx, state }: {ctx:any; state:StudioState}) {
  useLocale();
  const [expanded, expand] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [pins, setPins] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const data = selection(state);
  const [ignored, ignore] = useState('');
  const visible = visibleEvidence(state);
  const selected = state.agentRunId ? state.runs.find(r => r.runId === state.agentRunId)
    : visible && visible.runId !== ignored ? visible : undefined;
  const [other,setOther] = useState('');
  const peer = state.runs.find(r => r.runId === other && r.status === 'ok' && r.runId !== selected?.runId);
  useEffect(() => { setOther(''); }, [selected?.runId,state.activeTab]);
  const study = selected?.action === 'report' ? studySources(state, selected.summary) : undefined;
  const refs = [...new Set([...(study ? study.ids : selected ? [selected.runId] : data.plot?.displayed_runs || []),
    ...(peer ? [peer.runId] : []), ...(pins ? state.pinnedRunIds.slice(0,10) : [])])];
  const skill = peer && selected ? 'deepresearch' : selected ? (selected.action === 'plot' ? 'visualization' : ['evaluate','forecast'].includes(selected.action)
    ? 'forecast' : ['download','float','subset','sample'].includes(selected.action) ? 'data'
    : ['oceangraph','report'].includes(selected.action) ? state.researchKind || 'deepresearch' : 'analysis')
    : data.tab === 'visual' ? 'visualization' : data.tab === 'research' ? state.researchKind || 'deepresearch' : data.tab;
  const file = data.file?.split(/[\\/]/).pop();
  const context = study ? study.forecast.humanTitle + ' / ' + t('agent.studyRefs',{count:study.ids.length}) : selected ? formatToolTitle('ocean_' + selected.action, selected.action, selected.summary) + ' · ' + selected.runId
    : [file, data.variable, data.plot && 't=' + data.plot.time_index + ' z=' + data.plot.depth_index,
      data.acquisition?.source === 'oisst' && [data.acquisition.start,data.acquisition.end].join(' → '),
      '[' + data.region.join(', ') + ']'].filter(Boolean).join(' · ');
  useEffect(() => {
    if (state.agentRunId) expand(true);
    if (state.agentRunId && !selected) patchStudio({agentRunId:undefined}, {syncToHost:false});
  }, [state.agentRunId, !!selected]);
  useEffect(() => {
    if (expanded) input.current?.focus({ preventScroll:true });
  }, [expanded, state.agentRunId]);

  async function submit(send:boolean) {
    if (sending || !text.trim() || (state.agentRunId && !selected)) return;
    setSending(true);
    setErr('');
    try {
      const result = await handoff(ctx, state, skill, text, refs, send);
      if (getStudioState().sessionId !== state.sessionId || getStudioState().cwd !== state.cwd) return;
      if (!result.ok) { setErr(result.error || t('toast.noSession')); return; }
      showToast(t(result.sent ? 'toast.askedAgent' : 'toast.stagedPrompt'));
      setText('');
      expand(false);
      patchStudio({agentRunId:undefined}, {syncToHost:false});
    } catch (e:any) { setErr(e.message); }
    finally { setSending(false); }
  }

  return <section className="oc-agent" aria-label={t('agent.title')}>
    <button type="button" className="oc-agent-toggle" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      <Sparkles size={14}/><strong>{t('agent.title')}</strong>
      <span title={context}>{context}</span><ChevronDown size={14} style={{transform:expanded ? 'rotate(180deg)' : ''}}/>
    </button>
    {expanded && <div className="oc-agent-body">
      <div className="oc-chip-group">
        {selected ? <>
          <button type="button" className="oc-chip is-on" onClick={() => { ignore(visible?.runId || ''); setOther(''); patchStudio({agentRunId:undefined}, {syncToHost:false}); }}>{t('agent.detach')} ×</button>
          <button type="button" className="oc-chip" onClick={() => setText(t('agent.explainTask'))}>{t('agent.interpret')}</button>
        </> : suggestions(state).map(s => <button key={s.label} type="button" className="oc-chip"
          onClick={() => { setText(s.text); input.current?.focus(); }}>{s.label}</button>)}
        {state.pinnedRunIds.length > 0 && <button type="button" className={'oc-chip' + (pins ? ' is-on' : '')}
          aria-pressed={pins} onClick={() => setPins(!pins)}>{t('agent.pins', { n:Math.min(10,state.pinnedRunIds.length) })}</button>}
      </div>
      {selected && <details className="oc-compare">
        <summary>{peer ? t('agent.comparing') + ' ' + (peer.humanTitle || peer.action) : t('agent.compareRun')}</summary>
        <div className="oc-chip-group">
          {state.runs.filter(r => r.runId !== selected.runId && r.status === 'ok' && r.action !== 'report').slice(0,12).map(r =>
            <button type="button" className={'oc-chip' + (peer?.runId === r.runId ? ' is-on' : '')}
              aria-pressed={peer?.runId === r.runId} key={r.runId} title={r.runId}
              onClick={() => {setOther(peer?.runId === r.runId ? '' : r.runId); if(!text) setText(t('agent.compareTask'));}}>
              {(r.humanTitle || r.action).slice(0,52)} · {r.runId.slice(-5)}</button>)}
        </div>
      </details>}
      <textarea ref={input} className="ocean-input" rows={2} aria-label={t('agent.title')} readOnly={sending}
        placeholder={t('agent.placeholder')} value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') expand(false);
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault(); void submit(true);
          }
        }} />
      <details><summary>{t('agent.preview')}</summary><pre>{buildTask(state,skill,text,refs)}</pre></details>
      {err && <div className="ocean-error-box" role="alert">{err}</div>}
      <div className="ocean-row">
        <span className="ocean-muted">{refs.length
          ? t('agent.referenceCount', { count: refs.length })
          : t('agent.currentSelection')}</span>
        <button type="button" className="ocean-btn ocean-btn-sm" disabled={sending || !text.trim()} onClick={() => void submit(false)}>{t('agent.draft')}</button>
        <button type="button" className="ocean-btn ocean-btn-sm ocean-btn-primary" disabled={sending || !text.trim()} onClick={() => void submit(true)}>
          <Send size={12}/>{t(sending ? 'agent.sending' : 'agent.send')}</button>
      </div>
    </div>}
  </section>;
}
