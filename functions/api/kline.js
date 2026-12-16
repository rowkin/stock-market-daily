import { fetchKline } from '../../scripts/providers.mjs';

function jsonResponse(data, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheSeconds > 0
        ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}, stale-while-revalidate=600`
        : 'no-store'
    }
  });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get('symbol') || '').trim();
  if (!symbol) {
    return jsonResponse({ error: 'Missing symbol parameter' }, 400);
  }

  const days = Math.min(Math.max(Number(url.searchParams.get('days') || 60), 5), 250);
  const primarySource = url.searchParams.get('source') || 'eastmoney';
  const failover = url.searchParams.get('failover') !== 'false';

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  try {
    const result = await fetchKline(symbol, { days, primarySource, failover });
    const res = jsonResponse(result, 200, 300);
    if (cache && result?.bars?.length) {
      await cache.put(cacheKey, res.clone());
    }
    return res;
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
}
