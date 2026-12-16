import { fetchQuotes } from '../../scripts/providers.mjs';

function jsonResponse(data, status = 200, cacheSeconds = 0) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheSeconds > 0
      ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}, stale-while-revalidate=60`
      : 'no-store'
  };
  return new Response(JSON.stringify(data), { status, headers });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const rawSymbols = url.searchParams.get('symbols') || '';
  const symbols = rawSymbols
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40);

  if (symbols.length === 0) {
    return jsonResponse({ error: 'Missing symbols parameter' }, 400);
  }

  const primarySource = url.searchParams.get('source') || 'eastmoney';
  const failover = url.searchParams.get('failover') !== 'false';
  const customBaseUrl = url.searchParams.get('customUrl') || '';
  const bypassCache = url.searchParams.get('nocache') === '1';

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  if (cache && !bypassCache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  try {
    const result = await fetchQuotes(symbols, { primarySource, failover, customBaseUrl });
    const res = jsonResponse(result, 200, 15);
    if (cache && !bypassCache && Object.keys(result.quotes || {}).length > 0) {
      await cache.put(cacheKey, res.clone());
    }
    return res;
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
}
