import type { Character, Scene, VideoProject } from '../types/studio';

export type SyncStatus = 'sincronizando' | 'conectado' | 'local' | 'erro';

export interface SyncHealthResult {
  ok: boolean;
  configured: boolean;
  status: number;
  latencyMs?: number;
  serverTime?: string | null;
  error?: string;
}

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  status: number;
  offline?: boolean;
  unconfigured?: boolean;
  error?: string;
  code?: string | null;
  detail?: string;
}

export interface AssetMetadataInput {
  id?: string;
  ownerType: 'project' | 'character' | 'scene' | 'soundtrack' | 'export';
  ownerId: string;
  projectId?: string | null;
  storageBucket: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  fileName?: string;
  metadata?: Record<string, unknown>;
}

export interface AssetMetadataRecord extends AssetMetadataInput {
  id: string;
  createdAt: string;
}

const REQUEST_TIMEOUT_MS = 7000;

function isDataUri(value: unknown): boolean {
  return typeof value === 'string' && /^\s*data:/i.test(value);
}

/**
 * Remove strings `data:` (base64 inline) antes de enviar objetos para o PostgreSQL,
 * garantindo que apenas URLs ou referências leves sejam gravadas no banco.
 */
function stripDataUrisDeep<T>(input: T): T {
  if (typeof input === 'string') {
    return (isDataUri(input) ? '' : input) as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => stripDataUrisDeep(item)) as T;
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = typeof v === 'string' && isDataUri(v) ? '' : stripDataUrisDeep(v);
    }
    return out as T;
  }
  return input;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
      signal: controller.signal,
    });

    let json: Record<string, unknown> | null = null;
    try {
      json = (await response.json()) as Record<string, unknown>;
    } catch {
      json = null;
    }

    if (!response.ok) {
      const errorMsg =
        typeof json?.error === 'string'
          ? json.error
          : response.statusText
            ? `HTTP ${response.status} ${response.statusText}`
            : `Falha HTTP ${response.status} ao acessar ${url}.`;
      const code = typeof json?.code === 'string' ? json.code : null;
      const detail = typeof json?.detail === 'string' ? json.detail : undefined;
      return {
        ok: false,
        status: response.status,
        data: (json ?? undefined) as T | undefined,
        unconfigured: response.status === 503 && json?.configured === false,
        error: errorMsg,
        code,
        detail,
      };
    }

    return {
      ok: true,
      status: response.status,
      data: (json ?? {}) as T,
    };
  } catch (err) {
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      offline: true,
      error: isTimeout
        ? 'Tempo limite ao conectar com o servidor.'
        : 'Backend indisponível no momento.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export const aivenSync = {
  async checkHealth(): Promise<SyncHealthResult> {
    const res = await fetchJson<{
      ok: boolean;
      configured?: boolean;
      latencyMs?: number;
      serverTime?: string | null;
      error?: string;
    }>('/api/health', { method: 'GET' });

    if (res.ok && res.data?.ok) {
      return {
        ok: true,
        configured: true,
        status: res.status,
        latencyMs: res.data.latencyMs,
        serverTime: res.data.serverTime ?? null,
      };
    }

    if (res.offline) {
      return {
        ok: false,
        configured: false,
        status: res.status,
        error: res.error || 'Servidor /api/* indisponível — modo local ativo.',
      };
    }

    if (res.unconfigured) {
      return {
        ok: false,
        configured: false,
        status: res.status,
        error: res.error || 'Banco não configurado no servidor — modo local ativo.',
      };
    }

    return {
      ok: false,
      configured: true,
      status: res.status,
      error: res.error || `Falha HTTP ${res.status} ao verificar /api/health.`,
    };
  },

  // --- Projetos ---
  async fetchProjects(): Promise<ApiResult<{ projects: VideoProject[] }>> {
    return fetchJson<{ projects: VideoProject[] }>('/api/projects', { method: 'GET' });
  },

  async createProject(project: VideoProject): Promise<ApiResult<{ project: VideoProject }>> {
    return fetchJson<{ project: VideoProject }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(stripDataUrisDeep(project)),
    });
  },

  async updateProject(
    id: string,
    patch: Partial<Pick<VideoProject, 'title' | 'synopsis' | 'format' | 'exportSettings'>>
  ): Promise<ApiResult<{ project: VideoProject }>> {
    return fetchJson<{ project: VideoProject }>('/api/projects', {
      method: 'PUT',
      body: JSON.stringify(stripDataUrisDeep({ id, ...patch })),
    });
  },

  async deleteProject(id: string): Promise<ApiResult<{ ok: boolean; id: string }>> {
    return fetchJson<{ ok: boolean; id: string }>(`/api/projects?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // --- Personagens ---
  async fetchCharacters(): Promise<ApiResult<{ characters: Character[] }>> {
    return fetchJson<{ characters: Character[] }>('/api/characters', { method: 'GET' });
  },

  async upsertCharacter(character: Character): Promise<ApiResult<{ character: Character }>> {
    return fetchJson<{ character: Character }>('/api/characters', {
      method: 'POST',
      body: JSON.stringify(stripDataUrisDeep(character)),
    });
  },

  async updateCharacter(
    id: string,
    patch: Partial<Character>
  ): Promise<ApiResult<{ character: Character }>> {
    return fetchJson<{ character: Character }>('/api/characters', {
      method: 'PUT',
      body: JSON.stringify(stripDataUrisDeep({ id, ...patch })),
    });
  },

  async deleteCharacter(id: string): Promise<ApiResult<{ ok: boolean; id: string }>> {
    return fetchJson<{ ok: boolean; id: string }>(`/api/characters?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // --- Cenas ---
  async fetchScenes(projectId?: string): Promise<ApiResult<{ scenes: Scene[] }>> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return fetchJson<{ scenes: Scene[] }>(`/api/scenes${query}`, { method: 'GET' });
  },

  async upsertScene(projectId: string, scene: Scene): Promise<ApiResult<{ scene: Scene }>> {
    return fetchJson<{ scene: Scene }>('/api/scenes', {
      method: 'POST',
      body: JSON.stringify(stripDataUrisDeep({ projectId, ...scene })),
    });
  },

  async updateScene(
    projectId: string,
    sceneId: string,
    patch: Partial<Scene>
  ): Promise<ApiResult<{ scene: Scene }>> {
    return fetchJson<{ scene: Scene }>('/api/scenes', {
      method: 'PUT',
      body: JSON.stringify(stripDataUrisDeep({ id: sceneId, projectId, ...patch })),
    });
  },

  async reorderScenes(
    projectId: string,
    orderedSceneIds: string[]
  ): Promise<ApiResult<{ scenes: Scene[] }>> {
    return fetchJson<{ scenes: Scene[] }>('/api/scenes', {
      method: 'PUT',
      body: JSON.stringify({ projectId, orderedSceneIds }),
    });
  },

  async deleteScene(id: string): Promise<ApiResult<{ ok: boolean; id: string }>> {
    return fetchJson<{ ok: boolean; id: string }>(`/api/scenes?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // --- Assets (metadados apenas, sem base64) ---
  async fetchAssets(filters?: {
    ownerType?: AssetMetadataInput['ownerType'];
    ownerId?: string;
    projectId?: string;
  }): Promise<ApiResult<{ assets: AssetMetadataRecord[] }>> {
    const params = new URLSearchParams();
    if (filters?.ownerType) params.set('ownerType', filters.ownerType);
    if (filters?.ownerId) params.set('ownerId', filters.ownerId);
    if (filters?.projectId) params.set('projectId', filters.projectId);
    const qs = params.toString();
    return fetchJson<{ assets: AssetMetadataRecord[] }>(`/api/assets${qs ? `?${qs}` : ''}`, {
      method: 'GET',
    });
  },

  async registerAssetMetadata(
    input: AssetMetadataInput
  ): Promise<ApiResult<{ asset: AssetMetadataRecord }>> {
    return fetchJson<{ asset: AssetMetadataRecord }>('/api/assets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async deleteAssetMetadata(id: string): Promise<ApiResult<{ ok: boolean; id: string }>> {
    return fetchJson<{ ok: boolean; id: string }>(`/api/assets?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};
