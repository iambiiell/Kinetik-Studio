import type { Character, Scene } from '../../types/studio';

export interface DerivedVoiceProfile {
  age: string;
  gender: string;
  accent: string;
  tone: string;
  description: string;
}

export interface VoiceRequestResult {
  skipTts: boolean;
  skipReason?: string;
  mode: 'skipped' | 'reference_audio' | 'existing_voice_id' | 'auto_generated';
  voiceId: string;
  text: string;
  generatedNewVoice: boolean;
  voiceNotes: string;
  profile: DerivedVoiceProfile;
  providerPrompt: string;
}

function normalizeAscii(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function slugifyToken(str: string, maxLen = 14): string {
  return normalizeAscii(str)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

function inferAge(source: string): string {
  const numMatch = source.match(/\b(\d{2})\s*anos?\b/i);
  if (numMatch) return `${numMatch[1]} anos`;
  if (/\b(idoso|idosa|senior|70|60|grisalh)/i.test(source)) return '60+ anos';
  if (/\b(maduro|madura|meia[- ]idade|40|50|40s|50s)\b/i.test(source)) return '40–50 anos';
  if (/\b(final dos 30|trinta e poucos|30s|35|38)\b/i.test(source)) return '30–40 anos';
  if (/\b(jovem|adolescente|20s|vinte)\b/i.test(source)) return '20–30 anos';
  if (/\b(crianca|menino|menina|infantil)\b/i.test(source)) return 'infantil';
  return 'adulto (30–45 anos)';
}

function inferGender(source: string): string {
  if (/\b(mulher|feminino|feminina|senhora|garota|menina|apresentadora|astrofisica|dra\.?)\b/i.test(source)) {
    return 'feminino';
  }
  if (/\b(homem|masculino|masculina|senhor|rapaz|menino|apresentador|engenheiro|dr\.?)\b/i.test(source)) {
    return 'masculino';
  }
  return 'neutro';
}

function inferAccent(source: string): string {
  if (/\b(nordestin|baian|pernambucan|cearens)/i.test(source)) return 'português brasileiro (nordestino suave)';
  if (/\b(gaucho|gauch|sulista)/i.test(source)) return 'português brasileiro (sulista suave)';
  if (/\b(carioca|rio de janeiro)/i.test(source)) return 'português brasileiro (carioca sutil)';
  if (/\b(mineir|minas)/i.test(source)) return 'português brasileiro (mineiro suave)';
  if (/\b(paulist|sao paulo)/i.test(source)) return 'português brasileiro (paulista neutro)';
  if (/\b(portugal|europeu|lisbo)/i.test(source)) return 'português europeu';
  return 'português brasileiro neutro';
}

function inferTone(source: string): string {
  const tones: string[] = [];
  if (/\b(grave|rouc|profund)/i.test(source)) tones.push('grave');
  if (/\b(calmo|calma|sereno|serena|tranquil)/i.test(source)) tones.push('calmo');
  if (/\b(firme|confiante|autoridade|documentar)/i.test(source)) tones.push('firme');
  if (/\b(pausad|reflexiv|lento)/i.test(source)) tones.push('pausado');
  if (/\b(animad|dinamic|energic|alegre|jovem)/i.test(source)) tones.push('dinâmico');
  if (/\b(acolhedor|suave|quente|proxim)/i.test(source)) tones.push('acolhedor');
  return tones.length > 0 ? tones.join(', ') : 'natural, claro e equilibrado';
}

/**
 * Monta a requisição de TTS/áudio para um plano:
 * - Pula síntese de fala quando scene.hasDialogue === false.
 * - Reaproveita voiceId ou áudio de referência existente do personagem.
 * - Se não houver nem voiceId nem áudio de referência, gera automaticamente um
 *   perfil e voiceId determinístico a partir dos dados do personagem (idade, gênero,
 *   sotaque, tom e descrição) para ser persistido e reutilizado nas próximas cenas.
 */
export function buildVoiceRequest(params: {
  scene: Scene;
  character?: Character;
  textOverride?: string;
}): VoiceRequestResult {
  const { scene, character, textOverride } = params;
  const text = (textOverride ?? scene.dialogueText ?? scene.dialogue ?? '').trim();

  const sourceText = normalizeAscii(
    [
      character?.name,
      character?.role,
      character?.physicalDescription,
      character?.stylePrompt,
      character?.voice.notes,
      character?.voice.age,
      character?.voice.gender,
      character?.voice.accent,
      character?.voice.tone,
    ]
      .filter(Boolean)
      .join(' ')
  );

  const profile: DerivedVoiceProfile = {
    age: character?.voice.age?.trim() || inferAge(sourceText),
    gender: character?.voice.gender?.trim() || inferGender(sourceText),
    accent: character?.voice.accent?.trim() || inferAccent(sourceText),
    tone: character?.voice.tone?.trim() || inferTone(sourceText),
    description:
      character?.physicalDescription?.trim() ||
      character?.role?.trim() ||
      'Narrador cinematográfico em português brasileiro.',
  };

  if (scene.hasDialogue === false) {
    return {
      skipTts: true,
      skipReason: 'Sem diálogo neste plano — TTS de fala ignorado.',
      mode: 'skipped',
      voiceId: character?.voice.voiceId?.trim() || '',
      text: '',
      generatedNewVoice: false,
      voiceNotes: character?.voice.notes || '',
      profile,
      providerPrompt: '',
    };
  }

  const hasRefAudio = Boolean(character?.voice.audioUrl || character?.voice.fileName);
  const existingVoiceId = character?.voice.voiceId?.trim() || '';

  const providerPrompt =
    `Voz ${profile.gender}, ${profile.age}, sotaque ${profile.accent}, tom ${profile.tone}. ` +
    `Contexto do personagem: ${profile.description}`;

  // Caso 1: personagem possui áudio de referência para clonagem
  if (hasRefAudio) {
    const fallbackId =
      existingVoiceId || `v_ref_${slugifyToken(character?.name || 'personagem', 12) || 'voz'}`;
    return {
      skipTts: false,
      mode: 'reference_audio',
      voiceId: fallbackId,
      text: text || scene.title,
      generatedNewVoice: !existingVoiceId,
      voiceNotes: character?.voice.notes?.trim() || `Tom ${profile.tone}, ${profile.accent}.`,
      profile,
      providerPrompt,
    };
  }

  // Caso 2: personagem já possui voiceId salvo
  if (existingVoiceId) {
    return {
      skipTts: false,
      mode: 'existing_voice_id',
      voiceId: existingVoiceId,
      text: text || scene.title,
      generatedNewVoice: false,
      voiceNotes: character?.voice.notes?.trim() || `Tom ${profile.tone}, ${profile.accent}.`,
      profile,
      providerPrompt,
    };
  }

  // Caso 3: sem voiceId e sem áudio -> gera automaticamente e persiste para continuidade
  const charToken = slugifyToken(character?.name || 'narrador', 12) || 'narrador';
  const genderCode = profile.gender === 'feminino' ? 'f' : profile.gender === 'masculino' ? 'm' : 'n';
  const ageToken = slugifyToken(profile.age, 6) || 'ad';
  const toneToken = slugifyToken(profile.tone.split(',')[0] || 'nat', 10) || 'nat';
  const autoVoiceId = `v_auto_${charToken}_${genderCode}_${ageToken}_${toneToken}`;

  return {
    skipTts: false,
    mode: 'auto_generated',
    voiceId: autoVoiceId,
    text: text || scene.title,
    generatedNewVoice: true,
    voiceNotes: `Voz gerada automaticamente: ${profile.gender}, ${profile.age}, ${profile.accent}, tom ${profile.tone}.`,
    profile,
    providerPrompt,
  };
}
