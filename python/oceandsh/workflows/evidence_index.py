"""Local paper and event index. Public sources are fetched only on an explicit refresh."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
from html import unescape
import json
import math
from pathlib import Path
import re
import sqlite3
import time

from defusedxml import ElementTree
import requests

from ..core.provenance import create_run_dir, write_manifest

SOURCES = {'Crossref': 'https://api.crossref.org/works',
           'Europe PMC': 'https://www.ebi.ac.uk/europepmc/webservices/rest/search',
           'NOAA PMEL': 'https://www.pmel.noaa.gov/feed/rss-feed-pmel-in-the-news.xml',
           'WHOI': 'https://www.whoi.edu/feed/',
           'NASA Earth Observatory': 'https://earthobservatory.nasa.gov/feeds/earth-observatory.rss'}
MODES = {'search_papers': ('paper',), 'search_events': ('event',), 'search_evidence': ('paper', 'event')}
TERMS = json.loads(Path(__file__).with_name('terms.json').read_text(encoding='utf-8'))
STOP = set('a an of as why is are in how the what and on to for by with from does impact effects study'.split())


def tokens(q):
    text = q.lower()
    for term, en in TERMS.items():
        text = text.replace(term, ' ' + en + ' ')
    words = [s for s in re.findall(r'[a-z][a-z0-9-]+', text) if s not in STOP]
    return list(dict.fromkeys(words))[:14]


def clean(s, limit=1500):
    return ' '.join(unescape(re.sub(r'<[^>]+>', ' ', str(s or ''))).split())[:limit]


def fetch(source, params):
    with requests.get(SOURCES[source], params=params, stream=True, timeout=(5, 15),
                      headers={'User-Agent':'OceanGPT/0.3 (marine research)'}) as response:
        response.raise_for_status()
        data = bytearray()
        for part in response.iter_content(65536):
            data.extend(part)
            if len(data) > 7_000_000:
                raise ValueError('Response too large')
        return data


def publication(parts):
    if not parts:
        return ''
    y, m, d = (parts + [1, 1])[:3]
    return date(y, m, d).isoformat()[:(4 if len(parts)==1 else 7 if len(parts)==2 else 10)]


def rows(source, query, start, end):
    if source == 'Crossref':
        params = {'query.bibliographic':query, 'filter':f'type:journal-article,from-pub-date:{start},until-pub-date:{end}',
                  'rows':24, 'select':'DOI,title,abstract,published,container-title,URL,reference'}
        for item in json.loads(fetch(source, params))['message']['items']:
            yield {'title':clean((item.get('title') or [''])[0],400), 'doi':item.get('DOI','').lower(),
                   'snippet':clean(item.get('abstract')), 'date':publication(item.get('published',{}).get('date-parts',[[]])[0]),
                   'journal':clean((item.get('container-title') or [''])[0],160),
                   'references':[r['DOI'].lower() for r in item.get('reference',[])[:150] if r.get('DOI')]}
    elif source == 'Europe PMC':
        params = {'format':'json', 'resultType':'core', 'pageSize':24,
                  'query': f'({query}) AND FIRST_PDATE:[{start} TO {end}]'}
        for item in json.loads(fetch(source,params))['resultList']['result']:
            yield {'title':clean(item.get('title'),400), 'doi':item.get('doi','').lower(),
                   'url':'https://europepmc.org/article/' + item['source'] + '/' + item['id'],
                   'journal':clean(item.get('journalInfo',{}).get('journal',{}).get('title'),160),
                   'snippet':clean(item.get('abstractText')), 'date':item.get('firstPublicationDate','')}
    else:
        rss = fetch(source, {}).strip()
        if source == 'NASA Earth Observatory':
            # The publisher omits whitespace between the apod and media namespace attributes.
            rss = rss.replace(b'/apod/"xmlns:media=', b'/apod/" xmlns:media=', 1)
        tree = ElementTree.fromstring(rss)
        for item in tree.findall('.//item'):
            if not item.findtext('pubDate'):
                continue
            yield {'title':clean(item.findtext('title'),400), 'url':clean(item.findtext('link'),500),
                   'date':parsedate_to_datetime(item.findtext('pubDate')).date().isoformat(),
                   'snippet':clean(item.findtext('description'))}


def connect(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=10)
    db.executescript("""
    CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, kind TEXT, title TEXT, snippet TEXT, issued TEXT, payload TEXT);
    CREATE TABLE IF NOT EXISTS edges(src TEXT,dst TEXT,PRIMARY KEY(src,dst));
    CREATE INDEX IF NOT EXISTS inbound ON edges(dst);
    CREATE TABLE IF NOT EXISTS refreshed(k TEXT PRIMARY KEY,t REAL);
    CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED, title, snippet, tokenize='porter unicode61');
    """)
    return db


def ingest(db, source, items):
    kind = 'event' if source in ('NOAA PMEL','WHOI','NASA Earth Observatory') else 'paper'
    with db:
        for row in items:
            if not row['title'] or not re.fullmatch(r'\d{4}(-\d{2}(-\d{2})?)?',row['date']):
                continue
            doi = row.get('doi')
            if doi:
                row['url'] = 'https://doi.org/' + doi
            if not row.get('url','').startswith('https://'):
                continue
            uid = doi or sha256(row['url'].encode()).hexdigest()[:24]
            edges = row.pop('references', [])
            db.executemany('INSERT OR IGNORE INTO edges VALUES(?,?)', [(uid, dst) for dst in edges])
            prev = db.execute('SELECT snippet,issued,payload FROM documents WHERE id=?',(uid,)).fetchone()
            row.update(id=uid, kind=kind, source=source)
            if prev:
                if len(prev[0]) > len(row['snippet']):
                    row['snippet'] = prev[0]
                    row['source'] = json.loads(prev[2])['source']
                if len(prev[1]) > len(row['date']):
                    row['date'] = prev[1]
                db.execute('DELETE FROM search WHERE id=?',(uid,))
            db.execute('INSERT OR REPLACE INTO documents VALUES(?,?,?,?,?,?)',
                       (uid,kind,row['title'],row['snippet'],row['date'],json.dumps(row)))
            db.execute('INSERT INTO search VALUES(?,?,?)',(uid,row['title'],row['snippet']))


def search(db, words, kinds, start, end, count):
    expression = ' OR '.join('"' + token + '"' for token in words)
    hits = db.execute("""SELECT d.payload,bm25(search,0,8,1) AS rank FROM search JOIN documents d ON d.id=search.id
        WHERE search MATCH ? AND d.kind IN (?,?) AND d.issued>=? AND
        (CASE length(d.issued) WHEN 4 THEN d.issued||'-12-31' WHEN 7 THEN date(d.issued||'-01','+1 month','-1 day')
        ELSE d.issued END)<=? ORDER BY rank LIMIT 180""",(expression,kinds[0],kinds[-1],start,end))
    scored = []
    for data, rank in hits:
        row = json.loads(data)
        body = (row['title']+' '+row['snippet']).lower()
        if any(region in ' '.join(words) and region not in body for region in
               ('baltic', 'kuroshio', 'south china sea', 'east china sea', 'gulf of mexico',
                'north sea', 'gulf of finland', 'arctic', 'mediterranean', 'indian ocean')):
            continue
        coverage = sum(t in body for t in words)
        if coverage < max(1, math.ceil(len(words)*.45)):
            continue
        row['score'] = round(coverage / len(words) - rank/(1+abs(rank))*.35 + (.12 if row['snippet'] else 0),5)
        row['evidence_level'] = 'abstract' if row['snippet'] and row['kind']=='paper' else 'news' if row['kind']=='event' else 'metadata'
        scored.append(row)
    chosen = sorted(scored, key=lambda x:-x['score'])[:count]
    ids = {row['id'] for row in chosen}
    for row in chosen:
        row['cites'] = [r[0] for r in db.execute('SELECT dst FROM edges WHERE src=?',(row['id'],)) if r[0] in ids]
    return chosen


def retrieve(params, cwd, path=None):
    mode = params['mode']
    query = str(params.get('query','')).strip()
    words = tokens(query)
    if mode not in MODES or not words or len(query)>1000:
        raise ValueError('Provide specific ocean-science keywords. English terms work best.')
    start = date.fromisoformat(params.get('start_date') or '1800-01-01').isoformat()
    end = date.fromisoformat(params.get('end_date') or date.today().isoformat()).isoformat()
    if start>end:
        raise ValueError('Invalid date window.')
    limit = min(20,max(1,int(params.get('top_k',6))))
    public = params.get('provider') == 'public'
    warnings, providers = [], []
    normalized = ' '.join(words)
    kinds = MODES[mode]
    with closing(connect(path or Path.home()/'.oceangpt'/'papers-v1.sqlite3')) as db:
        if public:
            def refresh(source):
                try:
                    try:
                        items = list(rows(source,normalized,start,end))
                    except requests.RequestException:
                        time.sleep(1)
                        items = list(rows(source,normalized,start,end))
                    return source, items, None
                except Exception as e:
                    return source, [], type(e).__name__
            todo = {}
            for name in SOURCES:
                paper = name in ('Crossref','Europe PMC')
                if ('paper' if paper else 'event') not in kinds:
                    continue
                key = (name+' '+normalized+' '+start+' '+end) if paper else name
                hit = db.execute('SELECT t FROM refreshed WHERE k=?',(key,)).fetchone()
                if hit and time.time()-hit[0] < 6*3600:
                    providers.append(name+' (cache)')
                else:
                    todo[name]=key
            with ThreadPoolExecutor(4) as pool:
                for name, items, err in pool.map(refresh,todo):
                    if err:
                        warnings.append(f'{name} unavailable ({err}). Coverage is incomplete.')
                        continue
                    providers.append(name)
                    ingest(db,name,items)
                    with db:
                        db.execute('INSERT OR REPLACE INTO refreshed VALUES(?,?)',(todo[name],time.time()))
        citations = search(db,words,kinds,start,end,limit)
        total = db.execute('SELECT COUNT(*) FROM documents').fetchone()[0]
        edges = db.execute('SELECT COUNT(*) FROM edges').fetchone()[0]
    warnings.append('Local index of public sources. Ranking is not scientific confidence. Metadata alone cannot establish a claim.')
    if 'event' in kinds:
        warnings.append('News coverage is limited to indexed feeds. Dates refer to publication.')
    if not citations:
        warnings.append('No close matches in this index. Refine keywords or refresh sources.')
    args = dict(mode=mode, query=query, provider='public' if public else 'index', start_date=start,end_date=end, top_k=limit)
    summary = dict(args,source='local_index',keywords=normalized,count=len(citations),
                   indexed=total, edges=edges, refreshed_sources=providers)
    run = create_run_dir(cwd)
    out = run/'evidence.json'
    artifacts = dict(evidence_json=str(out))
    try:
        from oceangraph.evidence import normalize_evidence, merge_evidence, PAPER_SOURCE, NEWS_SOURCE
        doc = merge_evidence(*(normalize_evidence([dict(c,summary=c['snippet'],
                  graph_path=[c['id'],'cites',c['cites']] if c['cites'] else [])],
                  PAPER_SOURCE if c['kind']=='paper' else NEWS_SOURCE) for c in citations))
        summary['normalizer']='OceanGraph'
    except ImportError:
        doc = {'items':citations}
        summary['normalizer']='OceanGPT'
    out.write_text(json.dumps(doc,indent=2,ensure_ascii=False),encoding='utf8')
    if summary['normalizer'] == 'OceanGraph':
        from oceangraph.workspace import WorkspaceStore
        store = WorkspaceStore(run/'workspaces')
        workspace = store.create(goal=query, constraints={'published_by':end,'provider':args['provider']})
        info = dict(run_id=run.name, workspace_id=workspace.name, query=query, command='oceandsh '+mode,
                    status='completed',created_at=datetime.now(timezone.utc).isoformat(), constraints=args)
        (run/'metadata.json').write_text(json.dumps(info,ensure_ascii=False),encoding='utf-8')
        store.record_run(workspace.name,run)
        store.export(workspace.name,run/'workspace.json')
        artifacts.update(workspace_json=str(run/'workspace.json'), metadata_json=str(run/'metadata.json'))
        summary['workspace_id']=workspace.name
        summary['workspace_root']=str(workspace.parent)
    manifest = write_manifest(run,'oceangraph',args,outputs=list(artifacts.values()),summary=summary,warnings=warnings,
                              source_meta=dict(origin='local_index',providers=sorted({c['source'] for c in citations})))
    return dict(action='oceangraph',status='ok',artifacts=artifacts,manifest=manifest,summary=summary,
                warnings=warnings,citations=citations)
