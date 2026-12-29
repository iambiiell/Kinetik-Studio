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

function extractLabeledField(lines: string[], pattern: RegExp): string | null {
  for (const line of lines) {
    const norm = stripAccents(line);
    if (pattern.test(norm)) {
      const idx = line.indexOf(':');
      if (idx >= 0) {
        const val = line.slice(idx + 1).trim();
        if (val) return val;
      }
    }
  }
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
 * quando /api/characters/generate retornar 404 ou estiver indisponível.
 */
export function parseCharacterTextLocally(
  rawText: string,
  mode: 'create' | 'adjust',
  current?: Partial<GeneratedCharacterFields>
): GeneratedCharacterFields {
  const text = rawText.trim();
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^[-*•]+\s+/, '').trim())
    .filter(Boolean);

  const normText = stripAccents(text).toLowerCase();

  // 1) Tenta extração por rótulos explícitos
  const labeledName = extractLabeledField(lines, /^nome\s*:/i);
  const labeledRole = extractLabeledField(lines, /^(?:papel|funcao|profissao|role)\s*:/i);
  const labeledPhysical = extractLabeledField(
    lines,
    /^(?:descricao\s*fisica|fisico|aparencia|physical\s*description)\s*:/i
  );
  const labeledStyle = extractLabeledField(
    lines,
    /^(?:estilo|figurino|vestimenta|style\s*prompt|style)\s*:/i
  );
  const labeledNegative = extractLabeledField(lines, /^(?:negative\s*prompt|negativo)\s*:/i);
  const labeledVoiceId = extractLabeledField(lines, /^voice[\s_]?id\s*:/i);
  const labeledVoiceNotes = extractLabeledField(lines, /^(?:voz|notas?\s*de?\s*voz|voice)\s*:/i);

  // 2) Heurísticas para texto natural em PT-BR
  const nameFromProse =
    text.match(/(?:chamad[oa]|nome(?:ad[oa])?)\s+(?:de\s+)?([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+)?)/) ??
    null;

  const roleKeywords: { regex: RegExp; label: string }[] = [
    { regex: /\bdetetive\b/, label: 'Detetive e narrador' },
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
  const voiceCueRegex = /(voz|tom|sotaque|grave|rouc[oa]|calma?|pausad[oa]|firme|suave|alegre|dinamic[oa])/i;

  const physicalParts = sentences.filter((s) => physicalCueRegex.test(stripAccents(s)));
  const styleParts = sentences.filter((s) => styleCueRegex.test(stripAccents(s)));
  const voiceParts = sentences.filter((s) => voiceCueRegex.test(stripAccents(s)));

  const baseName =
    labeledName ||
    nameFromProse?.[1] ||
    (mode === 'adjust' && current?.name ? current.name : matchedRole ? matchedRole.split(' ')[0] : 'Personagem Principal');

  const resolvedRole =
    labeledRole ||
    (matchedRole ? capitalize(matchedRole) : mode === 'adjust' && current?.role ? current.role : 'Personagem narrativo');

  const physicalDescription =
    labeledPhysical ||
    (physicalParts.length > 0
      ? mode === 'adjust' && current?.physicalDescription && !labeledPhysical
        ? `${current.physicalDescription} Ajuste: ${physicalParts.join(' ')}`
        : physicalParts.join(' ')
      : mode === 'adjust' && current?.physicalDescription
        ? `${current.physicalDescription} (${text})`
        : text);

  const stylePrompt =
    labeledStyle ||
    (styleParts.length > 0
      ? mode === 'adjust' && current?.stylePrompt
        ? `${current.stylePrompt} Ajuste visual: ${styleParts.join(' ')}`
        : `${styleParts.join(' ')} Fotografia cinematográfica, lente 50mm, textura realista.`
      : mode === 'adjust' && current?.stylePrompt
        ? `${current.stylePrompt} Ajuste: ${text}`
        : `Estética cinematográfica coerente com a descrição: ${text}`);

  const negativePrompt = ensureDefaultNegative(
    labeledNegative || current?.negativePrompt || DEFAULT_NEGATIVE
  );

  const voiceNotes =
    labeledVoiceNotes ||
    (voiceParts.length > 0
      ? voiceParts.join(' ')
      : current?.voiceNotes || 'Voz natural e clara em português brasileiro.');

  const rawVoiceId =
    labeledVoiceId ||
    current?.voiceId?.trim() ||
    `v_${toSlug(baseName, 12) || 'personagem'}_br_01`;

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

function normalizeServerCharacter(
  data: Record<string, unknown>,
  fallback: Partial<GeneratedCharacterFields>
): GeneratedCharacterFields | null {
  const source =
    data.character && typeof data.character === 'object'
      ? (data.character as Record<string, unknown>)
      : data;

  const name = typeof source.name === 'string' ? source.name.trim() : '';
  const physicalDescription =
    typeof source.physicalDescription === 'string' ? source.physicalDescription.trim() : '';
  const stylePrompt = typeof source.stylePrompt === 'string' ? source.stylePrompt.trim() : '';

  if (!name && !physicalDescription && !stylePrompt) {
    return null;
  }

  return {
    name: name || fallback.name || 'Personagem',
    role:
      (typeof source.role === 'string' ? source.role.trim() : '') ||
      fallback.role ||
      'Personagem narrativo',
    physicalDescription: physicalDescription || fallback.physicalDescription || '',
    stylePrompt: stylePrompt || fallback.stylePrompt || '',
    negativePrompt: ensureDefaultNegative(
      (typeof source.negativePrompt === 'string' ? source.negativePrompt : '') ||
        fallback.negativePrompt ||
        DEFAULT_NEGATIVE
    ),
    voiceId:
      (typeof source.voiceId === 'string' ? source.voiceId.trim() : '') ||
      fallback.voiceId ||
      `v_${toSlug(name || 'personagem', 12) || 'personagem'}_br_01`,
    voiceNotes:
      (typeof source.voiceNotes === 'string' ? source.voiceNotes.trim() : '') ||
      fallback.voiceNotes ||
      '',
    usedLocalFallback: false,
  };
}

export async function generateCharacterFromText(
  payload: GenerateCharacterRequest
): Promise<GeneratedCharacterFields> {
  const text = (payload.text ?? payload.prompt ?? '').trim();

  try {
    const response = await fetch('/api/characters/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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

    // Fallback local silencioso para 404 ou indisponibilidade do endpoint serverless
    return parseCharacterTextLocally(text, payload.mode, payload.currentCharacter);
  } catch {
    return parseCharacterTextLocally(text, payload.mode, payload.currentCharacter);
  }
}
