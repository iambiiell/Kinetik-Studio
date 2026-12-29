import {
  ensureSchema,
  getPool,
  isDatabaseConfigured,
  mapProjectRow,
  mapSceneRow,
} from './_lib/db.mjs';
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

async function upsertProjectScenes(client, projectId, scenes) {
  if (!Array.isArray(scenes) || scenes.length === 0) return;

  for (let i = 0; i < scenes.length; i += 1) {
    const s = scenes[i];
    if (!s || typeof s !== 'object') continue;
    const sceneId = sanitizeId(s.id) || `scene-${Date.now().toString(36)}-${i}`;
    const hasDialogue = typeof s.hasDialogue === 'boolean' ? s.hasDialogue : Boolean(s.dialogueText || s.dialogue);
    const dialogueText = hasDialogue ? sanitizeString(s.dialogueText ?? s.dialogue, 4000) : '';
    const promptDirection = sanitizeString(s.promptDirection ?? s.visualPrompt, 4000);
    const visualPrompt = sanitizeString(s.visualPrompt ?? s.promptDirection, 4000);
    const cleanAssets = stripInlineDataUris(s.assets && typeof s.assets === 'object' ? s.assets : {});
    const charIds = Array.isArray(s.characterIds)
      ? s.characterIds.map((c) => sanitizeId(c)).filter(Boolean)
      : [];

    await client.query(
      `INSERT INTO scenes (
        id, project_id, title, shot_code, time_range, character_ids,
        dialogue, dialogue_text, has_dialogue, camera_action, audio_sfx_music,
        prompt_direction, visual_prompt, negative_prompt_override,
        duration_sec, framing, transition, scene_order, assets, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6::jsonb,
        $7, $8, $9, $10, $11,
        $12, $13, $14,
        $15, $16, $17, $18, $19::jsonb, NOW()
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
        updated_at = NOW()`,
      [
        sceneId,
        projectId,
        sanitizeString(s.title, 200) || `Cena ${i + 1}`,
        sanitizeString(s.shotCode, 60) || `Plano 1.${i + 1}`,
        sanitizeString(s.timeRange, 40) || '00:00-00:08',
        JSON.stringify(charIds),
        dialogueText,
        dialogueText,
        hasDialogue,
        sanitizeString(s.cameraAction, 1200),
        sanitizeString(s.audioSfxMusic, 1200),
        promptDirection,
        visualPrompt,
        s.negativePromptOverride ? sanitizeString(s.negativePromptOverride, 600) : null,
        sanitizeNumber(s.durationSec, 8, 1, 3600),
        normalizeFraming(s.framing),
        normalizeTransition(s.transition),
        Math.round(sanitizeNumber(s.order, i, 0, 100000)),
        JSON.stringify(cleanAssets),
      ]
    );
  }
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
      if (id) {
        const projRes = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
        if (projRes.rowCount === 0) {
          return jsonResponse(404, { error: 'Projeto não encontrado.' });
        }
        const scenesRes = await pool.query(
          'SELECT * FROM scenes WHERE project_id = $1 ORDER BY scene_order ASC, created_at ASC',
          [id]
        );
        return jsonResponse(200, {
          project: mapProjectRow(projRes.rows[0], scenesRes.rows.map(mapSceneRow)),
        });
      }

      const [projRes, scenesRes] = await Promise.all([
        pool.query('SELECT * FROM projects ORDER BY updated_at DESC'),
        pool.query('SELECT * FROM scenes ORDER BY project_id ASC, scene_order ASC, created_at ASC'),
      ]);

      const scenesByProject = new Map();
      for (const row of scenesRes.rows) {
        const list = scenesByProject.get(row.project_id) || [];
        list.push(mapSceneRow(row));
        scenesByProject.set(row.project_id, list);
      }

      const projects = projRes.rows.map((row) =>
        mapProjectRow(row, scenesByProject.get(row.id) || [])
      );
      return jsonResponse(200, { projects });
    }

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, { error: parsed.error });
      const body = parsed.data;

      const id = sanitizeId(body.id) || `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const title = sanitizeString(body.title, 200);
      if (!title) {
        return jsonResponse(400, { error: 'Informe o título do projeto.' });
      }
      const synopsis = sanitizeString(body.synopsis, 2000);
      const format = normalizeFormat(body.format);
      const exportSettings = stripInlineDataUris(
        body.exportSettings && typeof body.exportSettings === 'object' ? body.exportSettings : {}
      );

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query(
          `INSERT INTO projects (id, title, synopsis, format, export_settings, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, NOW(), NOW())
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             synopsis = EXCLUDED.synopsis,
             format = EXCLUDED.format,
             export_settings = EXCLUDED.export_settings,
             updated_at = NOW()
           RETURNING *`,
          [id, title, synopsis, format, JSON.stringify(exportSettings)]
        );

        if (Array.isArray(body.scenes)) {
          await upsertProjectScenes(client, id, body.scenes);
        }

        const scenesRes = await client.query(
          'SELECT * FROM scenes WHERE project_id = $1 ORDER BY scene_order ASC, created_at ASC',
          [id]
        );
        await client.query('COMMIT');

        return jsonResponse(201, {
          project: mapProjectRow(res.rows[0], scenesRes.rows.map(mapSceneRow)),
        });
      } catch (txErr) {
        await client.query('ROLLBACK');
        throw txErr;
      } finally {
        client.release();
      }
    }

    if (method === 'PUT') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, { error: parsed.error });
      const body = parsed.data;
      const id = sanitizeId(body.id || getQueryParam(event, 'id'));
      if (!id) {
        return jsonResponse(400, { error: 'Informe o id do projeto para atualizar.' });
      }

      const existing = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
      if (existing.rowCount === 0) {
        return jsonResponse(404, { error: 'Projeto não encontrado.' });
      }
      const cur = existing.rows[0];
      const title = body.title !== undefined ? sanitizeString(body.title, 200) || cur.title : cur.title;
      const synopsis = body.synopsis !== undefined ? sanitizeString(body.synopsis, 2000) : cur.synopsis;
      const format = body.format !== undefined ? normalizeFormat(body.format) : cur.format;
      const exportSettings =
        body.exportSettings !== undefined
          ? stripInlineDataUris(
              body.exportSettings && typeof body.exportSettings === 'object' ? body.exportSettings : cur.export_settings
            )
          : cur.export_settings;

      const updated = await pool.query(
        `UPDATE projects
         SET title = $2, synopsis = $3, format = $4, export_settings = $5::jsonb, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id, title, synopsis, format, JSON.stringify(exportSettings)]
      );

      const scenesRes = await pool.query(
        'SELECT * FROM scenes WHERE project_id = $1 ORDER BY scene_order ASC, created_at ASC',
        [id]
      );
      return jsonResponse(200, {
        project: mapProjectRow(updated.rows[0], scenesRes.rows.map(mapSceneRow)),
      });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const id = sanitizeId(getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id : ''));
      if (!id) {
        return jsonResponse(400, { error: 'Informe o id do projeto para excluir.' });
      }
      const deleted = await pool.query('DELETE FROM projects WHERE id = $1 RETURNING id', [id]);
      if (deleted.rowCount === 0) {
        return jsonResponse(404, { error: 'Projeto não encontrado.' });
      }
      return jsonResponse(200, { ok: true, id });
    }

    return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE']);
  } catch (err) {
    console.error('[Aiven /api/projects] Erro:', err?.message || err);
    return jsonResponse(500, { error: 'Falha ao processar projetos no PostgreSQL da Aiven.' });
  }
}
