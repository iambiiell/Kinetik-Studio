import { MockLipSyncProvider, MockTtsProvider, MockVideoProvider } from './mockProviders';
import type { LipSyncProvider, TtsProvider, VideoProvider } from './types';

export interface ProviderRegistry {
  ttsProvider: TtsProvider;
  videoProvider: VideoProvider;
  lipSyncProvider: LipSyncProvider;
}

export const ADAPTER_CATALOG = {
  tts: [
    {
      id: 'mock_tts',
      label: 'Mock TTS (Demo local)',
      status: 'Ativo',
      endpointHint: 'Local / em memória',
    },
    {
      id: 'elevenlabs',
      label: 'ElevenLabs Multilingual v2',
      status: 'Pronto para plugar',
      endpointHint: 'POST /api/providers/tts/elevenlabs',
    },
    {
      id: 'xtts_v2',
      label: 'Coqui XTTS v2 (Self-hosted)',
      status: 'Pronto para plugar',
      endpointHint: 'POST /api/providers/tts/xtts',
    },
  ],
  video: [
    {
      id: 'mock_video',
      label: 'Mock Video (Demo local)',
      status: 'Ativo',
      endpointHint: 'Local / imagens de cena',
    },
    {
      id: 'veo_api',
      label: 'Veo Reference-to-Video',
      status: 'Pronto para plugar',
      endpointHint: 'POST /api/providers/video/veo',
    },
    {
      id: 'runway_gen4',
      label: 'Runway Gen-4 Turbo',
      status: 'Pronto para plugar',
      endpointHint: 'POST /api/providers/video/runway',
    },
    {
      id: 'kling_pro',
      label: 'Kling Pro I2V',
      status: 'Pronto para plugar',
      endpointHint: 'POST /api/providers/video/kling',
    },
  ],
  lipSync: [
    {
      id: 'mock_lipsync',
      label: 'Mock LipSync (Demo local)',
      status: 'Ativo',
      endpointHint: 'Local / simulação',
    },
    {
      id: 'synclabs',
      label: 'SyncLabs LipSync 2',
      status: 'Pronto para plugar',
      endpointHint: 'POST /api/providers/lipsync/synclabs',
    },
    {
      id: 'liveportrait',
      label: 'LivePortrait GPU Worker',
      status: 'Pronto para plugar',
      endpointHint: 'POST /api/providers/lipsync/liveportrait',
    },
  ],
} as const;

export function createProviders(): ProviderRegistry {
  // Ponto único para instanciar provedores reais conforme variáveis de ambiente.
  return {
    ttsProvider: new MockTtsProvider(),
    videoProvider: new MockVideoProvider(),
    lipSyncProvider: new MockLipSyncProvider(),
  };
}
