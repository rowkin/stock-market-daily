import { fetchKline } from '../../scripts/providers.mjs';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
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

  try {
    const result = await fetchKline(symbol, { days, primarySource, failover });
    return jsonResponse(result);
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
}
