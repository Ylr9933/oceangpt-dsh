import { createContextStore } from './api/context-store.js';
import { createRunsStore } from './api/runs-store.js';
import { registerOceanRoutes } from './api/routes.js';
import { createRuntimeBootstrap } from './runtime/bootstrap.js';
import { registerOceanToolsAndGuidance } from './tools/register.js';

export const name = 'oceangpt-dsh';
export const inject = ['tools', 'workingDirectory', 'systemPrompt', 'subprocess', 'skills'];

// Older installs saved the retired choice in the shared DSH web profile.
// Use the host's revision check and selection API to respect concurrent edits
// and the host's lock on conversations already in progress.
export async function restoreStandardAgent(scope) {
  const presets = scope.agentPresets;
  if (!presets) return;
  if (presets.defaultId === 'oceangpt') {
    const entry = scope.settings.describe({ redactSecrets: true })
      .find(row => row.ns === 'agent-preset-registry');
    if (entry?.user?.selectedDefault === 'oceangpt') {
      await scope.settings.update(entry.ns, { selectedDefault: 'standard' }, entry.revision);
    }
  }
  for (const agent of scope.agents.list()) {
    if (presets.presetForSession(agent.session) !== 'oceangpt') continue;
    try {
      await presets.select(agent, 'standard');
    } catch (error) {
      if (error.code !== 'agent-preset/locked') throw error;
    }
  }
}

export function apply(ctx) {
  const stop = new AbortController();
  const bootstrap = createRuntimeBootstrap(ctx.subprocess);
  // Tool calls, prompt assembly and the sidebar share a conversation ID.
  const sessions = new Map();
  function forSession(sessionId = '') {
    if (!sessions.has(sessionId)) {
      sessions.set(sessionId, {
        runsStore: createRunsStore(sessionId),
        contextStore: createContextStore(process.cwd()),
      });
    }
    return sessions.get(sessionId);
  }

  ctx.effect(() => () => {
    stop.abort();
    bootstrap.dispose();
  });

  registerOceanToolsAndGuidance(ctx, {
    subprocess: ctx.subprocess,
    forSession,
  });

  ctx.inject(['agentPresets', 'settings', 'agents'], async scope => {
    try {
      await restoreStandardAgent(scope);
    } catch {
      scope.logger.warn('Unable to restore the standard DSH agent for a legacy OceanGPT selection.');
    }
  });

  ctx.inject(['connection'], scope => {
    registerOceanRoutes(scope, {
      subprocess: ctx.subprocess,
      bootstrap,
      forSession,
      defaultCwd: process.cwd(),
    });
  });
}
