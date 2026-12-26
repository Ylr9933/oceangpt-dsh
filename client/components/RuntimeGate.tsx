import { useEffect, useState } from 'react';
import { CheckCircle2, Play, RefreshCw } from 'lucide-react';
import { oceanApi } from '../api/client';
import { t, useLocale } from '../i18n';

interface RuntimeGateProps {
  statusInfo: any;
  onReady: () => void;
}

export function RuntimeGate({ statusInfo, onReady }: RuntimeGateProps) {
  const locale = useLocale();
  const [mirror, setMirror] = useState<'default' | 'cn'>(locale === 'zh' ? 'cn' : 'default');
  const [bootState, setBootState] = useState<any>(statusInfo?.bootstrap || null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (bootState?.status !== 'running') return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await oceanApi('bootstrap');
        if (disposed) return;
        setError('');
        setBootState(next);
        if (next.status === 'done') onReady();
        if (next.status !== 'running') return;
      } catch (err: any) {
        if (disposed) return;
        setError(err.message);
      }
      timer = setTimeout(poll, 1500);
    };
    timer = setTimeout(poll, 1000);
    return () => { disposed = true; clearTimeout(timer); };
  }, [bootState?.status, onReady]);

  async function startSetup() {
    setError('');
    try {
      const next = await oceanApi('bootstrap', { body: { mirror } });
      setBootState(next);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="ocean-card" style={{ borderColor: 'var(--oc-accent-border)', marginBottom: 12 }}>
      <div className="ocean-card-header">
        <h3 className="ocean-card-title">{t('runtime.title', undefined, locale)}</h3>
        <span role="status" className="ocean-pill ocean-pill-warn">{t(bootState?.status === 'running' ? 'runtime.installing' : 'runtime.badge', undefined, locale)}</span>
      </div>
      <p className="ocean-muted" style={{ margin: 0 }}>
        {t('runtime.desc', undefined, locale)}
      </p>
      <div className="ocean-row">
        <div className="ocean-segmented" role="group" aria-label={t('runtime.mirrorAria', undefined, locale)}>
          <button type="button" aria-pressed={mirror === 'default'} onClick={() => setMirror('default')}>{t('runtime.defaultMirror', undefined, locale)}</button>
          <button type="button" aria-pressed={mirror === 'cn'} onClick={() => setMirror('cn')}>{t('runtime.tsinghuaMirror', undefined, locale)}</button>
        </div>
        <button
          type="button"
          className="ocean-btn ocean-btn-primary"
          disabled={bootState?.status === 'running'}
          onClick={() => void startSetup()}
        >
          {bootState?.status === 'running' ? <RefreshCw size={13} /> : <Play size={13} />}
          {bootState?.status === 'running' ? t('runtime.installing', undefined, locale) : t('runtime.setupBtn', undefined, locale)}
        </button>
        <button type="button" className="ocean-btn" onClick={onReady}>
          <CheckCircle2 size={13} /> {t('runtime.recheck', undefined, locale)}
        </button>
      </div>
      {(error || bootState?.error) && <div role="alert" className="ocean-error-box">{error || bootState.error}</div>}
      {Array.isArray(bootState?.logs) && bootState.logs.length > 0 && (
        <details open={bootState.status === 'error'}>
          <summary>{t('runtime.logs', undefined, locale)}</summary>
          <pre className="ocean-code" style={{ maxHeight: 170, overflow: 'auto' }}>{bootState.logs.join('\n')}</pre>
        </details>
      )}
    </div>
  );
}
