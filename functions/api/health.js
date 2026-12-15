import { probeProviders } from '../../scripts/providers.mjs';

export async function onRequestGet() {
  try {
    const providers = await probeProviders();
    return new Response(
      JSON.stringify({
        checkedAt: new Date().toISOString(),
        providers
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}
