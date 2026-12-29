import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handler as assetsHandler } from './netlify/functions/assets.mjs';
import { handler as authLoginHandler } from './netlify/functions/auth-login.mjs';
import { handler as authLogoutHandler } from './netlify/functions/auth-logout.mjs';
import { handler as authMeHandler } from './netlify/functions/auth-me.mjs';
import { handler as authRegisterHandler } from './netlify/functions/auth-register.mjs';
import { handler as charactersGenerateHandler } from './netlify/functions/characters-generate.mjs';
import { handler as charactersHandler } from './netlify/functions/characters.mjs';
import { handler as healthHandler } from './netlify/functions/health.mjs';
import { handler as projectsHandler } from './netlify/functions/projects.mjs';
import { handler as scenesHandler } from './netlify/functions/scenes.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

type NetlifyEvent = {
  httpMethod: string;
  queryStringParameters: Record<string, string>;
  body: string | null;
  headers: Record<string, string>;
  isBase64Encoded: boolean;
};

type NetlifyResponse = {
  statusCode: number;
  headers?: Record<string, string>;
  body?: string;
};

function adaptHandler(fn: (event: NetlifyEvent) => Promise<NetlifyResponse | undefined>) {
  return async (req: Request, res: Response) => {
    const queryStringParameters: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.query || {})) {
      if (typeof value === 'string') {
        queryStringParameters[key] = value;
      } else if (Array.isArray(value) && typeof value[0] === 'string') {
        queryStringParameters[key] = value[0];
      }
    }

    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers || {})) {
      if (typeof value === 'string') headers[key] = value;
    }

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    const event: NetlifyEvent = {
      httpMethod: req.method,
      queryStringParameters,
      body: hasBody && req.body && Object.keys(req.body).length > 0 ? JSON.stringify(req.body) : null,
      headers,
      isBase64Encoded: false,
    };

    try {
      const result = await fn(event);
      if (!result) {
        res.status(500).json({ ok: false, error: 'Resposta vazia do handler.' });
        return;
      }
      if (result.headers) {
        for (const [header, value] of Object.entries(result.headers)) {
          res.setHeader(header, value);
        }
      }
      res.status(result.statusCode || 200).send(result.body ?? '');
    } catch (err) {
      console.error(`[Kinetik Studio] Erro na rota ${req.path}:`, err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro interno ao processar a requisição.' });
    }
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.all('/api/health', adaptHandler(healthHandler));
  app.all('/api/auth/register', adaptHandler(authRegisterHandler));
  app.all('/api/auth/login', adaptHandler(authLoginHandler));
  app.all('/api/auth/logout', adaptHandler(authLogoutHandler));
  app.all('/api/auth/me', adaptHandler(authMeHandler));
  app.all('/api/projects', adaptHandler(projectsHandler));
  app.all('/api/characters/generate', adaptHandler(charactersGenerateHandler));
  app.all('/api/characters', adaptHandler(charactersHandler));
  app.all('/api/scenes', adaptHandler(scenesHandler));
  app.all('/api/assets', adaptHandler(assetsHandler));

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) return next();
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Kinetik Studio] Servidor ativo em http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Kinetik Studio] Falha ao iniciar servidor:', err);
  process.exit(1);
});
