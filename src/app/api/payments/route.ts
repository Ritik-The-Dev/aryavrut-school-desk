import { requireApiUser } from '@/lib/auth/server';
import { AppError, errorResponse } from '@/lib/errors';
import { createPayment } from '@/lib/fees/service';

export async function POST(request: Request) {
  try {
    const user = await requireApiUser(['CASHIER']);
    const idempotencyKey = request.headers.get('idempotency-key')?.trim();
    if (!idempotencyKey) {
      throw new AppError(422, 'VALIDATION', 'Missing Idempotency-Key header.');
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      throw new AppError(400, 'VALIDATION', 'Invalid JSON body.');
    }
    const result = await createPayment(user, {
      ...(body as Record<string, unknown>),
      idempotencyKey,
    } as Parameters<typeof createPayment>[1]);
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
