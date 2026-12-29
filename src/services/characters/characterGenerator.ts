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

const NON_NAME_STARTERS = new Set([
  'homem',
  'mulher',
  'jovem',
  'idoso',
  'idosa',
  'menino',
  'menina',
  'crianca',
  'garoto',
  'garota',
  'senhor',
  'senhora',
  'um',
  'uma',
  'ele',
  'ela',
  'deixe',
  'adicione',
  'troque',
  'ajuste',
  'mude',
  'coloque',
  'altere',
  'rejuvenesca',
  'envelheca',
  'crie',
  'novo',
  'nova',
  'estilo',
  'voz',
  'tom',
  'luz',
  'iluminacao',
  'sem',
  'com',
  'na',
  'no',
  'em',
  'para',
]);

function looksLikePersonName(candidate: string): boolean {
  const clean = candidate.replace(/^[-*•]+\s*/, '').trim();
  if (!clean || clean.length < 2 || clean.length > 56) return false;
  if (/[:\d.!?()[\]{}]/.test(clean)) return false;

  const words = clean.split(/\s+/);
  if (words.length < 1 || words.length > 5) return false;

  const firstNorm = stripAccents(words[0]).toLowerCase();
  if (NON_NAME_STARTERS.has(firstNorm)) return false;

  // Permite preposições curtas no meio do nome (ex.: "Helena de Albuquerque")
  const connectors = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  let capitalizedCount = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const wNorm = stripAccents(w).toLowerCase();
    if (i > 0 && connectors.has(wNorm)) continue;
    if (/^[A-ZÀ-Ú][a-zà-ú'-]*$/.test(w) || /^[A-ZÀ-Ú]{2,}$/.test(w)) {
      capitalizedCount++;
    } else {
      return false;
    }
  }
  return capitalizedCount >= 1;
}

const ROLE_KEYWORDS: { regex: RegExp; label: string }[] = [
  { regex: /\bdetetive\b/, label: 'Detetive' },
  { regex: /\binvestigador(?:a)?\b/, label: 'Investigador(a)' },
  { regex: /\bdelegad[oa]\b/, label: 'Delegado(a)' },
  { regex: /\bastrofisic[oa]\b/, label: 'Astrofísico(a)' },
  { regex: /\bastronom[oa]\b/, label: 'Astrônomo(a)' },
  { regex: /\bcientista\b/, label: 'Cientista' },
  { regex: /\bpesquisador(?:a)?\b/, label: 'Pesquisador(a)' },
  { regex: /\bapresentador(?:a)?\b/, label: 'Apresentador(a)' },
  { regex: /\bchef\b|\bcozinheir[oa]\b/, label: 'Chef de cozinha' },
  { regex: /\bmedica?\b|\bmedico\b|\bdoutor(?:a)?\b/, label: 'Médico(a)' },
  { regex: /\bprofessor(?:a)?\b/, label: 'Professor(a)' },
  { regex: /\bengenheir[oa]\b/, label: 'Engenheiro(a)' },
  { regex: /\barquitet[oa]\b/, label: 'Arquiteto(a)' },
  { regex: /\badvogad[oa]\b|\bpromotor(?:a)?\b|\bjuiz(?:a)?\b/, label: 'Jurista' },
  { regex: /\bjornalista\b|\breporter\b/, label: 'Jornalista' },
  { regex: /\bdiretor(?:a)?\b|\bprodutor(?:a)?\b/, label: 'Diretor(a)' },
  { regex: /\bescritor(?:a)?\b|\bautor(?:a)?\b/, label: 'Escritor(a)' },
  { regex: /\bhistoriador(?:a)?\b|\barqueolog[oa]\b/, label: 'Historiador(a)' },
  { regex: /\bbiolog[oa]\b|\boceanograf[oa]\b/, label: 'Biólogo(a)' },
  { regex: /\bpsicolog[oa]\b|\bterapeuta\b/, label: 'Psicólogo(a)' },
  { regex: /\bcurador(?:a)?\b/, label: 'Curador(a)' },
  { regex: /\bempresari[oa]\b|\bceo\b|\bfundador(?:a)?\b|\bexecutiv[oa]\b/, label: 'Empresário(a)' },
  { regex: /\bartist[ao]\b|\bfotograf[oa]\b|\bmusicist[ao]\b|\bmusic[oa]\b/, label: 'Artista' },
  { regex: /\bpilot[oa]\b|\bastronauta\b|\bcomandante\b|\bcapita[o]?\b/, label: 'Explorador(a) e piloto' },
  { regex: /\bagente\b|\bespia[o]?\b|\bhacker\b/, label: 'Agente' },
  { regex: /\bmentor(?:a)?\b|\bguia\b/, label: 'Mentor(a)' },
  { regex: /\bprotagonista\b/, label: 'Protagonista' },
  { regex: /\bantagonista\b|\bvila[o]?\b/, label: 'Antagonista' },
  { regex: /\bnarrador(?:a)?\b/, label: 'Narrador(a)' },
  { regex: /\bespecialista\b|\banalista\b|\bconsultor(?:a)?\b/, label: 'Especialista' },
];

interface UnlabeledSplit {
  name: string | null;
  role: string | null;
  bodyText: string;
}

function extractRoleFromSegment(segment: string): string | null {
  const clean = segment.replace(/^[-*•/|\s]+/, '').replace(/[.!?]+$/, '').trim();
  if (!clean) return null;

  // Remove prefixo de idade (ex.: "53 anos, astrofísica sênior" -> "astrofísica sênior")
  const withoutAge = clean
    .replace(/^(?:cerca\s+de\s+)?\d{1,3}\s+anos?\b[\s,;/|\-–—]*/i, '')
    .replace(/^(?:mulher|homem)\b[\s,;/|\-–—]*(?:de\s+)?(?:\d{1,3}\s+anos?\b[\s,;/|\-–—]*)?/i, '')
    .trim();

  const candidate = withoutAge || clean;
  const normCand = stripAccents(candidate).toLowerCase();

  // Se for uma frase curta contendo papel/profissão após a idade, preserva a expressão original
  const hasMatchedKeyword = ROLE_KEYWORDS.some((k) => k.regex.test(normCand));
  if (hasMatchedKeyword && candidate.length <= 70 && !candidate.includes('\n')) {
    // Recorta apenas o trecho até a primeira frase/pausa se vier junto com aparência física
    const shortPart = candidate
      .split(/\s*[;|]\s*|\.\s+|,\s+(?=(?:cabelo|olhos?|olhar|pele|rosto|barba|sorriso|usando|veste|com\s+voz|voz\s))/i)[0]
      .trim();
    if (shortPart && shortPart.length <= 64) {
      return capitalize(shortPart);
    }
  }

  const keywordHit = ROLE_KEYWORDS.find((k) => k.regex.test(normCand));
  if (keywordHit) return keywordHit.label;

  // Sem keyword conhecida, mas veio logo após "53 anos," ou "53 anos /" como sintagma curto (não aparência/voz)
  if (
    withoutAge &&
    withoutAge.length >= 3 &&
    withoutAge.length <= 45 &&
    !/(cabelo|olhos?|olhar|pele|rosto|barba|sorriso|voz|tom|sotaque|jaqueta|sobretudo|camisa|vestido|roupa|luz|paleta|lente)/i.test(
      normCand
    )
  ) {
    const shortPart = withoutAge.split(/[,;.\n]/)[0].trim();
    if (shortPart && shortPart.split(/\s+/).length <= 5) {
      return capitalize(shortPart);
    }
  }

  return null;
}

function parseUnlabeledBlock(text: string): UnlabeledSplit {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^[-*•]+\s+/, '').trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { name: null, role: null, bodyText: text };
  }

  // Caso A: primeira linha com separadores "/", "|", "—" ou " - " (ex.: "Helena Albuquerque / 53 anos / astrônoma...")
  const firstLine = lines[0];
  const sepParts = firstLine
    .split(/\s*(?:\/|\||—|–|\s+-\s+)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (sepParts.length >= 2 && looksLikePersonName(sepParts[0])) {
    const name = sepParts[0];
    const restParts = [...sepParts.slice(1), ...lines.slice(1)];
    let role: string | null = null;
    for (const seg of restParts.slice(0, 3)) {
      role = extractRoleFromSegment(seg);
      if (role) break;
    }
    return { name, role, bodyText: restParts.join('. ') };
  }

  // Caso B: múltiplas linhas onde a 1.ª linha é o nome e a 2.ª/3.ª contêm idade/papel
  if (lines.length >= 2 && looksLikePersonName(firstLine)) {
    const name = firstLine;
    const restLines = lines.slice(1);
    let role: string | null = null;
    for (const line of restLines.slice(0, 2)) {
      const subSegs = line
        .split(/\s*(?:\/|\||—|–|\s+-\s+)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const seg of subSegs) {
        role = extractRoleFromSegment(seg);
        if (role) break;
      }
      if (role) break;
    }
    return { name, role, bodyText: restLines.join('\n') };
  }

  // Caso C: linha única natural (ex.: "Helena Albuquerque, 53 anos, astrofísica...")
  const leadingMatch = text.match(
    /^([A-ZÀ-Ú][a-zà-ú'-]+(?:\s+(?:de|da|do|das|dos|[A-ZÀ-Ú][a-zà-ú'-]+)){0,3})\s*(?:,\s*|\(\s*)(?:\d{1,3}\s+anos|homem|mulher|jovem|idos[oa])/i
  );
  if (leadingMatch && looksLikePersonName(leadingMatch[1])) {
    const name = leadingMatch[1].trim();
    const rest = text.slice(leadingMatch[1].length).replace(/^[\s,():;\-–—/]+/, '').trim();
    const role = extractRoleFromSegment(rest);
    return { name, role, bodyText: rest || text };
  }

  const named = text.match(
    /(?:chamad[oa]|nome(?:ad[oa])?)\s+(?:de\s+)?([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+)?)/
  );
  if (named && looksLikePersonName(named[1])) {
    return { name: named[1].trim(), role: extractRoleFromSegment(text), bodyText: text };
  }

  return { name: null, role: null, bodyText: text };
}

/**
 * Detecta se o texto colado contém rótulos estruturados de ficha de personagem
 * (ex.: Nome:, Função:, Descrição física:, Estilo:, Voz:, etc.) ou um bloco
 * claro sem rótulo iniciando pelo nome (ex.: "Helena Albuquerque / 53 anos...").
 */
export function hasStructuredCharacterLabels(rawText: string): boolean {
  const clean = (rawText || '').trim();
  if (!clean) return false;
  const sections = extractStructuredSections(clean);
  if (Object.keys(sections).length >= 2 || (Boolean(sections.name) && clean.includes('\n'))) {
    return true;
  }
  const unlabeled = parseUnlabeledBlock(clean);
  return Boolean(unlabeled.name && (clean.includes('\n') || /[\/|—–]/.test(clean)));
}

function isPlaceholderName(value?: string): boolean {
  if (!value) return true;
  return PLACEHOLDER_NAMES.has(stripAccents(value).trim().toLowerCase());
}

function isPlaceholderRole(value?: string): boolean {
  if (!value) return true;
  return PLACEHOLDER_ROLES.has(stripAccents(value).trim().toLowerCase());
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
 * Fallback local determinístico: interpreta texto livre, bloco sem rótulos
 * (ex.: "Helena Albuquerque / 53 anos...") ou bloco com rótulos quando
 * /api/characters/generate retornar 404, timeout ou estiver indisponível.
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

  // 2) Heurísticas para blocos sem rótulos (ex.: 1.ª linha nome, 2.ª/3.ª idade/papel, ou "Nome / 53 anos...")
  const unlabeled =
    !labeledName && !labeledRole ? parseUnlabeledBlock(text) : { name: null, role: null, bodyText: text };
  const analysisText = labeledPhysical || unlabeled.bodyText || text;

  const matchedRole =
    unlabeled.role || ROLE_KEYWORDS.find((k) => k.regex.test(normText))?.label || null;

  const sentences = analysisText
    .split(/(?<=[.!?])\s+|\n+|\s*\/\s*/)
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
    unlabeled.name ||
    (keepName ? current!.name! : matchedRole ? matchedRole.split(/[ (]/)[0] : 'Personagem Principal');

  const keepRole = mode === 'adjust' && current?.role && !isPlaceholderRole(current.role);
  const resolvedRole =
    labeledRole ||
    (matchedRole ? capitalize(matchedRole) : keepRole ? current!.role! : 'Personagem narrativo');

  const physicalDescription =
    labeledPhysical ||
    (physicalParts.length > 0
      ? mode === 'adjust' && current?.physicalDescription && !unlabeled.name
        ? `${current.physicalDescription} ${physicalParts.join(' ')}`.trim()
        : physicalParts.join(' ')
      : mode === 'adjust' && current?.physicalDescription && !unlabeled.name
        ? `${current.physicalDescription} (${analysisText})`
        : analysisText);

  const stylePrompt =
    labeledStyle ||
    (styleParts.length > 0
      ? mode === 'adjust' && current?.stylePrompt && !unlabeled.name
        ? `${current.stylePrompt} ${styleParts.join(' ')}`.trim()
        : `${styleParts.join(' ')} Fotografia cinematográfica, lente 50mm, textura realista.`
      : mode === 'adjust' && current?.stylePrompt
        ? current.stylePrompt
        : `Estética cinematográfica coerente com a descrição: ${analysisText}`);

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
    (unlabeled.name && isCustomPlaceholderVoice
      ? `v_${toSlug(baseName, 12) || 'personagem'}_br_01`
      : !isCustomPlaceholderVoice
        ? currentVoiceId
        : `v_${toSlug(baseName, 12) || 'personagem'}_br_01`);

  return {
    name: labeledName || unlabeled.name ? baseName.trim() : capitalize(baseName),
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
