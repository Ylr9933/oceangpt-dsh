import { resolve } from 'node:path';
import { executeOceanAction } from '../runtime/ocean-services.js';
import { researchAction, evidencePrompt } from './research.js';
import { prepareStudy } from './study.js';
import { TOOL_SPECS } from './catalog.js';
import { NATIVE_SKILLS, OCEAN_ROUTING } from './guidance.js';

function buildPresentationMeta(toolName, value) {
  const study = value?.action === 'study';
  const card = {
    toolName,
    action: study ? 'forecast' : value?.action || toolName.replace(/^ocean_/, ''),
    status: value?.status || 'ok',
    runId: value?.forecast_run_id || value?.manifest?.run_id || null,
    sessionId: value?.presentation?.sessionId || value?.run?.sessionId || null,
    manifestPath: value?.manifest?.manifest_path || null,
    humanTitle: value?.run?.humanTitle || null,
    inputPath: value?.run?.inputPath || null,
    primaryDatasetPath: value?.run?.primaryDatasetPath || value?.summary?.primary_path || value?.summary?.path || null,
    summary: value?.summary && typeof value.summary === 'object' ? value.summary : {},
    warnings: Array.isArray(value?.warnings) ? value.warnings : [],
    artifactUrls: study ? { ...value.presentation?.artifactUrls, evidence_json:value.presentation?.evidenceUrl, report_html:value.presentation?.briefUrl } : value?.artifact_urls && typeof value.artifact_urls === 'object' ? value.artifact_urls : {},
    params: value?.run?.params || {},
    hasCode: Boolean(value?.code),
  };
  if (Array.isArray(value?.citations) && value.citations.length > 0) {
    card.citations = value.citations.slice(0, 6);
  }
  return JSON.parse(JSON.stringify({ oceandshCard: card }));
}

export function registerOceanToolsAndGuidance(ctx, { subprocess, forSession }) {
  function sessionKey(context) {
    return context?.session?.header?.id ?? context?.agent?.session?.header?.id ?? '';
  }
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'oceandsh:scientist',
    order: 62,
    interpolate: false,
    text: OCEAN_ROUTING,
  }));

  {
    ctx.effect(() => ctx.systemPrompt.section({
      name: 'oceandsh:live-context',
      order: 63,
      interpolate: false,
      replacement: '',
      text: context => {
        const { contextStore, runsStore } = forSession(sessionKey(context));
        const state = contextStore.get();
        const evidence = evidencePrompt(runsStore, state.cwd);
        if (state.updatedBy === 'init' || state.updatedBy === 'workspace') return evidence;
        return contextStore.formatForAgentPrompt() + evidence;
      },
    }));
  }

  for (const skill of NATIVE_SKILLS) {
    ctx.effect(() => ctx.skills.register(skill));
  }

  for (const [action, spec] of Object.entries(TOOL_SPECS)) {
    const wireName = action === 'oceangraph' ? 'ocean_graph' : `ocean_${action}`;
    ctx.effect(() => ctx.tools.register({
      name: wireName,
      description: spec.description,
      parameters: {
        type: 'object',
        properties: spec.properties,
        required: spec.required,
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render(_args, value) {
          // Keep full records in Studio. Avoid sending manifests, duplicate rows and checksums back to the model.
          if (value?.action === 'study') {
            const {presentation, ...result} = value;
            return [{type:'text',text:JSON.stringify(result)}];
          }
          if (value?.manifest?.run_id && ['forecast','oceangraph','report'].includes(value.action)) {
            const { action, status, summary, warnings, artifacts } = value;
            const citations = value.citations?.slice(0, 10).map(c => ({ title:c.title, doi:c.doi, source:c.source,
              url:c.url, date:c.date, evidence_level:c.evidence_level, snippet:(c.snippet || c.summary || '').slice(0,1100) }));
            return [{ type:'text', text:JSON.stringify({ run_id:value.manifest.run_id, action, status, summary, warnings, artifacts, citations }) }];
          }
          return [{ type: 'text', text: JSON.stringify(value) }];
        },
        presentationMeta(_args, value) {
          return buildPresentationMeta(wireName, value);
        },
      },
      timeoutMs: 310_000,
      async execute(args, execution) {
        const sessionId = sessionKey(execution);
        const { contextStore, runsStore } = forSession(sessionId);
        const cwd = execution.agent
          ? await ctx.workingDirectory.ensure(execution.agent, execution.signal)
          : (contextStore?.get().cwd || process.cwd());

        if (cwd) {
          runsStore.hydrateFromDisk(cwd);
          if (contextStore.get().cwd !== cwd) contextStore.update({ cwd }, 'workspace');
        }

        return runsStore.track(action, 'agent', async () => {
          if (action === 'studio_focus') {
            if (args.run_id) {
              const entry = [...runsStore.list(), ...runsStore.getPinned()].find(r => r.runId === args.run_id);
              if (!entry) throw new Error('Choose a recent or pinned run in this workspace.');
              const following = contextStore.get().followAgent;
              if (following) {
                contextStore.syncFromToolResult(entry.action, { ...entry.params, path:entry.inputPath },
                  { summary:entry.summary, artifacts:entry.artifacts, artifact_urls:entry.artifactUrls,
                    manifest:{run_id:entry.runId} }, entry, 'agent');
                contextStore.update({focusRunId:entry.runId}, 'focus');
              }
              return { action, status:'ok', summary:{ run_id:entry.runId, follow_enabled:following },
                warnings:following ? [] : ['Studio following is paused.'] };
            }
            const patch = {
              ...(args.tab ? { activeTab: args.tab } : {}),
              ...(args.sub_lab ? { activeSubLab: args.sub_lab } : {}),
              ...(args.bbox ? { bbox: args.bbox, selectedBasinId: 'custom' } : {}),
              ...(args.active_path ? { activePath: resolve(cwd, args.active_path) } : {}),
              ...(args.variable ? { activeVariable: args.variable } : {}),
              ...(args.time_index !== undefined ? { activeTimeIndex: args.time_index } : {}),
              ...(args.depth_index !== undefined ? { activeDepthIndex: args.depth_index } : {}),
              ...(args.basemap ? { basemap: args.basemap } : {}),
              ...(args.nasa_sst_enabled !== undefined ? { nasaSstEnabled: args.nasa_sst_enabled } : {}),
              ...(args.nasa_sst_date ? { nasaSstDate: args.nasa_sst_date } : {}),
              lastSyncLabel: 'Updated from Agent (Studio Focus)',
            };
            if (args.sub_lab === 'plots') patch.activeTab = 'visual';
            if (args.sub_lab === 'evaluate') patch.activeTab = 'forecast';
            const following = contextStore.get().followAgent;
            const synced = Object.keys(args).length && following
              ? contextStore.update({ ...patch, focusRunId:'' }, 'focus') : contextStore.get();
            return JSON.parse(JSON.stringify({
              action: 'studio_focus',
              status: 'ok',
              summary: {
                follow_enabled: following,
                activeTab: synced.activeTab,
                activeSubLab: synced.activeSubLab,
                time_index: synced.activeTimeIndex,
                depth_index: synced.activeDepthIndex,
                bbox: synced.bbox,
                activePath: synced.activePath || null,
                variable: synced.activeVariable || null,
              },
              warnings: [],
            }));
          }

          if (action === 'forecast' && ['xihe_archive','xihe_personal','falcon_reuse'].includes(args.mode) && !args.init_date) {
            throw new Error('Missing init_date. Retry with field "init_date" set to the requested YYYY-MM-DD. Never repeat the same call.');
          }
          if (action === 'oceangraph' && args.mode?.startsWith('search_') && !args.query) {
            throw new Error('Missing query. Move keywords from path into "query" and omit path. Never repeat the same call.');
          }
          const options = { cwd, runsStore, source: 'agent', signal: execution.signal };
          if (action === 'study') {
            return prepareStudy(subprocess,args,options,(result,params) => {
              const item = runsStore.record(result,{sessionId,cwd,source:'agent'});
              contextStore.syncFromToolResult(result.action,params,item,item.run,'agent');
              return item;
            });
          }
          const result = action === 'research' ? await researchAction(subprocess, args, options)
            : await executeOceanAction(subprocess, action, args, options);
          if (action === 'research' && !result.manifest) return result;
          if (action === 'forecast' && !result.manifest) return result;
          const recorded = runsStore.record(result, { sessionId, cwd, source: 'agent', inputPath: args.path });
          const path = recorded.run?.inputPath;
          contextStore.syncFromToolResult(result.action || action, path ? { ...args, path } : args, recorded, recorded.run, 'agent');
          return JSON.parse(JSON.stringify(recorded));
        });
      },
    }));
  }
}
