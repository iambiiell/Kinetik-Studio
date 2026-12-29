export type VideoFormat = '16:9' | '9:16' | '1:1';

export type ResolutionPreset =
  | '1920x1080'
  | '1280x720'
  | '1080x1920'
  | '720x1280'
  | '1080x1080'
  | '3840x2160';

export type FrameRate = 24 | 30 | 60;

export type QualityPreset = 'alta' | 'equilibrada' | 'economica';

export type ShotFraming = 'plano_aberto' | 'plano_medio' | 'close_up';

export type SceneTransition = 'corte_seco' | 'fade';

export type RenderStatus = 'pendente' | 'gerando' | 'pronto' | 'erro';

export type RenderTarget = 'audio' | 'video' | 'completa';

export type ReferenceAngle = 'frontal' | 'perfil' | 'tres_quartos';

export type WorkspaceView = 'projetos' | 'personagens' | 'estudio' | 'fila' | 'exportar';

export interface CharacterImageRef {
  id: string;
  angle: ReferenceAngle;
  url: string;
  fileName: string;
}

export interface VoiceReference {
  voiceId: string;
  fileName?: string;
  audioUrl?: string;
  durationSec?: number;
  notes?: string;
  trimStartSec?: number;
  trimEndSec?: number;
  gainPercent?: number;
  age?: string;
  gender?: string;
  accent?: string;
  tone?: string;
  generatedFromProfile?: boolean;
}

export interface Character {
  id: string;
  projectId?: string;
  name: string;
  role: string;
  physicalDescription: string;
  stylePrompt: string;
  negativePrompt: string;
  images: CharacterImageRef[];
  voice: VoiceReference;
  createdAt: string;
  updatedAt: string;
}

export interface SceneAssetState {
  audioStatus: RenderStatus;
  videoStatus: RenderStatus;
  overallStatus: RenderStatus;
  audioUrl?: string;
  videoThumbnailUrl?: string;
  videoClipUrl?: string;
  lipSyncEnabled: boolean;
  lastError?: string;
  progress: number;
  updatedAt?: string;
}

export interface Scene {
  id: string;
  title: string;
  shotCode: string;
  timeRange: string;
  characterIds: string[];
  dialogue: string;
  dialogueText: string;
  hasDialogue: boolean;
  cameraAction: string;
  audioSfxMusic: string;
  promptDirection: string;
  visualPrompt: string;
  negativePromptOverride?: string;
  durationSec: number;
  framing: ShotFraming;
  transition: SceneTransition;
  order: number;
  assets: SceneAssetState;
}

export interface SoundtrackSettings {
  enabled: boolean;
  fileName: string;
  audioUrl?: string;
  volume: number; // 0 to 100
  duckingUnderVoice: boolean;
}

export interface ExportSettings {
  resolution: ResolutionPreset;
  fps: FrameRate;
  quality: QualityPreset;
  bitrateMbps: number;
  container: 'mp4';
  codec: 'h264';
  audioCodec: 'aac';
  fastStart: boolean;
  includeSubtitles: boolean;
  subtitleMode: 'sidecar_srt' | 'burn_in';
  customSrtFileName?: string;
  customSrtContent?: string;
  soundtrack: SoundtrackSettings;
}

export interface VideoProject {
  id: string;
  title: string;
  synopsis: string;
  format: VideoFormat;
  createdAt: string;
  updatedAt: string;
  scenes: Scene[];
  exportSettings: ExportSettings;
}

export interface RenderJob {
  id: string;
  projectId: string;
  projectTitle: string;
  sceneId: string;
  sceneTitle: string;
  sceneOrder: number;
  target: RenderTarget;
  status: RenderStatus;
  progress: number;
  stageLabel: string;
  providerName: string;
  createdAt: string;
  completedAt?: string;
  error?: string;
}

export interface StudioDatabaseState {
  version: number;
  projects: VideoProject[];
  characters: Character[];
  activeProjectId: string | null;
  simulateFailureMode: boolean;
  providerSettings: {
    ttsAdapter: 'mock_tts' | 'elevenlabs' | 'xtts_v2';
    videoAdapter: 'mock_video' | 'veo_api' | 'runway_gen4' | 'kling_pro';
    lipSyncAdapter: 'mock_lipsync' | 'synclabs' | 'liveportrait';
  };
}

export const FORMAT_META: Record<
  VideoFormat,
  { label: string; dimensions: string; defaultResolution: ResolutionPreset; aspectClass: string }
> = {
  '16:9': {
    label: 'Horizontal',
    dimensions: '1920×1080',
    defaultResolution: '1920x1080',
    aspectClass: 'aspect-video',
  },
  '9:16': {
    label: 'Vertical',
    dimensions: '1080×1920',
    defaultResolution: '1080x1920',
    aspectClass: 'aspect-[9/16]',
  },
  '1:1': {
    label: 'Quadrado',
    dimensions: '1080×1080',
    defaultResolution: '1080x1080',
    aspectClass: 'aspect-square',
  },
};

export const FRAMING_LABELS: Record<ShotFraming, string> = {
  plano_aberto: 'Plano aberto',
  plano_medio: 'Plano médio',
  close_up: 'Close-up',
};

export const TRANSITION_LABELS: Record<SceneTransition, string> = {
  corte_seco: 'Corte seco',
  fade: 'Fade suave',
};

export const STATUS_LABELS: Record<RenderStatus, string> = {
  pendente: 'Pendente',
  gerando: 'Gerando',
  pronto: 'Pronto',
  erro: 'Erro',
};

export const ANGLE_LABELS: Record<ReferenceAngle, string> = {
  frontal: 'Frontal',
  perfil: 'Perfil',
  tres_quartos: '3/4',
};

export const QUALITY_PRESETS: Record<
  QualityPreset,
  { label: string; crf: number; defaultBitrateMbps: number; description: string }
> = {
  alta: {
    label: 'Alta (Master)',
    crf: 18,
    defaultBitrateMbps: 16,
    description: 'Ideal para YouTube, cinema e arquivos de entrega.',
  },
  equilibrada: {
    label: 'Equilibrada',
    crf: 21,
    defaultBitrateMbps: 10,
    description: 'Excelente nitidez com tamanho compacto.',
  },
  economica: {
    label: 'Econômica',
    crf: 25,
    defaultBitrateMbps: 6,
    description: 'Upload rápido para revisões e redes sociais.',
  },
};
