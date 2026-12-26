import { useEffect, useState, useSyncExternalStore } from 'react';
import { KeyRound, MessageSquare, Search } from 'lucide-react';
import { studySources } from '../api/agent';
import { formatToolTitle } from '../utils/formatters';
import { oceanApi, focusAgentChat } from '../api/client';
import { BuoyIcon, DolphinIcon, FishIcon, NauticalCompassIcon, OceanWaveIcon, SeagullIcon } from '../components/Icons';
import { AgentDock } from '../components/AgentDock';
import { RuntimeGate } from '../components/RuntimeGate';
import { ActivityLog } from '../components/ActivityLog';
import { OceanGptKeyModal } from '../components/OceanGptKeyModal';
import { OceanPalette } from '../components/OceanPalette';
import { t, toggleLocale, useLocale } from '../i18n';
import {
  cancelStudioAction,
  closeKeyModal,
  dismissAutoSwitch,
  getStudioState,
  normalizeStudioTab,
  openKeyModal,
  patchStudio,
  refreshStatusAndCatalog,
  refreshWorkspace,
  connectStudio,
  openRun,
  showToast,
  selectActiveDataset,
  selectScopedDataset,
  StudioTabId,
  subscribeStudio,
  undoLastAutoSwitch,
} from '../state/studioStore';
import { AnalysisModule } from './modules/AnalysisModule';
import { DataModule } from './modules/DataModule';
import { ForecastModule } from './modules/ForecastModule';
import { ResearchModule } from './modules/ResearchModule';
import { VisualModule } from './modules/VisualModule';

function refreshRuntime() {
  void refreshStatusAndCatalog();
  void refreshWorkspace();
}

function RunningTask({ action }: { action: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  const remote = ['download', 'float', 'float_search'].includes(action);
  return <div className="oc-dirty-bar">
    <span role="status">{remote ? t('task.network') : t('topbar.analyzing')} · {formatToolTitle('ocean_' + action, action)}</span>
    <span className="ocean-mono">{elapsed}s</span>
    <button type="button" className="ocean-btn ocean-btn-sm" onClick={cancelStudioAction}>{t('task.stop')}</button>
  </div>;
}

export function OceanStudio({ ctx, useTabInfo, useSessions, useWorkspaces, sessionId }: any) {
  const state = useSyncExternalStore(subscribeStudio, getStudioState, getStudioState);
  const locale = useLocale();
  const expires = state.statusInfo?.oceangpt?.verifiedUntil;
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(() => {
      void oceanApi('config').then(oceangpt => {
        const info = getStudioState().statusInfo;
        if (info?.oceangpt?.verifiedUntil === expires) patchStudio({ statusInfo: { ...info, oceangpt } }, { syncToHost: false });
      }).catch(() => {});
    }, Math.max(0, expires - Date.now()) + 1000);
    return () => clearTimeout(timer);
  }, [expires]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const tabInfo = useTabInfo?.();
  const selectedSession = useSessions?.((s: any) => s.current);
  const currentSessionId = sessionId || selectedSession || undefined;
  const visible = tabInfo?.tab?.visible !== false;
  const sessionDir = useSessions?.((s: any) => s.byId?.[currentSessionId]?.cwd);
  const workspaceDir = useWorkspaces?.((w: any) =>
    w.items?.find((item: any) => item.sessionIds?.includes(currentSessionId))?.path
    || w.current?.path || w.active?.path);
  const activeWorkspaceDir = sessionDir || workspaceDir || '';

  useEffect(() => {
    if (visible) connectStudio(currentSessionId, activeWorkspaceDir);
  }, [visible, currentSessionId, activeWorkspaceDir]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        const ae = document.activeElement as HTMLElement | null;
        if (ae && !ae.closest('[data-oceandsh-studio="true"]') && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT' || ae.isContentEditable)) {
          return;
        }
        ev.preventDefault();
        setPaletteOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);

  const navParams = tabInfo?.tab?.navigation?.params;
  const navRev = tabInfo?.tab?.navigation?.revision;
  useEffect(() => {
    if (!navParams || !visible) return;
    if (navParams.action && navParams.runId) {
      openRun(getStudioState().runs.find(r => r.runId === navParams.runId) || {
        ...navParams, primaryDatasetPath: navParams.path, source: 'agent',
      });
      return;
    }
    const patch: any = {};
    if (navParams.tab) patch.activeTab = navParams.tab;
    if (navParams.subLab) patch.activeSubLab = navParams.subLab;
    if (navParams.researchSub) patch.activeResearchSub = navParams.researchSub;
    if (navParams.path) void selectActiveDataset(navParams.path);
    if (navParams.figureUrl) patch.featuredFigureUrl = navParams.figureUrl;
    if (navParams.pdfUrl !== undefined) patch.featuredPdfUrl = navParams.pdfUrl;
    if (navParams.caption) patch.featuredCaption = navParams.caption;
    if (navParams.runId) patch.featuredRunId = navParams.runId;
    if (navParams.overlayUrl && navParams.overlayBounds) {
      patch.mapOverlayUrl = navParams.overlayUrl;
      patch.mapOverlayBounds = navParams.overlayBounds;
    }
    if (navParams.action && navParams.summary) {
      patch.lastResults = {
        ...state.lastResults,
        [navParams.action]: {
          action: navParams.action,
          summary: navParams.summary,
          warnings: navParams.warnings || [],
          citations: navParams.citations,
          artifact_urls: navParams.artifactUrls || {},
        },
      };
    }
    if (Object.keys(patch).length > 0) patchStudio(patch);
  }, [navRev, navParams]);

  const currentTab = normalizeStudioTab(state.activeTab);
  useEffect(() => {
    if (!visible) return;
    const pane = document.querySelector<HTMLElement>('.ocean-studio .ocean-scroll');
    if (pane) pane.scrollTop = 0;
  }, [currentTab, state.activeSubLab, state.error, state.featuredRunId]);
  const tabScopedPath = currentTab === 'visual'
    ? state.scopedPaths.visual
    : currentTab === 'analysis'
      ? (state.activeSubLab === 'argo' ? state.scopedPaths.argo : state.activeSubLab === 'extremes' ? state.scopedPaths.extremes : state.scopedPaths.schema)
      : currentTab === 'forecast'
        ? state.scopedPaths.forecast
        : state.activePath;
  useEffect(() => {
    const current = getStudioState();
    if (!visible || current.sessionId !== currentSessionId || !tabScopedPath || tabScopedPath === current.activePath) return;
    const slot = currentTab === 'analysis'
      ? (state.activeSubLab === 'argo' || state.activeSubLab === 'extremes' ? state.activeSubLab : 'schema')
      : currentTab === 'visual' || currentTab === 'forecast' ? currentTab : null;
    if (slot && current.scopedPaths[slot] === tabScopedPath) void selectScopedDataset(slot, tabScopedPath);
  }, [visible, tabScopedPath, currentTab, state.activeSubLab, currentSessionId]);
  const tabDs = tabScopedPath ? state.datasets.find(d => d.path === tabScopedPath) : null;
  const researchForecast = currentTab === 'research' ? studySources(state,state.lastResults.report?.summary)?.forecast.summary : undefined;
  const focusSummary = currentTab === 'forecast' ? state.lastResults.forecast?.summary : researchForecast;
  const studyTitle = focusSummary?.target_date && ['xihe_personal','xihe_archive','falcon_reuse'].includes(focusSummary.mode)
    ? 'XiHe / ' + focusSummary.target_date : '';
  const activeFileName = studyTitle || (tabDs?.displayLabel && tabDs.displayLabel !== tabDs.name
    ? tabDs.displayLabel
    : (tabScopedPath ? tabScopedPath.split(/[\\/]/).pop() : ''));
  const normDir = (p?: string) => (p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const baseDir = (p?: string) => (p || '').split(/[\\/]/).filter(Boolean).pop() || p || '';
  const cwdMismatch = Boolean(activeWorkspaceDir && state.cwd && normDir(activeWorkspaceDir) !== normDir(state.cwd));
  const autoSwitch = state.lastAutoSwitch;
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '');
  const kbdShortcut = isMac ? '⌘K' : 'Ctrl+K';

  const tabs: { id: 'data' | 'visual' | 'analysis' | 'forecast' | 'research'; targetTab: StudioTabId; label: string; icon: any }[] = [
    { id: 'data', targetTab: 'data', label: t('v5.tab.data', undefined, locale), icon: BuoyIcon },
    { id: 'visual', targetTab: 'visual', label: t('v5.tab.visual', undefined, locale), icon: OceanWaveIcon },
    { id: 'analysis', targetTab: 'analysis', label: t('v5.tab.analysis', undefined, locale), icon: FishIcon },
    { id: 'forecast', targetTab: 'forecast', label: t('v5.tab.forecast', undefined, locale), icon: NauticalCompassIcon },
    { id: 'research', targetTab: 'research', label: t('v5.tab.research', undefined, locale), icon: SeagullIcon },
  ];

  return (
    <div className="ocean-studio" data-oceandsh-studio="true">
      <header className="ocean-studio-topbar">
        <div className="ocean-brand">
          <span className="ocean-brand-mark"><DolphinIcon size={16} /></span>
          <div className="ocean-crumbs">
            <span className="ocean-crumbs-root">{t('brand.studio', undefined, locale)}</span>
            {activeFileName && (
              <>
                <span className="ocean-crumbs-sep">/</span>
                <span className="ocean-crumbs-here ocean-mono" title={studyTitle || tabScopedPath}>{activeFileName}</span>
              </>
            )}
          </div>
        </div>
        <div className="ocean-row" style={{ gap: 5, flexWrap: 'nowrap' }}>
          <button
            type="button"
            className={`ocean-btn ocean-btn-sm ${state.statusInfo?.oceangpt?.configured ? 'ocean-btn-blue' : 'ocean-btn-ghost'}`}
            onClick={() => openKeyModal()}
            title={t('ogpt.topbarKeyTitle', undefined, locale)}
          >
            <KeyRound size={11} />
            <span>{t(state.statusInfo?.oceangpt?.verified ? (state.statusInfo.oceangpt.provider === 'oceangraph' ? 'graph.direct' : 'gateway.connected') : state.statusInfo?.oceangpt?.configured ? 'ogpt.topbarKeyActive' : 'ogpt.topbarKeyFree', undefined, locale)}</span>
          </button>
          <button
            type="button"
            className="ocean-btn ocean-btn-sm ocean-btn-ghost"
            onClick={() => toggleLocale()}
            title={t('lang.switchTitle', undefined, locale)}
            aria-label="Switch language"
            style={{ padding: '0 7px', fontWeight: 600 }}
          >
            {t('lang.switchBtn', undefined, locale)}
          </button>
          <button
            type="button"
            className="ocean-btn ocean-btn-sm ocean-btn-ghost"
            onClick={() => setPaletteOpen(true)}
            title={t('topbar.paletteTitle', { key: kbdShortcut }, locale)}
            aria-label={t('topbar.paletteAria', undefined, locale)}
          >
            <Search size={12} />
            <kbd className="ocean-kbd">{kbdShortcut}</kbd>
          </button>
          <button
            type="button"
            className="ocean-btn ocean-btn-sm"
            onClick={() => { const result = focusAgentChat(ctx, state.sessionId); if (result.error) showToast(result.error); }}
            title={t('topbar.chatTitle', undefined, locale)}
          >
            <MessageSquare size={12} />
            <span>{t('topbar.chat', undefined, locale)}</span>
          </button>
          {state.busyAction ? (
            <span className="ocean-pill ocean-pill-accent">{t('topbar.analyzing', undefined, locale)}</span>
          ) : (
            <span
              className={`ocean-pill ${state.statusInfo?.ready ? 'ocean-pill-ok' : 'ocean-pill-warn'}`}
              title={state.liveConnected ? t('topbar.liveTitle', undefined, locale) : t('topbar.runtimeTitle', undefined, locale)}
            >
              <span className={`ocean-telemetry-dot ${state.statusInfo?.ready ? 'is-ok' : 'is-warn'}`} />
              {t(!state.statusInfo ? 'topbar.connecting' : state.statusInfo.ready ? 'topbar.ready' : 'runtime.badge', undefined, locale)}
            </span>
          )}
        </div>
      </header>

      <div className="ocean-nav-wrap">
        <nav className="ocean-tabs" role="tablist" aria-label={t('brand.studio', undefined, locale)}>
          {tabs.map((tab, idx) => {
            const Icon = tab.icon;
            const selected = currentTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onKeyDown={e => {
                  const next = e.key === 'ArrowRight' ? (idx + 1) % tabs.length
                    : e.key === 'ArrowLeft' ? (idx + tabs.length - 1) % tabs.length
                    : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
                  if (next < 0) return;
                  e.preventDefault();
                  e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                  patchStudio({ activeTab: tabs[next].targetTab });
                }}
                className="ocean-tab"
                onClick={() => patchStudio({ activeTab: tab.targetTab })}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
                {tab.id === 'research' && state.pinnedRunIds.length > 0 && (
                  <span className="ocean-tab-badge">{state.pinnedRunIds.length}</span>
                )}
                {tab.id === 'data' && state.datasets.filter(d => !d.isDerived).length > 0 && (
                  <span className="ocean-tab-badge">{state.datasets.filter(d => !d.isDerived).length}</span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <ActivityLog state={state} />

      {state.toast && (
        <div
          className="ocean-toast"
          role="status"
          onClick={() => patchStudio({ toast: '' })}
          title="Click to dismiss"
        >
          <span>{state.toast}</span>
          <span aria-hidden="true" style={{ fontSize: 12, opacity: 0.75 }}>×</span>
        </div>
      )}

      {cwdMismatch && (
        <div className="oc-cwd-warn" role="status">
          <span title={`${state.cwd} ≠ ${activeWorkspaceDir}`}>
            {t('hci.cwdMismatch', { actual: baseDir(state.cwd), host: baseDir(activeWorkspaceDir) }, locale)}
          </span>
          <button type="button" className="ocean-btn ocean-btn-sm" onClick={() => connectStudio(currentSessionId, activeWorkspaceDir)}>
            {t('hci.cwdSwitchBtn', undefined, locale)}
          </button>
        </div>
      )}

      {autoSwitch && (
        <div className="oc-undo-bar" role="status">
          <span>
            {t('hci.autoSwitched', {
              slot: t((autoSwitch.slot === 'visual' ? 'v5.data.slotGrid' : autoSwitch.slot === 'argo' ? 'v5.data.slotArgo' : autoSwitch.slot === 'extremes' ? 'v5.data.slotSeries' : autoSwitch.slot === 'forecast' ? 'v5.data.slotForecast' : 'hist.act.inspect') as any, undefined, locale),
              file: baseDir(autoSwitch.nextPath),
            }, locale)}
          </span>
          <div className="ocean-row" style={{ gap: 4 }}>
            <button type="button" className="ocean-btn ocean-btn-sm ocean-btn-primary" onClick={() => void undoLastAutoSwitch()}>
              {t('hci.undoSwitch', { file: baseDir(autoSwitch.previousPath) }, locale)}
            </button>
            <button type="button" className="ocean-btn ocean-btn-sm ocean-btn-ghost" onClick={() => dismissAutoSwitch()} aria-label={t('live.close', undefined, locale)}>
              ×
            </button>
          </div>
        </div>
      )}

      {state.busyAction && <RunningTask key={state.busyAction} action={state.busyAction} />}
      <div className="ocean-scroll" key={currentSessionId + (state.cwd || '')}>
        {state.error && (
          <div role="alert" className="ocean-error-box" style={{ marginBottom: 4 }}>
            <button type="button" style={{float: 'right'}} aria-label={t('live.close')} onClick={() => patchStudio({error: null})}>×</button>
            <strong>{t('topbar.notePrefix', undefined, locale)}</strong> {state.error}
          </div>
        )}

        {state.statusInfo && !state.statusInfo.ready &&
          <RuntimeGate statusInfo={state.statusInfo} onReady={refreshRuntime} />}
        {currentTab === 'data' && <DataModule state={state} ctx={ctx} />}
        {currentTab === 'visual' && <VisualModule state={state} ctx={ctx} />}
        {currentTab === 'analysis' && <AnalysisModule state={state} ctx={ctx} />}
        <div hidden={currentTab !== 'forecast'}><ForecastModule state={state} ctx={ctx} /></div>
        <div hidden={currentTab !== 'research'}><ResearchModule state={state} ctx={ctx} /></div>
      </div>

      <AgentDock key={JSON.stringify([state.sessionId, state.cwd])} state={state} ctx={ctx} />
      {paletteOpen && <OceanPalette state={state} ctx={ctx} onClose={() => setPaletteOpen(false)} />}
      {state.keyModalOpen && <OceanGptKeyModal config={state.statusInfo?.oceangpt} onClose={() => closeKeyModal()} />}
    </div>
  );
}
