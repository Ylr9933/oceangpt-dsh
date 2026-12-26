/** Single-tenant reference gateway. The service binds to loopback by default. */
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { normalizeBase, request, failure, readJson } from '../src/runtime/service-http.js';
import { search } from '../src/runtime/graph-search.js';
import { forecastParams, searchParams } from '../src/runtime/ocean-services.js';

function upstream(base, key) {
  if (!base && !key) return null;
  if (!base || !key) throw new Error('Configure each upstream with both a base URL and a service credential.');
  return { base: normalizeBase(base), key };
}

export function createGateway(env = process.env) {
  const key = env.OCEANGPT_GATEWAY_KEY;
  if (!key || key.length < 16) throw new Error('Set a private OCEANGPT_GATEWAY_KEY of at least 16 characters.');
  const graph = upstream(env.OCEANGRAPH_API_BASE_URL, env.OCEANGRAPH_API_KEY);
  if (graph && !graph.base.endsWith('/v1')) graph.base += '/v1';
  const forecast = upstream(env.OCEANGPT_FORECAST_BASE, env.OCEANGPT_FORECAST_KEY);
  if (key === graph?.key || key === forecast?.key) throw new Error('Use distinct client and upstream credentials.');
  const expected = Buffer.from('Bearer ' + key);
  const capabilities = async signal => {
    const remote = forecast && await request(forecast, '/capabilities', { signal });
    if (remote && !Array.isArray(remote.models)) throw failure('Missing models.');
    return remote?.models || [];
  };
  return createServer(async (req, res) => {
    const controller = new AbortController();
    const { signal } = controller;
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    res.setHeader('cache-control', 'no-store');
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      const got = Buffer.from(req.headers.authorization || '');
      if (got.length !== expected.length || !timingSafeEqual(got, expected)) return send(401, { error: 'Unauthorized' });
      const path = req.url;
      const method = req.method;
      if (path === '/v1/capabilities' && method === 'GET') {
        let models = [];
        try { models = await capabilities(signal); }
        catch (err) { if (!graph) throw err; }
        return send(200, { knowledge: !!graph, models });
      }
      if (path === '/v1/knowledge/search' && method === 'POST' && graph) {
        return send(200, await search(graph, searchParams(await readJson(req, 32768)), signal));
      }
      if (forecast && method === 'POST' && ['/v1/forecasts/jobs','/v1/forecasts/query'].includes(path)) {
        const idempotency = req.headers['idempotency-key'];
        if (!/^[0-9a-f-]{36}$/i.test(idempotency || '')) return send(400, { error: 'Missing request ID' });
        const args = await readJson(req, 32768);
        const body = forecastParams({ ...args, mode: path.endsWith('/jobs') ? 'submit' : 'query' }, await capabilities(signal));
        return send(200, await request(forecast, path.slice(3), { body, signal, idempotency }));
      }
      const job = /^\/v1\/forecasts\/jobs\/[A-Za-z0-9_-]{1,128}(\/result)?$/.exec(path);
      if (!forecast || !job || !(method === 'GET' || (!job[1] && method === 'DELETE'))) {
        return send(404, { error: 'Unavailable service or route' });
      }
      const result = await request(forecast, path.slice(3), { signal, method, binary: !!job[1] });
      if (!job[1]) return send(200, result);
      const checksum = result.headers.get('x-checksum-sha256');
      if (checksum) res.setHeader('x-checksum-sha256', checksum);
      res.writeHead(200, { 'content-type': 'application/x-netcdf' });
      await pipeline(result.body, res, { signal });
    } catch (err) {
      if (res.headersSent || res.destroyed) return res.destroy();
      // Do not return server credentials or provider errors to clients.
      const status = err.status === 401 ? 502 : (err.status || 400);
      send(status, { error: 'Gateway request failed' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.OCEANGPT_GATEWAY_PORT || 8787);
  createGateway().listen(port, '127.0.0.1', () => console.log('Gateway listening on http://127.0.0.1:' + port + '/v1'));
}
