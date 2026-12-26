import { failure, request } from './service-http.js';

function graphRows(data, depth = 0) {
  if (Array.isArray(data)) return data;
  if (depth < 4 && data && typeof data === 'object') {
    for (const key of ['evidence','items','results','data','hits','documents','papers','sections','events','news']) {
      const rows = graphRows(data[key], depth + 1);
      if (rows) return rows;
    }
    if (data.title || data.paper?.title) return [data];
  }
  return null;
}

export async function search(graph, body, signal) {
  const { mode, ...params } = body;
  const sources = { search_papers: ['papers'], search_events: ['events'], search_evidence: ['papers','events'] }[mode];
  if (!Array.isArray(sources)) throw failure('Invalid search type.', 400);
  const lists = await Promise.all(sources.map(async source => {
    const data = await request(graph, source === 'papers' ? '/search' : '/search/news', { body: params, signal });
    const rows = graphRows(data);
    if (!rows) throw failure('Unknown evidence format.');
    return rows.map(row => ({
      source, title: row.title || row.name || row.paper?.title || row.section?.title,
      id: row.id || row.paper_id || row.paper?.id || row.article_id || row.event_id || row.section?.id, url: row.url || row.link || row.source_url || row.doi_url,
      snippet: row.snippet || row.summary || row.abstract || row.text || row.content || row.section?.summary,
      doi: row.doi || row.paper?.doi, year: row.year || row.publication_year || row.paper?.year, date: row.date || row.event_date || row.published_at || row.publication_date,
      score: Number(row.score ?? row.similarity ?? row.relevance) || 0,
    }));
  }));
  return { evidence: lists.flat().sort((a,b) => b.score - a.score).slice(0, params.top_k) };
}
