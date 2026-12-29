import pg from 'pg';

const { Pool } = pg;

let poolInstance = null;
let poolConnectionUrl = '';
let schemaPromise = null;
const tableMetaCache = new Map();

const ALLOWED_TABLES = new Set(['users', 'projects', 'characters', 'scenes', 'kinetik_assets']);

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
    tableMetaCache.clear();
  }

  return poolInstance;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE public.users ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.users ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `ALTER TABLE public.users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE TABLE IF NOT EXISTS public.projects (
    id UUID PRIMARY KEY,
    user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
    owner_type TEXT NOT NULL DEFAULT 'project',
    title TEXT NOT NULL,
    synopsis TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL DEFAULT '16:9' CHECK (format IN ('16:9', '9:16', '1:1')),
    export_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS user_id UUID`,
  `CREATE INDEX IF NOT EXISTS idx_projects_user_id ON public.projects(user_id)`,
  `ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'project'`,
  `CREATE TABLE IF NOT EXISTS public.characters (
    id UUID PRIMARY KEY,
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
  `ALTER TABLE public.characters ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'character'`,
  `CREATE TABLE IF NOT EXISTS public.scenes (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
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
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'scene'`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS shot_code TEXT NOT NULL DEFAULT 'Plano 1.1'`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS time_range TEXT NOT NULL DEFAULT '00:00-00:08'`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS dialogue_text TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS has_dialogue BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS camera_action TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS audio_sfx_music TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS prompt_direction TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE INDEX IF NOT EXISTS idx_scenes_project_order ON public.scenes(project_id, scene_order)`,
  `CREATE TABLE IF NOT EXISTS public.kinetik_assets (
    id UUID PRIMARY KEY,
    owner_type TEXT NOT NULL DEFAULT 'project' CHECK (owner_type IN ('project', 'character', 'scene', 'soundtrack', 'export')),
    owner_id TEXT NOT NULL DEFAULT '',
    project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
    storage_bucket TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    file_name TEXT NOT NULL DEFAULT '',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT 'project'`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS project_id UUID`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS storage_bucket TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS storage_path TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS mime_type TEXT NOT NULL DEFAULT 'application/octet-stream'`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS size_bytes BIGINT NOT NULL DEFAULT 0`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS file_name TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE public.kinetik_assets ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE INDEX IF NOT EXISTS idx_kinetik_assets_owner ON public.kinetik_assets(owner_type, owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_kinetik_assets_project ON public.kinetik_assets(project_id)`,
];

export async function ensureSchema(pool) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      for (const stmt of SCHEMA_STATEMENTS) {
        try {
          await pool.query(stmt);
        } catch (err) {
          // Bancos pré-existentes podem ter tipos incompatíveis em ALTER TABLE de coluna opcional
          // (ex.: project_id TEXT vs UUID). Registra e segue para que a introspecção de colunas adapte as queries.
          console.warn('[Aiven schema] Aviso ao aplicar DDL:', err?.code || null, err?.message || err);
        }
      }
      tableMetaCache.clear();
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  await schemaPromise;
}

export async function getTableMeta(pool, tableName, forceRefresh = false) {
  if (!ALLOWED_TABLES.has(tableName)) {
    throw new Error(`Tabela não permitida: ${tableName}`);
  }
  if (!forceRefresh && tableMetaCache.has(tableName)) {
    return tableMetaCache.get(tableName);
  }

  const res = await pool.query(
    `SELECT column_name, data_type, udt_name, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`,
    [tableName]
  );

  const columns = new Set();
  const types = new Map();
  const notNullColumns = new Set();
  const requiredColumns = new Set();
  for (const row of res.rows) {
    columns.add(row.column_name);
    types.set(row.column_name, (row.udt_name || row.data_type || '').toLowerCase());
    if (String(row.is_nullable).toUpperCase() === 'NO') {
      notNullColumns.add(row.column_name);
      if (row.column_default === null || row.column_default === undefined || row.column_default === '') {
        requiredColumns.add(row.column_name);
      }
    }
  }

  const meta = { tableName, columns, types, notNullColumns, requiredColumns };
  tableMetaCache.set(tableName, meta);
  return meta;
}

export function clearTableMetaCache() {
  tableMetaCache.clear();
}

export function hasColumn(meta, colName) {
  return meta.columns.has(colName);
}

export function isJsonColumn(meta, colName) {
  const t = meta.types.get(colName);
  return t === 'jsonb' || t === 'json';
}

export function isUuidColumn(meta, colName) {
  return meta.types.get(colName) === 'uuid';
}

function sqlCastForColumn(meta, colName) {
  const t = meta.types.get(colName);
  if (t === 'jsonb') return '::jsonb';
  if (t === 'json') return '::json';
  if (t === 'uuid') return '::uuid';
  if (t === '_text') return '::text[]';
  if (t === '_uuid') return '::uuid[]';
  return '';
}

function formatParamValue(meta, colName, value) {
  const t = meta.types.get(colName);
  if (value === undefined) return null;
  if (value === null) return null;
  if (t === 'jsonb' || t === 'json') {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  return value;
}

export function buildSelectList(meta, candidates) {
  const cols = [];
  for (const col of candidates) {
    if (hasColumn(meta, col) && !cols.includes(col)) {
      cols.push(col);
    }
  }
  if (cols.length === 0) {
    return Array.from(meta.columns).join(', ') || '*';
  }
  return cols.join(', ');
}

export function buildOrderByClause(meta, candidates) {
  const parts = [];
  for (const [col, dir] of candidates) {
    if (hasColumn(meta, col)) {
      parts.push(`${col} ${dir === 'DESC' ? 'DESC' : 'ASC'}`);
    }
  }
  return parts.length > 0 ? `ORDER BY ${parts.join(', ')}` : '';
}

/**
 * Monta INSERT ... ON CONFLICT (conflictCol) DO UPDATE usando apenas colunas existentes em public.<tableName>.
 */
export function buildUpsertQuery(meta, record, conflictCol = 'id') {
  const cols = [];
  const placeholders = [];
  const values = [];
  const updateClauses = [];

  for (const [col, rawVal] of Object.entries(record)) {
    if (!hasColumn(meta, col)) continue;
    values.push(formatParamValue(meta, col, rawVal));
    const idx = values.length;
    const cast = sqlCastForColumn(meta, col);
    cols.push(col);
    placeholders.push(`$${idx}${cast}`);
    if (col !== conflictCol && col !== 'created_at') {
      updateClauses.push(`${col} = EXCLUDED.${col}`);
    }
  }

  if (hasColumn(meta, 'created_at') && !cols.includes('created_at')) {
    cols.push('created_at');
    placeholders.push('NOW()');
  }
  if (hasColumn(meta, 'updated_at') && !cols.includes('updated_at')) {
    cols.push('updated_at');
    placeholders.push('NOW()');
    updateClauses.push('updated_at = NOW()');
  }

  if (cols.length === 0) {
    throw new Error(`Nenhuma coluna compatível encontrada em public.${meta.tableName}`);
  }

  const conflictSql =
    conflictCol && hasColumn(meta, conflictCol) && updateClauses.length > 0
      ? `ON CONFLICT (${conflictCol}) DO UPDATE SET ${updateClauses.join(', ')}`
      : conflictCol && hasColumn(meta, conflictCol)
        ? `ON CONFLICT (${conflictCol}) DO NOTHING`
        : '';

  const text = `INSERT INTO public.${meta.tableName} (${cols.join(', ')})
    VALUES (${placeholders.join(', ')})
    ${conflictSql}
    RETURNING *`;

  return { text, values };
}

/**
 * Monta UPDATE ... WHERE id = $1 usando apenas colunas existentes em public.<tableName>.
 */
export function buildUpdateByIdQuery(meta, id, record) {
  const values = [id];
  const idCast = sqlCastForColumn(meta, 'id');
  const setClauses = [];

  for (const [col, rawVal] of Object.entries(record)) {
    if (col === 'id' || col === 'created_at' || !hasColumn(meta, col)) continue;
    values.push(formatParamValue(meta, col, rawVal));
    const idx = values.length;
    setClauses.push(`${col} = $${idx}${sqlCastForColumn(meta, col)}`);
  }

  if (hasColumn(meta, 'updated_at')) {
    setClauses.push('updated_at = NOW()');
  }

  if (setClauses.length === 0) {
    return null;
  }

  const text = `UPDATE public.${meta.tableName}
    SET ${setClauses.join(', ')}
    WHERE id = $1${idCast}
    RETURNING *`;

  return { text, values };
}

function safeJsonObject(val, fallback = {}) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function safeJsonArray(val, fallback = []) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function safeIsoDate(val) {
  if (!val) return new Date().toISOString();
  try {
    const dt = val instanceof Date ? val : new Date(val);
    if (Number.isNaN(dt.getTime())) return new Date().toISOString();
    return dt.toISOString();
  } catch {
    return new Date().toISOString();
  }
}

export function mapSceneRow(row) {
  const r = row && typeof row === 'object' ? row : {};
  const dialogueText = r.dialogue_text || r.dialogue || '';
  const hasDialogue =
    typeof r.has_dialogue === 'boolean' ? r.has_dialogue : String(dialogueText).trim().length > 0;
  return {
    id: r.id != null ? String(r.id) : '',
    projectId: r.project_id != null ? String(r.project_id) : undefined,
    title: r.title || 'Cena',
    shotCode: r.shot_code || 'Plano 1.1',
    timeRange: r.time_range || '00:00-00:08',
    characterIds: safeJsonArray(r.character_ids, []).map(String),
    dialogue: hasDialogue ? String(r.dialogue || dialogueText) : '',
    dialogueText: hasDialogue ? String(dialogueText) : '',
    hasDialogue,
    cameraAction: r.camera_action || '',
    audioSfxMusic: r.audio_sfx_music || '',
    promptDirection: r.prompt_direction || r.visual_prompt || '',
    visualPrompt: r.visual_prompt || r.prompt_direction || '',
    negativePromptOverride: r.negative_prompt_override ?? undefined,
    durationSec: Number.isFinite(Number(r.duration_sec)) && Number(r.duration_sec) > 0 ? Number(r.duration_sec) : 8,
    framing: r.framing || 'plano_medio',
    transition: r.transition || 'fade',
    order: Number.isFinite(Number(r.scene_order)) ? Number(r.scene_order) : 0,
    assets: safeJsonObject(r.assets, {
      audioStatus: 'pendente',
      videoStatus: 'pendente',
      overallStatus: 'pendente',
      lipSyncEnabled: false,
      progress: 0,
    }),
  };
}

export function mapCharacterRow(row) {
  const r = row && typeof row === 'object' ? row : {};
  return {
    id: r.id != null ? String(r.id) : '',
    projectId: r.project_id != null ? String(r.project_id) : undefined,
    name: r.name || 'Personagem',
    role: r.role || '',
    physicalDescription: r.physical_description || '',
    stylePrompt: r.style_prompt || '',
    negativePrompt: r.negative_prompt || 'sem texto na tela, sem marca d’água, sem legendas embutidas',
    images: safeJsonArray(r.images, []),
    voice: safeJsonObject(r.voice, { voiceId: 'v_personagem_01' }),
    createdAt: safeIsoDate(r.created_at),
    updatedAt: safeIsoDate(r.updated_at),
  };
}

export function mapProjectRow(row, scenes = []) {
  const r = row && typeof row === 'object' ? row : {};
  return {
    id: r.id != null ? String(r.id) : '',
    title: r.title || 'Projeto',
    synopsis: r.synopsis || '',
    format: r.format || '16:9',
    exportSettings: safeJsonObject(r.export_settings, {}),
    scenes: Array.isArray(scenes) ? scenes : [],
    createdAt: safeIsoDate(r.created_at),
    updatedAt: safeIsoDate(r.updated_at),
  };
}

export function mapAssetRow(row) {
  const r = row && typeof row === 'object' ? row : {};
  return {
    id: r.id != null ? String(r.id) : '',
    ownerType: r.owner_type || 'project',
    ownerId: r.owner_id != null ? String(r.owner_id) : '',
    projectId: r.project_id != null ? String(r.project_id) : null,
    storageBucket: r.storage_bucket || '',
    storagePath: r.storage_path || '',
    mimeType: r.mime_type || 'application/octet-stream',
    sizeBytes: Number.isFinite(Number(r.size_bytes)) ? Number(r.size_bytes) : 0,
    fileName: r.file_name || '',
    metadata: safeJsonObject(r.metadata, {}),
    createdAt: safeIsoDate(r.created_at),
  };
}
