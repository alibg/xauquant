import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { handleCandlesRequest, handleDepthRequest, handleQuoteRequest, handleTradesRequest } from './shared/marketApi.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readCliFlag(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const eqArg = process.argv.find((arg) => arg.startsWith(prefix));
  return eqArg ? eqArg.slice(prefix.length) : undefined;
}

const PORT =
  Number.parseInt(readCliFlag('--port') ?? process.env.PORT ?? '3000', 10) || 3000;
const HOST = readCliFlag('--host') ?? process.env.HOST ?? '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';
const HMR_DISABLED = process.env.DISABLE_HMR === 'true';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));
app.use((_req: Request, res: Response, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/market/candles', async (req: Request, res: Response) => {
  try {
    const result = await handleCandlesRequest(
      typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
      typeof req.query.interval === 'string' ? req.query.interval : undefined,
      typeof req.query.limit === 'string' ? req.query.limit : undefined,
      { twelveDataApiKey: process.env.TWELVEDATA_API_KEY },
    );
    res.setHeader(
      'Cache-Control',
      result.cacheSeconds > 0 ? `public, max-age=${result.cacheSeconds}` : 'no-store',
    );
    res.status(result.status).json(result.body);
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: err instanceof Error ? err.message : 'Candles endpoint error', isLive: false });
  }
});

app.get('/api/market/quote', async (req: Request, res: Response) => {
  try {
    const result = await handleQuoteRequest(
      typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
      { twelveDataApiKey: process.env.TWELVEDATA_API_KEY },
    );
    res.setHeader(
      'Cache-Control',
      result.cacheSeconds > 0 ? `public, max-age=${result.cacheSeconds}` : 'no-store',
    );
    res.status(result.status).json(result.body);
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: err instanceof Error ? err.message : 'Quote endpoint error', isLive: false });
  }
});

app.get('/api/market/depth', async (req: Request, res: Response) => {
  try {
    const result = await handleDepthRequest(
      typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
      { twelveDataApiKey: process.env.TWELVEDATA_API_KEY },
    );
    res.setHeader(
      'Cache-Control',
      result.cacheSeconds > 0 ? `public, max-age=${result.cacheSeconds}` : 'no-store',
    );
    res.status(result.status).json(result.body);
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: err instanceof Error ? err.message : 'Depth endpoint error', isLive: false });
  }
});

app.get('/api/market/trades', async (req: Request, res: Response) => {
  try {
    const result = await handleTradesRequest(
      typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
      { twelveDataApiKey: process.env.TWELVEDATA_API_KEY },
    );
    res.setHeader(
      'Cache-Control',
      result.cacheSeconds > 0 ? `public, max-age=${result.cacheSeconds}` : 'no-store',
    );
    res.status(result.status).json(result.body);
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: err instanceof Error ? err.message : 'Trades endpoint error', isLive: false });
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection in server:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception in server:', err);
});

async function startServer(): Promise<void> {
  const httpServer = http.createServer(app);
  let viteClose: (() => Promise<void>) | null = null;

  httpServer.on('clientError', (err: NodeJS.ErrnoException, socket) => {
    if (err.code === 'ECONNRESET' || !socket.writable) return;
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.resolve(distDir, 'index.html');
  const serveBuiltDist = IS_PROD || (HMR_DISABLED && fs.existsSync(distIndex));

  if (!serveBuiltDist) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        ws: HMR_DISABLED ? false : { server: httpServer },
        hmr: HMR_DISABLED ? false : undefined,
      },
      appType: 'spa',
    });
    viteClose = () => vite.close();
    app.use(vite.middlewares);
  } else {
    app.all('/api/*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json({ error: 'API endpoint not found' });
    });
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      }),
    );
    app.get('*', (_req: Request, res: Response) => {
      if (distIndex.startsWith(distDir + path.sep) && fs.existsSync(distIndex)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.sendFile(distIndex);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error('Express error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal Server Error' });
    }
  });

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    console.error('HTTP server error:', err);
    if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
      process.exit(1);
    }
  });

  const shutdown = () => {
    Promise.resolve(viteClose ? viteClose() : undefined)
      .catch(() => {})
      .finally(() => {
        httpServer.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 1500).unref();
      });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  httpServer.listen(PORT, HOST, () => {
    console.log(`ALI GOLD QUANT server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
