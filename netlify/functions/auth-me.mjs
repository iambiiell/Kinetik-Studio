import {
  buildClearSessionCookieHeader,
  getAuthenticatedUser,
  mapPublicUser,
} from './_lib/auth.mjs';
import {
  buildSelectList,
  getPool,
  getTableMeta,
  isDatabaseConfigured,
  isUuidColumn,
} from './_lib/db.mjs';
import {
  dbErrorResponse,
  jsonResponse,
  methodNotAllowed,
} from './_lib/http.mjs';

export async function handler(event) {
  const method = event?.httpMethod || 'GET';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }
  if (method !== 'GET') {
    return methodNotAllowed(['GET']);
  }

  if (!isDatabaseConfigured()) {
    return jsonResponse(503, {
      ok: false,
      configured: false,
      error: 'DATABASE_URL não configurada no ambiente.',
    });
  }

  const sessionUser = getAuthenticatedUser(event);
  if (!sessionUser) {
    return jsonResponse(401, {
      ok: false,
      error: 'Usuário não autenticado.',
      code: 'UNAUTHORIZED',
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
    const usersMeta = await getTableMeta(pool, 'users');
    if (usersMeta.columns.size === 0) {
      return jsonResponse(
        401,
        {
          ok: false,
          error: 'Sessão inválida.',
          code: 'UNAUTHORIZED',
        },
        { 'Set-Cookie': buildClearSessionCookieHeader() }
      );
    }

    const selectCols = buildSelectList(usersMeta, ['id', 'name', 'email', 'created_at']);
    const idCast = isUuidColumn(usersMeta, 'id') ? '::uuid' : '';
    const res = await pool.query(
      `SELECT ${selectCols} FROM public.users WHERE id = $1${idCast} LIMIT 1`,
      [sessionUser.id]
    );
    if (res.rowCount === 0) {
      return jsonResponse(
        401,
        {
          ok: false,
          error: 'Usuário não encontrado para esta sessão.',
          code: 'UNAUTHORIZED',
        },
        { 'Set-Cookie': buildClearSessionCookieHeader() }
      );
    }

    return jsonResponse(200, {
      ok: true,
      user: mapPublicUser(res.rows[0]),
    });
  } catch (err) {
    console.error('[Aiven /api/auth/me] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao validar sessão.');
  }
}
