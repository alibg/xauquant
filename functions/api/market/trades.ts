import { handleTradesRequest } from '../../../shared/marketApi.ts';

interface PagesContext {
  request: Request;
  env?: {
    TWELVEDATA_API_KEY?: string;
  };
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const url = new URL(context.request.url);
  const result = await handleTradesRequest(url.searchParams.get('symbol'), {
    twelveDataApiKey: context.env?.TWELVEDATA_API_KEY,
  });
  return Response.json(result.body, {
    status: result.status,
    headers: {
      'Cache-Control': result.cacheSeconds > 0 ? `public, max-age=${result.cacheSeconds}` : 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
