import {
  buildSessionCookieHeader,
  isValidEmail,
  mapPublicUser,
  normalizeEmail,
  verifyPassword,
} from './_lib/auth.mjs';
import {
  buildSelectList,
  ensureSchema,
  getPool,
  getTableMeta,
  hasColumn,
  isDatabaseConfigured,
} from './_lib/db.mjs';
import {
  dbErrorResponse,
  jsonResponse,
  methodNotAllowed,
  parseJsonBody,
} from './_lib/http.mjs';

export async function handler(event) {
  const method = event?.httpMethod || 'POST';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }
  if (method !== 'POST') {
    return methodNotAllowed(['POST']);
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

  const parsed = parseJsonBody(event);
  if (!parsed.ok) {
    return jsonResponse(400, { ok: false, error: parsed.error, code: 'INVALID_JSON' });
  }
  const body = parsed.data;

  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!isValidEmail(email) || !password) {
    return jsonResponse(400, {
      ok: false,
      error: 'Informe e-mail e senha válidos.',
      code: 'VALIDATION_ERROR',
    });
  }

  try {
    let usersMeta = await getTableMeta(pool, 'users');
    if (usersMeta.columns.size === 0 || !hasColumn(usersMeta, 'password_hash')) {
      await ensureSchema(pool);
      usersMeta = await getTableMeta(pool, 'users', true);
    }

    const selectCols = buildSelectList(usersMeta, ['id', 'name', 'email', 'password_hash', 'created_at']);
    const res = await pool.query(
      `SELECT ${selectCols} FROM public.users WHERE email = $1 LIMIT 1`,
      [email]
    );

    if (res.rowCount === 0) {
      return jsonResponse(401, {
        ok: false,
        error: 'E-mail ou senha incorretos.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    const row = res.rows[0];
    if (!verifyPassword(password, row.password_hash)) {
      return jsonResponse(401, {
        ok: false,
        error: 'E-mail ou senha incorretos.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    const user = mapPublicUser(row);
    return jsonResponse(
      200,
      { ok: true, user },
      { 'Set-Cookie': buildSessionCookieHeader(user) }
    );
  } catch (err) {
    console.error('[Aiven /api/auth/login] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao autenticar usuário.');
  }
}
