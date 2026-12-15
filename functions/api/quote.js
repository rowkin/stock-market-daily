import { fetchQuotes } from '../../scripts/providers.mjs';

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

  try {
    const result = await fetchQuotes(symbols, { primarySource, failover, customBaseUrl });
    return jsonResponse(result);
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
}
