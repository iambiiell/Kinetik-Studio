import { ensureSchema, getPool, isDatabaseConfigured, mapAssetRow } from './_lib/db.mjs';
import {
  getQueryParam,
  isDataUri,
  jsonResponse,
  methodNotAllowed,
  parseJsonBody,
  sanitizeId,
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
    return jsonResponse(503, { error: 'DATABASE_URL não configurada no ambiente.' });
  }

  const pool = getPool();
  if (!pool) {
    return jsonResponse(503, { error: 'Pool PostgreSQL indisponível.' });
  }

  try {
    await ensureSchema(pool);

    if (method === 'GET') {
      const ownerType = sanitizeString(getQueryParam(event, 'ownerType') || getQueryParam(event, 'owner_type'), 40);
      const ownerId = sanitizeId(getQueryParam(event, 'ownerId') || getQueryParam(event, 'owner_id'));
      const projectId = sanitizeId(getQueryParam(event, 'projectId') || getQueryParam(event, 'project_id'));

      const clauses = [];
      const params = [];

      if (ownerType && VALID_OWNER_TYPES.has(ownerType)) {
        params.push(ownerType);
        clauses.push(`owner_type = $${params.length}`);
      }
      if (ownerId) {
        params.push(ownerId);
        clauses.push(`owner_id = $${params.length}`);
      }
      if (projectId) {
        params.push(projectId);
        clauses.push(`project_id = $${params.length}`);
      }

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const res = await pool.query(
        `SELECT * FROM kinetik_assets ${whereSql} ORDER BY created_at DESC LIMIT 200`,
        params
      );
      return jsonResponse(200, { assets: res.rows.map(mapAssetRow) });
    }

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, { error: parsed.error });
      const body = parsed.data;

      if (containsBase64Payload(body)) {
        return jsonResponse(400, {
          error:
            'Conteúdo base64 ou data URI não é aceito em kinetik_assets. Envie apenas metadados (storage_bucket, storage_path, mime_type, size_bytes).',
        });
      }

      const storageBucket = sanitizeString(body.storageBucket ?? body.storage_bucket, 120);
      const storagePath = sanitizeString(body.storagePath ?? body.storage_path, 500);
      const mimeType = sanitizeString(body.mimeType ?? body.mime_type, 120);
      const sizeBytes = Math.round(sanitizeNumber(body.sizeBytes ?? body.size_bytes, -1, -1, 10_000_000_000));

      if (!storageBucket || !storagePath || !mimeType || sizeBytes < 0) {
        return jsonResponse(400, {
          error: 'Informe storage_bucket, storage_path, mime_type e size_bytes válidos.',
        });
      }

      if (storagePath.includes('..')) {
        return jsonResponse(400, { error: 'storage_path inválido.' });
      }

      const rawOwnerType = sanitizeString(body.ownerType ?? body.owner_type, 40) || 'project';
      const ownerType = VALID_OWNER_TYPES.has(rawOwnerType) ? rawOwnerType : 'project';
      const ownerId = sanitizeId(body.ownerId ?? body.owner_id);
      const projectId = sanitizeId(body.projectId ?? body.project_id) || null;
      const fileName = sanitizeString(body.fileName ?? body.file_name, 255);
      const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
        ? body.metadata
        : {};
      const id = sanitizeId(body.id) || `asset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      const res = await pool.query(
        `INSERT INTO kinetik_assets (
          id, owner_type, owner_id, project_id, storage_bucket, storage_path, mime_type, size_bytes, file_name, metadata, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, NOW())
        ON CONFLICT (id) DO UPDATE SET
          storage_bucket = EXCLUDED.storage_bucket,
          storage_path = EXCLUDED.storage_path,
          mime_type = EXCLUDED.mime_type,
          size_bytes = EXCLUDED.size_bytes,
          file_name = EXCLUDED.file_name,
          metadata = EXCLUDED.metadata
        RETURNING *`,
        [
          id,
          ownerType,
          ownerId,
          projectId,
          storageBucket,
          storagePath,
          mimeType,
          sizeBytes,
          fileName,
          JSON.stringify(metadata),
        ]
      );
      return jsonResponse(201, { asset: mapAssetRow(res.rows[0]) });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const id = sanitizeId(getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id : ''));
      if (!id) {
        return jsonResponse(400, { error: 'Informe o id do asset para remover.' });
      }
      const deleted = await pool.query('DELETE FROM kinetik_assets WHERE id = $1 RETURNING id', [id]);
      if (deleted.rowCount === 0) {
        return jsonResponse(404, { error: 'Metadado de asset não encontrado.' });
      }
      return jsonResponse(200, { ok: true, id });
    }

    return methodNotAllowed(['GET', 'POST', 'DELETE']);
  } catch (err) {
    console.error('[Aiven /api/assets] Erro:', err?.message || err);
    return jsonResponse(500, { error: 'Falha ao processar metadados de assets na Aiven.' });
  }
}
