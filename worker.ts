import { handleCandlesRequest, handleDepthRequest, handleQuoteRequest, handleTradesRequest } from './shared/marketApi.ts';

interface WorkerEnv {
  TWELVEDATA_API_KEY?: string;
  ASSETS: {
    fetch(input: Request | string): Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET') {
      if (url.pathname === '/api/health') {
        return Response.json(
          { ok: true, time: new Date().toISOString() },
          { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
        );
      }

      if (url.pathname === '/api/market/candles') {
        const result = await handleCandlesRequest(
          url.searchParams.get('symbol'),
          url.searchParams.get('interval'),
          url.searchParams.get('limit'),
          { twelveDataApiKey: env.TWELVEDATA_API_KEY },
        );
        return Response.json(result.body, {
          status: result.status,
          headers: {
            'Cache-Control': result.cacheSeconds > 0
              ? `public, max-age=${result.cacheSeconds}, s-maxage=${result.cacheSeconds}`
              : 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      if (url.pathname === '/api/market/quote') {
        const result = await handleQuoteRequest(url.searchParams.get('symbol'), {
          twelveDataApiKey: env.TWELVEDATA_API_KEY,
        });
        return Response.json(result.body, {
          status: result.status,
          headers: {
            'Cache-Control': result.cacheSeconds > 0
              ? `public, max-age=${result.cacheSeconds}, s-maxage=${result.cacheSeconds}`
              : 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      if (url.pathname === '/api/market/depth') {
        const result = await handleDepthRequest(url.searchParams.get('symbol'), {
          twelveDataApiKey: env.TWELVEDATA_API_KEY,
        });
        return Response.json(result.body, {
          status: result.status,
          headers: {
            'Cache-Control': result.cacheSeconds > 0
              ? `public, max-age=${result.cacheSeconds}, s-maxage=${result.cacheSeconds}`
              : 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      if (url.pathname === '/api/market/trades') {
        const result = await handleTradesRequest(url.searchParams.get('symbol'), {
          twelveDataApiKey: env.TWELVEDATA_API_KEY,
        });
        return Response.json(result.body, {
          status: result.status,
          headers: {
            'Cache-Control': result.cacheSeconds > 0
              ? `public, max-age=${result.cacheSeconds}, s-maxage=${result.cacheSeconds}`
              : 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
    }

    if (url.pathname.startsWith('/api/')) {
      return Response.json(
        { error: 'Not Found' },
        {
          status: 404,
          headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
        },
      );
    }

    return env.ASSETS.fetch(request);
  },
};
