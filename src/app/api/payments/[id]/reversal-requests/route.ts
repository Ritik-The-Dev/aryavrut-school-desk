import { requireApiUser } from '@/lib/auth/server';
import { AppError, errorResponse } from '@/lib/errors';
import { createReversalRequest } from '@/lib/fees/service';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser(['CASHIER']);
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      throw new AppError(400, 'VALIDATION', 'Invalid JSON body.');
    }
    const created = await createReversalRequest(
      user,
      id,
      body as Parameters<typeof createReversalRequest>[2],
    );
    return Response.json({ request: created }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
