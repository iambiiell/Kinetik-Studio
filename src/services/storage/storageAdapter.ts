import type { StudioDatabaseState } from '../../types/studio';

const PREFS_STORAGE_KEY = 'kinetik_studio_prefs_v2';

export interface LightweightPreferences {
  activeProjectId: string | null;
  simulateFailureMode: boolean;
  providerSettings: StudioDatabaseState['providerSettings'];
}

const DEFAULT_PREFERENCES: LightweightPreferences = {
  activeProjectId: null,
  simulateFailureMode: false,
  providerSettings: {
    ttsAdapter: 'mock_tts',
    videoAdapter: 'mock_video',
    lipSyncAdapter: 'mock_lipsync',
  },
};

/**
 * Persistência leve em localStorage:
 * Armazena apenas `activeProjectId` e preferências leves de interface.
 * Projetos, personagens e cenas são sincronizados com o PostgreSQL da Aiven via `/api/*`.
 */
export function loadPreferences(): LightweightPreferences {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<LightweightPreferences>;
    return {
      activeProjectId:
        typeof parsed.activeProjectId === 'string' ? parsed.activeProjectId : null,
      simulateFailureMode: Boolean(parsed.simulateFailureMode),
      providerSettings: {
        ttsAdapter: parsed.providerSettings?.ttsAdapter ?? DEFAULT_PREFERENCES.providerSettings.ttsAdapter,
        videoAdapter: parsed.providerSettings?.videoAdapter ?? DEFAULT_PREFERENCES.providerSettings.videoAdapter,
        lipSyncAdapter: parsed.providerSettings?.lipSyncAdapter ?? DEFAULT_PREFERENCES.providerSettings.lipSyncAdapter,
      },
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: LightweightPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Preferências leves não devem bloquear o fluxo do estúdio.
  }
}

export function clearLegacyFullState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem('kinetik_studio_state_v1');
  } catch {
    // Sem ação necessária.
  }
}

/**
 * Esquema PostgreSQL (Aiven) utilizado pelas Netlify Functions.
 */
export const POSTGRES_SCHEMA_SQL = `-- Esquema PostgreSQL para Kinetik Studio (Aiven via Netlify Functions)
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL DEFAULT 'project',
  title TEXT NOT NULL,
  synopsis TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT '16:9' CHECK (format IN ('16:9', '9:16', '1:1')),
  export_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'project';

CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL DEFAULT 'character',
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  physical_description TEXT NOT NULL DEFAULT '',
  style_prompt TEXT NOT NULL DEFAULT '',
  negative_prompt TEXT NOT NULL DEFAULT '',
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  voice JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE characters ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'character';

CREATE TABLE IF NOT EXISTS scenes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_type TEXT NOT NULL DEFAULT 'scene',
  title TEXT NOT NULL,
  shot_code TEXT NOT NULL DEFAULT 'Plano 1.1',
  time_range TEXT NOT NULL DEFAULT '00:00-00:08',
  character_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  dialogue TEXT NOT NULL DEFAULT '',
  dialogue_text TEXT NOT NULL DEFAULT '',
  has_dialogue BOOLEAN NOT NULL DEFAULT TRUE,
  camera_action TEXT NOT NULL DEFAULT '',
  audio_sfx_music TEXT NOT NULL DEFAULT '',
  prompt_direction TEXT NOT NULL DEFAULT '',
  visual_prompt TEXT NOT NULL DEFAULT '',
  negative_prompt_override TEXT,
  duration_sec NUMERIC(8,2) NOT NULL DEFAULT 8,
  framing TEXT NOT NULL DEFAULT 'plano_medio' CHECK (framing IN ('plano_aberto', 'plano_medio', 'close_up')),
  transition TEXT NOT NULL DEFAULT 'fade' CHECK (transition IN ('corte_seco', 'fade')),
  scene_order INTEGER NOT NULL DEFAULT 0,
  assets JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE scenes ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'scene';

CREATE INDEX IF NOT EXISTS idx_scenes_project_order ON scenes(project_id, scene_order);

CREATE TABLE IF NOT EXISTS kinetik_assets (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL DEFAULT 'project' CHECK (owner_type IN ('project', 'character', 'scene', 'soundtrack', 'export')),
  owner_id TEXT NOT NULL DEFAULT '',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  storage_bucket TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  file_name TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'project';

CREATE INDEX IF NOT EXISTS idx_kinetik_assets_owner ON kinetik_assets(owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_kinetik_assets_project ON kinetik_assets(project_id);`;
