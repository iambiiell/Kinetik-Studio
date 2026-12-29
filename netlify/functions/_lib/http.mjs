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

export function jsonResponse(statusCode, payload, extraHeaders = {}) {
  try {
    const body = JSON.stringify(payload, (_key, value) =>
      typeof value === 'bigint' ? value.toString() : value
    );
    return {
      statusCode,
      headers: {
        ...JSON_HEADERS,
        ...extraHeaders,
      },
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

  const rawCol =
    typeof err?.column === 'string' && err.column.trim() ? err.column.trim() : null;

  if (code === '22P02') {
    return jsonResponse(400, {
      ok: false,
      error: rawCol
        ? `Formato inválido no campo ${rawCol}.`
        : 'Formato de identificador (UUID) ou dado inválido.',
      field: rawCol,
      column: rawCol,
      code,
      detail,
    });
  }
  if (code === '23503') {
    const keyMatch = detail.match(/Key \(([^)]+)\)=/i);
    const fkCol = rawCol || (keyMatch ? keyMatch[1].trim() : null);
    return jsonResponse(409, {
      ok: false,
      error: fkCol
        ? `Referência inválida ou inexistente no campo ${fkCol} (foreign key).`
        : 'Não foi possível concluir a operação devido a registros vinculados (foreign key).',
      field: fkCol,
      column: fkCol,
      code,
      detail,
    });
  }
  if (code === '23505') {
    return jsonResponse(409, {
      ok: false,
      error: 'Já existe um registro com este identificador.',
      field: rawCol,
      column: rawCol,
      code,
      detail,
    });
  }
  if (code === '23502') {
    const columnMatch = detail.match(/null value in column "([^"]+)"/i);
    const missingColumn = rawCol || (columnMatch ? columnMatch[1] : null);
    return jsonResponse(400, {
      ok: false,
      error: missingColumn
        ? `Campo obrigatório ausente: ${missingColumn}.`
        : 'Campo obrigatório ausente para gravar no banco.',
      field: missingColumn,
      column: missingColumn,
      code,
      detail,
    });
  }
  if (code === '23514') {
    const constraintMatch = detail.match(/violates check constraint "([^"]+)"/i);
    const constraintName = rawCol || (constraintMatch ? constraintMatch[1] : null);
    return jsonResponse(400, {
      ok: false,
      error: constraintName
        ? `Valor fora do permitido pela validação (${constraintName}).`
        : 'Valor fora do permitido pela validação da tabela.',
      field: rawCol,
      column: rawCol,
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
