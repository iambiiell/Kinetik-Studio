import { ensureSchema, getPool, isDatabaseConfigured, mapSceneRow } from './_lib/db.mjs';
import {
  getQueryParam,
  jsonResponse,
  methodNotAllowed,
  parseJsonBody,
  sanitizeId,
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

  if (!isDatabaseConfigured()) {
    return jsonResponse(503, { error: 'DATABASE_URL não configurada no ambiente.' });
  }

  const pool = getPool();
  if (!pool) {
    return jsonResponse(503, { error: 'Pool PostgreSQL indisponível.' });
  }

  try {
    await ensureSchema(pool);

    if (method === 'GET') {
      const id = sanitizeId(getQueryParam(event, 'id'));
      const projectId = sanitizeId(getQueryParam(event, 'projectId') || getQueryParam(event, 'project_id'));

      if (id) {
        const res = await pool.query('SELECT * FROM scenes WHERE id = $1', [id]);
        if (res.rowCount === 0) {
          return jsonResponse(404, { error: 'Cena não encontrada.' });
        }
        return jsonResponse(200, { scene: mapSceneRow(res.rows[0]) });
      }

      const res = projectId
        ? await pool.query(
            'SELECT * FROM scenes WHERE project_id = $1 ORDER BY scene_order ASC, created_at ASC',
            [projectId]
          )
        : await pool.query('SELECT * FROM scenes ORDER BY project_id ASC, scene_order ASC, created_at ASC');

      return jsonResponse(200, { scenes: res.rows.map(mapSceneRow) });
    }

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, { error: parsed.error });
      const body = parsed.data;

      const projectId = sanitizeId(body.projectId ?? body.project_id);
      if (!projectId) {
        return jsonResponse(400, { error: 'Informe o projectId da cena.' });
      }

      const id = sanitizeId(body.id) || `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const hasDialogue =
        typeof body.hasDialogue === 'boolean'
          ? body.hasDialogue
          : typeof body.has_dialogue === 'boolean'
            ? body.has_dialogue
            : Boolean(body.dialogueText || body.dialogue_text || body.dialogue);
      const rawDialogue = sanitizeString(body.dialogueText ?? body.dialogue_text ?? body.dialogue, 4000);
      const dialogueText = hasDialogue ? rawDialogue : '';
      const promptDirection = sanitizeString(body.promptDirection ?? body.prompt_direction ?? body.visualPrompt ?? body.visual_prompt, 4000);
      const visualPrompt = sanitizeString(body.visualPrompt ?? body.visual_prompt ?? body.promptDirection ?? body.prompt_direction, 4000);
      const rawCharIds = body.characterIds ?? body.character_ids;
      const charIds = Array.isArray(rawCharIds)
        ? rawCharIds.map((c) => sanitizeId(c)).filter(Boolean)
        : [];
      const assets = stripInlineDataUris(body.assets && typeof body.assets === 'object' ? body.assets : {});

      const res = await pool.query(
        `INSERT INTO scenes (
          id, project_id, title, shot_code, time_range, character_ids,
          dialogue, dialogue_text, has_dialogue, camera_action, audio_sfx_music,
          prompt_direction, visual_prompt, negative_prompt_override,
          duration_sec, framing, transition, scene_order, assets, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6::jsonb,
          $7, $8, $9, $10, $11,
          $12, $13, $14,
          $15, $16, $17, $18, $19::jsonb, NOW(), NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          project_id = EXCLUDED.project_id,
          title = EXCLUDED.title,
          shot_code = EXCLUDED.shot_code,
          time_range = EXCLUDED.time_range,
          character_ids = EXCLUDED.character_ids,
          dialogue = EXCLUDED.dialogue,
          dialogue_text = EXCLUDED.dialogue_text,
          has_dialogue = EXCLUDED.has_dialogue,
          camera_action = EXCLUDED.camera_action,
          audio_sfx_music = EXCLUDED.audio_sfx_music,
          prompt_direction = EXCLUDED.prompt_direction,
          visual_prompt = EXCLUDED.visual_prompt,
          negative_prompt_override = EXCLUDED.negative_prompt_override,
          duration_sec = EXCLUDED.duration_sec,
          framing = EXCLUDED.framing,
          transition = EXCLUDED.transition,
          scene_order = EXCLUDED.scene_order,
          assets = EXCLUDED.assets,
          updated_at = NOW()
        RETURNING *`,
        [
          id,
          projectId,
          sanitizeString(body.title, 200) || 'Nova Cena',
          sanitizeString(body.shotCode ?? body.shot_code, 60) || 'Plano 1.1',
          sanitizeString(body.timeRange ?? body.time_range, 40) || '00:00-00:08',
          JSON.stringify(charIds),
          dialogueText,
          dialogueText,
          hasDialogue,
          sanitizeString(body.cameraAction ?? body.camera_action, 1200),
          sanitizeString(body.audioSfxMusic ?? body.audio_sfx_music, 1200),
          promptDirection,
          visualPrompt,
          body.negativePromptOverride || body.negative_prompt_override
            ? sanitizeString(body.negativePromptOverride ?? body.negative_prompt_override, 600)
            : null,
          sanitizeNumber(body.durationSec ?? body.duration_sec, 8, 1, 3600),
          normalizeFraming(body.framing),
          normalizeTransition(body.transition),
          Math.round(sanitizeNumber(body.order ?? body.scene_order, 0, 0, 100000)),
          JSON.stringify(assets),
        ]
      );

      await pool.query('UPDATE projects SET updated_at = NOW() WHERE id = $1', [projectId]);
      return jsonResponse(201, { scene: mapSceneRow(res.rows[0]) });
    }

    if (method === 'PUT') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, { error: parsed.error });
      const body = parsed.data;

      // Suporte a reordenação em lote
      if (Array.isArray(body.orderedSceneIds)) {
        const projectId = sanitizeId(body.projectId ?? body.project_id);
        if (!projectId) {
          return jsonResponse(400, { error: 'Informe projectId para reordenar as cenas.' });
        }
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          for (let i = 0; i < body.orderedSceneIds.length; i += 1) {
            const sid = sanitizeId(body.orderedSceneIds[i]);
            if (!sid) continue;
            await client.query(
              'UPDATE scenes SET scene_order = $1, updated_at = NOW() WHERE id = $2 AND project_id = $3',
              [i, sid, projectId]
            );
          }
          await client.query('UPDATE projects SET updated_at = NOW() WHERE id = $1', [projectId]);
          const res = await client.query(
            'SELECT * FROM scenes WHERE project_id = $1 ORDER BY scene_order ASC, created_at ASC',
            [projectId]
          );
          await client.query('COMMIT');
          return jsonResponse(200, { scenes: res.rows.map(mapSceneRow) });
        } catch (txErr) {
          await client.query('ROLLBACK');
          throw txErr;
        } finally {
          client.release();
        }
      }

      const id = sanitizeId(body.id || getQueryParam(event, 'id'));
      if (!id) {
        return jsonResponse(400, { error: 'Informe o id da cena para atualizar.' });
      }

      const existing = await pool.query('SELECT * FROM scenes WHERE id = $1', [id]);
      if (existing.rowCount === 0) {
        return jsonResponse(404, { error: 'Cena não encontrada.' });
      }
      const cur = existing.rows[0];

      const hasDialogue =
        typeof body.hasDialogue === 'boolean'
          ? body.hasDialogue
          : typeof body.has_dialogue === 'boolean'
            ? body.has_dialogue
            : cur.has_dialogue;
      const dialogueRaw =
        body.dialogueText !== undefined || body.dialogue_text !== undefined || body.dialogue !== undefined
          ? sanitizeString(body.dialogueText ?? body.dialogue_text ?? body.dialogue, 4000)
          : cur.dialogue_text || cur.dialogue;
      const dialogueText = hasDialogue ? dialogueRaw : '';
      const promptDirection =
        body.promptDirection !== undefined || body.prompt_direction !== undefined
          ? sanitizeString(body.promptDirection ?? body.prompt_direction, 4000)
          : cur.prompt_direction;
      const visualPrompt =
        body.visualPrompt !== undefined || body.visual_prompt !== undefined
          ? sanitizeString(body.visualPrompt ?? body.visual_prompt, 4000)
          : cur.visual_prompt;
      const charIds =
        body.characterIds !== undefined || body.character_ids !== undefined
          ? (Array.isArray(body.characterIds ?? body.character_ids)
              ? (body.characterIds ?? body.character_ids).map((c) => sanitizeId(c)).filter(Boolean)
              : [])
          : cur.character_ids;
      const assets =
        body.assets !== undefined
          ? stripInlineDataUris({ ...(cur.assets || {}), ...(body.assets || {}) })
          : cur.assets;

      const updated = await pool.query(
        `UPDATE scenes SET
          title = $2,
          shot_code = $3,
          time_range = $4,
          character_ids = $5::jsonb,
          dialogue = $6,
          dialogue_text = $7,
          has_dialogue = $8,
          camera_action = $9,
          audio_sfx_music = $10,
          prompt_direction = $11,
          visual_prompt = $12,
          negative_prompt_override = $13,
          duration_sec = $14,
          framing = $15,
          transition = $16,
          scene_order = $17,
          assets = $18::jsonb,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
        [
          id,
          body.title !== undefined ? sanitizeString(body.title, 200) || cur.title : cur.title,
          body.shotCode !== undefined || body.shot_code !== undefined
            ? sanitizeString(body.shotCode ?? body.shot_code, 60) || cur.shot_code
            : cur.shot_code,
          body.timeRange !== undefined || body.time_range !== undefined
            ? sanitizeString(body.timeRange ?? body.time_range, 40) || cur.time_range
            : cur.time_range,
          JSON.stringify(charIds),
          dialogueText,
          dialogueText,
          hasDialogue,
          body.cameraAction !== undefined || body.camera_action !== undefined
            ? sanitizeString(body.cameraAction ?? body.camera_action, 1200)
            : cur.camera_action,
          body.audioSfxMusic !== undefined || body.audio_sfx_music !== undefined
            ? sanitizeString(body.audioSfxMusic ?? body.audio_sfx_music, 1200)
            : cur.audio_sfx_music,
          promptDirection,
          visualPrompt,
          body.negativePromptOverride !== undefined || body.negative_prompt_override !== undefined
            ? sanitizeString(body.negativePromptOverride ?? body.negative_prompt_override, 600) || null
            : cur.negative_prompt_override,
          body.durationSec !== undefined || body.duration_sec !== undefined
            ? sanitizeNumber(body.durationSec ?? body.duration_sec, Number(cur.duration_sec) || 8, 1, 3600)
            : cur.duration_sec,
          body.framing !== undefined ? normalizeFraming(body.framing) : cur.framing,
          body.transition !== undefined ? normalizeTransition(body.transition) : cur.transition,
          body.order !== undefined || body.scene_order !== undefined
            ? Math.round(sanitizeNumber(body.order ?? body.scene_order, cur.scene_order, 0, 100000))
            : cur.scene_order,
          JSON.stringify(assets),
        ]
      );

      await pool.query('UPDATE projects SET updated_at = NOW() WHERE id = $1', [cur.project_id]);
      return jsonResponse(200, { scene: mapSceneRow(updated.rows[0]) });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const id = sanitizeId(getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id : ''));
      if (!id) {
        return jsonResponse(400, { error: 'Informe o id da cena para excluir.' });
      }
      const deleted = await pool.query(
        'DELETE FROM scenes WHERE id = $1 RETURNING id, project_id',
        [id]
      );
      if (deleted.rowCount === 0) {
        return jsonResponse(404, { error: 'Cena não encontrada.' });
      }
      await pool.query('UPDATE projects SET updated_at = NOW() WHERE id = $1', [
        deleted.rows[0].project_id,
      ]);
      return jsonResponse(200, { ok: true, id });
    }

    return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE']);
  } catch (err) {
    console.error('[Aiven /api/scenes] Erro:', err?.message || err);
    return jsonResponse(500, { error: 'Falha ao processar cenas no PostgreSQL da Aiven.' });
  }
}
