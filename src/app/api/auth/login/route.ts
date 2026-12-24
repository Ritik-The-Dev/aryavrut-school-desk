import { NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/db';
import { verifyPassword } from '@/lib/auth/password';
import { homePathFor, type UserRole } from '@/lib/auth/server';
import { createSessionToken, SESSION_COOKIE, SESSION_TTL_SECONDS } from '@/lib/auth/session';
import { AppError, errorResponse } from '@/lib/errors';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(422, 'VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid login.');
    }
    const result = await query<{
      id: string;
      email: string;
      full_name: string;
      role: UserRole;
      password_hash: string;
      active: boolean;
    }>(
      `SELECT id, email, full_name, role, password_hash, active
         FROM users WHERE lower(email) = lower($1)`,
      [parsed.data.email],
    );
    const user = result.rows[0];
    if (!user || !user.active || !verifyPassword(parsed.data.password, user.password_hash)) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Email or password is incorrect.');
    }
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
