import crypto from 'crypto';

export const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function generateUuid() {
  return crypto.randomUUID();
}

export function redactDbSecrets(message) {
  if (typeof message !== 'string') return String(message ?? '');
  return message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[DATABASE_URL]');
}

export function jsonResponse(statusCode, payload) {
  try {
    const body = JSON.stringify(payload, (_key, value) =>
      typeof value === 'bigint' ? value.toString() : value
    );
    return {
      statusCode,
      headers: JSON_HEADERS,
      body,
    };
  } catch (err) {
    const detail = redactDbSecrets(err?.message || 'Erro ao serializar resposta JSON.');
    console.error('[Aiven jsonResponse] Falha de serialização:', detail);
    return {
      statusCode: 500,
      headers: JSON_HEADERS,
      body: JSON.stringify({
        ok: false,
        error: 'Falha ao serializar resposta JSON.',
        code: 'JSON_SERIALIZE_ERROR',
        detail,
      }),
    };
  }
}

export function dbErrorResponse(err, fallbackMessage = 'Erro ao acessar o banco de dados.') {
  const code = typeof err?.code === 'string' ? err.code : null;
  const detail = redactDbSecrets(err?.message || 'Erro desconhecido no PostgreSQL.');

  if (code === '22P02') {
    return jsonResponse(400, {
      ok: false,
      error: 'Formato de identificador (UUID) ou dado inválido.',
      code,
      detail,
    });
  }
  if (code === '23503') {
    return jsonResponse(409, {
      ok: false,
      error: 'Não foi possível concluir a operação devido a registros vinculados (foreign key).',
      code,
      detail,
    });
  }
  if (code === '23505') {
    return jsonResponse(409, {
      ok: false,
      error: 'Já existe um registro com este identificador.',
      code,
      detail,
    });
  }
  if (code === '23502') {
    return jsonResponse(400, {
      ok: false,
      error: 'Campo obrigatório ausente para gravar no banco.',
      code,
      detail,
    });
  }
  if (code === '23514') {
    return jsonResponse(400, {
      ok: false,
      error: 'Valor fora do permitido pela validação da tabela.',
      code,
      detail,
    });
  }

  return jsonResponse(500, {
    ok: false,
    error: fallbackMessage,
    code,
    detail,
  });
}

export function methodNotAllowed(allowed = ['GET', 'POST', 'PUT', 'DELETE']) {
  return {
    statusCode: 405,
    headers: {
      ...JSON_HEADERS,
      Allow: allowed.join(', '),
    },
    body: JSON.stringify({
      ok: false,
      error: `Método não permitido. Use: ${allowed.join(', ')}.`,
      code: 'METHOD_NOT_ALLOWED',
    }),
  };
}

export function parseJsonBody(event) {
  if (!event || !event.body) {
    return { ok: true, data: {} };
  }
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf-8')
      : event.body;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: 'O corpo da requisição deve ser um objeto JSON válido.' };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'JSON inválido na requisição.' };
  }
}

export function getQueryParam(event, key) {
  const value = event?.queryStringParameters?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

export function sanitizeString(value, maxLen = 500) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function sanitizeId(value, maxLen = 120) {
  const cleaned = sanitizeString(value, maxLen);
  return cleaned.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function sanitizeNumber(value, fallback = 0, min = 0, max = 1_000_000_000) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function isDataUri(value) {
  return typeof value === 'string' && /^\s*data:/i.test(value);
}

export function stripInlineDataUris(input) {
  if (typeof input === 'string') {
    return isDataUri(input) ? '' : input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => stripInlineDataUris(item));
  }
  if (input && typeof input === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      if (typeof v === 'string' && isDataUri(v)) {
        out[k] = '';
      } else {
        out[k] = stripInlineDataUris(v);
      }
    }
    return out;
  }
  return input;
}
