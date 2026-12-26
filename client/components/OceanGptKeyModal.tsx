import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, KeyRound, Sparkles, X } from 'lucide-react';
import { oceanApi } from '../api/client';
import { t, useLocale } from '../i18n';
import { patchStudio, getStudioState, showToast } from '../state/studioStore';

export interface OceanGptPublicConfig {
  mode: 'oceangpt' | 'byok';
  configured: boolean;
  source: 'env' | 'file' | 'none';
  keyPreview: string;
  apiBase: string;
  provider?: 'gateway' | 'oceangraph';
  verified: boolean;
  baseLocked: boolean;
  knowledgeReady: boolean;
  models: { id: string }[];
  forecastBackendReady: boolean;
}

export function OceanGptKeyModal({
  config,
  onClose,
}: {
  config?: OceanGptPublicConfig | null;
  onClose: () => void;
}) {
  const locale = useLocale();
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [apiBase, setApiBase] = useState(config?.apiBase || '');
  const [provider, setProvider] = useState(config?.provider || 'gateway');
  const direct = provider === 'oceangraph';
  const current = (config?.provider || 'gateway') === provider;
  const connected = current && config?.verified && config.apiBase === apiBase.trim() && !apiKey;
  function switchTo(value:'gateway' | 'oceangraph') {
    if (provider === value) return;
    setProvider(value);
    setApiBase(config?.provider === value && config.apiBase ? config.apiBase :
      value === 'oceangraph' ? 'https://oceangraph.zjukg.cn' : '');
    setApiKey('');
    setShowKey(false);
    setErr('');
  }
  function updateConfig(oceangpt: OceanGptPublicConfig) {
    patchStudio({ statusInfo: { ...getStudioState().statusInfo, oceangpt } }, { syncToHost: false });
  }
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSave() {
    setErr('');
    if (!apiKey.trim() && (!config?.configured || !current)) {
      setErr(t('ogpt.errEmptyKey', undefined, locale));
      return;
    }
    setSaving(true);
    try {
      const result = await oceanApi('config', {
        body: {
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          apiBase: apiBase.trim(), provider,
          verify: true,
        },
      });
      updateConfig(result);
      setApiBase(result.apiBase);
      setApiKey('');
      setShowKey(false);
      showToast(t(direct ? 'graph.verified' : 'gateway.connected'));
    } catch (e: any) {
      await oceanApi('config').then(updateConfig).catch(() => {});
      setErr(e?.message || 'Failed to save OceanGPT configuration.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    setErr('');
    setSaving(true);
    try {
      const result = await oceanApi('config', { body: { clear: true } });
      updateConfig(result);
      showToast(t('ogpt.toastCleared', undefined, locale));
      onClose();
    } catch (e: any) {
      setErr(e?.message || 'Failed to clear OceanGPT key.');
    } finally {
      setSaving(false);
    }
  }

  const isPro = current && Boolean(config?.configured);

  const node = (
    <div className="oc-palette-overlay" onMouseDown={onClose} role="dialog" aria-modal="true" aria-label={t('ogpt.modalTitle', undefined, locale)}>
      <div className="oc-key-modal" onMouseDown={e => e.stopPropagation()}>
        <div className="oc-key-head">
          <div className="ocean-card-title">
            <KeyRound size={15} />
            <span className="oc-heading-mark">{t('ogpt.modalTitle', undefined, locale)}</span>
          </div>
          <button type="button" className="ocean-btn ocean-btn-sm ocean-btn-ghost" onClick={onClose} aria-label={t('live.close', undefined, locale)}>
            <X size={14} />
          </button>
        </div>

        <div className="oc-key-body">
          <div className="oc-chip-group">
            {(['gateway', 'oceangraph'] as const).map(value => <button key={value} type="button"
              className={'oc-chip' + (provider === value ? ' is-on' : '')} aria-pressed={provider === value}
              disabled={saving || config?.baseLocked} onClick={() => switchTo(value)}>
              {t(value === 'gateway' ? 'graph.gateway' : 'graph.direct')}</button>)}
          </div>
          <div className="oc-key-status-bar">
            <span className={`ocean-pill ${connected ? 'ocean-pill-ok' : 'ocean-pill-sun'}`}>
              <Sparkles size={11} /> {t(connected ? (direct ? 'graph.verified' : 'gateway.connected') : isPro ? 'ogpt.modeKey' : 'ogpt.modeByok', undefined, locale)}
            </span>
            {isPro && config?.keyPreview && (
              <span className="ocean-mono ocean-muted" style={{ fontSize: 11 }}>
                {config.keyPreview} ({config.source === 'env' ? 'ENV' : '~/.oceangpt'})
              </span>
            )}
          </div>

          <p className="ocean-muted" style={{ margin: 0, fontSize: 12 }}>
            {t('ogpt.modalDesc', undefined, locale)}
          </p>

          {connected && config && <div className="ocean-row" role="status">
            <span className="ocean-pill">{config.knowledgeReady ? t(direct ? 'graph.direct' : 'gateway.knowledge') : t('gateway.noKnowledge')}</span>
            {config.models.map(m => <span className="ocean-pill ocean-pill-ok" key={m.id}>{m.id === 'xihe' ? 'XiHe' : 'WenHai'}</span>)}
            {!config.forecastBackendReady && <span className="ocean-pill">{t('gateway.noForecast')}</span>}
          </div>}
          <div className="ocean-field">
            <label htmlFor="ocean-base">{t(direct ? 'graph.address' : 'ogpt.apiBaseLabel')}</label>
            <input id="ocean-base" type="url" className="ocean-input ocean-mono" autoComplete="off"
              disabled={config?.baseLocked || saving} placeholder={direct ? 'https://oceangraph.zjukg.cn' : 'https://gateway.example/v1'} value={apiBase}
              onChange={e => setApiBase(e.target.value)} />
            <small className="ocean-muted">{t(direct ? 'graph.note' : 'gateway.trust')}</small>
          </div>

          <div className="ocean-field">
            <label htmlFor="ocean-key">{t(direct ? 'graph.token' : 'ogpt.keyInputLabel', undefined, locale)}</label>
            <div className="oc-key-input-row">
              <input
                id="ocean-key"
                autoFocus
                disabled={saving || config?.source === 'env'}
                onKeyDown={e => { if (e.key === 'Enter' && !saving) void handleSave(); }}
                type={showKey ? 'text' : 'password'}
                className="ocean-input ocean-mono"
                value={apiKey}
                onChange={e => setApiKey(e.target.value)}
                placeholder={isPro ? t('ogpt.keyReplacePlaceholder', undefined, locale) : direct ? 'OceanGraph Token' : 'ogpt-xxxxxxxxxxxxxxxx'}
                autoComplete="off"
              />
              <button
                type="button"
                className="ocean-btn ocean-btn-sm ocean-btn-ghost"
                onClick={() => setShowKey(v => !v)}
                aria-label={showKey ? 'Hide key' : 'Show key'}
              >
                {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </div>
          </div>

          {direct && <a href="https://oceangraph.zjukg.cn/quick-start/" target="_blank" rel="noopener noreferrer">{t('graph.get')}</a>}
          {config?.source === 'env' && <div className="ocean-muted">{t('ogpt.env')}</div>}
          {err && <div className="ocean-error-box">{err}</div>}

          <div className="ocean-row" style={{ justifyContent: 'space-between' }}>
            {isPro && config?.source !== 'env' ? (
              <button type="button" className="ocean-btn ocean-btn-sm ocean-btn-ghost" disabled={saving} onClick={() => void handleClear()}>
                {t('ogpt.clearBtn', undefined, locale)}
              </button>
            ) : <span />}
            <div className="ocean-row" style={{ gap: 6 }}>
              <button type="button" className="ocean-btn ocean-btn-sm" onClick={onClose}>
                {t('live.close', undefined, locale)}
              </button>
              <button type="button" className="ocean-btn ocean-btn-sm ocean-btn-primary" disabled={saving || !apiBase.trim()} onClick={() => void handleSave()}>
                {t(saving ? 'gateway.checking' : config?.source === 'env' ? 'gateway.verify' : 'gateway.save')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : null;
}
