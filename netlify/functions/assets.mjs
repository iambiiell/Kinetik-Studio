import {
  buildOrderByClause,
  buildUpsertQuery,
  ensureSchema,
  getPool,
  getTableMeta,
  hasColumn,
  isDatabaseConfigured,
  isUuidColumn,
  mapAssetRow,
} from './_lib/db.mjs';
import {
  dbErrorResponse,
  generateUuid,
  getQueryParam,
  isDataUri,
  isValidUuid,
  jsonResponse,
  methodNotAllowed,
  parseJsonBody,
  sanitizeNumber,
  sanitizeString,
} from './_lib/http.mjs';

const VALID_OWNER_TYPES = new Set(['project', 'character', 'scene', 'soundtrack', 'export']);
const BASE64_LIKE_RE = /^[A-Za-z0-9+/=]{256,}$/;

function containsBase64Payload(value) {
  if (typeof value === 'string') {
    if (isDataUri(value)) return true;
    const compact = value.replace(/\s+/g, '');
    if (compact.length > 256 && BASE64_LIKE_RE.test(compact)) return true;
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsBase64Payload(item));
  }
  if (value && typeof value === 'object') {
    return Object.values(value).some((v) => containsBase64Payload(v));
  }
  return false;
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
    const meta = await getTableMeta(pool, 'kinetik_assets');

    if (meta.columns.size === 0) {
      return jsonResponse(500, {
        ok: false,
        error: 'Tabela public.kinetik_assets não encontrada no banco de dados.',
        code: '42P01',
      });
    }

    if (method === 'GET') {
      const ownerType = sanitizeString(
        getQueryParam(event, 'ownerType') || getQueryParam(event, 'owner_type'),
        40
      );
      const ownerId = getQueryParam(event, 'ownerId') || getQueryParam(event, 'owner_id');
      const projectId = getQueryParam(event, 'projectId') || getQueryParam(event, 'project_id');

      const clauses = [];
      const params = [];

      if (ownerType && VALID_OWNER_TYPES.has(ownerType) && hasColumn(meta, 'owner_type')) {
        params.push(ownerType);
        clauses.push(`owner_type = $${params.length}`);
      }
      if (ownerId && hasColumn(meta, 'owner_id')) {
        if (isUuidColumn(meta, 'owner_id') && !isValidUuid(ownerId)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Parâmetro ownerId inválido. Informe um UUID válido.',
            code: 'INVALID_UUID',
          });
        }
        params.push(ownerId);
        const cast = isUuidColumn(meta, 'owner_id') ? '::uuid' : '';
        clauses.push(`owner_id = $${params.length}${cast}`);
      }
      if (projectId && hasColumn(meta, 'project_id')) {
        if (!isValidUuid(projectId)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Parâmetro projectId inválido. Informe um UUID válido.',
            code: 'INVALID_UUID',
          });
        }
        params.push(projectId);
        const cast = isUuidColumn(meta, 'project_id') ? '::uuid' : '';
        clauses.push(`project_id = $${params.length}${cast}`);
      }

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const orderSql = buildOrderByClause(meta, [['created_at', 'DESC']]);
      const res = await pool.query(
        `SELECT * FROM public.kinetik_assets ${whereSql} ${orderSql} LIMIT 200`,
        params
      );
      return jsonResponse(200, { ok: true, assets: res.rows.map(mapAssetRow) });
    }

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) {
        return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
      }
      const body = parsed.data;

      if (containsBase64Payload(body)) {
        return jsonResponse(400, {
          ok: false,
          error:
            'Conteúdo base64 ou data URI não é aceito em kinetik_assets. Envie apenas metadados (storage_bucket, storage_path, mime_type, size_bytes).',
          code: 'BASE64_NOT_ALLOWED',
        });
      }

      const storageBucket = sanitizeString(body.storageBucket ?? body.storage_bucket, 120);
      const storagePath = sanitizeString(body.storagePath ?? body.storage_path, 500);
      const mimeType = sanitizeString(body.mimeType ?? body.mime_type, 120);
      const sizeBytes = Math.round(
        sanitizeNumber(body.sizeBytes ?? body.size_bytes, -1, -1, 10_000_000_000)
      );

      if (!storageBucket || !storagePath || !mimeType || sizeBytes < 0) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe storage_bucket, storage_path, mime_type e size_bytes válidos.',
          code: 'VALIDATION_ERROR',
        });
      }

      if (storagePath.includes('..')) {
        return jsonResponse(400, {
          ok: false,
          error: 'storage_path inválido.',
          code: 'VALIDATION_ERROR',
        });
      }

      const rawId = typeof body.id === 'string' ? body.id.trim() : '';
      if (rawId && !isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo id do asset deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const rawProjectId = String(body.projectId ?? body.project_id ?? '').trim();
      if (rawProjectId && !isValidUuid(rawProjectId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo projectId deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const rawOwnerId = String(body.ownerId ?? body.owner_id ?? '').trim();
      if (rawOwnerId && isUuidColumn(meta, 'owner_id') && !isValidUuid(rawOwnerId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O campo ownerId deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const rawOwnerType = sanitizeString(body.ownerType ?? body.owner_type, 40) || 'project';
      const ownerType = VALID_OWNER_TYPES.has(rawOwnerType) ? rawOwnerType : 'project';

      const record = {
        id: rawId || generateUuid(),
        owner_type: ownerType,
        owner_id: rawOwnerId || (isUuidColumn(meta, 'owner_id') ? null : ''),
        project_id: rawProjectId || null,
        storage_bucket: storageBucket,
        storage_path: storagePath,
        mime_type: mimeType,
        size_bytes: sizeBytes,
        file_name: sanitizeString(body.fileName ?? body.file_name, 255),
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? body.metadata
            : {},
      };

      const upsert = buildUpsertQuery(meta, record, 'id');
      const res = await pool.query(upsert.text, upsert.values);
      return jsonResponse(201, { ok: true, asset: mapAssetRow(res.rows[0]) });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const rawId = String(
        getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id ?? '' : '')
      ).trim();
      if (!rawId) {
        return jsonResponse(400, {
          ok: false,
          error: 'Informe o id do asset para remover.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUuid(rawId)) {
        return jsonResponse(400, {
          ok: false,
          error: 'O id do asset deve ser um UUID válido.',
          code: 'INVALID_UUID',
        });
      }

      const idCast = isUuidColumn(meta, 'id') ? '::uuid' : '';
      const deleted = await pool.query(
        `DELETE FROM public.kinetik_assets WHERE id = $1${idCast} RETURNING id`,
        [rawId]
      );
      if (deleted.rowCount === 0) {
        return jsonResponse(404, { ok: false, error: 'Metadado de asset não encontrado.' });
      }
      return jsonResponse(200, { ok: true, id: String(deleted.rows[0].id) });
    }

    return methodNotAllowed(['GET', 'POST', 'DELETE']);
  } catch (err) {
    console.error('[Aiven /api/assets] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao processar metadados de assets na Aiven.');
  }
}
