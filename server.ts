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

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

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

async function startServer(): Promise<void> {
  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.all('/api/*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json({ error: 'API endpoint not found' });
    });
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (indexFile.startsWith(distDir + path.sep) && fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ALI GOLD QUANT server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
