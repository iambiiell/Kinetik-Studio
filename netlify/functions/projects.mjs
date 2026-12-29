import {
  buildOrderByClause,
  buildUpdateByIdQuery,
  buildUpsertQuery,
  ensureSchema,
  getPool,
  getTableMeta,
  hasColumn,
  isDatabaseConfigured,
  isUuidColumn,
  mapProjectRow,
  mapSceneRow,
} from './_lib/db.mjs';
import {
  dbErrorResponse,
  generateUuid,
  getQueryParam,
  isValidUuid,
  jsonResponse,
  methodNotAllowed,
  parseJsonBody,
  sanitizeNumber,
  sanitizeString,
  stripInlineDataUris,
} from './_lib/http.mjs';

const VALID_FORMATS = new Set(['16:9', '9:16', '1:1']);
const VALID_FRAMINGS = new Set(['plano_aberto', 'plano_medio', 'close_up']);
const VALID_TRANSITIONS = new Set(['corte_seco', 'fade']);

function normalizeFormat(val) {
  return VALID_FORMATS.has(val) ? val : '16:9';
}

function normalizeFraming(val) {
  return VALID_FRAMINGS.has(val) ? val : 'plano_medio';
}

function normalizeTransition(val) {
  return VALID_TRANSITIONS.has(val) ? val : 'fade';
}

function buildSceneRecord(s, index, projectId) {
  const rawId = typeof s.id === 'string' ? s.id.trim() : '';
  const sceneId = rawId && isValidUuid(rawId) ? rawId : generateUuid();
  const hasDialogue =
    typeof s.hasDialogue === 'boolean'
      ? s.hasDialogue
      : typeof s.has_dialogue === 'boolean'
        ? s.has_dialogue
        : Boolean(s.dialogueText || s.dialogue_text || s.dialogue);
  const dialogueText = hasDialogue
    ? sanitizeString(s.dialogueText ?? s.dialogue_text ?? s.dialogue, 4000)
    : '';
  const promptDirection = sanitizeString(
    s.promptDirection ?? s.prompt_direction ?? s.visualPrompt ?? s.visual_prompt,
    4000
  );
  const visualPrompt = sanitizeString(
    s.visualPrompt ?? s.visual_prompt ?? s.promptDirection ?? s.prompt_direction,
    4000
  );
  const charIds = Array.isArray(s.characterIds ?? s.character_ids)
    ? (s.characterIds ?? s.character_ids)
        .filter((c) => typeof c === 'string' && c.trim().length > 0)
        .map((c) => c.trim())
    : [];

  return {
    id: sceneId,
    project_id: projectId,
    owner_type: 'scene',
    title: sanitizeString(s.title, 200) || `Cena ${index + 1}`,
    shot_code: sanitizeString(s.shotCode ?? s.shot_code, 60) || `Plano 1.${index + 1}`,
    time_range: sanitizeString(s.timeRange ?? s.time_range, 40) || '00:00-00:08',
    character_ids: charIds,
    dialogue: dialogueText,
    dialogue_text: dialogueText,
    has_dialogue: hasDialogue,
    camera_action: sanitizeString(s.cameraAction ?? s.camera_action, 1200),
    audio_sfx_music: sanitizeString(s.audioSfxMusic ?? s.audio_sfx_music, 1200),
    prompt_direction: promptDirection,
    visual_prompt: visualPrompt,
    negative_prompt_override:
      s.negativePromptOverride || s.negative_prompt_override
        ? sanitizeString(s.negativePromptOverride ?? s.negative_prompt_override, 600)
        : null,
    duration_sec: sanitizeNumber(s.durationSec ?? s.duration_sec, 8, 1, 3600),
    framing: normalizeFraming(s.framing),
    transition: normalizeTransition(s.transition),
    scene_order: Math.round(sanitizeNumber(s.order ?? s.scene_order, index, 0, 100000)),
    assets: stripInlineDataUris(s.assets && typeof s.assets === 'object' ? s.assets : {}),
  };
}

export async function handler(event) {
  const method = event?.httpMethod || 'GET';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }

  if (!isDatabaseConfigured()) {
    return jsonResponse(503, {
      ok: false,
      configured: false,
      error: 'DATABASE_URL não configurada no ambiente.',
    });
  }

  const pool = getPool();
  if (!pool) {
    return jsonResponse(503, {
      ok: false,
      configured: false,
      error: 'Pool PostgreSQL indisponível.',
    });
  }

  try {
    await ensureSchema(pool);
    const [projMeta, scenesMeta, assetsMeta] = await Promise.all([
      getTableMeta(pool, 'projects'),
      getTableMeta(pool, 'scenes'),
      getTableMeta(pool, 'kinetik_assets'),
    ]);

    if (projMeta.columns.size === 0) {
      return jsonResponse(500, {
        ok: false,
        error: 'Tabela public.projects não encontrada no banco de dados.',
        code: '42P01',
      });
    }

    if (method === 'GET') {
      const rawId = getQueryParam(event, 'id');
      if (rawId) {
        if (!isValidUuid(rawId)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Parâmetro id inválido. Informe um UUID válido.',
            code: 'INVALID_UUID',
          });
        }
        const idCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
        const projRes = await pool.query(
          `SELECT * FROM public.projects WHERE id = $1${idCast}`,
          [rawId]
        );
        if (projRes.rowCount === 0) {
          return jsonResponse(404, { ok: false, error: 'Projeto não encontrado.' });
        }

        let scenes = [];
        if (scenesMeta.columns.size > 0 && hasColumn(scenesMeta, 'project_id')) {
          const pidCast = isUuidColumn(scenesMeta, 'project_id') ? '::uuid' : '';
          const sceneOrder = buildOrderByClause(scenesMeta, [
            ['scene_order', 'ASC'],
            ['created_at', 'ASC'],
          ]);
          const scenesRes = await pool.query(
            `SELECT * FROM public.scenes WHERE project_id = $1${pidCast} ${sceneOrder}`,
            [rawId]
          );
          scenes = scenesRes.rows.map(mapSceneRow);
        }

        return jsonResponse(200, {
          ok: true,
          project: mapProjectRow(projRes.rows[0], scenes),
        });
      }

      const projOrder = buildOrderByClause(projMeta, [
        ['updated_at', 'DESC'],
        ['created_at', 'DESC'],
      ]);
      const projRes = await pool.query(`SELECT * FROM public.projects ${projOrder}`);

      const scenesByProject = new Map();
      if (scenesMeta.columns.size > 0 && hasColumn(scenesMeta, 'project_id')) {
        const sceneOrder = buildOrderByClause(scenesMeta, [
          ['project_id', 'ASC'],
          ['scene_order', 'ASC'],
          ['created_at', 'ASC'],
        ]);
        const scenesRes = await pool.query(`SELECT * FROM public.scenes ${sceneOrder}`);
        for (const row of scenesRes.rows) {
          const pid = String(row.project_id);
          const list = scenesByProject.get(pid) || [];
          list.push(mapSceneRow(row));
          scenesByProject.set(pid, list);
        }
      }

      const projects = projRes.rows.map((row) =>
        mapProjectRow(row, scenesByProject.get(String(row.id)) || [])
      );
      return jsonResponse(200, { ok: true, projects });
    }

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) {
        return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
      }
      const body = parsed.data;

      const rawId = typeof body.id === 'string' ? body.id.trim() : '';
      if (rawId && !isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo id do projeto deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }
      const id = rawId || generateUuid();

      const title = sanitizeString(body.title, 200);
      if (!title) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o título do projeto.',
          code: 'VALIDATION_ERROR',
        });
      }

      const record = {
        id,
        owner_type: 'project',
        title,
        synopsis: sanitizeString(body.synopsis, 2000),
        format: normalizeFormat(body.format),
        export_settings: stripInlineDataUris(
          body.exportSettings && typeof body.exportSettings === 'object'
            ? body.exportSettings
            : body.export_settings && typeof body.export_settings === 'object'
              ? body.export_settings
              : {}
        ),
      };

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const upsert = buildUpsertQuery(projMeta, record, 'id');
        const res = await client.query(upsert.text, upsert.values);

        if (Array.isArray(body.scenes) && scenesMeta.columns.size > 0) {
          for (let i = 0; i < body.scenes.length; i += 1) {
            const s = body.scenes[i];
            if (!s || typeof s !== 'object') continue;
            if (typeof s.id === 'string' && s.id.trim() && !isValidUuid(s.id.trim())) {
              await client.query('ROLLBACK');
              return jsonResponse(400, {
                ok: false,
                error: `A cena na posição ${i + 1} possui id inválido (UUID esperado).`,
                code: 'INVALID_UUID',
              });
            }
            const sceneRecord = buildSceneRecord(s, i, id);
            const sceneUpsert = buildUpsertQuery(scenesMeta, sceneRecord, 'id');
            await client.query(sceneUpsert.text, sceneUpsert.values);
          }
        }

        let scenes = [];
        if (scenesMeta.columns.size > 0 && hasColumn(scenesMeta, 'project_id')) {
          const pidCast = isUuidColumn(scenesMeta, 'project_id') ? '::uuid' : '';
          const sceneOrder = buildOrderByClause(scenesMeta, [
            ['scene_order', 'ASC'],
            ['created_at', 'ASC'],
          ]);
          const scenesRes = await client.query(
            `SELECT * FROM public.scenes WHERE project_id = $1${pidCast} ${sceneOrder}`,
            [id]
          );
          scenes = scenesRes.rows.map(mapSceneRow);
        }

        await client.query('COMMIT');
        return jsonResponse(201, {
          ok: true,
          project: mapProjectRow(res.rows[0], scenes),
        });
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    }

    if (method === 'PUT') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) {
        return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
      }
      const body = parsed.data;
      const rawId = String(body.id ?? getQueryParam(event, 'id') ?? '').trim();
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o id do projeto para atualizar.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O id do projeto deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const idCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
      const existing = await pool.query(
        `SELECT * FROM public.projects WHERE id = $1${idCast}`,
        [rawId]
      );
      if (existing.rowCount === 0) {
        return jsonResponse(404, { ok: false, error: 'Projeto não encontrado.' });
      }
      const cur = existing.rows[0];

      const patch = {};
      if (body.title !== undefined) patch.title = sanitizeString(body.title, 200) || cur.title;
      if (body.synopsis !== undefined) patch.synopsis = sanitizeString(body.synopsis, 2000);
      if (body.format !== undefined) patch.format = normalizeFormat(body.format);
      if (body.exportSettings !== undefined || body.export_settings !== undefined) {
        const rawExport = body.exportSettings ?? body.export_settings;
        patch.export_settings = stripInlineDataUris(
          rawExport && typeof rawExport === 'object' ? rawExport : cur.export_settings || {}
        );
      }
      if (hasColumn(projMeta, 'owner_type') && !cur.owner_type) {
        patch.owner_type = 'project';
      }

      const updateQuery = buildUpdateByIdQuery(projMeta, rawId, patch);
      const updated = updateQuery
        ? await pool.query(updateQuery.text, updateQuery.values)
        : existing;

      let scenes = [];
      if (scenesMeta.columns.size > 0 && hasColumn(scenesMeta, 'project_id')) {
        const pidCast = isUuidColumn(scenesMeta, 'project_id') ? '::uuid' : '';
        const sceneOrder = buildOrderByClause(scenesMeta, [
          ['scene_order', 'ASC'],
          ['created_at', 'ASC'],
        ]);
        const scenesRes = await pool.query(
          `SELECT * FROM public.scenes WHERE project_id = $1${pidCast} ${sceneOrder}`,
          [rawId]
        );
        scenes = scenesRes.rows.map(mapSceneRow);
      }

      return jsonResponse(200, {
        ok: true,
        project: mapProjectRow(updated.rows[0], scenes),
      });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const rawId = String(
        getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id ?? '' : '')
      ).trim();
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o id do projeto para excluir.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O id do projeto deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        if (assetsMeta.columns.size > 0 && hasColumn(assetsMeta, 'project_id')) {
          const apidCast = isUuidColumn(assetsMeta, 'project_id') ? '::uuid' : '';
          await client.query(
            `UPDATE public.kinetik_assets SET project_id = NULL WHERE project_id = $1${apidCast}`,
            [rawId]
          );
        }

        if (scenesMeta.columns.size > 0 && hasColumn(scenesMeta, 'project_id')) {
          const spidCast = isUuidColumn(scenesMeta, 'project_id') ? '::uuid' : '';
          await client.query(
            `DELETE FROM public.scenes WHERE project_id = $1${spidCast}`,
            [rawId]
          );
        }

        const idCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
        const deleted = await client.query(
          `DELETE FROM public.projects WHERE id = $1${idCast} RETURNING id`,
          [rawId]
        );
        if (deleted.rowCount === 0) {
          await client.query('ROLLBACK');
          return jsonResponse(404, { ok: false, error: 'Projeto não encontrado.' });
        }

        await client.query('COMMIT');
        return jsonResponse(200, { ok: true, id: String(deleted.rows[0].id) });
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    }

    return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE']);
  } catch (err) {
    console.error('[Aiven /api/projects] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao processar projetos no PostgreSQL da Aiven.');
  }
}
