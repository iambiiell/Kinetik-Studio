import type { StudioDatabaseState } from '../../types/studio';
import { createInitialDemoState } from '../../data/demoData';
import { formatTimeRangeFromDuration } from '../script/parsePlanBlock';

const STORAGE_KEY = 'kinetik_studio_state_v1';

/**
 * Interface de persistência desacoplada.
 * Atualmente utiliza LocalStorageAdapter para uso imediato no navegador.
 * Para plugar PostgreSQL (Supabase / Aiven / API REST própria), basta trocar
 * a instância ativa por PostgresStorageAdapter.
 */
export interface StorageAdapter {
  readonly driverName: string;
  loadState(): StudioDatabaseState;
  saveState(state: StudioDatabaseState): void;
  resetState(): StudioDatabaseState;
}

function normalizeState(state: StudioDatabaseState): StudioDatabaseState {
  return {
    ...state,
    projects: state.projects.map((project) => {
      let cursor = 0;
      const ordered = [...(project.scenes || [])].sort((a, b) => a.order - b.order);
      return {
        ...project,
        scenes: ordered.map((scene, idx) => {
          const durationSec = Number.isFinite(scene.durationSec) && scene.durationSec > 0 ? scene.durationSec : 8;
          const timeRange = scene.timeRange || formatTimeRangeFromDuration(cursor, durationSec);
          cursor += durationSec;
          const dialogueText = scene.dialogueText ?? scene.dialogue ?? '';
          const hasDialogue =
            typeof scene.hasDialogue === 'boolean'
              ? scene.hasDialogue
              : dialogueText.trim().length > 0;
          return {
            ...scene,
            shotCode: scene.shotCode || `Plano 1.${idx + 1}`,
            timeRange,
            durationSec,
            dialogue: hasDialogue ? dialogueText : '',
            dialogueText: hasDialogue ? dialogueText : '',
            hasDialogue,
            cameraAction: scene.cameraAction ?? '',
            audioSfxMusic: scene.audioSfxMusic ?? '',
            promptDirection: scene.promptDirection ?? scene.visualPrompt ?? '',
            visualPrompt: scene.visualPrompt ?? scene.promptDirection ?? '',
          };
        }),
      };
    }),
  };
}

class LocalStorageAdapter implements StorageAdapter {
  readonly driverName = 'localStorage (pronto para PostgreSQL)';

  loadState(): StudioDatabaseState {
    if (typeof window === 'undefined') {
      return createInitialDemoState();
    }
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seeded = createInitialDemoState();
        this.saveState(seeded);
        return seeded;
      }
      const parsed = JSON.parse(raw) as StudioDatabaseState;
      if (!parsed || !Array.isArray(parsed.projects) || !Array.isArray(parsed.characters)) {
        const seeded = createInitialDemoState();
        this.saveState(seeded);
        return seeded;
      }
      return normalizeState(parsed);
    } catch {
      return createInitialDemoState();
    }
  }

  saveState(state: StudioDatabaseState): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Caso imagens em base64 ultrapassem a cota do localStorage, evita quebra silenciosa.
      console.warn(
        '[Kinetik Studio] Cota de localStorage atingida. Conecte um bucket/PostgreSQL para assets grandes.'
      );
    }
  }

  resetState(): StudioDatabaseState {
    const seeded = createInitialDemoState();
    this.saveState(seeded);
    return seeded;
  }
}

/**
 * Esqueleto de referência para integração futura com PostgreSQL (Supabase ou Aiven).
 * Configure VITE_SUPABASE_URL / VITE_API_BASE_URL e implemente as chamadas REST.
 */
export const POSTGRES_SCHEMA_SQL = `-- Esquema PostgreSQL sugerido para Kinetik Studio (Supabase / Aiven)
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  synopsis TEXT DEFAULT '',
  format TEXT NOT NULL CHECK (format IN ('16:9', '9:16', '1:1')),
  export_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE characters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT DEFAULT '',
  physical_description TEXT NOT NULL,
  style_prompt TEXT NOT NULL,
  negative_prompt TEXT NOT NULL,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  voice JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE scenes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  character_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  dialogue TEXT DEFAULT '',
  visual_prompt TEXT NOT NULL,
  negative_prompt_override TEXT,
  duration_sec NUMERIC(6,2) NOT NULL DEFAULT 8,
  framing TEXT NOT NULL CHECK (framing IN ('plano_aberto', 'plano_medio', 'close_up')),
  transition TEXT NOT NULL CHECK (transition IN ('corte_seco', 'fade')),
  scene_order INTEGER NOT NULL DEFAULT 0,
  assets JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_scenes_project_order ON scenes(project_id, scene_order);`;

export const studioStorage: StorageAdapter = new LocalStorageAdapter();
