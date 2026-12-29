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
    // Em GET, evita rodar DDL desnecessário se public.characters já existir
    let charMeta = await getTableMeta(pool, 'characters');
    if (method !== 'GET' || charMeta.columns.size === 0) {
      await ensureSchema(pool);
      charMeta = await getTableMeta(pool, 'characters', true);
    }

    if (charMeta.columns.size === 0) {
      return jsonResponse(500, {
        ok: false,
        error: 'Tabela public.characters não encontrada no banco de dados.',
        code: '42P01',
        detail: 'A tabela public.characters não existe ou não possui colunas visíveis no schema public.',
      });
    }

    if (method === 'GET') {
      const CHARACTER_SELECT_CANDIDATES = [
        'id',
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
          `SELECT ${charSelect} FROM public.characters WHERE id = $1${idCast}`,
          [rawId]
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

      const orderSql = buildOrderByClause(charMeta, [
        ['created_at', 'ASC'],
        ['name', 'ASC'],
      ]);
      const res = await pool.query(`SELECT ${charSelect} FROM public.characters ${orderSql}`);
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
          error: 'O campo id do personagem deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }
      const id = rawId || generateUuid();

      const name = sanitizeString(body.name, 140);
      if (!name) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o nome do personagem.',
          code: 'VALIDATION_ERROR',
        });
      }

      const record = {
        id,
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
        voice: cleanVoice(body.voice),
      };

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
      const rawId = String(body.id ?? getQueryParam(event, 'id') ?? '').trim();
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o id do personagem para atualizar.',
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

      const idCast = isUuidColumn(charMeta, 'id') ? '::uuid' : '';
      const existing = await pool.query(
        `SELECT * FROM public.characters WHERE id = $1${idCast}`,
        [rawId]
      );
      if (existing.rowCount === 0) {
        return jsonResponse(404, { ok: false, error: 'Personagem não encontrado.' });
      }
      const cur = existing.rows[0];

      const patch = {};
      if (body.name !== undefined) patch.name = sanitizeString(body.name, 140) || cur.name;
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
      if (body.voice !== undefined) {
        patch.voice = cleanVoice({ ...(cur.voice || {}), ...(body.voice || {}) });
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

        // Desvincula referências de assets do personagem se owner_id existir
        if (assetsMeta.columns.size > 0 && hasColumn(assetsMeta, 'owner_id')) {
          const ownerIdCast = isUuidColumn(assetsMeta, 'owner_id') ? '::uuid' : '';
          if (hasColumn(assetsMeta, 'owner_type')) {
            await client.query(
              `DELETE FROM public.kinetik_assets WHERE owner_type = 'character' AND owner_id = $1${ownerIdCast}`,
              [rawId]
            );
          } else {
            await client.query(
              `DELETE FROM public.kinetik_assets WHERE owner_id = $1${ownerIdCast}`,
              [rawId]
            );
          }
        }

        // Remove o personagem das cenas onde estiver vinculado (JSONB array)
        if (
          scenesMeta.columns.size > 0 &&
          hasColumn(scenesMeta, 'character_ids') &&
          scenesMeta.types.get('character_ids') === 'jsonb'
        ) {
          await client.query(
            `UPDATE public.scenes
             SET character_ids = COALESCE(
               (SELECT jsonb_agg(elem) FROM jsonb_array_elements(character_ids) AS elem WHERE elem <> to_jsonb($1::text)),
               '[]'::jsonb
             )
             WHERE character_ids @> to_jsonb(ARRAY[$1::text])`,
            [rawId]
          );
        }

        const idCast = isUuidColumn(charMeta, 'id') ? '::uuid' : '';
        const deleted = await client.query(
          `DELETE FROM public.characters WHERE id = $1${idCast} RETURNING id`,
          [rawId]
        );
        if (deleted.rowCount === 0) {
          await client.query('ROLLBACK');
          return jsonResponse(404, { ok: false, error: 'Personagem não encontrado.' });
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
    console.error('[Aiven /api/characters] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao processar personagens no PostgreSQL da Aiven.');
  }
}
