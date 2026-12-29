import { DEMO_ASSETS } from '../../data/demoData';
import { getOrCreateDemoAudioUrl } from '../audio/sampleAudio';
import type {
  LipSyncProvider,
  LipSyncRequest,
  LipSyncResult,
  TtsProvider,
  TtsSynthesisRequest,
  TtsSynthesisResult,
  VideoGenerationRequest,
  VideoGenerationResult,
  VideoProvider,
} from './types';

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Operação cancelada pelo usuário.', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Operação cancelada pelo usuário.', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const FALLBACK_SCENE_THUMBS = [
  DEMO_ASSETS.sceneObservatory,
  DEMO_ASSETS.sceneControlRoom,
  DEMO_ASSETS.sceneStarfield,
];

/**
 * Adapter Mock de TTS / Clonagem de Voz.
 * Para conectar ElevenLabs ou XTTS v2: substitua o corpo de `synthesize` por
 * uma chamada `fetch('/api/tts', ...)` enviando `voiceId`, `text` e a amostra.
 */
export class MockTtsProvider implements TtsProvider {
  readonly id = 'mock_tts';
  readonly name = 'Mock TTS (Clonagem BR)';

  async synthesize(req: TtsSynthesisRequest): Promise<TtsSynthesisResult> {
    const stages = [
      { progress: 18, stageLabel: 'Analisando perfil vocal de referência' },
      { progress: 48, stageLabel: `Sintetizando fala (${req.voiceId || 'voz padrão'})` },
      { progress: 82, stageLabel: 'Normalizando volume em -14 LUFS' },
    ];

    for (const s of stages) {
      await waitWithAbort(550, req.signal);
      req.onProgress(s);
    }

    if (req.simulateFailure) {
      throw new Error('Falha simulada no provedor de voz: tempo limite de síntese excedido.');
    }

    await waitWithAbort(450, req.signal);
    const freq = req.character?.id === 'char-rafael' ? 196 : 262;
    const audioUrl = getOrCreateDemoAudioUrl(
      `scene-audio-${req.scene.id}-${req.voiceId}`,
      freq,
      Math.min(6, Math.max(3, Math.round(req.scene.durationSec * 0.45)))
    );

    req.onProgress({ progress: 100, stageLabel: 'Áudio sintetizado' });

    return {
      audioUrl,
      durationSec: req.scene.durationSec,
      providerName: this.name,
      voiceIdUsed: req.voiceId || 'voz_padrao_br',
    };
  }
}

/**
 * Adapter Mock de Geração de Vídeo (Reference-to-Video).
 * Para conectar Veo, Runway Gen-4 ou Kling: substitua `generate` pela rota do
 * servidor que envia imagens de referência + prompt + negative prompt.
 */
export class MockVideoProvider implements VideoProvider {
  readonly id = 'mock_video';
  readonly name = 'Mock Video (Ref-to-Video)';

  async generate(req: VideoGenerationRequest): Promise<VideoGenerationResult> {
    const stages = [
      { progress: 14, stageLabel: 'Consolidando imagens de referência dos personagens' },
      { progress: 38, stageLabel: `Aplicando enquadramento (${req.scene.framing.replace('_', ' ')})` },
      { progress: 66, stageLabel: 'Renderizando quadros e continuidade de luz' },
      { progress: 90, stageLabel: 'Codificando clipe intermediário H.264' },
    ];

    for (const s of stages) {
      await waitWithAbort(680, req.signal);
      req.onProgress(s);
    }

    if (req.simulateFailure) {
      throw new Error('Falha simulada no provedor de vídeo: GPU temporariamente indisponível.');
    }

    await waitWithAbort(400, req.signal);

    // Mantém a thumbnail existente ou atribui uma das imagens cinematográficas do projeto
    const existingThumb = req.scene.assets.videoThumbnailUrl;
    const chosenThumb =
      existingThumb ||
      FALLBACK_SCENE_THUMBS[req.scene.order % FALLBACK_SCENE_THUMBS.length] ||
      DEMO_ASSETS.sceneObservatory;

    req.onProgress({ progress: 100, stageLabel: 'Clipe de vídeo pronto' });

    return {
      videoThumbnailUrl: chosenThumb,
      durationSec: req.durationSec,
      providerName: this.name,
    };
  }
}

/**
 * Adapter Mock de Sincronização Labial opcional.
 * Para conectar SyncLabs ou LivePortrait: substitua `sync` pelo envio do áudio
 * sintetizado e URL do clipe base.
 */
export class MockLipSyncProvider implements LipSyncProvider {
  readonly id = 'mock_lipsync';
  readonly name = 'Mock LipSync (Opcional)';

  async sync(req: LipSyncRequest): Promise<LipSyncResult> {
    await waitWithAbort(500, req.signal);
    req.onProgress({ progress: 55, stageLabel: 'Alinhando fonemas com contorno facial' });

    if (req.simulateFailure) {
      throw new Error('Falha simulada no LipSync: rosto parcialmente ocluído no quadro.');
    }

    await waitWithAbort(500, req.signal);
    req.onProgress({ progress: 100, stageLabel: 'Sincronização labial aplicada' });

    return {
      syncedThumbnailUrl: req.videoThumbnailUrl,
      providerName: this.name,
    };
  }
}
