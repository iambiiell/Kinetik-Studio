import {
  buildSessionCookieHeader,
  isValidEmail,
  hashPassword,
  mapPublicUser,
  normalizeEmail,
} from './_lib/auth.mjs';
import {
  buildUpsertQuery,
  ensureSchema,
  getPool,
  getTableMeta,
  hasColumn,
  isDatabaseConfigured,
  mapProjectRow,
} from './_lib/db.mjs';
import {
  dbErrorResponse,
  generateUuid,
  jsonResponse,
  methodNotAllowed,
  parseJsonBody,
  sanitizeString,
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

  const name = sanitizeString(body.name, 120);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (name.length < 2) {
    return jsonResponse(400, {
      ok: false,
      error: 'Informe seu nome completo (mínimo 2 caracteres).',
      field: 'name',
      code: 'VALIDATION_ERROR',
    });
  }
  if (!isValidEmail(email)) {
    return jsonResponse(400, {
      ok: false,
      error: 'Informe um e-mail válido.',
      field: 'email',
      code: 'VALIDATION_ERROR',
    });
  }
  if (password.length < 6 || password.length > 128) {
    return jsonResponse(400, {
      ok: false,
      error: 'A senha deve ter entre 6 e 128 caracteres.',
      field: 'password',
      code: 'VALIDATION_ERROR',
    });
  }

  try {
    let usersMeta = await getTableMeta(pool, 'users');
    let projectsMeta = await getTableMeta(pool, 'projects');
    if (
      usersMeta.columns.size === 0 ||
      !hasColumn(usersMeta, 'password_hash') ||
      !hasColumn(usersMeta, 'updated_at') ||
      projectsMeta.columns.size === 0 ||
      !hasColumn(projectsMeta, 'user_id')
    ) {
      await ensureSchema(pool);
      usersMeta = await getTableMeta(pool, 'users', true);
      projectsMeta = await getTableMeta(pool, 'projects', true);
    }

    const existing = await pool.query(
      'SELECT id FROM public.users WHERE email = $1 LIMIT 1',
      [email]
    );
    if (existing.rowCount > 0) {
      return jsonResponse(409, {
        ok: false,
        error: 'Este e-mail já está cadastrado. Tente entrar na sua conta.',
        field: 'email',
        code: 'EMAIL_ALREADY_EXISTS',
      });
    }

    const userId = generateUuid();
    const passwordHash = hashPassword(password);
    const projectId = generateUuid();

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const userRecord = {
        id: userId,
        name,
        email,
        password_hash: passwordHash,
      };
      const userQuery = buildUpsertQuery(usersMeta, userRecord, 'id');
      const userRes = await client.query(userQuery.text, userQuery.values);
      const user = mapPublicUser(userRes.rows[0]);

      const initialProjectRecord = {
        id: projectId,
        user_id: user.id,
        owner_type: 'project',
        title: 'Meu Primeiro Projeto',
        synopsis: 'Projeto inicial criado automaticamente para sua conta no Kinetik Studio.',
        format: '16:9',
        export_settings: {},
      };
      const projQuery = buildUpsertQuery(projectsMeta, initialProjectRecord, 'id');
      const projRes = await client.query(projQuery.text, projQuery.values);
      const project = mapProjectRow(projRes.rows[0], []);

      await client.query('COMMIT');

      return jsonResponse(
        201,
        { ok: true, user, project },
        { 'Set-Cookie': buildSessionCookieHeader(user) }
      );
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      if (txErr?.code === '23505') {
        return jsonResponse(409, {
          ok: false,
          error: 'Este e-mail já está cadastrado. Tente entrar na sua conta.',
          field: 'email',
          code: 'EMAIL_ALREADY_EXISTS',
        });
      }
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[Aiven /api/auth/register] Erro:', err?.code || null, err?.message || err);
    return dbErrorResponse(err, 'Falha ao criar conta no banco de dados.');
  }
}
