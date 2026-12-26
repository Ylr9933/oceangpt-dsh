import { t } from '../i18n';

export interface ApiEnvelope<T = any> {
  ok: boolean;
  data: T | null;
  error: { message: string; code?: string } | null;
}

let currentSession = '';
export function setApiSession(sessionId = '') { currentSession = sessionId; }
export function apiUrl(endpoint: string, sessionId = currentSession) {
  return `/api/oceandsh/${endpoint}?sessionId=${encodeURIComponent(sessionId)}`;
}

export async function oceanApi<T = any>(
  endpoint: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal; sessionId?: string } = {},
): Promise<T> {
  const method = options.method || (options.body !== undefined ? 'POST' : 'GET');
  const res = await fetch(apiUrl(endpoint, options.sessionId), {
    method,
    headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
    body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
    signal: options.signal,
  });
  const payload = (await res.json()) as ApiEnvelope<T>;
  if (!res.ok || !payload.ok || payload.data === null) {
    throw new Error(payload.error?.message || `OceanGPT request failed (${res.status})`);
  }
  return payload.data;
}

export function patchSharedContext(patch: Record<string, unknown>, sessionId = currentSession) {
  return oceanApi('context', { sessionId, body: { ...patch, updatedBy: 'studio' } }).catch(() => null);
}

export async function sendToAgent(
  ctx: any,
  sessionId: string | undefined,
  prompt: string,
  options: { autoSend?: boolean; inputActions?: { setDraft?: (text: string) => void; getDraft?: () => string } } = {},
): Promise<{ ok: boolean; sent?: boolean; error?: string }> {
  const autoSend = options.autoSend ?? true;
  const key = sessionId || '';
  if (!prompt.trim()) return { ok:false, error:t('toast.needSessionChat') };
  if (ctx?.flushContext && key === currentSession) await ctx.flushContext();
  if (ctx?.flushContext && currentSession !== key) return { ok:false, error:t('toast.needSessionChat') };
  // The visible DSH input is already bound to the session, including a newly opened blank chat.
  // Use the revision guard. Never submit pre-existing text, chips or attachments along with the task.
  const mounted = ctx?.composers?.get(key);
  if (mounted?.actions?.insertText && mounted.actions.captureInsertion) {
    if (mounted.draft || mounted.attachments || mounted.phase !== 'plain') {
      return {ok:false, error:t('toast.draftExists')};
    }
    const actions = mounted.actions;
    if (!actions.insertText(prompt, actions.captureInsertion())) return {ok:false,error:t('toast.draftExists')};
    if (autoSend && actions.submit) {
      actions.submit();
      return {ok:true,sent:true};
    }
    actions.persistDraft?.();
    return {ok:true,sent:false};
  }
  if (autoSend && !sessionId) return { ok:false, error:t('toast.needSessionChat') };

  if (sessionId && ctx?.sessions?.retain) {
    let retained;
    try {
      retained = ctx.sessions.retain(sessionId, { source: 'oceandsh-studio' });
      const scope = ctx.sessions.scope?.(sessionId) || retained.binding?.ctx;
      // The root conversation service has no session identity and cannot submit a prompt.
      const conversation = scope?.conversation || scope?.get?.('conversation');
      if (autoSend && typeof conversation?.send === 'function') {
        try {
          await conversation.send(prompt);
          return { ok: true, sent: true };
        } catch {
          // Do not retry a failed submission. Preserve it as an editable draft.
        }
      }
      const input = conversation?.input || ctx.conversation?.input;
      if (input?.requestDraftInitialization) {
        const result = input.requestDraftInitialization(retained.binding, { prompt, whenDraftExists: 'append' });
        if (result !== 'applied') return { ok: false, error: t('toast.draftExists') };
        if (!currentSession || sessionId === currentSession) ctx.uiWorkspace?.openSession?.(sessionId);
        return { ok: true, sent: false };
      }
    } catch {
      return { ok: false, error: t('toast.needSessionChat') };
    } finally {
      retained?.release();
    }
  }

  if (typeof options.inputActions?.setDraft === 'function') {
    const existing = typeof options.inputActions.getDraft === 'function' ? String(options.inputActions.getDraft() || '').trim() : '';
    options.inputActions.setDraft(existing ? `${existing}\n${prompt}` : prompt);
    return { ok: true, sent: false };
  }
  return { ok: false, error: t('toast.needSessionChat') };
}

export const stagePromptInSession = (
  ctx: any,
  sessionId: string | undefined,
  prompt: string,
  inputActions?: { setDraft?: (text: string) => void },
) => sendToAgent(ctx, sessionId, prompt, { autoSend: false, inputActions });

export function openStudioTab(ctx: any, params?: Record<string, unknown>) {
  try {
    ctx?.sidebarRight?.openTab?.('ocean-studio', params ? { params } : undefined);
  } catch {
    // Ignore when no session is mounted yet
  }
}

export function focusAgentChat(
  ctx: any,
  sessionId: string | undefined,
): { ok: boolean; error?: string } {
  if (sessionId && ctx?.sessions?.retain && ctx?.conversation?.input) {
    const retained = ctx.sessions.retain(sessionId, { source: 'oceandsh-studio' });
    try {
      ctx.uiWorkspace?.openSession?.(sessionId);
      if (typeof ctx.conversation.input.for === 'function' && retained?.binding?.ctx) {
        try {
          ctx.conversation.input.for(retained.binding.ctx)?.focus?.();
          return { ok: true };
        } catch {
          // Fall through to DOM fallback
        }
      }
    } finally {
      retained.release();
    }
  }
  if (typeof document !== 'undefined') {
    const el = document.querySelector<HTMLElement>('textarea:not([data-oceandsh-studio] *), [contenteditable="true"]');
    if (el) {
      el.focus();
      return { ok: true };
    }
  }
  return { ok: false, error: t('atlas.toastNeedSession') };
}
