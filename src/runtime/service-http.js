export function normalizeBase(raw) {
  const value = String(raw || '').trim();
  const url = URL.canParse(value) && new URL(value);
  if (!url || !/^https?:\/\//i.test(value) || url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Use a trusted HTTPS API base without credentials, query or fragment. HTTP is limited to localhost.');
  }
  return url.href.replace(/\/+$/, '');
}

export function failure(message, status = 502) {
  return Object.assign(new Error(message), { status });
}

export async function readJson(stream, maxBytes = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw failure('Service response too large.', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw failure('Expected a JSON response. Check the API base and service contract.'); }
}

// All destinations are derived from trusted settings and fixed routes. No signed links or redirects.
export async function request({ base, key }, path, { signal, method, body, binary, idempotency } = {}) {
  const abort = AbortSignal.timeout(binary ? 180000 : 25000);
  let res;
  try {
    res = await fetch(base + path, {
      method: method || (body ? 'POST' : 'GET'), redirect: 'error',
      signal: signal ? AbortSignal.any([signal, abort]) : abort,
      headers: { authorization: 'Bearer ' + key, accept: binary ? 'application/x-netcdf' : 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(idempotency ? { 'idempotency-key': idempotency } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    signal?.throwIfAborted();
    throw failure(abort.aborted ? 'Service timed out. Check job status before retrying.' : 'Connection failed. Check the API base, network or TLS.');
  }
  if (!res.ok || !res.body || res.status === 206) {
    await res.body?.cancel();
    const reason = {401: 'Key rejected', 403: 'Access denied', 404: 'Route or product not found',
      409: 'Job state changed', 429: 'Rate limit reached'}[res.status] || 'Service request failed';
    throw failure(reason + ' (HTTP ' + res.status + ').', res.status >= 400 ? res.status : 502);
  }
  if (binary) return res;
  const data = await readJson(res.body);
  if (!data || typeof data !== 'object' || data.ok === false || data.error) throw failure('Invalid service response.');
  const value = data.ok === true && data.data !== undefined ? data.data : data;
  if (value == null || (key.length >= 8 && JSON.stringify(value).includes(key))) throw failure('Service returned sensitive data.');
  return value;
}
