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
  mapSceneRow,
} from './_lib/db.mjs';
import { requireAuth } from './_lib/auth.mjs';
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

const VALID_FRAMINGS = new Set(['plano_aberto', 'plano_medio', 'close_up']);
const VALID_TRANSITIONS = new Set(['corte_seco', 'fade']);

function normalizeFraming(val) {
  return VALID_FRAMINGS.has(val) ? val : 'plano_medio';
}

function normalizeTransition(val) {
  return VALID_TRANSITIONS.has(val) ? val : 'fade';
}

export async function handler(event) {
  const method = event?.httpMethod || 'GET';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }

  const auth = requireAuth(event);
  if (!auth.ok) {
    return auth.response;
  }
  const currentUser = auth.user;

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
    const [scenesMeta, projMeta, assetsMeta] = await Promise.all([
      getTableMeta(pool, 'scenes'),
      getTableMeta(pool, 'projects'),
      getTableMeta(pool, 'kinetik_assets'),
    ]);

    if (scenesMeta.columns.size === 0) {
      return jsonResponse(500, {
        ok: false,
        error: 'Tabela public.scenes não encontrada no banco de dados.',
        code: '42P01',
      });
    }

    const projIdCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
    const projUserCast = isUuidColumn(projMeta, 'user_id') ? '::uuid' : '';
    const sceneProjCast = isUuidColumn(scenesMeta, 'project_id') ? '::uuid' : '';

    const checkProjectOwnership = async (projectId, dbClient = pool) => {
      if (!projectId || projMeta.columns.size === 0 || !hasColumn(projMeta, 'id')) {
        return 'not_found';
      }
      const res = await dbClient.query(
        `SELECT user_id FROM public.projects WHERE id = $1${projIdCast} LIMIT 1`,
        [projectId]
      );
      if (res.rowCount === 0) return 'not_found';
      if (String(res.rows[0].user_id || '') !== currentUser.id) return 'forbidden';
      return 'ok';
    };

    if (method === 'GET') {
      const rawId = getQueryParam(event, 'id');
      const rawProjectId = getQueryParam(event, 'projectId') || getQueryParam(event, 'project_id');

      if (rawId) {
        if (!isValidUuid(rawId)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Parâmetro id inválido. Informe um UUID válido.',
            code: 'INVALID_UUID',
          });
        }
        const idCast = isUuidColumn(scenesMeta, 'id') ? '::uuid' : '';
        const res = await pool.query(
          `SELECT * FROM public.scenes
           WHERE id = $1${idCast}
             AND project_id${sceneProjCast} IN (
               SELECT id${projIdCast} FROM public.projects WHERE user_id = $2${projUserCast}
             )`,
          [rawId, currentUser.id]
        );
        if (res.rowCount === 0) {
          return jsonResponse(404, { ok: false, error: 'Cena não encontrada.' });
        }
        return jsonResponse(200, { ok: true, scene: mapSceneRow(res.rows[0]) });
      }

      if (rawProjectId && !isValidUuid(rawProjectId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'Parâmetro projectId inválido. Informe um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      if (rawProjectId) {
        const ownership = await checkProjectOwnership(rawProjectId);
        if (ownership === 'forbidden') {
          return jsonResponse(403, {
            ok: false,
            error: 'Você não tem permissão para acessar cenas deste projeto.',
            code: 'FORBIDDEN',
          });
        }
        if (ownership === 'not_found') {
          return jsonResponse(200, { ok: true, scenes: [] });
        }
      }

      const orderSql = buildOrderByClause(scenesMeta, [
        ['project_id', 'ASC'],
        ['scene_order', 'ASC'],
        ['created_at', 'ASC'],
      ]);
      const res =
        rawProjectId && hasColumn(scenesMeta, 'project_id')
          ? await pool.query(
              `SELECT * FROM public.scenes WHERE project_id = $1${sceneProjCast} ${orderSql}`,
              [rawProjectId]
            )
          : await pool.query(
              `SELECT * FROM public.scenes
               WHERE project_id${sceneProjCast} IN (
                 SELECT id${projIdCast} FROM public.projects WHERE user_id = $1${projUserCast}
               ) ${orderSql}`,
              [currentUser.id]
            );

      return jsonResponse(200, { ok: true, scenes: res.rows.map(mapSceneRow) });
    }

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) {
        return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
      }
      const body = parsed.data;

      const projectId = String(body.projectId ?? body.project_id ?? '').trim();
      if (!projectId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o projectId da cena.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(projectId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo projectId deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const ownership = await checkProjectOwnership(projectId);
      if (ownership === 'not_found') {
        return jsonResponse(400, {
          ok: false,
          error: 'O project_id informado ainda não existe na tabela public.projects.',
          field: 'project_id',
          column: 'project_id',
          code: 'PROJECT_NOT_FOUND',
        });
      }
      if (ownership === 'forbidden') {
        return jsonResponse(403, {
          ok: false,
          error: 'Você não tem permissão para criar cenas neste projeto.',
          code: 'FORBIDDEN',
        });
      }

      const rawId = typeof body.id === 'string' ? body.id.trim() : '';
      if (rawId && !isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo id da cena deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }
      if (rawId) {
        const sidCast = isUuidColumn(scenesMeta, 'id') ? '::uuid' : '';
        const existingScene = await pool.query(
          `SELECT project_id FROM public.scenes WHERE id = $1${sidCast} LIMIT 1`,
          [rawId]
        );
        if (existingScene.rowCount > 0) {
          const curOwnership = await checkProjectOwnership(
            existingScene.rows[0].project_id ? String(existingScene.rows[0].project_id) : ''
          );
          if (curOwnership !== 'ok') {
            return jsonResponse(403, {
              ok: false,
              error: 'Você não tem permissão para alterar esta cena.',
              code: 'FORBIDDEN',
            });
          }
        }
      }
      const id = rawId || generateUuid();

      const hasDialogue =
        typeof body.hasDialogue === 'boolean'
          ? body.hasDialogue
          : typeof body.has_dialogue === 'boolean'
            ? body.has_dialogue
            : Boolean(body.dialogueText || body.dialogue_text || body.dialogue);
      const rawDialogue = sanitizeString(
        body.dialogueText ?? body.dialogue_text ?? body.dialogue,
        4000
      );
      const dialogueText = hasDialogue ? rawDialogue : '';
      const promptDirection = sanitizeString(
        body.promptDirection ?? body.prompt_direction ?? body.visualPrompt ?? body.visual_prompt,
        4000
      );
      const visualPrompt = sanitizeString(
        body.visualPrompt ?? body.visual_prompt ?? body.promptDirection ?? body.prompt_direction,
        4000
      );
      const rawCharIds = body.characterIds ?? body.character_ids;
      const charIds = Array.isArray(rawCharIds)
        ? rawCharIds.filter((c) => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim())
        : [];

      const record = {
        id,
        project_id: projectId,
        owner_type: 'scene',
        title: sanitizeString(body.title, 200) || 'Nova Cena',
        shot_code: sanitizeString(body.shotCode ?? body.shot_code, 60) || 'Plano 1.1',
        time_range: sanitizeString(body.timeRange ?? body.time_range, 40) || '00:00-00:08',
        character_ids: charIds,
        dialogue: dialogueText,
        dialogue_text: dialogueText,
        has_dialogue: hasDialogue,
        camera_action: sanitizeString(body.cameraAction ?? body.camera_action, 1200),
        audio_sfx_music: sanitizeString(body.audioSfxMusic ?? body.audio_sfx_music, 1200),
        prompt_direction: promptDirection,
        visual_prompt: visualPrompt,
        negative_prompt_override:
          body.negativePromptOverride || body.negative_prompt_override
            ? sanitizeString(body.negativePromptOverride ?? body.negative_prompt_override, 600)
            : null,
        duration_sec: sanitizeNumber(body.durationSec ?? body.duration_sec, 8, 1, 3600),
        framing: normalizeFraming(body.framing),
        transition: normalizeTransition(body.transition),
        scene_order: Math.round(sanitizeNumber(body.order ?? body.scene_order, 0, 0, 100000)),
        assets: stripInlineDataUris(body.assets && typeof body.assets === 'object' ? body.assets : {}),
      };

      const upsert = buildUpsertQuery(scenesMeta, record, 'id');
      const res = await pool.query(upsert.text, upsert.values);

      if (hasColumn(projMeta, 'updated_at')) {
        const pidCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
        await pool.query(
          `UPDATE public.projects SET updated_at = NOW() WHERE id = $1${pidCast}`,
          [projectId]
        );
      }

      return jsonResponse(201, { ok: true, scene: mapSceneRow(res.rows[0]) });
    }

    if (method === 'PUT') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) {
        return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
      }
      const body = parsed.data;

      // Suporte a reordenação em lote
      if (Array.isArray(body.orderedSceneIds)) {
        const projectId = String(body.projectId ?? body.project_id ?? '').trim();
        if (!projectId || !isValidUuid(projectId)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Informe um projectId UUID válido para reordenar as cenas.',
            code: 'INVALID_UUID',
          });
        }
        const reorderOwnership = await checkProjectOwnership(projectId);
        if (reorderOwnership === 'not_found') {
          return jsonResponse(404, { ok: false, error: 'Projeto não encontrado.' });
        }
        if (reorderOwnership === 'forbidden') {
          return jsonResponse(403, {
            ok: false,
            error: 'Você não tem permissão para reordenar cenas deste projeto.',
            code: 'FORBIDDEN',
          });
        }
        const invalidSceneId = body.orderedSceneIds.find((sid) => !isValidUuid(String(sid ?? '').trim()));
        if (invalidSceneId !== undefined) {
          return jsonResponse(400, {
            ok: false,
            error: 'Todos os ids em orderedSceneIds devem ser UUIDs válidos.',
            code: 'INVALID_UUID',
          });
        }

        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const idCast = isUuidColumn(scenesMeta, 'id') ? '::uuid' : '';
          const pidCast = isUuidColumn(scenesMeta, 'project_id') ? '::uuid' : '';
          const setUpdated = hasColumn(scenesMeta, 'updated_at') ? ', updated_at = NOW()' : '';

          if (hasColumn(scenesMeta, 'scene_order')) {
            for (let i = 0; i < body.orderedSceneIds.length; i += 1) {
              const sid = String(body.orderedSceneIds[i]).trim();
              await client.query(
                `UPDATE public.scenes SET scene_order = $1${setUpdated} WHERE id = $2${idCast} AND project_id = $3${pidCast}`,
                [i, sid, projectId]
              );
            }
          }

          if (hasColumn(projMeta, 'updated_at')) {
            const pIdCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
            await client.query(
              `UPDATE public.projects SET updated_at = NOW() WHERE id = $1${pIdCast}`,
              [projectId]
            );
          }

          const orderSql = buildOrderByClause(scenesMeta, [
            ['scene_order', 'ASC'],
            ['created_at', 'ASC'],
          ]);
          const res = await client.query(
            `SELECT * FROM public.scenes WHERE project_id = $1${pidCast} ${orderSql}`,
            [projectId]
          );
          await client.query('COMMIT');
          return jsonResponse(200, { ok: true, scenes: res.rows.map(mapSceneRow) });
        } catch (txErr) {
          await client.query('ROLLBACK').catch(() => {});
          throw txErr;
        } finally {
          client.release();
        }
      }

      const rawId = String(body.id ?? getQueryParam(event, 'id') ?? '').trim();
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o id da cena para atualizar.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O id da cena deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const idCast = isUuidColumn(scenesMeta, 'id') ? '::uuid' : '';
      const existing = await pool.query(
        `SELECT * FROM public.scenes WHERE id = $1${idCast}`,
        [rawId]
      );
      if (existing.rowCount === 0) {
        return jsonResponse(404, { ok: false, error: 'Cena não encontrada.' });
      }
      const cur = existing.rows[0];
      const curOwnership = await checkProjectOwnership(cur.project_id ? String(cur.project_id) : '');
      if (curOwnership !== 'ok') {
        return jsonResponse(403, {
          ok: false,
          error: 'Você não tem permissão para alterar esta cena.',
          code: 'FORBIDDEN',
        });
      }

      const hasDialogue =
        typeof body.hasDialogue === 'boolean'
          ? body.hasDialogue
          : typeof body.has_dialogue === 'boolean'
            ? body.has_dialogue
            : typeof cur.has_dialogue === 'boolean'
              ? cur.has_dialogue
              : Boolean(cur.dialogue_text || cur.dialogue);
      const dialogueRaw =
        body.dialogueText !== undefined ||
        body.dialogue_text !== undefined ||
        body.dialogue !== undefined
          ? sanitizeString(body.dialogueText ?? body.dialogue_text ?? body.dialogue, 4000)
          : cur.dialogue_text || cur.dialogue || '';
      const dialogueText = hasDialogue ? dialogueRaw : '';

      const patch = {};
      if (body.title !== undefined) patch.title = sanitizeString(body.title, 200) || cur.title;
      if (body.shotCode !== undefined || body.shot_code !== undefined) {
        patch.shot_code = sanitizeString(body.shotCode ?? body.shot_code, 60) || cur.shot_code;
      }
      if (body.timeRange !== undefined || body.time_range !== undefined) {
        patch.time_range = sanitizeString(body.timeRange ?? body.time_range, 40) || cur.time_range;
      }
      if (body.characterIds !== undefined || body.character_ids !== undefined) {
        const rawChars = body.characterIds ?? body.character_ids;
        patch.character_ids = Array.isArray(rawChars)
          ? rawChars.filter((c) => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim())
          : [];
      }
      patch.has_dialogue = hasDialogue;
      patch.dialogue = dialogueText;
      patch.dialogue_text = dialogueText;
      if (body.cameraAction !== undefined || body.camera_action !== undefined) {
        patch.camera_action = sanitizeString(body.cameraAction ?? body.camera_action, 1200);
      }
      if (body.audioSfxMusic !== undefined || body.audio_sfx_music !== undefined) {
        patch.audio_sfx_music = sanitizeString(body.audioSfxMusic ?? body.audio_sfx_music, 1200);
      }
      if (body.promptDirection !== undefined || body.prompt_direction !== undefined) {
        patch.prompt_direction = sanitizeString(body.promptDirection ?? body.prompt_direction, 4000);
      }
      if (body.visualPrompt !== undefined || body.visual_prompt !== undefined) {
        patch.visual_prompt = sanitizeString(body.visualPrompt ?? body.visual_prompt, 4000);
      }
      if (body.negativePromptOverride !== undefined || body.negative_prompt_override !== undefined) {
        patch.negative_prompt_override =
          sanitizeString(body.negativePromptOverride ?? body.negative_prompt_override, 600) || null;
      }
      if (body.durationSec !== undefined || body.duration_sec !== undefined) {
        patch.duration_sec = sanitizeNumber(
          body.durationSec ?? body.duration_sec,
          Number(cur.duration_sec) || 8,
          1,
          3600
        );
      }
      if (body.framing !== undefined) patch.framing = normalizeFraming(body.framing);
      if (body.transition !== undefined) patch.transition = normalizeTransition(body.transition);
      if (body.order !== undefined || body.scene_order !== undefined) {
        patch.scene_order = Math.round(
          sanitizeNumber(body.order ?? body.scene_order, cur.scene_order || 0, 0, 100000)
        );
      }
      if (body.assets !== undefined) {
        patch.assets = stripInlineDataUris({ ...(cur.assets || {}), ...(body.assets || {}) });
      }
      if (hasColumn(scenesMeta, 'owner_type') && !cur.owner_type) {
        patch.owner_type = 'scene';
      }

      const updateQuery = buildUpdateByIdQuery(scenesMeta, rawId, patch);
      const updated = updateQuery
        ? await pool.query(updateQuery.text, updateQuery.values)
        : existing;

      if (cur.project_id && hasColumn(projMeta, 'updated_at')) {
        const pIdCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
        await pool.query(
          `UPDATE public.projects SET updated_at = NOW() WHERE id = $1${pIdCast}`,
          [cur.project_id]
        );
      }

      return jsonResponse(200, { ok: true, scene: mapSceneRow(updated.rows[0]) });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const rawId = String(
        getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id ?? '' : '')
      ).trim();
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o id da cena para excluir.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O id da cena deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const idCast = isUuidColumn(scenesMeta, 'id') ? '::uuid' : '';
        const existingScene = await client.query(
          `SELECT id, project_id FROM public.scenes WHERE id = $1${idCast} LIMIT 1`,
          [rawId]
        );
        if (existingScene.rowCount === 0) {
          await client.query('ROLLBACK');
          return jsonResponse(404, { ok: false, error: 'Cena não encontrada.' });
        }
        const ownerProjectId = existingScene.rows[0].project_id
          ? String(existingScene.rows[0].project_id)
          : '';
        const ownership = await checkProjectOwnership(ownerProjectId, client);
        if (ownership !== 'ok') {
          await client.query('ROLLBACK');
          return jsonResponse(403, {
            ok: false,
            error: 'Você não tem permissão para excluir esta cena.',
            code: 'FORBIDDEN',
          });
        }

        if (assetsMeta.columns.size > 0 && hasColumn(assetsMeta, 'owner_id')) {
          const ownerIdCast = isUuidColumn(assetsMeta, 'owner_id') ? '::uuid' : '';
          if (hasColumn(assetsMeta, 'owner_type')) {
            await client.query(
              `DELETE FROM public.kinetik_assets WHERE owner_type = 'scene' AND owner_id = $1${ownerIdCast} AND project_id = $2${isUuidColumn(assetsMeta, 'project_id') ? '::uuid' : ''}`,
              [rawId, ownerProjectId]
            );
          } else {
            await client.query(
              `DELETE FROM public.kinetik_assets WHERE owner_id = $1${ownerIdCast} AND project_id = $2${isUuidColumn(assetsMeta, 'project_id') ? '::uuid' : ''}`,
              [rawId, ownerProjectId]
            );
          }
        }

        const deleted = await client.query(
          `DELETE FROM public.scenes WHERE id = $1${idCast} RETURNING id, project_id`,
          [rawId]
        );
        if (deleted.rowCount === 0) {
          await client.query('ROLLBACK');
          return jsonResponse(404, { ok: false, error: 'Cena não encontrada.' });
        }

        if (deleted.rows[0].project_id && hasColumn(projMeta, 'updated_at')) {
          const pIdCast = isUuidColumn(projMeta, 'id') ? '::uuid' : '';
          await client.query(
            `UPDATE public.projects SET updated_at = NOW() WHERE id = $1${pIdCast}`,
            [deleted.rows[0].project_id]
          );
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
    console.error('[Aiven /api/scenes] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao processar cenas no PostgreSQL da Aiven.');
  }
}
