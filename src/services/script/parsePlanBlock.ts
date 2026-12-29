export interface ParsedPlanBlock {
  shotCode?: string;
  timeRange?: string;
  durationSec?: number;
  cameraAction?: string;
  audioSfxMusic?: string;
  hasDialogue: boolean;
  promptDirection?: string;
  dialogueText: string;
  detectedFields: string[];
}

function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function parseTimestampToSeconds(ts: string): number | null {
  const parts = ts.trim().split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

export function formatTimeRangeFromDuration(startSec: number, durationSec: number): string {
  const fmt = (sec: number) => {
    const safe = Math.max(0, Math.round(sec));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  return `${fmt(startSec)}-${fmt(startSec + Math.max(1, durationSec))}`;
}

export function computeDurationFromTimeRange(timeRange: string): number | null {
  const match = timeRange.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—aà]+\s*(\d{1,2}:\d{2}(?::\d{2})?)/i);
  if (!match) return null;
  const start = parseTimestampToSeconds(match[1]);
  const end = parseTimestampToSeconds(match[2]);
  if (start === null || end === null || end <= start) return null;
  const diff = Math.round(end - start);
  return Math.max(1, Math.min(60, diff));
}

function isNoDialogueMarker(text: string): boolean {
  const norm = stripDiacritics(text).toLowerCase().trim();
  if (!norm) return false;
  return /\b(sem\s+dialogo|sem\s+fala|no\s+dialogue|without\s+dialogue|sem\s+narracao)\b/.test(norm);
}

type FieldKey =
  | 'shotCode'
  | 'timeRange'
  | 'durationSec'
  | 'cameraAction'
  | 'audioSfxMusic'
  | 'promptDirection'
  | 'dialogueText';

interface LabelMatcher {
  key: FieldKey;
  pattern: RegExp;
}

const LABEL_MATCHERS: LabelMatcher[] = [
  {
    key: 'shotCode',
    pattern: /^(?:plano|shot|codigo(?:\s+do\s+plano)?|shot\s*code|cena)\s*[:\-]\s*(.+)$/i,
  },
  {
    key: 'timeRange',
    pattern: /^(?:tempo|intervalo|time\s*range|timestamp|minutagem|trecho)\s*[:\-]\s*(.+)$/i,
  },
  {
    key: 'durationSec',
    pattern: /^(?:duracao|duration|tempo\s+alvo)\s*[:\-]\s*(.+)$/i,
  },
  {
    key: 'cameraAction',
    pattern:
      /^(?:camera\s*\/?\s*acao|acao\s*(?:de\s*)?camera|acao\s*visual|camera\s*action|movimento\s*de\s*camera|camera|acao|action)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'audioSfxMusic',
    pattern:
      /^(?:audio\s*\/?\s*sfx\s*\/?\s*musica|audio\s*\/?\s*musica|sfx\s*\/?\s*musica|audio\s*sfx\s*music|som\s*\/?\s*musica|trilha\s*\/?\s*sfx|audio|sfx|musica|sound|music)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'promptDirection',
    pattern:
      /^(?:prompt\s*\/?\s*direcao|direcao\s*\/?\s*prompt|prompt\s*de\s*direcao|prompt\s*direction|prompt\s*visual|direcao|direction|prompt)\s*[:\-]\s*(.*)$/i,
  },
  {
    key: 'dialogueText',
    pattern:
      /^(?:dialogo|dialogue|fala|narracao|voice\s*over|vo|texto\s*da\s*fala|speech|line)\s*[:\-]\s*(.*)$/i,
  },
];

function cleanMarkdownLine(line: string): string {
  return line
    .replace(/^[-*•]+\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/^#+\s+/, '')
    .trim();
}

/**
 * Faz o parsing estruturado de um bloco de texto completo de plano/cena.
 * Reconhece cabeçalhos como "Plano 1.1 (00:00-00:08)" e rótulos em PT-BR ou EN.
 * Detecta automaticamente "Sem diálogo" / "No dialogue" marcando hasDialogue = false.
 */
export function parsePlanBlock(rawText: string): ParsedPlanBlock {
  const result: ParsedPlanBlock = {
    hasDialogue: true,
    dialogueText: '',
    detectedFields: [],
  };

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => cleanMarkdownLine(l))
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return result;
  }

  let currentKey: FieldKey | null = null;
  const buffers: Partial<Record<FieldKey, string[]>> = {};

  const appendField = (key: FieldKey, value: string) => {
    const trimmed = value.trim();
    if (!buffers[key]) buffers[key] = [];
    if (trimmed) buffers[key]!.push(trimmed);
  };

  for (const line of lines) {
    // Caso especial: linha de cabeçalho "Plano 1.1 (00:00-00:08)" ou "Plano 1.2 | 00:08–00:16"
    const headerMatch = line.match(
      /^((?:plano|shot|cena)\s*\d+(?:\.\d+)*(?:\s*[a-z])?)(?:\s*[\(\[\|–—\-]\s*([^\]\)]+))?[\)\]]?\s*$/i
    );
    if (headerMatch && !result.shotCode) {
      appendField('shotCode', headerMatch[1].trim());
      result.shotCode = headerMatch[1].trim();
      const tail = headerMatch[2]?.trim() || '';
      const rangeInTail = tail.match(/\d{1,2}:\d{2}(?::\d{2})?\s*[-–—aà]+\s*\d{1,2}:\d{2}(?::\d{2})?/i);
      if (rangeInTail) {
        const normalizedRange = rangeInTail[0].replace(/\s*[-–—aà]+\s*/i, '-');
        appendField('timeRange', normalizedRange);
        result.timeRange = normalizedRange;
      }
      if (isNoDialogueMarker(tail)) {
        result.hasDialogue = false;
      }
      currentKey = null;
      continue;
    }

    // Procura rótulo estruturado comparando versão sem acentos
    const normLine = stripDiacritics(line);
    let matched = false;
    for (const matcher of LABEL_MATCHERS) {
      const m = normLine.match(matcher.pattern);
      if (m) {
        // Extrai o valor preservando os acentos originais da linha
        const sepIndex = line.search(/[:\-]/);
        const rawVal = sepIndex >= 0 ? line.slice(sepIndex + 1).trim() : '';
        currentKey = matcher.key;
        appendField(matcher.key, rawVal);
        matched = true;
        break;
      }
    }

    if (matched) continue;

    // Continuação multi-linha do campo anterior
    if (currentKey) {
      appendField(currentKey, line);
    } else {
      // Se houver intervalo solto no início do bloco
      const rangeOnly = line.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—aà]+\s*(\d{1,2}:\d{2}(?::\d{2})?)/i);
      if (rangeOnly && !buffers.timeRange) {
        const normalizedRange = `${rangeOnly[1]}-${rangeOnly[2]}`;
        appendField('timeRange', normalizedRange);
      } else if (isNoDialogueMarker(line)) {
        result.hasDialogue = false;
      }
    }
  }

  const joinField = (key: FieldKey): string | undefined => {
    const arr = buffers[key];
    if (!arr || arr.length === 0) return undefined;
    return arr.join(' ').trim() || undefined;
  };

  const shotCode = joinField('shotCode') ?? result.shotCode;
  if (shotCode) {
    result.shotCode = shotCode;
    result.detectedFields.push('shotCode');
  }

  const timeRangeRaw = joinField('timeRange') ?? result.timeRange;
  if (timeRangeRaw) {
    const match = timeRangeRaw.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—aà]+\s*(\d{1,2}:\d{2}(?::\d{2})?)/i);
    result.timeRange = match ? `${match[1]}-${match[2]}` : timeRangeRaw;
    result.detectedFields.push('timeRange');

    const derived = computeDurationFromTimeRange(result.timeRange);
    if (derived !== null) {
      result.durationSec = derived;
      result.detectedFields.push('durationSec');
    }
  }

  const durRaw = joinField('durationSec');
  if (durRaw) {
    const numMatch = durRaw.match(/(\d+(?:[.,]\d+)?)/);
    if (numMatch) {
      const parsedNum = Math.round(Number(numMatch[1].replace(',', '.')));
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        result.durationSec = Math.max(1, Math.min(60, parsedNum));
        if (!result.detectedFields.includes('durationSec')) {
          result.detectedFields.push('durationSec');
        }
      }
    }
  }

  const cameraAction = joinField('cameraAction');
  if (cameraAction) {
    result.cameraAction = cameraAction;
    result.detectedFields.push('cameraAction');
  }

  const audioSfxMusic = joinField('audioSfxMusic');
  if (audioSfxMusic) {
    result.audioSfxMusic = audioSfxMusic;
    result.detectedFields.push('audioSfxMusic');
  }

  const promptDirection = joinField('promptDirection');
  if (promptDirection) {
    result.promptDirection = promptDirection;
    result.detectedFields.push('promptDirection');
  }

  const rawDialogue = joinField('dialogueText');
  if (rawDialogue !== undefined) {
    result.detectedFields.push('dialogueText');
    if (isNoDialogueMarker(rawDialogue)) {
      result.hasDialogue = false;
      result.dialogueText = '';
    } else {
      const cleaned = rawDialogue.replace(/^["“”'’]|["“”'’]$/g, '').trim();
      result.dialogueText = cleaned;
      result.hasDialogue = cleaned.length > 0;
    }
  } else if (isNoDialogueMarker(rawText)) {
    result.hasDialogue = false;
    result.dialogueText = '';
    result.detectedFields.push('hasDialogue');
  } else if (result.detectedFields.length > 0) {
    // Se o bloco estruturado foi colado sem campo de diálogo, respeita detecção explícita
    result.hasDialogue = false;
  }

  if (!result.detectedFields.includes('hasDialogue')) {
    result.detectedFields.push('hasDialogue');
  }

  return result;
}

export const SAMPLE_PLAN_BLOCK = `Plano 1.2 (00:08-00:16)
Câmera/Ação: Travelling lento para a frente passando pela porta de vidro da sala de controle até enquadrar a mesa iluminada.
Áudio/SFX/Música: Zumbido baixo de equipamentos eletrônicos, clique metálico suave e trilha ambiente em cordas graves.
Prompt/Direção: Plano médio cinematográfico em azul profundo com luz prática âmbar, foco raso na lente 35mm, movimento estável sem cortes.
Diálogo: Sem diálogo`;
