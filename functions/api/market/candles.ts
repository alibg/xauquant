import { handleCandlesRequest } from '../../../shared/marketApi.ts';

interface PagesContext {
  request: Request;
  env?: {
    TWELVEDATA_API_KEY?: string;
  };
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  try {
    const url = new URL(context.request.url);
    const result = await handleCandlesRequest(
      url.searchParams.get('symbol'),
      url.searchParams.get('interval'),
      url.searchParams.get('limit'),
      { twelveDataApiKey: context.env?.TWELVEDATA_API_KEY },
    );
    return Response.json(result.body, {
      status: result.status,
      headers: {
        'Cache-Control': result.cacheSeconds > 0 ? `public, max-age=${result.cacheSeconds}` : 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Candles endpoint error', isLive: false },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
    );
  }
}
