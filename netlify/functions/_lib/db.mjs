import pg from 'pg';

const { Pool } = pg;

let poolInstance = null;
let poolConnectionUrl = '';
let schemaPromise = null;

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

function buildPoolConfig(rawConnectionString) {
  let cleanConnectionString = rawConnectionString;
  let requiresSsl = /sslmode=(require|verify-ca|verify-full|no-verify|prefer)/i.test(
    rawConnectionString
  );

  try {
    const parsed = new URL(rawConnectionString);
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (['require', 'verify-ca', 'verify-full', 'no-verify', 'prefer'].includes(sslMode)) {
      requiresSsl = true;
      // Evita que o pg-connection-string sobrescreva ssl: { rejectUnauthorized: false }
      parsed.searchParams.delete('sslmode');
      cleanConnectionString = parsed.toString();
    } else if (parsed.hostname.endsWith('.aivencloud.com')) {
      requiresSsl = true;
    }
  } catch {
    // Mantém connectionString original caso não seja parseável por URL
  }

  return {
    connectionString: cleanConnectionString,
    ssl: requiresSsl ? { rejectUnauthorized: false } : undefined,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
  };
}

export function getPool() {
  const connectionString = process.env.DATABASE_URL ? process.env.DATABASE_URL.trim() : '';
  if (!connectionString) {
    return null;
  }

  if (!poolInstance || poolConnectionUrl !== connectionString) {
    if (poolInstance) {
      poolInstance.end().catch(() => {});
    }
    poolConnectionUrl = connectionString;
    poolInstance = new Pool(buildPoolConfig(connectionString));
    schemaPromise = null;
  }

  return poolInstance;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    owner_type TEXT NOT NULL DEFAULT 'project',
    title TEXT NOT NULL,
    synopsis TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL DEFAULT '16:9' CHECK (format IN ('16:9', '9:16', '1:1')),
    export_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'project'`,
  `CREATE TABLE IF NOT EXISTS characters (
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
  )`,
  `ALTER TABLE characters ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'character'`,
  `CREATE TABLE IF NOT EXISTS scenes (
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
  )`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'scene'`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS shot_code TEXT NOT NULL DEFAULT 'Plano 1.1'`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS time_range TEXT NOT NULL DEFAULT '00:00-00:08'`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS dialogue_text TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS has_dialogue BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS camera_action TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS audio_sfx_music TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS prompt_direction TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `ALTER TABLE scenes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE INDEX IF NOT EXISTS idx_scenes_project_order ON scenes(project_id, scene_order)`,
  `CREATE TABLE IF NOT EXISTS kinetik_assets (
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
  )`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'project'`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS project_id TEXT`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS storage_bucket TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS storage_path TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS mime_type TEXT NOT NULL DEFAULT 'application/octet-stream'`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS size_bytes BIGINT NOT NULL DEFAULT 0`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS file_name TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE kinetik_assets ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE INDEX IF NOT EXISTS idx_kinetik_assets_owner ON kinetik_assets(owner_type, owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_kinetik_assets_project ON kinetik_assets(project_id)`,
];

export async function ensureSchema(pool) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      for (const stmt of SCHEMA_STATEMENTS) {
        await pool.query(stmt);
      }
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  await schemaPromise;
}

export function mapSceneRow(row) {
  const dialogueText = row.dialogue_text || row.dialogue || '';
  const hasDialogue =
    typeof row.has_dialogue === 'boolean' ? row.has_dialogue : dialogueText.trim().length > 0;
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    shotCode: row.shot_code || 'Plano 1.1',
    timeRange: row.time_range || '00:00-00:08',
    characterIds: Array.isArray(row.character_ids) ? row.character_ids : [],
    dialogue: hasDialogue ? (row.dialogue || dialogueText) : '',
    dialogueText: hasDialogue ? dialogueText : '',
    hasDialogue,
    cameraAction: row.camera_action || '',
    audioSfxMusic: row.audio_sfx_music || '',
    promptDirection: row.prompt_direction || row.visual_prompt || '',
    visualPrompt: row.visual_prompt || row.prompt_direction || '',
    negativePromptOverride: row.negative_prompt_override ?? undefined,
    durationSec: Number(row.duration_sec) || 8,
    framing: row.framing || 'plano_medio',
    transition: row.transition || 'fade',
    order: Number(row.scene_order) || 0,
    assets: row.assets && typeof row.assets === 'object' ? row.assets : {
      audioStatus: 'pendente',
      videoStatus: 'pendente',
      overallStatus: 'pendente',
      lipSyncEnabled: false,
      progress: 0,
    },
  };
}

export function mapCharacterRow(row) {
  return {
    id: row.id,
    name: row.name,
    role: row.role || '',
    physicalDescription: row.physical_description || '',
    stylePrompt: row.style_prompt || '',
    negativePrompt: row.negative_prompt || 'sem texto na tela, sem marca d’água, sem legendas embutidas',
    images: Array.isArray(row.images) ? row.images : [],
    voice: row.voice && typeof row.voice === 'object' ? row.voice : { voiceId: 'v_personagem_01' },
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export function mapProjectRow(row, scenes = []) {
  return {
    id: row.id,
    title: row.title,
    synopsis: row.synopsis || '',
    format: row.format || '16:9',
    exportSettings: row.export_settings && typeof row.export_settings === 'object' ? row.export_settings : {},
    scenes,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export function mapAssetRow(row) {
  return {
    id: row.id,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    projectId: row.project_id,
    storageBucket: row.storage_bucket,
    storagePath: row.storage_path,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes) || 0,
    fileName: row.file_name || '',
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
  };
}
