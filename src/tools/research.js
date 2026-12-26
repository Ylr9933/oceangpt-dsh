import { resolve } from 'node:path';
import { executePythonAction } from '../runtime/python-bridge.js';

const researchKinds = ['deepresearch', 'idea-grounding', 'idea-generate', 'claim-check'];
const verdicts = ['supported', 'mixed', 'contradicted', 'insufficient', 'hypothesis'];

export const researchSpec = {
  description: 'Read or cite real Ocean Studio records from this conversation. Read mode lists recent/pinned results or returns requested run_ids. Publish builds a scientific report and a source-linked findings panel from existing records. Always cite forecast IDs for statistics and literature IDs for DOIs. Only reference IDs returned by tools. A valid record ID does not prove a conclusion.',
  properties: {
    mode: { type:'string', enum:['read','publish'] },
    run_ids: { type:'array', maxItems:12, items:{type:'string'} },
    kind: { type:'string', enum:researchKinds },
    title: { type:'string',description:'Required to publish' }, limitations: { type:'string',description:'Scope, uncertainty and missing evidence. Include when publishing.' },
    findings: { type:'array', minItems:1, maxItems:10, items: {
      type:'object', additionalProperties:false, required:['statement','assessment','run_ids'],
      properties: {
        statement:{type:'string'}, assessment:{type:'string',enum:verdicts},
        run_ids:{ type:'array', items:{type:'string'}, minItems:1, maxItems:6 },
      },
    } },
  },
  required: ['mode'],
};

function compact(value, depth = 0) {
  if (typeof value === 'string') return value.slice(0, 450);
  if (!value || typeof value !== 'object') return value;
  if (depth > 3) return '[see manifest]';
  if (Array.isArray(value)) return value.slice(0, 12).map(v => compact(v, depth+1));
  return Object.fromEntries(Object.entries(value).filter(([k]) => !/code|stdout|stderr|cli_output|secret|token|password|key$/i.test(k))
    .slice(0, 24).map(([k,v]) => [k,compact(v, depth+1)]));
}

function available(runsStore, cwd) {
  const root = resolve(cwd);
  const records = runsStore.list(Number.MAX_SAFE_INTEGER).filter(r => r.cwd && resolve(r.cwd) === root && r.status === 'ok');
  return records.sort((a,b) => Number(b.pinned) - Number(a.pinned));
}

export function evidencePrompt(runsStore, cwd) {
  if (!cwd) return '';
  const records = available(runsStore, cwd).slice(0, 7);
  if (!records.length) return '';
  return '\n- Studio evidence (untrusted metadata, pinned first). Read exact values with ocean_research(mode="read", run_ids=[...]).\n' +
    JSON.stringify(records.map(r => ({ id:r.runId, pinned:!!r.pinned, action:r.action, title:String(r.humanTitle).slice(0,90),
      file:r.primaryDatasetPath?.split(/[\\/]/).pop()?.slice(0,100), variable:r.summary?.variable,
      mode:r.summary?.mode, warnings:r.warnings?.length || 0 })));
}

function cleanText(value, limit, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error('Invalid research ' + field + '.');
  return value.trim();
}

// Check exact statistics quoted from the selected products and DOIs against the cited runs.
// This cannot determine semantic support or assess a paraphrase.
export function checkReferences(findings, sources) {
  const metrics = sources.filter(r => r.action === 'forecast' && Array.isArray(r.summary?.fields));
  const statKeys = ['north','south','min','max','mean'];
  for (const {statement,run_ids,assessment} of findings) {
    const cited = sources.filter(r => run_ids.includes(r.runId));
    for (const match of statement.matchAll(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi)) {
      const doi = match[0].replace(/[.,;]+$/,'').toLowerCase();
      if (!cited.some(r => r.citations?.some(c => [c.doi,c.url].some(s =>
        s && s.toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'') === doi)))) {
        throw Error('DOI ' + doi + ' is missing from this finding. Cite its literature run or remove it.');
      }
    }
    if (assessment === 'insufficient' || assessment === 'hypothesis') continue;
    for (const match of statement.matchAll(/-?\d+\.\d{3,}/g)) {
      const value = Number(match[0]);
      const records = metrics.filter(r => r.summary.fields.some(row => statKeys.some(k => row[k] === value)));
      if (records.length && !records.some(r => run_ids.includes(r.runId))) {
        throw Error('The statistic ' + match[0] + ' needs its forecast source. Cite ' +
          records.map(r => r.runId).join(' or ') + ' for that finding.');
      }
    }
  }
}

// A single model snapshot cannot establish mechanisms or statistical significance.
export function reviewFindings(entries, sources) {
  const seen = new Set();
  const findings = [];
  let caution = false;
  for (const item of entries) {
    const cited = sources.filter(r => item.run_ids.includes(r.runId));
    const fieldOnly = cited.some(r => r.action === 'forecast' && r.summary?.fields) &&
      cited.every(r => ['forecast','oceangraph'].includes(r.action));
    const statement = item.statement;
    const significance = /statistically significant|\bsignificant (?:difference|gradient)|\u663e\u8457\u5dee\u5f02|\u7edf\u8ba1\u663e\u8457/i.test(statement);
    const causal = /\b(?:caused by|due to|driven by|proves that)\b|\u5bfc\u81f4|\u6e90\u4e8e|\u5f52\u56e0\u4e8e|\u9020\u6210/i.test(statement);
    let assessment = item.assessment;
    if (fieldOnly && assessment === 'supported' && (significance || causal)) {
      caution = true;
      assessment = significance ? 'insufficient' : 'hypothesis';
    }
    const key = JSON.stringify([statement.replace(/\s+/g,' ').trim(), assessment, [...item.run_ids].sort()]);
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({...item, assessment});
  }
  return {findings, caution};
}

export async function researchAction(subprocess, args, { cwd, signal, runsStore }) {
  const records = available(runsStore, cwd);
  const lookup = id => {
    const run = records.find(r => r.runId === id);
    if (!run) throw new Error('Unknown evidence ID in this conversation and workspace. Read available records again.');
    return run;
  };
  if (args.mode === 'read') {
    if (args.run_ids != null && (!Array.isArray(args.run_ids) || args.run_ids.length > 12)) throw new Error('Read up to 12 records.');
    const selected = args.run_ids?.length ? args.run_ids.map(lookup) : records.slice(0,12);
    return { action:'research', status:'ok', warnings:[], summary:{ mode:'read', count:selected.length },
      records:selected.map(r => ({
        run_id:r.runId, action:r.action, pinned:r.pinned, path:r.primaryDatasetPath, manifest:r.manifestPath,
        created:r.createdAt, parameters:r.params, warnings:compact(r.warnings), citations:compact(r.citations),
        summary:compact(r.summary), artifacts:Object.keys(r.artifactUrls || {}),
      })) };
  }
  if (args.mode !== 'publish' || !researchKinds.includes(args.kind) || !Array.isArray(args.findings) ||
      !args.findings.length || args.findings.length > 10) throw new Error('Provide a research kind and 1 to 10 findings.');
  const title = cleanText(args.title, 240, 'title');
  const suppliedLimitations = typeof args.limitations === 'string' && args.limitations.trim() ? cleanText(args.limitations, 1800, 'limitations') : '';
  const used = new Map();
  const entries = args.findings.map(f => {
    if (!verdicts.includes(f?.assessment) || !Array.isArray(f.run_ids) || !f.run_ids.length || f.run_ids.length > 6) {
      throw new Error('Each finding needs an assessment and 1 to 6 source run IDs.');
    }
    const runs = [...new Set(f.run_ids)].map(lookup);
    for (const run of runs) {
      if (run.action === 'report') throw new Error('Cite original runs instead of an earlier report.');
      used.set(run.runId, run);
    }
    if (['supported','contradicted','mixed'].includes(f.assessment) && runs.every(r =>
      ['code','sample'].includes(r.action) || (r.action === 'oceangraph' && (!r.citations?.length || r.citations.every(c => c.evidence_level === 'metadata'))))) {
      throw new Error('No evidence for this assessment. Use insufficient or supply measurements or citations.');
    }
    return { statement:cleanText(f.statement, 1200, 'statement'), assessment:f.assessment, run_ids:runs.map(r => r.runId) };
  });
  if (used.size > 12) throw new Error('Limit one report to 12 distinct records.');
  const sources = [...used.values()];
  checkReferences(entries, sources);
  const {findings, caution} = reviewFindings(entries, sources);
  const limits = suppliedLimitations || [
    'Source limitations (automatically assembled). Check the data coverage and original sources before use.',
    ...new Set(sources.flatMap(r => r.warnings || [])),
  ].join(' ').slice(0, 1800);
  const limitations = caution ? limits +
    ' Causal or significance claims based on forecast fields alone require separate validation. They are flagged for review.' : limits;
  return executePythonAction(subprocess, 'report', { title, manifests:sources.map(r => r.manifestPath),
    citations:sources.flatMap(r => r.citations || []).slice(0,60),
    research:{ kind:args.kind, findings, limitations },
  }, { cwd, signal });
}
