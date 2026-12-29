import {
  buildClearSessionCookieHeader,
  getAuthenticatedUser,
  verifyCsrf,
} from './_lib/auth.mjs';
import { jsonResponse, methodNotAllowed } from './_lib/http.mjs';

export async function handler(event) {
  const method = event?.httpMethod || 'POST';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }
  if (method !== 'POST') {
    return methodNotAllowed(['POST']);
  }

  const user = getAuthenticatedUser(event);
  if (user && !verifyCsrf(event)) {
    return jsonResponse(403, {
      ok: false,
      error: 'Requisição bloqueada por validação de origem (CSRF).',
      code: 'CSRF_FORBIDDEN',
    });
  }

  return jsonResponse(
    200,
    { ok: true },
    { 'Set-Cookie': buildClearSessionCookieHeader() }
  );
}
