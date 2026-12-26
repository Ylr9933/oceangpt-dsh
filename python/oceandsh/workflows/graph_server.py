"""Scoped, read-only OceanGraph search API for the local DSH index.

Run python -m oceandsh.workflows.graph_server [OceanGraph CLI search arguments].
No daemon, external graph key, network refresh or saved credential is needed.
"""
from contextlib import closing, contextmanager
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
from threading import Thread

from .evidence_index import connect, search, tokens


def window(params):
    start, end = date(1800, 1, 1), date.today()
    period = params.get('time_range')
    if period:
        if re.fullmatch(r'\d{4}/\d{4}', period):
            start = date(int(period[:4]), 1, 1)
            end = min(end, date(int(period[-4:]), 12, 31))
        elif period in ('day', 'week', 'month', 'year'):
            start = end - timedelta(days={'day': 0, 'week': 6, 'month': 29, 'year': 364}[period])
        else:
            raise ValueError('Unsupported time range')
    if params.get('start_date'):
        start = max(start, date.fromisoformat(params['start_date']))
    if params.get('end_date'):
        end = min(end, date.fromisoformat(params['end_date']))
    if start > end:
        raise ValueError('Invalid date range')
    return start.isoformat(), end.isoformat()


def answer(db, payload, papers):
    if not isinstance(payload, dict) or not isinstance(payload.get('query'), str):
        raise ValueError()
    words = tokens(payload['query'])
    limit = payload.get('top_k', 6)
    if not words or len(payload['query']) > 1000 or type(limit) is not int or not 1 <= limit <= 100:
        raise ValueError()
    start, end = window(payload)
    results = search(db, words, ('paper' if papers else 'event',), start, end, min(limit, 20))
    for row in results:
        row['summary'] = row['snippet']
        row['graph_path'] = [row['id'], 'cites', row['cites']] if row['cites'] else []
        if papers:
            row['paper'] = dict(title=row['title'], doi=row.get('doi'), year=int(row['date'][:4]))
    meta = dict(provider='oceandsh_local_index', selected_count=len(results), start_date=start, end_date=end)
    if papers:
        return dict(route='selected_evidence' if results else 'no_evidence', evidence=results, meta=meta)
    return dict(route='selected_news' if results else 'no_news', news=results, meta=meta)


@contextmanager
def local_api(path=None):
    db_path = path or Path.home() / '.oceangpt' / 'papers-v1.sqlite3'
    key = secrets.token_urlsafe(32)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(10)

        def log_message(self, *args):
            pass

        def respond(self, status, data):
            body = json.dumps(data, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            self.respond(200 if self.path in ('/health', '/v1/health') else 404, {'provider':'oceandsh_local_index'})

        def do_POST(self):
            if self.path not in ('/v1/search', '/v1/search/news'):
                return self.respond(404, {})
            if not secrets.compare_digest(self.headers.get('Authorization','').encode(), ('Bearer ' + key).encode()):
                return self.respond(401, {})
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if length < 1 or length > 16384:
                    raise ValueError()
                params = json.loads(self.rfile.read(length))
                with closing(connect(db_path)) as db:
                    data = answer(db, params, self.path == '/v1/search')
            except (ValueError, TypeError, RecursionError):
                return self.respond(400, {'error': 'Invalid query, date range or result count'})
            self.respond(200, data)

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = Thread(target=server.serve_forever, kwargs={'poll_interval':.05}, daemon=True)
        thread.start()
        try:
            yield {'OCEANGRAPH_API_BASE_URL': f'http://127.0.0.1:{server.server_port}',
                   'OCEANGRAPH_API_KEY': key, 'NO_PROXY': '127.0.0.1', 'no_proxy':'127.0.0.1'}
        finally:
            server.shutdown()
            thread.join()


def main(args):
    if any(a.split('=')[0] in ('--api-key', '--base-url') for a in args):
        raise SystemExit('The local CLI manages its own endpoint and key.')
    with local_api() as config:
        return subprocess.call([sys.executable, '-m', 'oceangraph.cli', *args], env={**os.environ, **config})


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
