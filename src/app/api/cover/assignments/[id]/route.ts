import { requireApiUser } from '@/lib/auth/server';
import { AppError, errorResponse } from '@/lib/errors';
import { overrideCoverAssignment } from '@/lib/cover/service';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser(['PRINCIPAL']);
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new AppError(400, 'VALIDATION', 'Invalid JSON body.');
    const plan = await overrideCoverAssignment(
      user,
      id,
      body as Parameters<typeof overrideCoverAssignment>[2],
    );
    return Response.json({ plan });
  } catch (error) {
    return errorResponse(error);
  }
}
