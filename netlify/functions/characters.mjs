import {
  buildOrderByClause,
  buildSelectList,
  buildUpdateByIdQuery,
  buildUpsertQuery,
  ensureSchema,
  getPool,
  getTableMeta,
  hasColumn,
  isDatabaseConfigured,
  isUuidColumn,
  mapCharacterRow,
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
  sanitizeString,
  stripInlineDataUris,
} from './_lib/http.mjs';

const DEFAULT_NEGATIVE = 'sem texto na tela, sem marca d’água, sem legendas embutidas';

function cleanImages(images) {
  if (!Array.isArray(images)) return [];
  return images
    .filter((img) => img && typeof img === 'object')
    .slice(0, 12)
    .map((img) => ({
      id: typeof img.id === 'string' && isValidUuid(img.id.trim()) ? img.id.trim() : generateUuid(),
      angle: ['frontal', 'perfil', 'tres_quartos'].includes(img.angle) ? img.angle : 'frontal',
      url: stripInlineDataUris(sanitizeString(img.url, 1500)),
      fileName: sanitizeString(img.fileName, 200),
    }));
}

function cleanVoice(voice) {
  if (!voice || typeof voice !== 'object') {
    return { voiceId: 'v_personagem_01' };
  }
  const safe = stripInlineDataUris(voice);
  return {
    ...safe,
    voiceId:
      sanitizeString(safe.voiceId, 100)
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_')
        .replace(/^_+|_+$/g, '') || 'v_personagem_01',
    fileName: safe.fileName ? sanitizeString(safe.fileName, 200) : undefined,
    audioUrl: safe.audioUrl ? sanitizeString(safe.audioUrl, 1500) : undefined,
    notes: safe.notes ? sanitizeString(safe.notes, 800) : undefined,
  };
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
    // Em GET, evita rodar DDL desnecessário se tabelas já existirem com user_id
    let [charMeta, projectsMeta] = await Promise.all([
      getTableMeta(pool, 'characters'),
      getTableMeta(pool, 'projects'),
    ]);
    if (
      method !== 'GET' ||
      charMeta.columns.size === 0 ||
      projectsMeta.columns.size === 0 ||
      !hasColumn(projectsMeta, 'user_id')
    ) {
      await ensureSchema(pool);
      [charMeta, projectsMeta] = await Promise.all([
        getTableMeta(pool, 'characters', true),
        getTableMeta(pool, 'projects', true),
      ]);
    }

    if (charMeta.columns.size === 0) {
      return jsonResponse(500, {
        ok: false,
        error: 'Tabela public.characters não encontrada no banco de dados.',
        code: '42P01',
        detail: 'A tabela public.characters não existe ou não possui colunas visíveis no schema public.',
      });
    }

    const projIdCast = isUuidColumn(projectsMeta, 'id') ? '::uuid' : '';
    const projUserCast = isUuidColumn(projectsMeta, 'user_id') ? '::uuid' : '';
    const charProjCast = isUuidColumn(charMeta, 'project_id') ? '::uuid' : '';

    const checkProjectOwnership = async (projectId, dbClient = pool) => {
      if (!projectId || projectsMeta.columns.size === 0 || !hasColumn(projectsMeta, 'id')) {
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
      const CHARACTER_SELECT_CANDIDATES = [
        'id',
        'project_id',
        'owner_type',
        'name',
        'role',
        'physical_description',
        'style_prompt',
        'negative_prompt',
        'images',
        'voice',
        'created_at',
        'updated_at',
      ];
      const charSelect = buildSelectList(charMeta, CHARACTER_SELECT_CANDIDATES);

      const rawId = getQueryParam(event, 'id');
      if (rawId) {
        if (!isValidUuid(rawId)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Parâmetro id inválido. Informe um UUID válido.',
            code: 'INVALID_UUID',
          });
        }
        if (!hasColumn(charMeta, 'id')) {
          return jsonResponse(500, {
            ok: false,
            error: 'Coluna id ausente em public.characters.',
            code: '42703',
            detail: 'Schema incompatível para consulta por id.',
          });
        }
        const idCast = isUuidColumn(charMeta, 'id') ? '::uuid' : '';
        const res = await pool.query(
          `SELECT ${charSelect} FROM public.characters
           WHERE id = $1${idCast}
             AND project_id${charProjCast} IN (
               SELECT id${projIdCast} FROM public.projects WHERE user_id = $2${projUserCast}
             )`,
          [rawId, currentUser.id]
        );
        if (res.rowCount === 0) {
          return jsonResponse(404, { ok: false, error: 'Personagem não encontrado.' });
        }
        try {
          const character = mapCharacterRow(res.rows[0]);
          return jsonResponse(200, { ok: true, character });
        } catch (mapErr) {
          return jsonResponse(500, {
            ok: false,
            error: 'Erro ao mapear ou serializar personagem.',
            code: 'MAPPING_ERROR',
            detail: mapErr?.message || String(mapErr),
          });
        }
      }

      const filterProjectId =
        getQueryParam(event, 'projectId') || getQueryParam(event, 'project_id');
      if (filterProjectId && !isValidUuid(filterProjectId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'Parâmetro project_id inválido. Informe um UUID válido.',
          field: 'project_id',
          column: 'project_id',
          code: 'INVALID_UUID',
        });
      }

      if (filterProjectId) {
        const ownership = await checkProjectOwnership(filterProjectId);
        if (ownership === 'forbidden') {
          return jsonResponse(403, {
            ok: false,
            error: 'Você não tem permissão para acessar personagens deste projeto.',
            code: 'FORBIDDEN',
          });
        }
        if (ownership === 'not_found') {
          return jsonResponse(200, { ok: true, characters: [] });
        }
      }

      const orderSql = buildOrderByClause(charMeta, [
        ['created_at', 'ASC'],
        ['name', 'ASC'],
      ]);
      const res =
        filterProjectId && hasColumn(charMeta, 'project_id')
          ? await pool.query(
              `SELECT ${charSelect} FROM public.characters WHERE project_id = $1${charProjCast} ${orderSql}`,
              [filterProjectId]
            )
          : await pool.query(
              `SELECT ${charSelect} FROM public.characters
               WHERE project_id${charProjCast} IN (
                 SELECT id${projIdCast} FROM public.projects WHERE user_id = $1${projUserCast}
               ) ${orderSql}`,
              [currentUser.id]
            );
      try {
        const characters = res.rows.map((row) => mapCharacterRow(row));
        return jsonResponse(200, { ok: true, characters });
      } catch (mapErr) {
        return jsonResponse(500, {
          ok: false,
          error: 'Erro ao mapear ou serializar lista de personagens.',
          code: 'MAPPING_ERROR',
          detail: mapErr?.message || String(mapErr),
        });
      }
    }

    const [scenesMeta, assetsMeta] = await Promise.all([
      getTableMeta(pool, 'scenes'),
      getTableMeta(pool, 'kinetik_assets'),
    ]);

    const normalizeUuidInput = (value) => {
      if (value === undefined || value === null) return '';
      const trimmed = String(value).trim();
      if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
        return '';
      }
      return trimmed;
    };

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) {
        return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
      }
      const body = parsed.data;

      const rawId = normalizeUuidInput(body.id);
      if (rawId && !isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo id do personagem deve ser um UUID válido.',
          field: 'id',
          column: 'id',
          code: 'INVALID_UUID',
        });
      }
      const id = rawId || generateUuid();

      const rawProjectId = normalizeUuidInput(body.projectId ?? body.project_id);
      if (rawProjectId && !isValidUuid(rawProjectId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo project_id deve ser um UUID válido.',
          field: 'project_id',
          column: 'project_id',
          code: 'INVALID_UUID',
        });
      }
      if (!rawProjectId && charMeta.notNullColumns?.has('project_id')) {
        return jsonResponse(400, {
          ok: false,
          error: 'Campo obrigatório ausente: project_id.',
          field: 'project_id',
          column: 'project_id',
          code: 'VALIDATION_ERROR',
        });
      }
      if (rawProjectId) {
        const ownership = await checkProjectOwnership(rawProjectId);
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
            error: 'Você não tem permissão para adicionar personagens neste projeto.',
            field: 'project_id',
            column: 'project_id',
            code: 'FORBIDDEN',
          });
        }
      }

      if (rawId) {
        const charIdCast = isUuidColumn(charMeta, 'id') ? '::uuid' : '';
        const existingChar = await pool.query(
          `SELECT project_id FROM public.characters WHERE id = $1${charIdCast} LIMIT 1`,
          [rawId]
        );
        if (existingChar.rowCount > 0) {
          const curPid = existingChar.rows[0].project_id
            ? String(existingChar.rows[0].project_id)
            : '';
          const curOwnership = await checkProjectOwnership(curPid);
          if (curOwnership !== 'ok') {
            return jsonResponse(403, {
              ok: false,
              error: 'Você não tem permissão para alterar este personagem.',
              code: 'FORBIDDEN',
            });
          }
        }
      }

      const name = sanitizeString(body.name, 140);
      if (!name) {
        return jsonResponse(400, {
          ok: false,
          error: 'Campo obrigatório ausente: name.',
          field: 'name',
          column: 'name',
          code: 'VALIDATION_ERROR',
        });
      }

      const rawVoice =
        body.voice && typeof body.voice === 'object'
          ? {
              ...body.voice,
              ...(body.voiceId !== undefined || body.voice_id !== undefined
                ? { voiceId: body.voice.voiceId ?? body.voiceId ?? body.voice_id }
                : {}),
              ...(body.voiceNotes !== undefined || body.voice_notes !== undefined
                ? { notes: body.voice.notes ?? body.voiceNotes ?? body.voice_notes }
                : {}),
            }
          : {
              voiceId: body.voiceId ?? body.voice_id,
              notes: body.voiceNotes ?? body.voice_notes,
            };

      const record = {
        id,
        project_id: rawProjectId || null,
        owner_type: 'character',
        name,
        role: sanitizeString(body.role, 240),
        physical_description: sanitizeString(
          body.physicalDescription ?? body.physical_description,
          2500
        ),
        style_prompt: sanitizeString(body.stylePrompt ?? body.style_prompt, 2500),
        negative_prompt:
          sanitizeString(body.negativePrompt ?? body.negative_prompt, 1000) || DEFAULT_NEGATIVE,
        images: cleanImages(body.images),
        voice: cleanVoice(rawVoice),
      };

      // Checagem proativa para retornar exatamente qual coluna NOT NULL (sem default) está nula
      if (charMeta.requiredColumns) {
        for (const reqCol of charMeta.requiredColumns) {
          if (reqCol === 'created_at' || reqCol === 'updated_at') continue;
          const val = record[reqCol];
          if (val === undefined || val === null) {
            return jsonResponse(400, {
              ok: false,
              error: `Campo obrigatório ausente: ${reqCol}.`,
              field: reqCol,
              column: reqCol,
              code: 'VALIDATION_ERROR',
            });
          }
        }
      }

      const upsert = buildUpsertQuery(charMeta, record, 'id');
      const res = await pool.query(upsert.text, upsert.values);
      return jsonResponse(201, { ok: true, character: mapCharacterRow(res.rows[0]) });
    }

    if (method === 'PUT') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) {
        return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
      }
      const body = parsed.data;
      const rawId = normalizeUuidInput(body.id ?? getQueryParam(event, 'id'));
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Campo obrigatório ausente: id.',
          field: 'id',
          column: 'id',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo id do personagem deve ser um UUID válido.',
          field: 'id',
          column: 'id',
          code: 'INVALID_UUID',
        });
      }

      const hasProjectIdProp = body.projectId !== undefined || body.project_id !== undefined;
      const rawProjectId = hasProjectIdProp
        ? normalizeUuidInput(body.projectId ?? body.project_id)
        : undefined;
      if (hasProjectIdProp && rawProjectId !== '' && !isValidUuid(rawProjectId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo project_id deve ser um UUID válido.',
          field: 'project_id',
          column: 'project_id',
          code: 'INVALID_UUID',
        });
      }
      if (hasProjectIdProp && rawProjectId === '' && charMeta.notNullColumns?.has('project_id')) {
        return jsonResponse(400, {
          ok: false,
          error: 'Campo obrigatório ausente: project_id.',
          field: 'project_id',
          column: 'project_id',
          code: 'VALIDATION_ERROR',
        });
      }
      if (rawProjectId) {
        const ownership = await checkProjectOwnership(rawProjectId);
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
            error: 'Você não tem permissão para vincular personagens a este projeto.',
            field: 'project_id',
            column: 'project_id',
            code: 'FORBIDDEN',
          });
        }
      }

      const idCast = isUuidColumn(charMeta, 'id') ? '::uuid' : '';
      const existing = await pool.query(
        `SELECT * FROM public.characters WHERE id = $1${idCast}`,
        [rawId]
      );
      if (existing.rowCount === 0) {
        return jsonResponse(404, { ok: false, error: 'Personagem não encontrado.' });
      }
      const cur = existing.rows[0];
      const curProjectId = cur.project_id ? String(cur.project_id) : '';
      if (curProjectId) {
        const curOwnership = await checkProjectOwnership(curProjectId);
        if (curOwnership === 'forbidden') {
          return jsonResponse(403, {
            ok: false,
            error: 'Você não tem permissão para alterar este personagem.',
            code: 'FORBIDDEN',
          });
        }
      } else {
        return jsonResponse(403, {
          ok: false,
          error: 'Você não tem permissão para alterar este personagem.',
          code: 'FORBIDDEN',
        });
      }

      const patch = {};
      if (rawProjectId) {
        patch.project_id = rawProjectId;
      } else if (charMeta.notNullColumns?.has('project_id') && !cur.project_id) {
        return jsonResponse(400, {
          ok: false,
          error: 'Campo obrigatório ausente: project_id.',
          field: 'project_id',
          column: 'project_id',
          code: 'VALIDATION_ERROR',
        });
      }
      if (body.name !== undefined) {
        const nextName = sanitizeString(body.name, 140);
        if (!nextName) {
          return jsonResponse(400, {
            ok: false,
            error: 'Campo obrigatório ausente: name.',
            field: 'name',
            column: 'name',
            code: 'VALIDATION_ERROR',
          });
        }
        patch.name = nextName;
      }
      if (body.role !== undefined) patch.role = sanitizeString(body.role, 240);
      if (body.physicalDescription !== undefined || body.physical_description !== undefined) {
        patch.physical_description = sanitizeString(
          body.physicalDescription ?? body.physical_description,
          2500
        );
      }
      if (body.stylePrompt !== undefined || body.style_prompt !== undefined) {
        patch.style_prompt = sanitizeString(body.stylePrompt ?? body.style_prompt, 2500);
      }
      if (body.negativePrompt !== undefined || body.negative_prompt !== undefined) {
        patch.negative_prompt =
          sanitizeString(body.negativePrompt ?? body.negative_prompt, 1000) || DEFAULT_NEGATIVE;
      }
      if (body.images !== undefined) patch.images = cleanImages(body.images);
      if (
        body.voice !== undefined ||
        body.voiceId !== undefined ||
        body.voice_id !== undefined ||
        body.voiceNotes !== undefined ||
        body.voice_notes !== undefined
      ) {
        patch.voice = cleanVoice({
          ...(cur.voice || {}),
          ...(body.voice && typeof body.voice === 'object' ? body.voice : {}),
          ...(body.voiceId !== undefined || body.voice_id !== undefined
            ? { voiceId: body.voiceId ?? body.voice_id }
            : {}),
          ...(body.voiceNotes !== undefined || body.voice_notes !== undefined
            ? { notes: body.voiceNotes ?? body.voice_notes }
            : {}),
        });
      }
      if (hasColumn(charMeta, 'owner_type') && !cur.owner_type) {
        patch.owner_type = 'character';
      }

      const updateQuery = buildUpdateByIdQuery(charMeta, rawId, patch);
      const updated = updateQuery
        ? await pool.query(updateQuery.text, updateQuery.values)
        : existing;

      return jsonResponse(200, { ok: true, character: mapCharacterRow(updated.rows[0]) });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const rawId = String(
        getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id ?? '' : '')
      ).trim();
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o id do personagem para excluir.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O id do personagem deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const idCast = isUuidColumn(charMeta, 'id') ? '::uuid' : '';
        const existingChar = await client.query(
          `SELECT id, project_id FROM public.characters WHERE id = $1${idCast} LIMIT 1`,
          [rawId]
        );
        if (existingChar.rowCount === 0) {
          await client.query('COMMIT');
          return jsonResponse(200, { ok: true, id: rawId, alreadyDeleted: true });
        }

        const ownerProjectId = existingChar.rows[0].project_id
          ? String(existingChar.rows[0].project_id)
          : '';
        const ownership = await checkProjectOwnership(ownerProjectId, client);
        if (ownership !== 'ok') {
          await client.query('ROLLBACK');
          return jsonResponse(403, {
            ok: false,
            error: 'Você não tem permissão para excluir este personagem.',
            code: 'FORBIDDEN',
          });
        }

        // Desvincula referências de assets do personagem se owner_id existir
        if (assetsMeta.columns.size > 0 && hasColumn(assetsMeta, 'owner_id')) {
          const ownerIdCast = isUuidColumn(assetsMeta, 'owner_id') ? '::uuid' : '';
          if (hasColumn(assetsMeta, 'owner_type')) {
            await client.query(
              `DELETE FROM public.kinetik_assets WHERE owner_type = 'character' AND owner_id = $1${ownerIdCast} AND project_id = $2${isUuidColumn(assetsMeta, 'project_id') ? '::uuid' : ''}`,
              [rawId, ownerProjectId]
            );
          } else {
            await client.query(
              `DELETE FROM public.kinetik_assets WHERE owner_id = $1${ownerIdCast} AND project_id = $2${isUuidColumn(assetsMeta, 'project_id') ? '::uuid' : ''}`,
              [rawId, ownerProjectId]
            );
          }
        }

        // Remove o personagem das cenas do usuário onde estiver vinculado (JSONB array)
        if (
          scenesMeta.columns.size > 0 &&
          hasColumn(scenesMeta, 'character_ids') &&
          scenesMeta.types.get('character_ids') === 'jsonb'
        ) {
          const spidCast = isUuidColumn(scenesMeta, 'project_id') ? '::uuid' : '';
          await client.query(
            `UPDATE public.scenes
             SET character_ids = COALESCE(
               (SELECT jsonb_agg(elem) FROM jsonb_array_elements(character_ids) AS elem WHERE elem <> to_jsonb($1::text)),
               '[]'::jsonb
             )
             WHERE project_id${spidCast} IN (
               SELECT id${projIdCast} FROM public.projects WHERE user_id = $2${projUserCast}
             )
               AND character_ids @> to_jsonb(ARRAY[$1::text])`,
            [rawId, currentUser.id]
          );
        }

        const deleted = await client.query(
          `DELETE FROM public.characters WHERE id = $1${idCast} RETURNING id`,
          [rawId]
        );
        const alreadyDeleted = deleted.rowCount === 0;

        await client.query('COMMIT');
        return jsonResponse(200, {
          ok: true,
          id: alreadyDeleted ? rawId : String(deleted.rows[0].id),
          ...(alreadyDeleted ? { alreadyDeleted: true } : {}),
        });
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    }

    return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE']);
  } catch (err) {
    console.error('[Aiven /api/characters] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao processar personagens no PostgreSQL da Aiven.');
  }
}
