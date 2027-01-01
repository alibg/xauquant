import { handleCandlesRequest, handleDepthRequest, handleQuoteRequest, handleTradesRequest } from './shared/marketApi.ts';
import { handleCalendarRequest } from './shared/newsCalendar.ts';
import { handleMacroRequest } from './shared/macroData.ts';

interface WorkerEnv {
  TWELVEDATA_API_KEY?: string;
  ASSETS: {
    fetch(input: Request | string): Promise<Response>;
  };
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function jsonResponse(body: unknown, status: number, cacheSeconds = 0): Response {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': cacheSeconds > 0 ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}` : 'no-store',
      ...SECURITY_HEADERS,
    },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, {
        status: 204,
        headers: { 'Cache-Control': 'no-store', ...SECURITY_HEADERS },
      });
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname.startsWith('/api/')) {
      try {
        if (url.pathname === '/api/health') {
          return jsonResponse({ ok: true, time: new Date().toISOString() }, 200, 0);
        }

        if (url.pathname === '/api/market/candles') {
          const result = await handleCandlesRequest(
            url.searchParams.get('symbol'),
            url.searchParams.get('interval'),
            url.searchParams.get('limit'),
            { twelveDataApiKey: env.TWELVEDATA_API_KEY },
          );
          return jsonResponse(result.body, result.status, result.cacheSeconds);
        }

        if (url.pathname === '/api/market/quote') {
          const result = await handleQuoteRequest(url.searchParams.get('symbol'), {
            twelveDataApiKey: env.TWELVEDATA_API_KEY,
          });
          return jsonResponse(result.body, result.status, result.cacheSeconds);
        }

        if (url.pathname === '/api/market/depth') {
          const result = await handleDepthRequest(url.searchParams.get('symbol'), {
            twelveDataApiKey: env.TWELVEDATA_API_KEY,
          });
          return jsonResponse(result.body, result.status, result.cacheSeconds);
        }

        if (url.pathname === '/api/market/trades') {
          const result = await handleTradesRequest(url.searchParams.get('symbol'), {
            twelveDataApiKey: env.TWELVEDATA_API_KEY,
          });
          return jsonResponse(result.body, result.status, result.cacheSeconds);
        }

        if (url.pathname === '/api/calendar') {
          const result = await handleCalendarRequest();
          return jsonResponse(result.body, result.status, result.cacheSeconds);
        }

        if (url.pathname === '/api/macro') {
          const result = await handleMacroRequest();
          return jsonResponse(result.body, result.status, result.cacheSeconds);
        }

        return jsonResponse({ error: 'Not Found' }, 404, 0);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Worker API error';
        return jsonResponse({ error: message, isLive: false }, 503, 0);
      }
    }

    if (url.pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Method Not Allowed' }, 405, 0);
    }

    if (env.ASSETS) {
      const res = await env.ASSETS.fetch(request);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        headers.set(k, v);
      }
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    }
    return new Response('Assets binding not configured', {
      status: 500,
      headers: { ...SECURITY_HEADERS },
    });
  },
};
