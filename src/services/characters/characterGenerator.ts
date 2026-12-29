export interface GeneratedCharacterFields {
  name: string;
  role: string;
  physicalDescription: string;
  stylePrompt: string;
  negativePrompt: string;
  voiceId: string;
  voiceNotes: string;
  usedLocalFallback?: boolean;
}

export interface GenerateCharacterRequest {
  prompt: string;
  text?: string;
  mode: 'create' | 'adjust';
  currentCharacter?: Partial<GeneratedCharacterFields>;
}

const DEFAULT_NEGATIVE = 'sem texto na tela, sem marca d’água, sem legendas embutidas';

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function toSlug(value: string, maxLen = 14): string {
  return stripAccents(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

function capitalize(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

const PLACEHOLDER_NAMES = new Set([
  'novo personagem',
  'personagem',
  'personagem principal',
]);

const PLACEHOLDER_ROLES = new Set([
  'papel narrativo',
  'personagem narrativo',
  'personagem',
]);

const LABEL_PATTERNS: { key: keyof GeneratedCharacterFields; regex: RegExp }[] = [
  {
    key: 'name',
    regex: /^(?:nome(?:\s+do\s+personagem)?|name|personagem)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'role',
    regex:
      /^(?:funcao(?:\s*\/\s*papel(?:\s+na\s+narrativa)?)?|papel(?:\s+narrativo|\s+na\s+narrativa)?|profissao|arquetipo|role)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'physicalDescription',
    regex:
      /^(?:descricao\s+fisica(?:\s+fixa)?|aparencia(?:\s+fisica)?|fisico|tracos\s+fisicos|physical\s*_?\s*description)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'stylePrompt',
    regex:
      /^(?:prompt\s+de\s+estilo(?:\s+e\s+vestimenta)?|estilo(?:\s+e\s+vestimenta)?|vestimenta|figurino|roupas?|iluminacao|style\s*_?\s*prompt|style)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'negativePrompt',
    regex:
      /^(?:negative\s*_?\s*prompt(?:\s+padrao)?|prompt\s+negativo(?:\s+padrao)?|negativo|evitar)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'voiceId',
    regex: /^(?:voice\s*_?\s*id(?:\s+do\s+provedor)?|id\s+da?\s+voz)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'voiceNotes',
    regex:
      /^(?:notas?\s+de\s+direcao\s+vocal|direcao\s+vocal|notas?\s+de\s+voz|voz|timbre|voice\s*_?\s*notes|voice)\s*[:\-]\s*(.*)$/i,
  },
];

function extractStructuredSections(rawText: string): Partial<Record<keyof GeneratedCharacterFields, string>> {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const sections: Partial<Record<keyof GeneratedCharacterFields, string[]>> = {};
  let activeKey: keyof GeneratedCharacterFields | null = null;

  for (const rawLine of lines) {
    const cleaned = rawLine.replace(/^[-*•]+\s+/, '').trim();
    if (!cleaned) {
      activeKey = null;
      continue;
    }

    const norm = stripAccents(cleaned);
    let matched = false;
    for (const def of LABEL_PATTERNS) {
      const m = norm.match(def.regex);
      if (m) {
        // Preserva acentos originais capturando após o separador `:` ou `-`
        const sepIdx = cleaned.search(/[:\-]/);
        const value = sepIdx >= 0 ? cleaned.slice(sepIdx + 1).trim() : '';
        activeKey = def.key;
        if (!sections[def.key]) sections[def.key] = [];
        if (value) sections[def.key]!.push(value);
        matched = true;
        break;
      }
    }

    if (!matched && activeKey) {
      sections[activeKey]!.push(cleaned);
    }
  }

  const out: Partial<Record<keyof GeneratedCharacterFields, string>> = {};
  for (const [k, parts] of Object.entries(sections) as [keyof GeneratedCharacterFields, string[]][]) {
    const joined = parts.join(' ').trim();
    if (joined) out[k] = joined;
  }
  return out;
}

/**
 * Detecta se o texto colado contém rótulos estruturados de ficha de personagem
 * (ex.: Nome:, Função:, Descrição física:, Estilo:, Voz:, etc.).
 */
export function hasStructuredCharacterLabels(rawText: string): boolean {
  const sections = extractStructuredSections(rawText || '');
  return Object.keys(sections).length >= 2 || (Boolean(sections.name) && rawText.includes('\n'));
}

function isPlaceholderName(value?: string): boolean {
  if (!value) return true;
  return PLACEHOLDER_NAMES.has(stripAccents(value).trim().toLowerCase());
}

function isPlaceholderRole(value?: string): boolean {
  if (!value) return true;
  return PLACEHOLDER_ROLES.has(stripAccents(value).trim().toLowerCase());
}

function extractInlineName(text: string): string | null {
  const named = text.match(
    /(?:chamad[oa]|nome(?:ad[oa])?)\s+(?:de\s+)?([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+)?)/
  );
  if (named) return named[1].trim();

  // Ex.: "Carlos Mendes, 42 anos, detetive..."
  const leading = text.match(
    /^([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+){0,2})\s*,\s*(?:\d+\s+anos|homem|mulher|jovem|detetive|apresentador|chef|cientista|médic|jornalista)/i
  );
  if (leading) return leading[1].trim();

  return null;
}

function ensureDefaultNegative(raw: string): string {
  const clean = raw.trim();
  if (!clean) return DEFAULT_NEGATIVE;
  const norm = stripAccents(clean).toLowerCase();
  const additions: string[] = [];
  if (!norm.includes('sem texto')) additions.push('sem texto na tela');
  if (!norm.includes('marca d')) additions.push('sem marca d’água');
  if (!norm.includes('legenda')) additions.push('sem legendas embutidas');
  return additions.length > 0 ? `${clean}, ${additions.join(', ')}` : clean;
}

/**
 * Fallback local determinístico: interpreta texto livre ou bloco estruturado
 * quando /api/characters/generate retornar 404, timeout ou estiver indisponível.
 */
export function parseCharacterTextLocally(
  rawText: string,
  mode: 'create' | 'adjust',
  current?: Partial<GeneratedCharacterFields>
): GeneratedCharacterFields {
  const text = rawText.trim();
  const normText = stripAccents(text).toLowerCase();

  // 1) Extração estruturada por rótulos (suporta múltiplas linhas e aliases PT-BR/EN)
  const labeled = extractStructuredSections(text);
  const labeledName = labeled.name || null;
  const labeledRole = labeled.role || null;
  const labeledPhysical = labeled.physicalDescription || null;
  const labeledStyle = labeled.stylePrompt || null;
  const labeledNegative = labeled.negativePrompt || null;
  const labeledVoiceId = labeled.voiceId || null;
  const labeledVoiceNotes = labeled.voiceNotes || null;

  // 2) Heurísticas para texto natural em PT-BR
  const inlineName = extractInlineName(text);

  const roleKeywords: { regex: RegExp; label: string }[] = [
    { regex: /\bdetetive\b/, label: 'Detetive e narrador' },
    { regex: /\binvestigador(?:a)?\b/, label: 'Investigador(a)' },
    { regex: /\bapresentador(?:a)?\b/, label: 'Apresentador(a) principal' },
    { regex: /\bchef\b|\bcozinheir[oa]\b/, label: 'Chef e contador de histórias' },
    { regex: /\bastrofisic[oa]\b|\bcientista\b|\bpesquisador(?:a)?\b/, label: 'Pesquisador(a) e narrador(a)' },
    { regex: /\bmedica?\b|\bmedico\b|\bdoutor(?:a)?\b/, label: 'Médico(a) especialista' },
    { regex: /\breporter\b|\bjornalista\b/, label: 'Jornalista investigativo(a)' },
    { regex: /\bprofessor(?:a)?\b/, label: 'Professor(a) e educador(a)' },
    { regex: /\bengenheir[oa]\b/, label: 'Engenheiro(a) técnico(a)' },
    { regex: /\bpilot[oa]\b|\bastronauta\b/, label: 'Explorador(a) e piloto' },
    { regex: /\bnarrador(?:a)?\b/, label: 'Narrador(a) principal' },
  ];
  const matchedRole = roleKeywords.find((k) => k.regex.test(normText))?.label;

  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const styleCueRegex =
    /(jaqueta|sobretudo|camisa|terno|avental|sueter|vestido|jaleco|oculos|chapeu|luz|iluminacao|paleta|noir|minimalista|cinematografic|chuvoso|ambar|azul|lente|35mm|50mm|estilo|roupa|figurino)/i;
  const physicalCueRegex =
    /(anos?|mulher|homem|jovem|idos[oa]|cabelo|barba|olhos?|olhar|pele|rosto|sorriso|expressao|cansad[oa]|seren[oa]|moren[oa]|loiro|ruiv[oa]|grisalh[oa])/i;
  const voiceCueRegex = /(voz|tom|sotaque|grave|rouc[oa]|calma?|pausad[oa]|firme|suave|alegre|dinamic[oa]|acolhedor)/i;

  const physicalParts = sentences.filter((s) => physicalCueRegex.test(stripAccents(s)));
  const styleParts = sentences.filter((s) => styleCueRegex.test(stripAccents(s)));
  const voiceParts = sentences.filter((s) => voiceCueRegex.test(stripAccents(s)));

  const keepName = mode === 'adjust' && current?.name && !isPlaceholderName(current.name);
  const baseName =
    labeledName ||
    inlineName ||
    (keepName ? current!.name! : matchedRole ? matchedRole.split(' ')[0] : 'Personagem Principal');

  const keepRole = mode === 'adjust' && current?.role && !isPlaceholderRole(current.role);
  const resolvedRole =
    labeledRole ||
    (matchedRole ? capitalize(matchedRole) : keepRole ? current!.role! : 'Personagem narrativo');

  const physicalDescription =
    labeledPhysical ||
    (physicalParts.length > 0
      ? mode === 'adjust' && current?.physicalDescription
        ? `${current.physicalDescription} ${physicalParts.join(' ')}`.trim()
        : physicalParts.join(' ')
      : mode === 'adjust' && current?.physicalDescription
        ? `${current.physicalDescription} (${text})`
        : text);

  const stylePrompt =
    labeledStyle ||
    (styleParts.length > 0
      ? mode === 'adjust' && current?.stylePrompt
        ? `${current.stylePrompt} ${styleParts.join(' ')}`.trim()
        : `${styleParts.join(' ')} Fotografia cinematográfica, lente 50mm, textura realista.`
      : mode === 'adjust' && current?.stylePrompt
        ? current.stylePrompt
        : `Estética cinematográfica coerente com a descrição: ${text}`);

  const negativePrompt = ensureDefaultNegative(
    labeledNegative || current?.negativePrompt || DEFAULT_NEGATIVE
  );

  const voiceNotes =
    labeledVoiceNotes ||
    (voiceParts.length > 0
      ? voiceParts.join(' ')
      : current?.voiceNotes || 'Voz natural e clara em português brasileiro.');

  const currentVoiceId = current?.voiceId?.trim();
  const isCustomPlaceholderVoice = !currentVoiceId || /^v_custom_\d+$/i.test(currentVoiceId);
  const rawVoiceId =
    labeledVoiceId ||
    (!isCustomPlaceholderVoice ? currentVoiceId : `v_${toSlug(baseName, 12) || 'personagem'}_br_01`);

  return {
    name: capitalize(baseName),
    role: resolvedRole,
    physicalDescription: physicalDescription.slice(0, 1200),
    stylePrompt: stylePrompt.slice(0, 1200),
    negativePrompt: negativePrompt.slice(0, 600),
    voiceId: toSlug(rawVoiceId, 48) || 'v_personagem_br_01',
    voiceNotes: voiceNotes.slice(0, 600),
    usedLocalFallback: true,
  };
}

function readString(source: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = source[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function normalizeServerCharacter(
  data: Record<string, unknown>,
  fallback: Partial<GeneratedCharacterFields>
): GeneratedCharacterFields | null {
  const source =
    data.character && typeof data.character === 'object'
      ? (data.character as Record<string, unknown>)
      : data;
  const nestedVoice =
    source.voice && typeof source.voice === 'object'
      ? (source.voice as Record<string, unknown>)
      : {};

  const name = readString(source, 'name', 'nome');
  const role = readString(source, 'role', 'papel', 'funcao');
  const physicalDescription = readString(
    source,
    'physicalDescription',
    'physical_description',
    'descricaoFisica',
    'descricao_fisica',
    'description'
  );
  const stylePrompt = readString(
    source,
    'stylePrompt',
    'style_prompt',
    'estilo'
  );
  const negativePrompt = readString(
    source,
    'negativePrompt',
    'negative_prompt',
    'promptNegativo'
  );
  const voiceId =
    readString(source, 'voiceId', 'voice_id') ||
    readString(nestedVoice, 'voiceId', 'voice_id');
  const voiceNotes =
    readString(source, 'voiceNotes', 'voice_notes', 'notasVoz') ||
    readString(nestedVoice, 'notes', 'voiceNotes', 'voice_notes');

  if (!name && !physicalDescription && !stylePrompt && !role) {
    return null;
  }

  return {
    name: name || fallback.name || 'Personagem',
    role: role || fallback.role || 'Personagem narrativo',
    physicalDescription: physicalDescription || fallback.physicalDescription || '',
    stylePrompt: stylePrompt || fallback.stylePrompt || '',
    negativePrompt: ensureDefaultNegative(
      negativePrompt || fallback.negativePrompt || DEFAULT_NEGATIVE
    ),
    voiceId:
      voiceId ||
      fallback.voiceId ||
      `v_${toSlug(name || 'personagem', 12) || 'personagem'}_br_01`,
    voiceNotes: voiceNotes || fallback.voiceNotes || '',
    usedLocalFallback: false,
  };
}

const GENERATE_TIMEOUT_MS = 5000;

export async function generateCharacterFromText(
  payload: GenerateCharacterRequest
): Promise<GeneratedCharacterFields> {
  const text = (payload.text ?? payload.prompt ?? '').trim();

  // Blocos estruturados com rótulos são preenchidos instantaneamente pelo parser local
  if (hasStructuredCharacterLabels(text)) {
    return parseCharacterTextLocally(text, payload.mode, payload.currentCharacter);
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), GENERATE_TIMEOUT_MS);

  try {
    const response = await fetch('/api/characters/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        text,
        prompt: text,
        mode: payload.mode,
        currentCharacter: payload.currentCharacter,
      }),
    });

    if (response.ok) {
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const normalized = normalizeServerCharacter(data, payload.currentCharacter || {});
      if (normalized) {
        return normalized;
      }
    }

    // Fallback local silencioso para 404, timeout ou indisponibilidade do endpoint serverless
    return parseCharacterTextLocally(text, payload.mode, payload.currentCharacter);
  } catch {
    return parseCharacterTextLocally(text, payload.mode, payload.currentCharacter);
  } finally {
    window.clearTimeout(timer);
  }
}
