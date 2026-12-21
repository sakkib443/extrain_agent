export type Role = 'superadmin' | 'admin' | 'employee';
export interface Me { id: number; username: string; name: string; role: Role; mustChangePassword: boolean }
export interface Member extends Me { active: boolean; lastLoginAt: number | null }
export interface Brand { businessName: string; logo: string; color: string; needsSetup: boolean; openSetup: boolean }

export const ROLE_NAME: Record<Role, string> = {
  superadmin: 'সুপার অ্যাডমিন', admin: 'অ্যাডমিন', employee: 'এমপ্লয়ি',
};

/** Where each role works. The public home page stays at /. */
export const ROLE_HOME: Record<Role, string> = { superadmin: '/superadmin', admin: '/admin', employee: '/dashboard' };

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'x-app': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'সার্ভারের সাথে যোগাযোগ হচ্ছে না');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && path !== '/login' && path !== '/me') window.dispatchEvent(new Event('logged-out'));
    throw new ApiError(res.status, data?.error ?? 'সমস্যা হয়েছে, আবার চেষ্টা করুন');
  }
  return data as T;
}

export const formatTime = (ms: number) =>
  new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeStyle: 'short' }).format(ms);
