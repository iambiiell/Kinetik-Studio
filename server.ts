import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const CHARACTER_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Nome completo curto.' },
    role: { type: 'string', description: 'Papel narrativo em 1 frase curta.' },
    physicalDescription: {
      type: 'string',
      description: 'Aparência física fixa concisa (idade, rosto, cabelo, pele, expressão).',
    },
    stylePrompt: {
      type: 'string',
      description: 'Vestimenta, paleta e iluminação cinematográfica em 1-2 frases.',
    },
    negativePrompt: {
      type: 'string',
      description: 'Lista curta separada por vírgulas incluindo: sem texto na tela, sem marca d’água, sem legendas embutidas.',
    },
    voiceId: {
      type: 'string',
      description: 'ID snake_case ASCII curto (ex.: v_marcos_br_01).',
    },
    voiceNotes: {
      type: 'string',
      description: 'Timbre, ritmo e tom da voz em 1 frase curta.',
    },
  },
  required: [
    'name',
    'role',
    'physicalDescription',
    'stylePrompt',
    'negativePrompt',
    'voiceId',
    'voiceNotes',
  ],
};

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

let cachedGeminiClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    return null;
  }
  if (!cachedGeminiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedGeminiClient;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/characters/generate', async (req: Request, res: Response) => {
    const prompt = sanitizeString(req.body?.prompt, 2000);
    const mode = req.body?.mode === 'create' ? 'create' : 'adjust';
    const current = req.body?.currentCharacter;

    if (!prompt) {
      res.status(400).json({ error: 'Descreva como você quer o personagem antes de gerar.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada neste ambiente. Verifique o painel Settings > Secrets.',
      });
      return;
    }

    const currentContext =
      mode === 'adjust' && current && typeof current === 'object'
        ? JSON.stringify({
            name: sanitizeString(current.name, 120),
            role: sanitizeString(current.role, 180),
            physicalDescription: sanitizeString(current.physicalDescription, 800),
            stylePrompt: sanitizeString(current.stylePrompt, 800),
            negativePrompt: sanitizeString(current.negativePrompt, 400),
            voiceId: sanitizeString(current.voiceId, 100),
            voiceNotes: sanitizeString(current.voiceNotes, 400),
          })
        : '';

    const userInput =
      mode === 'adjust' && currentContext
        ? `Atual: ${currentContext}\nAjuste pedido: ${prompt}\nAtualize preservando o que não foi alterado.`
        : `Descrição do novo personagem: ${prompt}`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction:
          'Diretor de arte do Kinetik Studio. Responda rápido e direto em PT-BR (voiceId em snake_case ASCII). ' +
          'Seja conciso e cinematográfico. Inclua sempre no negativePrompt: sem texto na tela, sem marca d’água, sem legendas embutidas.',
        input: userInput,
        store: false,
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: CHARACTER_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({
          error: 'O modelo não retornou dados estruturados para este personagem. Tente novamente.',
        });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const character = {
        name: sanitizeString(parsed.name, 120),
        role: sanitizeString(parsed.role, 180),
        physicalDescription: sanitizeString(parsed.physicalDescription, 1200),
        stylePrompt: sanitizeString(parsed.stylePrompt, 1200),
        negativePrompt:
          sanitizeString(parsed.negativePrompt, 600) ||
          'sem texto na tela, sem marca d’água, sem legendas embutidas',
        voiceId:
          sanitizeString(parsed.voiceId, 100)
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, '_')
            .replace(/^_+|_+$/g, '') || 'v_personagem_br_01',
        voiceNotes: sanitizeString(parsed.voiceNotes, 600),
      };

      res.json({ character });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro desconhecido ao gerar personagem.';
      console.error('[Kinetik Studio] Erro em /api/characters/generate:', msg);

      const status =
        msg.includes('API_KEY_INVALID') || msg.includes('400')
          ? 400
          : msg.includes('PERMISSION_DENIED') || msg.includes('403')
            ? 403
            : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
              ? 429
              : 500;

      res.status(status).json({
        error:
          status === 403 || status === 400
            ? 'Não foi possível validar a chave da API Gemini. Verifique Settings > Secrets.'
            : status === 429
              ? 'Limite de requisições atingido temporariamente. Aguarde alguns instantes e tente novamente.'
              : 'Falha ao gerar o personagem com IA. Tente novamente em instantes.',
      });
    }
  });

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
