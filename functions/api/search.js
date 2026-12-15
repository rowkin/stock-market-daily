import { searchStocks } from '../../scripts/providers.mjs';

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
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) {
    return jsonResponse({ items: [] });
  }

  const primarySource = url.searchParams.get('source') || 'eastmoney';
  const failover = url.searchParams.get('failover') !== 'false';

  try {
    const result = await searchStocks(q, { primarySource, failover });
    return jsonResponse(result);
  } catch (err) {
    return jsonResponse({ error: err.message, items: [] }, 500);
  }
}
