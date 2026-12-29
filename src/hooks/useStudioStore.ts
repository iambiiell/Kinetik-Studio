import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeProjectDuration, DEMO_ASSETS } from '../data/demoData';
import { createProviders } from '../services/providers';
import { buildVoiceRequest } from '../services/providers/voiceBuilder';
import { formatTimeRangeFromDuration } from '../services/script/parsePlanBlock';
import { studioStorage } from '../services/storage/storageAdapter';
import type {
  Character,
  ExportSettings,
  RenderJob,
  RenderStatus,
  RenderTarget,
  Scene,
  StudioDatabaseState,
  VideoFormat,
  VideoProject,
} from '../types/studio';
import { FORMAT_META } from '../types/studio';

export interface ToastNotice {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function computeOverallStatus(audio: RenderStatus, video: RenderStatus): RenderStatus {
  if (audio === 'erro' || video === 'erro') return 'erro';
  if (audio === 'gerando' || video === 'gerando') return 'gerando';
  if (audio === 'pronto' && video === 'pronto') return 'pronto';
  return 'pendente';
}

export function useStudioStore() {
  const [state, setState] = useState<StudioDatabaseState>(() => studioStorage.loadState());
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const providers = useMemo(() => createProviders(), []);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const stateRef = useRef(state);
  stateRef.current = state;

  // Salvamento automático em localStorage (desacoplado via StorageAdapter)
  useEffect(() => {
    studioStorage.saveState(state);
  }, [state]);

  const notify = useCallback((message: string, tone: ToastNotice['tone'] = 'info') => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const activeProject = useMemo(() => {
    if (!state.activeProjectId) return state.projects[0] ?? null;
    return state.projects.find((p) => p.id === state.activeProjectId) ?? state.projects[0] ?? null;
  }, [state.activeProjectId, state.projects]);

  const setActiveProjectId = useCallback((projectId: string) => {
    setState((prev) => ({ ...prev, activeProjectId: projectId }));
  }, []);

  // --- Projetos ---
  const createProject = useCallback(
    (payload: { title: string; synopsis: string; format: VideoFormat }) => {
      const now = new Date().toISOString();
      const formatMeta = FORMAT_META[payload.format];
      const newProject: VideoProject = {
        id: makeId('proj'),
        title: payload.title.trim() || 'Novo Projeto',
        synopsis: payload.synopsis.trim(),
        format: payload.format,
        createdAt: now,
        updatedAt: now,
        exportSettings: {
          resolution: formatMeta.defaultResolution,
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
            enabled: false,
            fileName: '',
            volume: 25,
            duckingUnderVoice: true,
          },
        },
        scenes: [
          {
            id: makeId('scene'),
            title: 'Cena de Abertura',
            shotCode: 'Plano 1.1',
            timeRange: '00:00-00:08',
            characterIds: stateRef.current.characters[0] ? [stateRef.current.characters[0].id] : [],
            dialogue: 'Escreva aqui a fala ou narração desta primeira tomada.',
            dialogueText: 'Escreva aqui a fala ou narração desta primeira tomada.',
            hasDialogue: true,
            cameraAction: 'Plano aberto com movimento suave de aproximação.',
            audioSfxMusic: 'Ambiência sutil compatível com o cenário.',
            promptDirection:
              'Plano aberto cinematográfico com iluminação natural dramática e profundidade de campo suave.',
            visualPrompt:
              'Plano aberto cinematográfico com iluminação natural dramática e profundidade de campo suave.',
            durationSec: 8,
            framing: 'plano_aberto',
            transition: 'fade',
            order: 0,
            assets: {
              audioStatus: 'pendente',
              videoStatus: 'pendente',
              overallStatus: 'pendente',
              videoThumbnailUrl: DEMO_ASSETS.sceneObservatory,
              lipSyncEnabled: false,
              progress: 0,
            },
          },
        ],
      };

      setState((prev) => ({
        ...prev,
        projects: [newProject, ...prev.projects],
        activeProjectId: newProject.id,
      }));
      notify(`Projeto "${newProject.title}" criado.`, 'success');
      return newProject;
    },
    [notify]
  );

  const updateProject = useCallback(
    (projectId: string, patch: Partial<Pick<VideoProject, 'title' | 'synopsis' | 'format'>>) => {
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          const nextFormat = patch.format ?? p.format;
          return {
            ...p,
            ...patch,
            exportSettings:
              patch.format && patch.format !== p.format
                ? {
                    ...p.exportSettings,
                    resolution: FORMAT_META[nextFormat].defaultResolution,
                  }
                : p.exportSettings,
            updatedAt: new Date().toISOString(),
          };
        }),
      }));
    },
    []
  );

  const duplicateProject = useCallback(
    (projectId: string) => {
      const source = stateRef.current.projects.find((p) => p.id === projectId);
      if (!source) return;
      const now = new Date().toISOString();
      const copy: VideoProject = {
        ...source,
        id: makeId('proj'),
        title: `${source.title} (Cópia)`,
        createdAt: now,
        updatedAt: now,
        scenes: source.scenes.map((s) => ({
          ...s,
          id: makeId('scene'),
          assets: { ...s.assets },
        })),
        exportSettings: {
          ...source.exportSettings,
          soundtrack: { ...source.exportSettings.soundtrack },
        },
      };
      setState((prev) => ({
        ...prev,
        projects: [copy, ...prev.projects],
        activeProjectId: copy.id,
      }));
      notify(`Projeto duplicado como "${copy.title}".`, 'success');
    },
    [notify]
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      setState((prev) => {
        const remaining = prev.projects.filter((p) => p.id !== projectId);
        const nextActive =
          prev.activeProjectId === projectId ? (remaining[0]?.id ?? null) : prev.activeProjectId;
        return {
          ...prev,
          projects: remaining,
          activeProjectId: nextActive,
        };
      });
      notify('Projeto excluído.', 'info');
    },
    [notify]
  );

  const updateExportSettings = useCallback(
    (projectId: string, patch: Partial<ExportSettings>) => {
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                exportSettings: {
                  ...p.exportSettings,
                  ...patch,
                  soundtrack: patch.soundtrack
                    ? { ...p.exportSettings.soundtrack, ...patch.soundtrack }
                    : p.exportSettings.soundtrack,
                },
                updatedAt: new Date().toISOString(),
              }
            : p
        ),
      }));
    },
    []
  );

  // --- Personagens ---
  const createCharacter = useCallback(
    (payload?: Partial<Omit<Character, 'id' | 'createdAt' | 'updatedAt'>>) => {
      const now = new Date().toISOString();
      const newChar: Character = {
        id: makeId('char'),
        name: payload?.name || 'Novo Personagem',
        role: payload?.role || 'Papel narrativo',
        physicalDescription: payload?.physicalDescription || '',
        stylePrompt: payload?.stylePrompt || '',
        negativePrompt:
          payload?.negativePrompt ||
          'sem texto na tela, sem marca d’água, sem legendas embutidas',
        images: payload?.images || [],
        voice: payload?.voice || { voiceId: `v_custom_${Math.floor(Math.random() * 900 + 100)}` },
        createdAt: now,
        updatedAt: now,
      };
      setState((prev) => ({
        ...prev,
        characters: [...prev.characters, newChar],
      }));
      notify(`Personagem "${newChar.name}" adicionado.`, 'success');
      return newChar;
    },
    [notify]
  );

  const updateCharacter = useCallback(
    (characterId: string, patch: Partial<Omit<Character, 'id' | 'createdAt'>>) => {
      setState((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === characterId
            ? {
                ...c,
                ...patch,
                voice: patch.voice ? { ...c.voice, ...patch.voice } : c.voice,
                updatedAt: new Date().toISOString(),
              }
            : c
        ),
      }));
    },
    []
  );

  const deleteCharacter = useCallback(
    (characterId: string) => {
      setState((prev) => ({
        ...prev,
        characters: prev.characters.filter((c) => c.id !== characterId),
        projects: prev.projects.map((p) => ({
          ...p,
          scenes: p.scenes.map((s) => ({
            ...s,
            characterIds: s.characterIds.filter((id) => id !== characterId),
          })),
        })),
      }));
      notify('Personagem removido da biblioteca.', 'info');
    },
    [notify]
  );

  // --- Cenas ---
  const addScene = useCallback(
    (projectId: string) => {
      const targetProj = stateRef.current.projects.find((p) => p.id === projectId);
      const nextOrder = targetProj ? targetProj.scenes.length : 0;
      const thumbs = [
        DEMO_ASSETS.sceneObservatory,
        DEMO_ASSETS.sceneControlRoom,
        DEMO_ASSETS.sceneStarfield,
      ];
      const startSec = targetProj ? computeProjectDuration(targetProj.scenes) : 0;
      const newScene: Scene = {
        id: makeId('scene'),
        title: `Cena ${nextOrder + 1}`,
        shotCode: `Plano 1.${nextOrder + 1}`,
        timeRange: formatTimeRangeFromDuration(startSec, 8),
        characterIds: stateRef.current.characters[0] ? [stateRef.current.characters[0].id] : [],
        dialogue: '',
        dialogueText: '',
        hasDialogue: false,
        cameraAction: '',
        audioSfxMusic: '',
        promptDirection:
          'Descreva a ação da câmera, iluminação e ambiente mantendo a continuidade visual do projeto.',
        visualPrompt:
          'Descreva a ação da câmera, iluminação e ambiente mantendo a continuidade visual do projeto.',
        durationSec: 8,
        framing: 'plano_medio',
        transition: 'fade',
        order: nextOrder,
        assets: {
          audioStatus: 'pendente',
          videoStatus: 'pendente',
          overallStatus: 'pendente',
          videoThumbnailUrl: thumbs[nextOrder % thumbs.length],
          lipSyncEnabled: false,
          progress: 0,
        },
      };
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                scenes: [...p.scenes, newScene],
                updatedAt: new Date().toISOString(),
              }
            : p
        ),
      }));
      notify(`"${newScene.title}" adicionada à timeline.`, 'success');
      return newScene;
    },
    [notify]
  );

  const updateScene = useCallback((projectId: string, sceneId: string, patch: Partial<Scene>) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              scenes: p.scenes.map((s) => {
                if (s.id !== sceneId) return s;
                const nextHasDialogue =
                  patch.hasDialogue !== undefined ? patch.hasDialogue : s.hasDialogue;
                const nextDialogueText =
                  patch.dialogueText !== undefined
                    ? patch.dialogueText
                    : patch.dialogue !== undefined
                      ? patch.dialogue
                      : s.dialogueText;
                const nextPromptDir =
                  patch.promptDirection !== undefined ? patch.promptDirection : s.promptDirection;
                const nextVisual =
                  patch.visualPrompt !== undefined
                    ? patch.visualPrompt
                    : patch.promptDirection !== undefined
                      ? patch.promptDirection
                      : s.visualPrompt;

                return {
                  ...s,
                  ...patch,
                  hasDialogue: nextHasDialogue,
                  dialogueText: nextDialogueText,
                  dialogue: nextHasDialogue ? nextDialogueText : '',
                  promptDirection: nextPromptDir,
                  visualPrompt: nextVisual,
                  assets: patch.assets ? { ...s.assets, ...patch.assets } : s.assets,
                };
              }),
              updatedAt: new Date().toISOString(),
            }
          : p
      ),
    }));
  }, []);

  const duplicateScene = useCallback(
    (projectId: string, sceneId: string) => {
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          const ordered = [...p.scenes].sort((a, b) => a.order - b.order);
          const idx = ordered.findIndex((s) => s.id === sceneId);
          if (idx === -1) return p;
          const source = ordered[idx];
          const copy: Scene = {
            ...source,
            id: makeId('scene'),
            title: `${source.title} (Cópia)`,
            assets: { ...source.assets },
          };
          ordered.splice(idx + 1, 0, copy);
          return {
            ...p,
            scenes: ordered.map((s, i) => ({ ...s, order: i })),
            updatedAt: new Date().toISOString(),
          };
        }),
      }));
      notify('Cena duplicada na sequência.', 'success');
    },
    [notify]
  );

  const deleteScene = useCallback(
    (projectId: string, sceneId: string) => {
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          const remaining = p.scenes
            .filter((s) => s.id !== sceneId)
            .sort((a, b) => a.order - b.order)
            .map((s, i) => ({ ...s, order: i }));
          return { ...p, scenes: remaining, updatedAt: new Date().toISOString() };
        }),
      }));
      notify('Cena removida.', 'info');
    },
    [notify]
  );

  const reorderScenes = useCallback((projectId: string, orderedSceneIds: string[]) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        const map = new Map(p.scenes.map((s) => [s.id, s]));
        const nextScenes: Scene[] = [];
        orderedSceneIds.forEach((id, idx) => {
          const found = map.get(id);
          if (found) nextScenes.push({ ...found, order: idx });
        });
        // Segurança caso algum id não esteja no array
        p.scenes.forEach((s) => {
          if (!orderedSceneIds.includes(s.id)) {
            nextScenes.push({ ...s, order: nextScenes.length });
          }
        });
        return { ...p, scenes: nextScenes, updatedAt: new Date().toISOString() };
      }),
    }));
  }, []);

  // --- Fila de Renderização e Provedores ---
  const patchSceneAssets = useCallback(
    (projectId: string, sceneId: string, patch: Partial<Scene['assets']>) => {
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          return {
            ...p,
            scenes: p.scenes.map((s) => {
              if (s.id !== sceneId) return s;
              const nextAssets = { ...s.assets, ...patch, updatedAt: new Date().toISOString() };
              if (patch.audioStatus || patch.videoStatus) {
                nextAssets.overallStatus = computeOverallStatus(
                  nextAssets.audioStatus,
                  nextAssets.videoStatus
                );
              }
              return { ...s, assets: nextAssets };
            }),
          };
        }),
      }));
    },
    []
  );

  const updateJob = useCallback((jobId: string, patch: Partial<RenderJob>) => {
    setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, ...patch } : j)));
  }, []);

  const enqueueSceneRender = useCallback(
    async (projectId: string, sceneId: string, target: RenderTarget) => {
      const current = stateRef.current;
      const project = current.projects.find((p) => p.id === projectId);
      const scene = project?.scenes.find((s) => s.id === sceneId);
      if (!project || !scene) return;

      const jobId = makeId('job');
      const controller = new AbortController();
      controllersRef.current.set(jobId, controller);

      const providerName =
        target === 'audio'
          ? providers.ttsProvider.name
          : target === 'video'
            ? providers.videoProvider.name
            : `${providers.ttsProvider.name} + ${providers.videoProvider.name}`;

      const newJob: RenderJob = {
        id: jobId,
        projectId,
        projectTitle: project.title,
        sceneId,
        sceneTitle: scene.title,
        sceneOrder: scene.order,
        target,
        status: 'gerando',
        progress: 4,
        stageLabel: 'Iniciando processamento na fila',
        providerName,
        createdAt: new Date().toISOString(),
      };

      setJobs((prev) => [newJob, ...prev]);

      patchSceneAssets(projectId, sceneId, {
        audioStatus: target === 'audio' || target === 'completa' ? 'gerando' : scene.assets.audioStatus,
        videoStatus: target === 'video' || target === 'completa' ? 'gerando' : scene.assets.videoStatus,
        overallStatus: 'gerando',
        lastError: undefined,
        progress: 5,
      });

      const sceneChars = current.characters.filter((c) => scene.characterIds.includes(c.id));
      const leadChar = sceneChars[0];
      const simulateFailure = current.simulateFailureMode;

      try {
        let nextAudioUrl = scene.assets.audioUrl;
        let nextAudioStatus = scene.assets.audioStatus;
        let nextVideoThumb = scene.assets.videoThumbnailUrl;
        let nextVideoStatus = scene.assets.videoStatus;

        if (target === 'audio' || target === 'completa') {
          const voiceReq = buildVoiceRequest({
            scene,
            character: leadChar,
            textOverride: scene.dialogueText || scene.dialogue,
          });

          if (voiceReq.skipTts) {
            nextAudioStatus = 'pronto';
            nextAudioUrl = undefined;
            const scaled = target === 'completa' ? 42 : 100;
            updateJob(jobId, {
              progress: scaled,
              stageLabel: voiceReq.skipReason || 'Sem diálogo — TTS de fala ignorado',
            });
            patchSceneAssets(projectId, sceneId, {
              audioUrl: undefined,
              audioStatus: 'pronto',
              progress: scaled,
            });
          } else {
            const ttsRes = await providers.ttsProvider.synthesize({
              scene,
              character: leadChar,
              voiceId: voiceReq.voiceId,
              text: voiceReq.text,
              voiceRequest: voiceReq,
              signal: controller.signal,
              simulateFailure: simulateFailure && target === 'audio',
              onProgress: (ev) => {
                const scaled = target === 'completa' ? Math.round(ev.progress * 0.42) : ev.progress;
                updateJob(jobId, { progress: scaled, stageLabel: ev.stageLabel });
                patchSceneAssets(projectId, sceneId, { progress: scaled });
              },
            });
            nextAudioUrl = ttsRes.audioUrl;
            nextAudioStatus = 'pronto';
            patchSceneAssets(projectId, sceneId, {
              audioUrl: nextAudioUrl,
              audioStatus: 'pronto',
            });

            // Persiste automaticamente o voiceId gerado no personagem para manter continuidade
            if (leadChar && voiceReq.generatedNewVoice && ttsRes.voiceIdUsed) {
              setState((prev) => ({
                ...prev,
                characters: prev.characters.map((c) =>
                  c.id === leadChar.id
                    ? {
                        ...c,
                        voice: {
                          ...c.voice,
                          voiceId: ttsRes.voiceIdUsed,
                          notes: c.voice.notes?.trim() || ttsRes.generatedVoiceNotes || voiceReq.voiceNotes,
                          age: voiceReq.profile.age,
                          gender: voiceReq.profile.gender,
                          accent: voiceReq.profile.accent,
                          tone: voiceReq.profile.tone,
                          generatedFromProfile: true,
                        },
                        updatedAt: new Date().toISOString(),
                      }
                    : c
                ),
              }));
              notify(
                `Voz gerada automaticamente para ${leadChar.name} e salva como "${ttsRes.voiceIdUsed}".`,
                'success'
              );
            }
          }
        }

        if (target === 'video' || target === 'completa') {
          const negPrompt =
            scene.negativePromptOverride ||
            leadChar?.negativePrompt ||
            'sem texto na tela, sem marca d’água, sem legendas embutidas';

          const composedPrompt = [scene.cameraAction, scene.promptDirection || scene.visualPrompt]
            .filter(Boolean)
            .join(' — ');

          const videoRes = await providers.videoProvider.generate({
            scene,
            characters: sceneChars,
            format: project.format,
            prompt: composedPrompt || scene.visualPrompt,
            negativePrompt: negPrompt,
            durationSec: scene.durationSec,
            signal: controller.signal,
            simulateFailure,
            onProgress: (ev) => {
              const scaled =
                target === 'completa' ? 42 + Math.round(ev.progress * 0.46) : ev.progress;
              updateJob(jobId, { progress: scaled, stageLabel: ev.stageLabel });
              patchSceneAssets(projectId, sceneId, { progress: scaled });
            },
          });
          nextVideoThumb = videoRes.videoThumbnailUrl;
          nextVideoStatus = 'pronto';
          patchSceneAssets(projectId, sceneId, {
            videoThumbnailUrl: nextVideoThumb,
            videoStatus: 'pronto',
          });
        }

        if (
          target === 'completa' &&
          scene.hasDialogue &&
          scene.assets.lipSyncEnabled &&
          nextAudioUrl &&
          nextVideoThumb
        ) {
          await providers.lipSyncProvider.sync({
            scene,
            audioUrl: nextAudioUrl,
            videoThumbnailUrl: nextVideoThumb,
            signal: controller.signal,
            simulateFailure: false,
            onProgress: (ev) => {
              const scaled = 88 + Math.round(ev.progress * 0.12);
              updateJob(jobId, { progress: scaled, stageLabel: ev.stageLabel });
              patchSceneAssets(projectId, sceneId, { progress: scaled });
            },
          });
        }

        updateJob(jobId, {
          status: 'pronto',
          progress: 100,
          stageLabel: 'Concluído com sucesso',
          completedAt: new Date().toISOString(),
        });
        patchSceneAssets(projectId, sceneId, {
          audioStatus: nextAudioStatus,
          videoStatus: nextVideoStatus,
          overallStatus: computeOverallStatus(nextAudioStatus, nextVideoStatus),
          progress: nextAudioStatus === 'pronto' && nextVideoStatus === 'pronto' ? 100 : 50,
          lastError: undefined,
        });
        notify(`"${scene.title}" renderizada (${target}).`, 'success');
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        const message = isAbort
          ? 'Cancelado pelo usuário.'
          : err instanceof Error
            ? err.message
            : 'Erro desconhecido no provedor.';

        updateJob(jobId, {
          status: isAbort ? 'pendente' : 'erro',
          stageLabel: isAbort ? 'Cancelado' : 'Falha na renderização',
          error: isAbort ? undefined : message,
          completedAt: new Date().toISOString(),
        });

        patchSceneAssets(projectId, sceneId, {
          audioStatus:
            target === 'audio' || target === 'completa'
              ? isAbort
                ? 'pendente'
                : 'erro'
              : scene.assets.audioStatus,
          videoStatus:
            target === 'video' || target === 'completa'
              ? isAbort
                ? 'pendente'
                : 'erro'
              : scene.assets.videoStatus,
          overallStatus: isAbort ? 'pendente' : 'erro',
          lastError: isAbort ? undefined : message,
          progress: 0,
        });

        notify(isAbort ? `Render de "${scene.title}" cancelado.` : message, isAbort ? 'info' : 'error');
      } finally {
        controllersRef.current.delete(jobId);
      }
    },
    [notify, patchSceneAssets, providers, updateJob]
  );

  const enqueueAllProjectScenes = useCallback(
    (projectId: string) => {
      const project = stateRef.current.projects.find((p) => p.id === projectId);
      if (!project) return;
      const ordered = [...project.scenes].sort((a, b) => a.order - b.order);
      ordered.forEach((s) => {
        void enqueueSceneRender(projectId, s.id, 'completa');
      });
      notify(`${ordered.length} cenas enviadas para a fila.`, 'info');
    },
    [enqueueSceneRender, notify]
  );

  const cancelJob = useCallback((jobId: string) => {
    const ctrl = controllersRef.current.get(jobId);
    if (ctrl) {
      ctrl.abort();
    }
  }, []);

  const retryJob = useCallback(
    (job: RenderJob) => {
      void enqueueSceneRender(job.projectId, job.sceneId, job.target);
    },
    [enqueueSceneRender]
  );

  const clearFinishedJobs = useCallback(() => {
    setJobs((prev) => prev.filter((j) => j.status === 'gerando'));
  }, []);

  const setSimulateFailureMode = useCallback((enabled: boolean) => {
    setState((prev) => ({ ...prev, simulateFailureMode: enabled }));
  }, []);

  const setProviderAdapter = useCallback(
    (kind: keyof StudioDatabaseState['providerSettings'], value: string) => {
      setState((prev) => ({
        ...prev,
        providerSettings: {
          ...prev.providerSettings,
          [kind]: value,
        },
      }));
      notify('Configuração do adapter atualizada.', 'info');
    },
    [notify]
  );

  const resetDemoData = useCallback(() => {
    controllersRef.current.forEach((ctrl) => ctrl.abort());
    controllersRef.current.clear();
    setJobs([]);
    const seeded = studioStorage.resetState();
    setState(seeded);
    notify('Projeto de demonstração restaurado.', 'info');
  }, [notify]);

  const activeJobsCount = useMemo(
    () => jobs.filter((j) => j.status === 'gerando').length,
    [jobs]
  );

  return {
    state,
    activeProject,
    jobs,
    activeJobsCount,
    toasts,
    storageDriverName: studioStorage.driverName,
    dismissToast,
    setActiveProjectId,
    createProject,
    updateProject,
    duplicateProject,
    deleteProject,
    updateExportSettings,
    createCharacter,
    updateCharacter,
    deleteCharacter,
    addScene,
    updateScene,
    duplicateScene,
    deleteScene,
    reorderScenes,
    enqueueSceneRender,
    enqueueAllProjectScenes,
    cancelJob,
    retryJob,
    clearFinishedJobs,
    setSimulateFailureMode,
    setProviderAdapter,
    resetDemoData,
    notify,
  };
}
