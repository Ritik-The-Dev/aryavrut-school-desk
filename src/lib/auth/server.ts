import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { query } from '@/db';
import { AppError } from '@/lib/errors';
import { SESSION_COOKIE, verifySessionToken } from './session';

export type UserRole = 'CASHIER' | 'PRINCIPAL';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export function homePathFor(role: UserRole): string {
  return role === 'PRINCIPAL' ? '/dues' : '/desk';
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const userId = verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!userId) return null;
  const result = await query<{ id: string; email: string; full_name: string; role: UserRole }>(
    'SELECT id, email, full_name, role FROM users WHERE id = $1 AND active = true',
    [userId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { id: row.id, email: row.email, fullName: row.full_name, role: row.role };
}

/** API guard: returns 401 when signed out, 403 when the role is not allowed. */
export async function requireApiUser(roles?: UserRole[]): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
  if (roles && !roles.includes(user.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Your role does not allow this action.');
  }
  return user;
}

/** Page guard: redirects instead of throwing an API error. */
export async function requirePageUser(roles?: UserRole[]): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  if (roles && !roles.includes(user.role)) redirect(homePathFor(user.role));
  return user;
}
