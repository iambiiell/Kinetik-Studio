import type { VideoProject } from '../types/studio';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt?: string;
}

export interface AuthResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string | null;
  field?: string | null;
  unconfigured?: boolean;
  offline?: boolean;
}

const REQUEST_TIMEOUT_MS = 10000;

async function authFetch<T>(url: string, init?: RequestInit): Promise<AuthResult<T>> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'KinetikStudio',
        ...(init?.headers || {}),
      },
      signal: controller.signal,
    });

    let json: Record<string, unknown> | null = null;
    try {
      json = (await response.json()) as Record<string, unknown>;
    } catch {
      json = null;
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        unconfigured: response.status === 503 && json?.configured === false,
        code: typeof json?.code === 'string' ? json.code : null,
        field: typeof json?.field === 'string' ? json.field : null,
        error:
          typeof json?.error === 'string'
            ? json.error
            : `Falha HTTP ${response.status} ao comunicar com o servidor.`,
      };
    }

    return {
      ok: true,
      status: response.status,
      data: (json ?? {}) as T,
    };
  } catch (err) {
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      offline: true,
      error: isTimeout
        ? 'Tempo limite ao conectar com o servidor.'
        : 'Não foi possível conectar ao servidor.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export const authService = {
  async me(): Promise<AuthResult<{ user: AuthUser }>> {
    return authFetch<{ user: AuthUser }>('/api/auth/me', { method: 'GET' });
  },

  async login(email: string, password: string): Promise<AuthResult<{ user: AuthUser }>> {
    return authFetch<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  async register(
    name: string,
    email: string,
    password: string
  ): Promise<AuthResult<{ user: AuthUser; project?: VideoProject }>> {
    return authFetch<{ user: AuthUser; project?: VideoProject }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
  },

  async logout(): Promise<AuthResult<{ ok: boolean }>> {
    return authFetch<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    });
  },
};
