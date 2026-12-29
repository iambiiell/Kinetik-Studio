import { GoogleGenAI } from '@google/genai';
import { jsonResponse, methodNotAllowed, parseJsonBody, sanitizeString } from './_lib/http.mjs';

const DEFAULT_NEGATIVE = 'sem texto na tela, sem marca d’água, sem legendas embutidas';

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
      description:
        'Lista curta separada por vírgulas incluindo: sem texto na tela, sem marca d’água, sem legendas embutidas.',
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

let cachedClient = null;
let cachedApiKey = '';

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

function slugifyVoiceId(name) {
  const base = (name || 'personagem')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  return `v_${base || 'personagem'}_br_01`;
}

function extractLabeledField(text, labels) {
  const escaped = labels.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const regex = new RegExp(`(?:^|\\n)\\s*(?:[-*•]+\\s*)?(?:${escaped})\\s*[:\\-]\\s*([^\\n]+)`, 'i');
  const match = text.match(regex);
  return match ? match[1].trim() : '';
}

function parseCharacterFallback(text, current = null, mode = 'adjust') {
  const keepCurrent = mode !== 'create' && current && typeof current === 'object';
  const base = keepCurrent ? current : {};

  let name = extractLabeledField(text, ['nome do personagem', 'nome', 'name', 'personagem']);
  if (!name) {
    const named = text.match(/\b(?:chamado|chamada|nome\s+de|personagem)\s+([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+)?)/);
    if (named) name = named[1].trim();
  }

  let role = extractLabeledField(text, [
    'função / papel na narrativa',
    'funcao / papel na narrativa',
    'função / papel',
    'funcao / papel',
    'papel narrativo',
    'papel',
    'função',
    'funcao',
    'role',
    'arquétipo',
    'arquetipo',
  ]);
  if (!role) {
    const roleMatch = text.match(
      /\b(detetive|astrofísic[oa]|cientista|jornalista|professora?|médic[oa]|engenheir[oa]|apresentadora?|narradora?|protagonista|vilã?o|investigadora?|piloto|chef|arquiteta?|exploradora?|guerreir[oa])\b[^.,;\n]*/i
    );
    if (roleMatch) role = roleMatch[0].trim();
  }

  const physical = extractLabeledField(text, [
    'descrição física fixa',
    'descricao fisica fixa',
    'aparência',
    'aparencia',
    'descrição física',
    'descricao fisica',
    'físico',
    'fisico',
    'physicalDescription',
    'physical_description',
  ]);
  const style = extractLabeledField(text, [
    'prompt de estilo e vestimenta',
    'estilo e vestimenta',
    'estilo',
    'vestimenta',
    'roupa',
    'figurino',
    'stylePrompt',
    'style_prompt',
    'iluminação',
    'iluminacao',
  ]);
  const negative = extractLabeledField(text, [
    'negative prompt padrão',
    'negative prompt padrao',
    'prompt negativo',
    'negative prompt',
    'negative',
    'negativo',
    'negativePrompt',
    'negative_prompt',
    'evitar',
  ]);
  const voiceIdLabel = extractLabeledField(text, ['voice_id do provedor', 'voice_id', 'voiceId', 'id da voz']);
  const voiceNotes = extractLabeledField(text, [
    'notas de direção vocal',
    'notas de direcao vocal',
    'direção vocal',
    'direcao vocal',
    'notas de voz',
    'voz',
    'timbre',
    'voice',
    'voiceNotes',
    'voice_notes',
  ]);

  const resolvedName = sanitizeString(name || base.name, 120) || 'Personagem';
  const resolvedRole = sanitizeString(role || base.role, 180) || 'Protagonista da cena';
  const resolvedPhysical =
    sanitizeString(physical || (keepCurrent && base.physicalDescription ? `${base.physicalDescription} ${text}` : text), 1200);
  const resolvedStyle =
    sanitizeString(
      style ||
        base.stylePrompt ||
        'Figurino contemporâneo coerente com o contexto, iluminação cinematográfica natural e textura realista.',
      1200
    );
  const resolvedNegativeRaw = sanitizeString(negative || base.negativePrompt, 600);
  const resolvedNegative = resolvedNegativeRaw
    ? resolvedNegativeRaw.toLowerCase().includes('sem texto')
      ? resolvedNegativeRaw
      : `${resolvedNegativeRaw}, ${DEFAULT_NEGATIVE}`
    : DEFAULT_NEGATIVE;

  return {
    name: resolvedName,
    role: resolvedRole,
    physicalDescription: resolvedPhysical,
    stylePrompt: resolvedStyle,
    negativePrompt: resolvedNegative,
    voiceId:
      sanitizeString(voiceIdLabel || base.voiceId, 100)
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/^_+|_+$/g, '') || slugifyVoiceId(resolvedName),
    voiceNotes:
      sanitizeString(voiceNotes || base.voiceNotes, 600) ||
      'Voz natural em português brasileiro, dicção clara e ritmo equilibrado.',
  };
}

export async function handler(event) {
  const method = event?.httpMethod || 'POST';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }
  if (method !== 'POST') {
    return methodNotAllowed(['POST']);
  }

  const parsedBody = parseJsonBody(event);
  if (!parsedBody.ok) {
    return jsonResponse(400, { error: parsedBody.error });
  }

  const body = parsedBody.data;
  const text = sanitizeString(body.text ?? body.prompt, 2000);
  if (!text) {
    return jsonResponse(400, { error: 'Informe o texto descrevendo o personagem.' });
  }

  const mode = body.mode === 'create' ? 'create' : 'adjust';
  const current = body.currentCharacter && typeof body.currentCharacter === 'object' ? body.currentCharacter : null;

  const ai = getGeminiClient();
  if (!ai) {
    const character = parseCharacterFallback(text, current, mode);
    return jsonResponse(200, {
      ...character,
      character,
      source: 'fallback',
      fallbackReason: 'GEMINI_API_KEY não configurada; campos extraídos pelo analisador local.',
    });
  }

  const currentContext =
    mode !== 'create' && current && Object.keys(current).length > 0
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

  const userInput = currentContext
    ? `Atual: ${currentContext}\nAjuste pedido: ${text}\nAtualize preservando o que não foi alterado.`
    : `Descrição do novo personagem: ${text}`;

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction:
        'Diretor de arte do Kinetik Studio. Responda rápido e direto em PT-BR (voiceId em snake_case ASCII). ' +
        'Seja conciso e cinematográfico. Inclua sempre no negativePrompt: sem texto na tela, sem marca d’água, sem legendas embutidas.',
      input: userInput,
      store: false,
      generation_config: { thinking_level: 'minimal' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: CHARACTER_SCHEMA,
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      const character = parseCharacterFallback(text, current, mode);
      return jsonResponse(200, {
        ...character,
        character,
        source: 'fallback',
        fallbackReason: 'Resposta vazia da IA; campos extraídos pelo analisador local.',
      });
    }

    const parsed = JSON.parse(rawText);
    const character = {
      name: sanitizeString(parsed.name, 120),
      role: sanitizeString(parsed.role, 180),
      physicalDescription: sanitizeString(parsed.physicalDescription, 1200),
      stylePrompt: sanitizeString(parsed.stylePrompt, 1200),
      negativePrompt: sanitizeString(parsed.negativePrompt, 600) || DEFAULT_NEGATIVE,
      voiceId:
        sanitizeString(parsed.voiceId, 100)
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '') || slugifyVoiceId(parsed.name),
      voiceNotes: sanitizeString(parsed.voiceNotes, 600),
    };

    return jsonResponse(200, {
      ...character,
      character,
      source: 'ai',
    });
  } catch (err) {
    console.error('[Aiven /api/characters/generate] Erro IA, usando fallback:', err?.message || err);
    const character = parseCharacterFallback(text, current, mode);
    return jsonResponse(200, {
      ...character,
      character,
      source: 'fallback',
      fallbackReason: 'IA indisponível no momento; campos extraídos pelo analisador local.',
    });
  }
}
