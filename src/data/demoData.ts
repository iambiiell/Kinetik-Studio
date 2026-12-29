import type { StudioDatabaseState } from '../types/studio';

export const DEMO_ASSETS = {
  helenaFront: '/src/assets/images/char_helena_front_1798517127615.jpg',
  rafaelFront: '/src/assets/images/char_rafael_front_1798517128647.jpg',
  sceneObservatory: '/src/assets/images/scene_observatory_twilight_1798517128744.jpg',
  sceneControlRoom: '/src/assets/images/scene_control_room_1798517129557.jpg',
  sceneStarfield: '/src/assets/images/scene_starfield_terrace_1798517130458.jpg',
};

const DEMO_PROJECT_ID = '11111111-1111-4111-8111-111111111101';
const DEMO_CHAR_HELENA_ID = '22222222-2222-4222-8222-222222222201';
const DEMO_CHAR_RAFAEL_ID = '22222222-2222-4222-8222-222222222202';
const DEMO_IMG_HELENA_ID = '33333333-3333-4333-8333-333333333301';
const DEMO_IMG_RAFAEL_ID = '33333333-3333-4333-8333-333333333302';
const DEMO_SCENE_1_ID = '44444444-4444-4444-8444-444444444401';
const DEMO_SCENE_2_ID = '44444444-4444-4444-8444-444444444402';
const DEMO_SCENE_3_ID = '44444444-4444-4444-8444-444444444403';

export function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function formatDurationReadable(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }
  return `${seconds}s`;
}

export function formatSrtTimestamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(ms / 3600000);
  const mins = Math.floor((ms % 3600000) / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  const remMs = ms % 1000;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${pad3(remMs)}`;
}

export function computeProjectDuration(scenes: { durationSec: number }[]): number {
  return scenes.reduce((acc, s) => acc + (Number.isFinite(s.durationSec) ? s.durationSec : 0), 0);
}

export function createInitialDemoState(): StudioDatabaseState {
  const now = new Date().toISOString();

  return {
    version: 1,
    activeProjectId: DEMO_PROJECT_ID,
    simulateFailureMode: false,
    providerSettings: {
      ttsAdapter: 'mock_tts',
      videoAdapter: 'mock_video',
      lipSyncAdapter: 'mock_lipsync',
    },
    characters: [
      {
        id: DEMO_CHAR_HELENA_ID,
        name: 'Dra. Helena Vasconcelos',
        role: 'Astrofísica e narradora principal',
        physicalDescription:
          'Mulher brasileira no final dos 30 anos, cabelos escuros ondulados na altura dos ombros, olhar sereno e confiante, traços naturais, pele morena clara.',
        stylePrompt:
          'Jaqueta técnica azul-marinho minimalista sobre gola alta grafite, fotografia documental Leica 50mm, luz de contorno âmbar quente sobre fundo ardósia escuro.',
        negativePrompt:
          'sem texto na tela, sem marca d’água, sem legendas embutidas, sem distorção facial, sem mãos deformadas',
        images: [
          {
            id: DEMO_IMG_HELENA_ID,
            angle: 'frontal',
            url: DEMO_ASSETS.helenaFront,
            fileName: 'helena_frontal_estudio.jpg',
          },
        ],
        voice: {
          voiceId: 'v_helena_br_doc_01',
          fileName: 'helena_referencia_limpa.wav',
          durationSec: 4.5,
          notes: 'Tom calmo, dicção firme de documentário científico em português brasileiro.',
        },
        createdAt: now,
        updatedAt: now,
      },
      {
        id: DEMO_CHAR_RAFAEL_ID,
        name: 'Rafael Nogueira',
        role: 'Engenheiro de som e documentarista',
        physicalDescription:
          'Homem brasileiro no início dos 40 anos, barba aparada com discretos fios grisalhos, óculos de armação tartaruga escura, expressão reflexiva.',
        stylePrompt:
          'Suéter de tricô grafite texturizado, iluminação cinematográfica azul profunda com leve contra-luz dourada, lente anamórfica 50mm, textura de filme 35mm.',
        negativePrompt:
          'sem texto na tela, sem marca d’água, sem legendas embutidas, sem aparência plástica, sem ruído excessivo',
        images: [
          {
            id: DEMO_IMG_RAFAEL_ID,
            angle: 'frontal',
            url: DEMO_ASSETS.rafaelFront,
            fileName: 'rafael_frontal_estudio.jpg',
          },
        ],
        voice: {
          voiceId: 'v_rafael_br_narr_02',
          fileName: 'rafael_amostra_microfone.wav',
          durationSec: 4.2,
          notes: 'Voz grave e próxima, ritmo pausado para reflexões técnicas.',
        },
        createdAt: now,
        updatedAt: now,
      },
    ],
    projects: [
      {
        id: DEMO_PROJECT_ID,
        title: 'Crônicas do Observatório',
        synopsis:
          'Minidocumentário sobre as madrugadas de observação astronômica no topo da serra, combinando narração vocal clonada e continuidade cinematográfica.',
        format: '16:9',
        createdAt: now,
        updatedAt: now,
        exportSettings: {
          resolution: '1920x1080',
          fps: 24,
          quality: 'alta',
          bitrateMbps: 16,
          container: 'mp4',
          codec: 'h264',
          audioCodec: 'aac',
          fastStart: true,
          includeSubtitles: true,
          subtitleMode: 'sidecar_srt',
          soundtrack: {
            enabled: true,
            fileName: 'horizonte_noturno_trilha.wav',
            volume: 28,
            duckingUnderVoice: true,
          },
        },
        scenes: [
          {
            id: DEMO_SCENE_1_ID,
            title: 'Abertura na Serra',
            shotCode: 'Plano 1.1',
            timeRange: '00:00-00:10',
            characterIds: [DEMO_CHAR_HELENA_ID],
            dialogue:
              'Quando as nuvens finalmente se acomodam abaixo do cume, o silêncio da serra revela mais do que qualquer mapa estelar.',
            dialogueText:
              'Quando as nuvens finalmente se acomodam abaixo do cume, o silêncio da serra revela mais do que qualquer mapa estelar.',
            hasDialogue: true,
            cameraAction:
              'Drone aéreo avançando devagar sobre o vale de névoa em direção à cúpula iluminada.',
            audioSfxMusic:
              'Vento suave de altitude e piano minimalista com cordas graves em fade-in.',
            promptDirection:
              'Plano aberto cinematográfico ao crepúsculo azul profundo, luz prática âmbar nas janelas do observatório, lente anamórfica 35mm.',
            visualPrompt:
              'Plano aberto cinematográfico da cúpula do observatório moderno ao crepúsculo azul profundo, névoa deslizando entre as montanhas e luz âmbar quente atravessando as janelas de vidro.',
            durationSec: 10,
            framing: 'plano_aberto',
            transition: 'fade',
            order: 0,
            assets: {
              audioStatus: 'pronto',
              videoStatus: 'pronto',
              overallStatus: 'pronto',
              videoThumbnailUrl: DEMO_ASSETS.sceneObservatory,
              lipSyncEnabled: false,
              progress: 100,
              updatedAt: now,
            },
          },
          {
            id: DEMO_SCENE_2_ID,
            title: 'Caderno de Telemetria',
            shotCode: 'Plano 1.2',
            timeRange: '00:10-00:22',
            characterIds: [DEMO_CHAR_HELENA_ID, DEMO_CHAR_RAFAEL_ID],
            dialogue:
              'Cada sequência registrada aqui dura poucos segundos na captura, mas juntas elas reconstroem horas inteiras de história do céu.',
            dialogueText:
              'Cada sequência registrada aqui dura poucos segundos na captura, mas juntas elas reconstroem horas inteiras de história do céu.',
            hasDialogue: true,
            cameraAction:
              'Travelling lateral lento acompanhando Helena anotando no caderno sob a luminária âmbar.',
            audioSfxMusic:
              'Caneta riscando papel, zumbido sutil de consoles eletrônicos e pulso ambiente baixo.',
            promptDirection:
              'Plano médio dentro da sala de controle minimalista à noite, contraste quente/frio (âmbar na mesa, azul noturno no vidro).',
            visualPrompt:
              'Plano médio dentro da sala de controle minimalista do observatório à noite, mesa escura iluminada por luminária âmbar enquanto a silhueta do telescópio aparece através da vidraça.',
            durationSec: 12,
            framing: 'plano_medio',
            transition: 'fade',
            order: 1,
            assets: {
              audioStatus: 'pronto',
              videoStatus: 'pronto',
              overallStatus: 'pronto',
              videoThumbnailUrl: DEMO_ASSETS.sceneControlRoom,
              lipSyncEnabled: true,
              progress: 100,
              updatedAt: now,
            },
          },
          {
            id: DEMO_SCENE_3_ID,
            title: 'O Horizonte Estrelado',
            shotCode: 'Plano 1.3',
            timeRange: '00:22-00:31',
            characterIds: [DEMO_CHAR_RAFAEL_ID],
            dialogue:
              'Antes do amanhecer, basta olhar para o horizonte para lembrar por que continuamos apontando nossas lentes para longe.',
            dialogueText:
              'Antes do amanhecer, basta olhar para o horizonte para lembrar por que continuamos apontando nossas lentes para longe.',
            hasDialogue: true,
            cameraAction:
              'Câmera fixa em tripé no terraço com sutil movimento de aproximação em direção às montanhas.',
            audioSfxMusic:
              'Brisa noturna distante e acorde longo de sintetizador quente encerrando o bloco.',
            promptDirection:
              'Plano aberto do terraço de concreto e vidro sob céu estrelado limpo, luz âmbar baixa no corrimão.',
            visualPrompt:
              'Plano aberto do terraço de concreto e vidro do observatório sob um céu repleto de estrelas, silhuetas das montanhas em azul noturno e reflexo dourado suave no corrimão.',
            durationSec: 9,
            framing: 'plano_aberto',
            transition: 'corte_seco',
            order: 2,
            assets: {
              audioStatus: 'pendente',
              videoStatus: 'pronto',
              overallStatus: 'pendente',
              videoThumbnailUrl: DEMO_ASSETS.sceneStarfield,
              lipSyncEnabled: false,
              progress: 50,
              updatedAt: now,
            },
          },
        ],
      },
    ],
  };
}
