import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeProjectDuration, createInitialDemoState, DEMO_ASSETS } from '../data/demoData';
import { aivenSync, isValidUuid, type ApiResult, type SyncStatus } from '../services/aivenSync';
import { createProviders } from '../services/providers';
import { buildVoiceRequest } from '../services/providers/voiceBuilder';
import { formatTimeRangeFromDuration } from '../services/script/parsePlanBlock';
import {
  clearLegacyFullState,
  loadPreferences,
  savePreferences,
} from '../services/storage/storageAdapter';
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

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function computeOverallStatus(audio: RenderStatus, video: RenderStatus): RenderStatus {
  if (audio === 'erro' || video === 'erro') return 'erro';
  if (audio === 'gerando' || video === 'gerando') return 'gerando';
  if (audio === 'pronto' && video === 'pronto') return 'pronto';
  return 'pendente';
}

type ApiErrorShape = Pick<
  ApiResult<unknown>,
  'ok' | 'status' | 'offline' | 'unconfigured' | 'error' | 'code' | 'field' | 'column' | 'detail'
>;

function formatApiErrorMessage(res: ApiErrorShape, fallback: string): string {
  const statusPart = res.status > 0 ? `HTTP ${res.status}` : 'Rede';
  const base = res.error || fallback;
  const fieldName = res.field || res.column;
  const fieldPart = fieldName && !base.toLowerCase().includes(fieldName.toLowerCase())
    ? ` (campo: ${fieldName})`
    : '';
  const codePart = res.code ? ` [${res.code}]` : '';
  return `${statusPart} · ${base}${fieldPart}${codePart}`;
}

function createEmptyBootState(): StudioDatabaseState {
  const prefs = loadPreferences();
  return {
    version: 1,
    activeProjectId: null,
    projects: [],
    characters: [],
    simulateFailureMode: prefs.simulateFailureMode,
    providerSettings: prefs.providerSettings,
  };
}

export interface UseStudioStoreOptions {
  currentUserId: string | null;
  onUnauthorized?: () => void;
}

export function useStudioStore(options: UseStudioStoreOptions) {
  const { currentUserId, onUnauthorized } = options;
  const [state, setState] = useState<StudioDatabaseState>(() => createEmptyBootState());
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('sincronizando');
  const [syncHttpStatus, setSyncHttpStatus] = useState<number | null>(null);
  const [syncMessage, setSyncMessage] = useState<string>('Aguardando autenticação...');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingSyncIds, setPendingSyncIds] = useState<string[]>([]);
  const [isRestoringDemo, setIsRestoringDemo] = useState(false);

  const providers = useMemo(() => createProviders(), []);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const debounceTimersRef = useRef<Map<string, number>>(new Map());
  const hydratedForUserRef = useRef<string | null>(null);
  const persistedProjectIdsRef = useRef<Set<string>>(new Set());
  const persistedCharacterIdsRef = useRef<Set<string>>(new Set());
  const ensureProjectPromiseRef = useRef<Promise<string | null> | null>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  const stateRef = useRef(state);
  const syncStatusRef = useRef<SyncStatus>(syncStatus);
  onUnauthorizedRef.current = onUnauthorized;
  stateRef.current = state;
  syncStatusRef.current = syncStatus;

  // Limpa qualquer estado completo antigo do localStorage (evita consumo desnecessário de cota)
  useEffect(() => {
    clearLegacyFullState();
  }, []);

  // Persiste no localStorage apenas preferências leves (activeProjectId só quando autenticado)
  useEffect(() => {
    savePreferences({
      activeProjectId: currentUserId ? state.activeProjectId : null,
      simulateFailureMode: state.simulateFailureMode,
      providerSettings: state.providerSettings,
    });
  }, [currentUserId, state.activeProjectId, state.simulateFailureMode, state.providerSettings]);

  // Limpa timers pendentes ao desmontar
  useEffect(() => {
    const timers = debounceTimersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  const notify = useCallback((message: string, tone: ToastNotice['tone'] = 'info') => {
    const id = makeUuid();
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addPendingSync = useCallback((entityId: string) => {
    setPendingSyncIds((prev) => (prev.includes(entityId) ? prev : [...prev, entityId]));
  }, []);

  const clearPendingSync = useCallback((entityId: string) => {
    setPendingSyncIds((prev) => prev.filter((id) => id !== entityId));
  }, []);

  const handleWriteResult = useCallback(
    (
      res: ApiErrorShape,
      options: {
        entityId?: string;
        confirmedId?: string | null;
        requirePersistedId?: boolean;
        fallbackError: string;
        notifyOnError?: boolean;
      }
    ): boolean => {
      setSyncHttpStatus(res.status > 0 ? res.status : null);
      const hasValidStatus = res.status === 200 || res.status === 201 || (res.ok && res.status === 0);
      const hasConfirmedId = !options.requirePersistedId || isValidUuid(options.confirmedId);

      if (res.ok && hasValidStatus && hasConfirmedId) {
        if (options.entityId) clearPendingSync(options.entityId);
        setSyncStatus('conectado');
        setSyncMessage('Sincronizado via /api/* com o Aiven');
        setLastSyncedAt(new Date().toISOString());
        return true;
      }

      if (res.status === 401) {
        onUnauthorizedRef.current?.();
        return false;
      }

      if (options.entityId) {
        addPendingSync(options.entityId);
      }
      const msg =
        res.ok && !hasConfirmedId
          ? `HTTP ${res.status || 200} · Resposta sem ID UUID persistido confirmado pelo servidor.`
          : formatApiErrorMessage(res, options.fallbackError);

      if (res.offline || res.unconfigured) {
        setSyncStatus('local');
        setSyncMessage(msg);
      } else {
        setSyncStatus('erro');
        setSyncMessage(msg);
      }
      if (options.notifyOnError !== false) {
        notify(msg, res.offline || res.unconfigured ? 'info' : 'error');
      }
      return false;
    },
    [addPendingSync, clearPendingSync, notify]
  );

  const scheduleDebouncedSync = useCallback((key: string, fn: () => Promise<void>, delayMs = 500) => {
    const prev = debounceTimersRef.current.get(key);
    if (prev) window.clearTimeout(prev);
    const timer = window.setTimeout(() => {
      debounceTimersRef.current.delete(key);
      // Permite disparar mesmo após um erro anterior para que o usuário possa corrigir e sincronizar
      if (syncStatusRef.current !== 'local') {
        void fn();
      }
    }, delayMs);
    debounceTimersRef.current.set(key, timer);
  }, []);

  const hydrateFromAiven = useCallback(
    async (manual = false) => {
      setSyncStatus('sincronizando');
      setSyncHttpStatus(null);
      setSyncMessage('Chamando /api/health...');

      const health = await aivenSync.checkHealth();
      if (!health.ok) {
        setSyncHttpStatus(health.status);
        if (!health.configured) {
          const msg =
            health.status > 0
              ? `HTTP ${health.status} · Modo local ativo (sem gravação em localStorage).`
              : `${health.error || 'Servidor /api/* indisponível.'} Modo local ativo.`;
          setSyncStatus('local');
          setSyncMessage(msg);
          if (manual) {
            notify(msg, 'info');
          }
        } else {
          const msg =
            health.status > 0
              ? `HTTP ${health.status} · ${health.error || 'Falha em /api/health.'}`
              : health.error || 'Falha em /api/health.';
          setSyncStatus('erro');
          setSyncMessage(msg);
          if (manual) {
            notify(`Erro de sincronização (${health.status > 0 ? `HTTP ${health.status}` : 'Rede'}).`, 'error');
          }
        }
        return;
      }

      const [projRes, charRes] = await Promise.all([
        aivenSync.fetchProjects(),
        aivenSync.fetchCharacters(),
      ]);

      // Se o GET inicial falhar (ex.: 401 ou 500), registra uma única vez e interrompe sem loops repetidos
      if (!projRes.ok || !charRes.ok) {
        const failed = !projRes.ok ? projRes : charRes;
        if (failed.status === 401) {
          onUnauthorizedRef.current?.();
          return;
        }
        setSyncHttpStatus(failed.status);
        const msg = formatApiErrorMessage(failed, 'Falha ao ler dados em /api/*.');
        setSyncStatus(failed.offline || failed.unconfigured ? 'local' : 'erro');
        setSyncMessage(msg);
        if (manual) {
          notify(msg, failed.offline || failed.unconfigured ? 'info' : 'error');
        }
        return;
      }

      let remoteProjects = projRes.data?.projects ?? [];
      let remoteCharacters = charRes.data?.characters ?? [];

      // Registra imediatamente os projetos e personagens já persistidos no banco
      persistedProjectIdsRef.current = new Set(remoteProjects.map((p) => p.id));
      persistedCharacterIdsRef.current = new Set(remoteCharacters.map((c) => c.id));

      // Caso o usuário autenticado ainda não tenha projeto no Aiven, cria um projeto inicial válido automaticamente
      if (remoteProjects.length === 0) {
        const now = new Date().toISOString();
        const defaultFormat: VideoFormat = '16:9';
        const formatMeta = FORMAT_META[defaultFormat];
        const initialProject: VideoProject = {
          id: makeUuid(),
          title: 'Meu Primeiro Projeto',
          synopsis: 'Projeto inicial criado automaticamente para sua conta no Kinetik Studio.',
          format: defaultFormat,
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
          scenes: [],
        };
        const createRes = await aivenSync.createProject(initialProject);
        if (!createRes.ok) {
          if (createRes.status === 401) {
            onUnauthorizedRef.current?.();
            return;
          }
          setSyncHttpStatus(createRes.status);
          const msg = formatApiErrorMessage(
            createRes,
            'Falha ao inicializar projeto inicial no Aiven.'
          );
          setSyncStatus('erro');
          setSyncMessage(msg);
          if (manual) notify(msg, 'error');
          return;
        }
        remoteProjects = [createRes.data?.project ?? initialProject];
        persistedProjectIdsRef.current = new Set(remoteProjects.map((p) => p.id));
      }

      const prefs = loadPreferences();
      const resolvedActiveId =
        remoteProjects.find((p) => p.id === prefs.activeProjectId)?.id ??
        remoteProjects[0]?.id ??
        null;

      setState((prev) => ({
        ...prev,
        projects: remoteProjects,
        characters: remoteCharacters,
        activeProjectId: resolvedActiveId,
      }));
      setPendingSyncIds([]);
      setSyncStatus('conectado');
      setSyncHttpStatus(health.status || 200);
      setSyncMessage(
        health.latencyMs !== undefined
          ? `HTTP ${health.status || 200} · Aiven ativo (${health.latencyMs}ms)`
          : `HTTP ${health.status || 200} · Sincronizado com o Aiven`
      );
      setLastSyncedAt(new Date().toISOString());
      if (manual) {
        notify('Sincronizado com o Aiven via /api/*.', 'success');
      }
    },
    [notify]
  );

  const resetSessionState = useCallback(() => {
    controllersRef.current.forEach((ctrl) => ctrl.abort());
    controllersRef.current.clear();
    debounceTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    debounceTimersRef.current.clear();
    persistedProjectIdsRef.current.clear();
    persistedCharacterIdsRef.current.clear();
    ensureProjectPromiseRef.current = null;
    hydratedForUserRef.current = null;
    setJobs([]);
    setPendingSyncIds([]);
    setLastSyncedAt(null);
    setSyncHttpStatus(null);
    setSyncStatus('sincronizando');
    setSyncMessage('Aguardando autenticação...');
    setState((prev) => ({
      version: prev.version,
      activeProjectId: null,
      projects: [],
      characters: [],
      simulateFailureMode: prev.simulateFailureMode,
      providerSettings: prev.providerSettings,
    }));
  }, []);

  // Isola completamente o estado em memória quando o usuário entra, sai ou troca de conta
  useEffect(() => {
    if (!currentUserId) {
      resetSessionState();
      return;
    }

    if (hydratedForUserRef.current === currentUserId) return;
    resetSessionState();
    hydratedForUserRef.current = currentUserId;
    void hydrateFromAiven(false);
  }, [currentUserId, hydrateFromAiven, resetSessionState]);

  const ensureActiveProjectPersisted = useCallback(
    async (preferredProjectId?: string | null): Promise<string | null> => {
      const currentState = stateRef.current;
      const candidateId =
        preferredProjectId ||
        currentState.activeProjectId ||
        currentState.projects[0]?.id ||
        null;

      if (candidateId && isValidUuid(candidateId) && persistedProjectIdsRef.current.has(candidateId)) {
        return candidateId;
      }

      // Evita chamadas paralelas duplicadas criando múltiplos projetos
      if (ensureProjectPromiseRef.current) {
        return ensureProjectPromiseRef.current;
      }

      const promise = (async (): Promise<string | null> => {
        const projRes = await aivenSync.fetchProjects();
        if (!projRes.ok) {
          if (projRes.offline || projRes.unconfigured) {
            setSyncStatus('local');
            setSyncHttpStatus(projRes.status > 0 ? projRes.status : null);
            return null;
          }
          handleWriteResult(projRes, {
            fallbackError: 'Falha ao consultar projetos em /api/projects.',
            notifyOnError: false,
          });
          return null;
        }

        const remoteProjects = projRes.data?.projects ?? [];
        if (remoteProjects.length > 0) {
          persistedProjectIdsRef.current = new Set(remoteProjects.map((p) => p.id));
          const prefs = loadPreferences();
          const chosen =
            remoteProjects.find((p) => p.id === preferredProjectId)?.id ??
            remoteProjects.find((p) => p.id === stateRef.current.activeProjectId)?.id ??
            remoteProjects.find((p) => p.id === prefs.activeProjectId)?.id ??
            remoteProjects[0].id;

          setState((prev) => ({
            ...prev,
            projects: remoteProjects,
            activeProjectId: chosen,
          }));
          setSyncStatus('conectado');
          setSyncHttpStatus(projRes.status || 200);
          return isValidUuid(chosen) ? chosen : null;
        }

        // Nenhum projeto encontrado em public.projects — cria automaticamente via POST /api/projects
        const now = new Date().toISOString();
        const existingLocal = stateRef.current.projects.find((p) => isValidUuid(p.id));
        const defaultFormat: VideoFormat = existingLocal?.format ?? '16:9';
        const formatMeta = FORMAT_META[defaultFormat];
        const projectToCreate: VideoProject = existingLocal
          ? { ...existingLocal }
          : {
              id: makeUuid(),
              title: 'Projeto Principal',
              synopsis: '',
              format: defaultFormat,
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
              scenes: [],
            };

        const createRes = await aivenSync.createProject(projectToCreate);
        const createdId = createRes.data?.project?.id ?? null;
        if (!createRes.ok || !isValidUuid(createdId)) {
          handleWriteResult(createRes, {
            entityId: projectToCreate.id,
            confirmedId: createdId,
            requirePersistedId: true,
            fallbackError: 'Falha ao criar projeto automático em /api/projects.',
          });
          return null;
        }

        const persistedProject: VideoProject = {
          ...projectToCreate,
          ...(createRes.data?.project ?? {}),
          id: createdId,
        };
        persistedProjectIdsRef.current.add(createdId);
        setState((prev) => ({
          ...prev,
          projects: [persistedProject, ...prev.projects.filter((p) => p.id !== createdId)],
          activeProjectId: createdId,
        }));
        clearPendingSync(projectToCreate.id);
        setSyncStatus('conectado');
        setSyncHttpStatus(createRes.status || 201);
        setSyncMessage('Sincronizado via /api/* com o Aiven');
        setLastSyncedAt(new Date().toISOString());
        return createdId;
      })();

      ensureProjectPromiseRef.current = promise;
      try {
        return await promise;
      } finally {
        ensureProjectPromiseRef.current = null;
      }
    },
    [clearPendingSync, handleWriteResult]
  );

  const retrySync = useCallback(() => {
    void hydrateFromAiven(true);
  }, [hydrateFromAiven]);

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
        id: makeUuid(),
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
            id: makeUuid(),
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

      if (syncStatusRef.current === 'conectado') {
        void aivenSync.createProject(newProject).then((res) => {
          if (
            handleWriteResult(res, {
              entityId: newProject.id,
              fallbackError: 'Falha ao salvar projeto no Aiven.',
            })
          ) {
            persistedProjectIdsRef.current.add(newProject.id);
          }
        });
      }
      return newProject;
    },
    [handleWriteResult, notify]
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

      scheduleDebouncedSync(`proj:${projectId}`, async () => {
        const current = stateRef.current.projects.find((p) => p.id === projectId);
        if (!current) return;
        const res = await aivenSync.updateProject(projectId, {
          title: current.title,
          synopsis: current.synopsis,
          format: current.format,
          exportSettings: current.exportSettings,
        });
        handleWriteResult(res, {
          entityId: projectId,
          fallbackError: 'Falha ao atualizar projeto no Aiven.',
        });
      });
    },
    [handleWriteResult, scheduleDebouncedSync]
  );

  const duplicateProject = useCallback(
    (projectId: string) => {
      const source = stateRef.current.projects.find((p) => p.id === projectId);
      if (!source) return;
      const now = new Date().toISOString();
      const copy: VideoProject = {
        ...source,
        id: makeUuid(),
        title: `${source.title} (Cópia)`,
        createdAt: now,
        updatedAt: now,
        scenes: source.scenes.map((s) => ({
          ...s,
          id: makeUuid(),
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

      if (syncStatusRef.current === 'conectado') {
        void aivenSync.createProject(copy).then((res) => {
          if (
            handleWriteResult(res, {
              entityId: copy.id,
              fallbackError: 'Falha ao duplicar projeto no Aiven.',
            })
          ) {
            persistedProjectIdsRef.current.add(copy.id);
          }
        });
      }
    },
    [handleWriteResult, notify]
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      const snapshot = stateRef.current.projects;
      const prevActiveId = stateRef.current.activeProjectId;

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

      if (syncStatusRef.current !== 'conectado') {
        notify('Projeto excluído (modo local).', 'info');
        return;
      }

      void aivenSync.deleteProject(projectId).then((res) => {
        if (
          handleWriteResult(res, {
            fallbackError: 'Falha ao excluir projeto no Aiven.',
          })
        ) {
          clearPendingSync(projectId);
          persistedProjectIdsRef.current.delete(projectId);
          notify('Projeto excluído.', 'info');
        } else {
          // Reverte na UI para manter consistência com o banco
          setState((prev) => ({
            ...prev,
            projects: snapshot,
            activeProjectId: prevActiveId,
          }));
        }
      });
    },
    [clearPendingSync, handleWriteResult, notify]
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

      scheduleDebouncedSync(`proj:${projectId}`, async () => {
        const current = stateRef.current.projects.find((p) => p.id === projectId);
        if (!current) return;
        const res = await aivenSync.updateProject(projectId, {
          exportSettings: current.exportSettings,
        });
        handleWriteResult(res, {
          entityId: projectId,
          fallbackError: 'Falha ao salvar configurações de exportação no Aiven.',
        });
      });
    },
    [handleWriteResult, scheduleDebouncedSync]
  );

  // --- Personagens ---
  const syncCharacterToAiven = useCallback(
    async (
      character: Character,
      preferredProjectId?: string | null,
      options?: { forceUpsert?: boolean; notifyOnSuccess?: boolean; notifyOnError?: boolean }
    ): Promise<boolean> => {
      const currentState = stateRef.current;
      let targetProjectId =
        preferredProjectId ||
        character.projectId ||
        currentState.activeProjectId ||
        currentState.projects[0]?.id ||
        null;

      // Garante via GET/POST /api/projects que exista um project_id UUID válido já persistido no Aiven
      if (!targetProjectId || !isValidUuid(targetProjectId) || !persistedProjectIdsRef.current.has(targetProjectId)) {
        const ensuredId = await ensureActiveProjectPersisted(targetProjectId);
        if (ensuredId && isValidUuid(ensuredId)) {
          targetProjectId = ensuredId;
        }
      }

      if (!targetProjectId || !isValidUuid(targetProjectId)) {
        addPendingSync(character.id);
        if (syncStatusRef.current !== 'local') {
          const msg =
            'HTTP 400 · Nenhum project_id UUID válido do projeto ativo para enviar o personagem (campo: project_id) [MISSING_PROJECT_ID]';
          setSyncHttpStatus(400);
          setSyncStatus('erro');
          setSyncMessage(msg);
          if (options?.notifyOnError !== false) {
            notify(msg, 'error');
          }
        }
        return false;
      }

      if (!character.name?.trim()) {
        addPendingSync(character.id);
        const msg =
          'HTTP 400 · Nome do personagem obrigatório para sincronizar (campo: name) [VALIDATION_ERROR]';
        setSyncHttpStatus(400);
        setSyncStatus('erro');
        setSyncMessage(msg);
        if (options?.notifyOnError !== false) {
          notify(msg, 'error');
        }
        return false;
      }

      // Garante que o project_id válido fique anexado no estado do personagem
      if (character.projectId !== targetProjectId) {
        setState((prev) => ({
          ...prev,
          characters: prev.characters.map((c) =>
            c.id === character.id ? { ...c, projectId: targetProjectId! } : c
          ),
        }));
      }

      const payloadChar: Character = { ...character, projectId: targetProjectId };
      const shouldUpsert =
        options?.forceUpsert === true || !persistedCharacterIdsRef.current.has(character.id);

      let res = shouldUpsert
        ? await aivenSync.upsertCharacter(payloadChar, targetProjectId)
        : await aivenSync.updateCharacter(character.id, payloadChar, targetProjectId);

      // Se PUT retornou 404 (personagem ainda não existe no banco), envia via POST upsert idempotente
      if (!res.ok && !shouldUpsert && res.status === 404) {
        res = await aivenSync.upsertCharacter(payloadChar, targetProjectId);
      }

      // Se project_id ainda não existir em public.projects, mas existir localmente, grava o projeto antes e reenvia uma vez
      if (!res.ok && res.code === 'PROJECT_NOT_FOUND') {
        const localProj = currentState.projects.find((p) => p.id === targetProjectId);
        if (localProj) {
          const projRes = await aivenSync.createProject(localProj);
          if (projRes.ok && isValidUuid(projRes.data?.project?.id)) {
            targetProjectId = projRes.data!.project.id;
            persistedProjectIdsRef.current.add(targetProjectId);
            res = await aivenSync.upsertCharacter(
              { ...payloadChar, projectId: targetProjectId },
              targetProjectId
            );
          } else {
            return handleWriteResult(projRes, {
              entityId: character.id,
              fallbackError: 'Falha ao persistir o projeto ativo antes de salvar o personagem.',
              notifyOnError: options?.notifyOnError,
            });
          }
        }
      }

      const confirmedId = res.data?.character?.id ?? null;
      const ok = handleWriteResult(res, {
        entityId: character.id,
        confirmedId,
        requirePersistedId: true,
        fallbackError: 'Falha ao sincronizar personagem no Aiven.',
        notifyOnError: options?.notifyOnError,
      });

      if (ok && confirmedId && isValidUuid(confirmedId)) {
        persistedProjectIdsRef.current.add(targetProjectId);
        persistedCharacterIdsRef.current.add(confirmedId);
        if (confirmedId !== character.id) {
          clearPendingSync(character.id);
          setState((prev) => ({
            ...prev,
            characters: prev.characters.map((c) =>
              c.id === character.id ? { ...c, id: confirmedId, projectId: targetProjectId! } : c
            ),
          }));
        }
        if (options?.notifyOnSuccess) {
          notify(`Personagem "${payloadChar.name}" sincronizado no Aiven.`, 'success');
        }
      }
      return ok;
    },
    [addPendingSync, clearPendingSync, ensureActiveProjectPersisted, handleWriteResult, notify]
  );

  const createCharacter = useCallback(
    (payload?: Partial<Omit<Character, 'id' | 'createdAt' | 'updatedAt'>>) => {
      const now = new Date().toISOString();
      const currentState = stateRef.current;
      const targetProjectId =
        payload?.projectId ||
        currentState.activeProjectId ||
        currentState.projects[0]?.id ||
        undefined;

      const newChar: Character = {
        id: makeUuid(),
        projectId: targetProjectId,
        name: (payload?.name || 'Novo Personagem').trim() || 'Novo Personagem',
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

      if (syncStatusRef.current === 'local') {
        notify(`Personagem "${newChar.name}" adicionado (modo local).`, 'success');
        return newChar;
      }

      // Mantém "Pendente de sync" até o backend confirmar HTTP 200/201 com o ID persistido
      addPendingSync(newChar.id);
      void syncCharacterToAiven(newChar, targetProjectId, {
        forceUpsert: true,
        notifyOnSuccess: true,
      });
      return newChar;
    },
    [addPendingSync, notify, syncCharacterToAiven]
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

      if (syncStatusRef.current !== 'local') {
        addPendingSync(characterId);
      }

      scheduleDebouncedSync(`char:${characterId}`, async () => {
        const current = stateRef.current.characters.find((c) => c.id === characterId);
        if (!current) return;
        await syncCharacterToAiven(current, current.projectId, {
          forceUpsert: !persistedCharacterIdsRef.current.has(characterId),
          notifyOnSuccess: false,
        });
      });
    },
    [addPendingSync, scheduleDebouncedSync, syncCharacterToAiven]
  );

  const resendCharacterSync = useCallback(
    async (characterId: string) => {
      const current = stateRef.current.characters.find((c) => c.id === characterId);
      if (!current) return;
      addPendingSync(characterId);
      await syncCharacterToAiven(current, current.projectId, {
        forceUpsert: true,
        notifyOnSuccess: true,
      });
    },
    [addPendingSync, syncCharacterToAiven]
  );

  const retryPendingSync = useCallback(async () => {
    const pendingSnapshot = [...pendingSyncIds];
    if (pendingSnapshot.length === 0) {
      void hydrateFromAiven(true);
      return;
    }

    setSyncStatus('sincronizando');
    setSyncMessage(`Reenviando ${pendingSnapshot.length} item(ns) pendente(s)...`);

    let okCount = 0;
    let failCount = 0;
    for (const entityId of pendingSnapshot) {
      const char = stateRef.current.characters.find((c) => c.id === entityId);
      if (char) {
        const ok = await syncCharacterToAiven(char, char.projectId, {
          forceUpsert: true,
          notifyOnSuccess: false,
          notifyOnError: false,
        });
        if (ok) okCount++;
        else failCount++;
        continue;
      }

      const proj = stateRef.current.projects.find((p) => p.id === entityId);
      if (proj) {
        const res = await aivenSync.createProject(proj);
        const confirmedId = res.data?.project?.id ?? null;
        if (
          handleWriteResult(res, {
            entityId: proj.id,
            confirmedId,
            requirePersistedId: true,
            fallbackError: 'Falha ao reenviar projeto pendente.',
            notifyOnError: false,
          })
        ) {
          persistedProjectIdsRef.current.add(confirmedId || proj.id);
          okCount++;
        } else {
          failCount++;
        }
        continue;
      }

      // Cena pendente
      let matchedProjId: string | null = null;
      let matchedScene: Scene | null = null;
      for (const p of stateRef.current.projects) {
        const s = p.scenes.find((sc) => sc.id === entityId);
        if (s) {
          matchedProjId = p.id;
          matchedScene = s;
          break;
        }
      }
      if (matchedProjId && matchedScene) {
        const res = await aivenSync.upsertScene(matchedProjId, matchedScene);
        const confirmedId = res.data?.scene?.id ?? null;
        if (
          handleWriteResult(res, {
            entityId: matchedScene.id,
            confirmedId,
            requirePersistedId: true,
            fallbackError: 'Falha ao reenviar cena pendente.',
            notifyOnError: false,
          })
        ) {
          okCount++;
        } else {
          failCount++;
        }
      } else {
        clearPendingSync(entityId);
      }
    }

    if (failCount === 0 && okCount > 0) {
      notify(`${okCount} item(ns) pendente(s) sincronizado(s) no Aiven.`, 'success');
    } else if (failCount > 0) {
      notify(
        `${okCount} sincronizado(s), ${failCount} ainda pendente(s). Veja o erro na barra lateral.`,
        'error'
      );
    }
  }, [clearPendingSync, handleWriteResult, hydrateFromAiven, notify, pendingSyncIds, syncCharacterToAiven]);

  const deleteCharacter = useCallback(
    (characterId: string) => {
      if (isRestoringDemo) {
        notify('Aguarde a restauração do exemplo finalizar antes de excluir personagens.', 'info');
        return;
      }

      const prevCharacters = stateRef.current.characters;
      const prevProjects = stateRef.current.projects;
      const wasKnownInDb = persistedCharacterIdsRef.current.has(characterId);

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
      clearPendingSync(characterId);
      persistedCharacterIdsRef.current.delete(characterId);

      if (syncStatusRef.current !== 'conectado') {
        notify('Personagem removido (modo local).', 'info');
        return;
      }

      // Se não for um UUID válido ou nunca foi persistido no banco, apenas remove do estado local
      if (!isValidUuid(characterId) || (!wasKnownInDb && pendingSyncIds.includes(characterId))) {
        notify('Personagem removido localmente.', 'info');
        return;
      }

      void aivenSync.deleteCharacter(characterId).then((res) => {
        // DELETE idempotente: 200 ou 404 significam que o item já não existe no Aiven
        if (res.ok || res.status === 404) {
          clearPendingSync(characterId);
          persistedCharacterIdsRef.current.delete(characterId);
          if (res.ok) {
            setSyncStatus('conectado');
            setSyncHttpStatus(res.status || 200);
            setSyncMessage('Sincronizado via /api/* com o Aiven');
            setLastSyncedAt(new Date().toISOString());
          }
          notify('Personagem removido da biblioteca.', 'info');
          return;
        }

        handleWriteResult(res, {
          fallbackError: 'Falha ao remover personagem no Aiven.',
        });
        // Reverte na UI somente em erros reais de banco/rede
        if (wasKnownInDb) {
          persistedCharacterIdsRef.current.add(characterId);
        }
        setState((prev) => ({
          ...prev,
          characters: prevCharacters,
          projects: prevProjects,
        }));
      });
    },
    [clearPendingSync, handleWriteResult, isRestoringDemo, notify, pendingSyncIds]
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
        id: makeUuid(),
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

      if (syncStatusRef.current === 'conectado') {
        void aivenSync.upsertScene(projectId, newScene).then((res) => {
          handleWriteResult(res, {
            entityId: newScene.id,
            fallbackError: 'Falha ao adicionar cena no Aiven.',
          });
        });
      }
      return newScene;
    },
    [handleWriteResult, notify]
  );

  const updateScene = useCallback(
    (projectId: string, sceneId: string, patch: Partial<Scene>) => {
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

      scheduleDebouncedSync(`scene:${sceneId}`, async () => {
        const proj = stateRef.current.projects.find((p) => p.id === projectId);
        const scene = proj?.scenes.find((s) => s.id === sceneId);
        if (!scene) return;
        const res = await aivenSync.updateScene(projectId, sceneId, scene);
        handleWriteResult(res, {
          entityId: sceneId,
          fallbackError: 'Falha ao atualizar cena no Aiven.',
        });
      });
    },
    [handleWriteResult, scheduleDebouncedSync]
  );

  const duplicateScene = useCallback(
    (projectId: string, sceneId: string) => {
      let duplicatedScene: Scene | null = null;
      let orderedIds: string[] = [];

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
            id: makeUuid(),
            title: `${source.title} (Cópia)`,
            assets: { ...source.assets },
          };
          ordered.splice(idx + 1, 0, copy);
          const nextScenes = ordered.map((s, i) => ({ ...s, order: i }));
          duplicatedScene = nextScenes[idx + 1];
          orderedIds = nextScenes.map((s) => s.id);
          return {
            ...p,
            scenes: nextScenes,
            updatedAt: new Date().toISOString(),
          };
        }),
      }));
      notify('Cena duplicada na sequência.', 'success');

      if (syncStatusRef.current === 'conectado' && duplicatedScene) {
        const created: Scene = duplicatedScene;
        void aivenSync.upsertScene(projectId, created).then(async (res) => {
          if (
            handleWriteResult(res, {
              entityId: created.id,
              fallbackError: 'Falha ao duplicar cena no Aiven.',
            }) &&
            orderedIds.length > 0
          ) {
            const reorderRes = await aivenSync.reorderScenes(projectId, orderedIds);
            if (!reorderRes.ok) {
              handleWriteResult(reorderRes, {
                entityId: projectId,
                fallbackError: 'Falha ao reordenar cenas no Aiven.',
              });
            }
          }
        });
      }
    },
    [handleWriteResult, notify]
  );

  const deleteScene = useCallback(
    (projectId: string, sceneId: string) => {
      const prevProjects = stateRef.current.projects;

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

      if (syncStatusRef.current !== 'conectado') {
        notify('Cena removida (modo local).', 'info');
        return;
      }

      void aivenSync.deleteScene(sceneId).then((res) => {
        if (
          handleWriteResult(res, {
            fallbackError: 'Falha ao remover cena no Aiven.',
          })
        ) {
          clearPendingSync(sceneId);
          notify('Cena removida.', 'info');
        } else {
          // Reverte na UI para manter consistência com o banco
          setState((prev) => ({ ...prev, projects: prevProjects }));
        }
      });
    },
    [clearPendingSync, handleWriteResult, notify]
  );

  const reorderScenes = useCallback(
    (projectId: string, orderedSceneIds: string[]) => {
      const prevProjects = stateRef.current.projects;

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
          p.scenes.forEach((s) => {
            if (!orderedSceneIds.includes(s.id)) {
              nextScenes.push({ ...s, order: nextScenes.length });
            }
          });
          return { ...p, scenes: nextScenes, updatedAt: new Date().toISOString() };
        }),
      }));

      if (syncStatusRef.current === 'conectado') {
        void aivenSync.reorderScenes(projectId, orderedSceneIds).then((res) => {
          if (
            !handleWriteResult(res, {
              entityId: projectId,
              fallbackError: 'Falha ao salvar nova ordem das cenas no Aiven.',
            })
          ) {
            setState((prev) => ({ ...prev, projects: prevProjects }));
          }
        });
      }
    },
    [handleWriteResult]
  );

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

      const jobId = makeUuid();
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

            if (leadChar && voiceReq.generatedNewVoice && ttsRes.voiceIdUsed) {
              const updatedVoice = {
                ...leadChar.voice,
                voiceId: ttsRes.voiceIdUsed,
                notes: leadChar.voice.notes?.trim() || ttsRes.generatedVoiceNotes || voiceReq.voiceNotes,
                age: voiceReq.profile.age,
                gender: voiceReq.profile.gender,
                accent: voiceReq.profile.accent,
                tone: voiceReq.profile.tone,
                generatedFromProfile: true,
              };
              setState((prev) => ({
                ...prev,
                characters: prev.characters.map((c) =>
                  c.id === leadChar.id
                    ? { ...c, voice: updatedVoice, updatedAt: new Date().toISOString() }
                    : c
                ),
              }));
              if (syncStatusRef.current !== 'local') {
                addPendingSync(leadChar.id);
                const updatedChar: Character = {
                  ...leadChar,
                  projectId: leadChar.projectId || projectId,
                  voice: updatedVoice,
                  updatedAt: new Date().toISOString(),
                };
                void syncCharacterToAiven(updatedChar, leadChar.projectId || projectId, {
                  forceUpsert: !persistedCharacterIdsRef.current.has(leadChar.id),
                  notifyOnSuccess: false,
                });
              }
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
        const finalAssets = {
          ...scene.assets,
          audioStatus: nextAudioStatus,
          videoStatus: nextVideoStatus,
          overallStatus: computeOverallStatus(nextAudioStatus, nextVideoStatus),
          progress: nextAudioStatus === 'pronto' && nextVideoStatus === 'pronto' ? 100 : 50,
          lastError: undefined,
          audioUrl: nextAudioUrl,
          videoThumbnailUrl: nextVideoThumb,
        };
        patchSceneAssets(projectId, sceneId, finalAssets);
        if (syncStatusRef.current === 'conectado') {
          void aivenSync.updateScene(projectId, sceneId, { assets: finalAssets }).then((res) => {
            handleWriteResult(res, {
              entityId: sceneId,
              fallbackError: 'Falha ao salvar status de render da cena no Aiven.',
            });
          });
        }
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
    [addPendingSync, handleWriteResult, notify, patchSceneAssets, providers, syncCharacterToAiven, updateJob]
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

    // Gera UUIDs reais novos para projetos, cenas e personagens (evita colidir com IDs de exemplo já removidos)
    const rawSeed = createInitialDemoState();
    const charIdMap = new Map<string, string>();
    const freshCharacters: Character[] = rawSeed.characters.map((c) => {
      const newId = makeUuid();
      charIdMap.set(c.id, newId);
      return {
        ...c,
        id: newId,
        images: c.images.map((img) => ({ ...img, id: makeUuid() })),
      };
    });
    const freshProjects: VideoProject[] = rawSeed.projects.map((p) => {
      const newProjId = makeUuid();
      return {
        ...p,
        id: newProjId,
        scenes: p.scenes.map((s) => ({
          ...s,
          id: makeUuid(),
          characterIds: s.characterIds.map((oldId) => charIdMap.get(oldId) ?? oldId),
          assets: { ...s.assets },
        })),
      };
    });
    const seedProjectId = freshProjects[0]?.id;
    const seededWithProj: StudioDatabaseState = {
      ...rawSeed,
      activeProjectId: seedProjectId ?? null,
      projects: freshProjects,
      characters: freshCharacters.map((c) => ({ ...c, projectId: seedProjectId })),
    };

    if (syncStatusRef.current !== 'conectado') {
      persistedProjectIdsRef.current = new Set();
      persistedCharacterIdsRef.current = new Set();
      setState((prev) => ({
        ...seededWithProj,
        simulateFailureMode: prev.simulateFailureMode,
        providerSettings: prev.providerSettings,
      }));
      notify('Projeto de demonstração restaurado (modo local).', 'info');
      return;
    }

    setIsRestoringDemo(true);
    setState((prev) => ({
      ...seededWithProj,
      simulateFailureMode: prev.simulateFailureMode,
      providerSettings: prev.providerSettings,
    }));

    void (async () => {
      try {
        const projResults = await Promise.all(
          freshProjects.map((p) => aivenSync.createProject(p))
        );
        const failedProj = projResults.find((r) => !r.ok);
        if (failedProj) {
          handleWriteResult(failedProj, {
            fallbackError: 'Falha ao restaurar projeto de exemplo no Aiven.',
          });
          return;
        }
        const persistedProjects = projResults.map((r, i) => r.data?.project ?? freshProjects[i]);
        const realProjectId = persistedProjects[0]?.id ?? seedProjectId;
        persistedProjectIdsRef.current = new Set(persistedProjects.map((p) => p.id));

        if (!realProjectId || !isValidUuid(realProjectId)) {
          notify('Projeto restaurado localmente sem project_id válido no Aiven.', 'info');
          return;
        }

        const charResults = await Promise.all(
          freshCharacters.map((c) =>
            aivenSync.upsertCharacter({ ...c, projectId: realProjectId }, realProjectId)
          )
        );
        const failedChar = charResults.find((r) => !r.ok);
        if (failedChar) {
          handleWriteResult(failedChar, {
            fallbackError: 'Falha ao restaurar personagens de exemplo no Aiven.',
          });
          return;
        }

        // Mantém os metadados completos locais (role, voice, images) com os UUIDs reais confirmados no banco
        const confirmedChars = freshCharacters.map((c, i) => ({
          ...c,
          id: charResults[i].data?.character?.id || c.id,
          projectId: realProjectId,
        }));
        persistedCharacterIdsRef.current = new Set(confirmedChars.map((c) => c.id));
        setState((prev) => ({
          ...prev,
          activeProjectId: realProjectId,
          projects: persistedProjects.map((p, idx) => ({
            ...freshProjects[idx],
            ...p,
            scenes: p.scenes && p.scenes.length > 0 ? p.scenes : freshProjects[idx].scenes,
          })),
          characters: confirmedChars,
        }));
        setPendingSyncIds([]);
        handleWriteResult(projResults[0], {
          fallbackError: '',
          notifyOnError: false,
        });
        notify('Exemplo restaurado e sincronizado no Aiven com novos UUIDs.', 'success');
      } finally {
        setIsRestoringDemo(false);
      }
    })();
  }, [handleWriteResult, notify]);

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
    syncStatus,
    syncHttpStatus,
    syncMessage,
    lastSyncedAt,
    pendingSyncIds,
    pendingSyncCount: pendingSyncIds.length,
    isRestoringDemo,
    retrySync,
    retryPendingSync,
    resendCharacterSync,
    ensureActiveProjectPersisted,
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
    resetSessionState,
    notify,
  };
}
