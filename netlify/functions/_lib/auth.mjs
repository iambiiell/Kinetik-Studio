import crypto from 'crypto';
import { isValidUuid, jsonResponse } from './http.mjs';

export const SESSION_COOKIE_NAME = 'kinetik_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 dias
const SCRYPT_KEYLEN = 64;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getSessionSecret() {
  const fromEnv = typeof process.env.SESSION_SECRET === 'string'
    ? process.env.SESSION_SECRET.trim()
    : '';
  if (fromEnv.length >= 16) {
    return fromEnv;
  }
  if (!globalThis.__kinetikEphemeralSessionSecret) {
    globalThis.__kinetikEphemeralSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__kinetikEphemeralSessionSecret;
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

export function isValidEmail(email) {
  return typeof email === 'string' && email.length >= 5 && email.length <= 254 && EMAIL_RE.test(email);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64url');
}

function signPayload(encodedPayload) {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
}

export function signSessionToken(user) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    uid: String(user.id),
    email: String(user.email),
    name: String(user.name),
    iat: nowSec,
    exp: nowSec + SESSION_MAX_AGE_SEC,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = signPayload(encodedPayload);
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  try {
    const expectedSig = signPayload(encodedPayload);
    const sigBuf = Buffer.from(signature, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded !== 'object') return null;
    if (!isValidUuid(decoded.uid)) return null;
    if (typeof decoded.exp !== 'number' || decoded.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }

    return {
      id: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : '',
      name: typeof decoded.name === 'string' ? decoded.name : '',
    };
  } catch {
    return null;
  }
}

export function getHeader(event, name) {
  const headers = event?.headers || {};
  const target = name.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof val === 'string') {
      return val;
    }
  }
  return '';
}

export function parseCookies(event) {
  const raw = getHeader(event, 'cookie');
  const map = {};
  if (!raw) return map;
  for (const pair of raw.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
  }
  return map;
}

export function buildSessionCookieHeader(user) {
  const token = signSessionToken(user);
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function buildClearSessionCookieHeader() {
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function getAuthenticatedUser(event) {
  const cookies = parseCookies(event);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

export function verifyCsrf(event) {
  const method = String(event?.httpMethod || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const xRequestedWith = getHeader(event, 'x-requested-with').trim().toLowerCase();
  if (xRequestedWith === 'kinetikstudio') {
    return true;
  }

  const origin = getHeader(event, 'origin').trim();
  const forwardedHost = getHeader(event, 'x-forwarded-host').split(',')[0]?.trim() || '';
  const host = forwardedHost || getHeader(event, 'host').trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost === host.toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

export function requireAuth(event, options = {}) {
  const user = getAuthenticatedUser(event);
  if (!user) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: 'Sessão expirada ou não autenticada. Faça login para continuar.',
        code: 'UNAUTHORIZED',
      }),
    };
  }

  if (options.checkCsrf !== false && !verifyCsrf(event)) {
    return {
      ok: false,
      response: jsonResponse(403, {
        ok: false,
        error: 'Requisição bloqueada por validação de origem (CSRF).',
        code: 'CSRF_FORBIDDEN',
      }),
    };
  }

  return { ok: true, user };
}

export function mapPublicUser(row) {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    email: String(row.email || ''),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
  };
}
