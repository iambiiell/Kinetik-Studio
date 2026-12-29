import { ensureSchema, getPool, isDatabaseConfigured } from './_lib/db.mjs';
import { jsonResponse, methodNotAllowed } from './_lib/http.mjs';

export async function handler(event) {
  if (event?.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }
  if (event?.httpMethod !== 'GET') {
    return methodNotAllowed(['GET']);
  }

  if (!isDatabaseConfigured()) {
    return jsonResponse(503, {
      ok: false,
      configured: false,
      database: 'unconfigured',
      error: 'DATABASE_URL não configurada no ambiente.',
    });
  }

  const pool = getPool();
  if (!pool) {
    return jsonResponse(503, {
      ok: false,
      configured: false,
      database: 'unconfigured',
      error: 'Pool PostgreSQL indisponível.',
    });
  }

  const startedAt = Date.now();
  try {
    const result = await pool.query('SELECT 1 AS alive, NOW() AS server_time');
    await ensureSchema(pool);
    return jsonResponse(200, {
      ok: true,
      configured: true,
      database: 'aiven_postgres',
      alive: result.rows[0]?.alive === 1,
      serverTime: result.rows[0]?.server_time ?? null,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    const rawMsg = typeof err?.message === 'string' ? err.message : String(err);
    const pgMessage = rawMsg.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[DATABASE_URL]');
    const pgCode = err?.code ?? null;
    console.error('[Aiven /api/health] Erro de conexão:', pgCode, pgMessage);
    return jsonResponse(500, {
      ok: false,
      configured: true,
      database: 'aiven_postgres',
      error: 'Falha ao conectar ao banco PostgreSQL da Aiven.',
      pgCode,
      pgMessage,
    });
  }
}
