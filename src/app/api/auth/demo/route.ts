import { NextResponse } from 'next/server';
import { query } from '@/db';
import { homePathFor, type UserRole } from '@/lib/auth/server';
import { createSessionToken, SESSION_COOKIE, SESSION_TTL_SECONDS } from '@/lib/auth/session';
import { AppError, errorResponse } from '@/lib/errors';

/**
 * Convenience sign-in for the public demo only. It is disabled unless
 * DEMO_MODE=true and never accepts a role other than the two seeded accounts.
 */
export async function POST(request: Request) {
  try {
    if (process.env.DEMO_MODE !== 'true') {
      throw new AppError(404, 'NOT_FOUND', 'Demo sign-in is disabled.');
    }
    const body = (await request.json().catch(() => null)) as { role?: string } | null;
    const role = body?.role;
    if (role !== 'CASHIER' && role !== 'PRINCIPAL') {
      throw new AppError(422, 'VALIDATION', 'Choose cashier or principal.');
    }
    const email =
      role === 'CASHIER' ? process.env.SEED_CASHIER_EMAIL : process.env.SEED_PRINCIPAL_EMAIL;
    if (!email) throw new AppError(404, 'NOT_FOUND', 'Demo account is not configured.');
    const result = await query<{ id: string; email: string; full_name: string; role: UserRole }>(
      `SELECT id, email, full_name, role FROM users
        WHERE lower(email) = lower($1) AND active = true AND role = $2`,
      [email, role],
    );
    const user = result.rows[0];
    if (!user) throw new AppError(404, 'NOT_FOUND', 'Demo account has not been seeded.');
    const response = NextResponse.json({
      user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role },
      redirectTo: homePathFor(user.role),
    });
    response.cookies.set(SESSION_COOKIE, createSessionToken(user.id), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
