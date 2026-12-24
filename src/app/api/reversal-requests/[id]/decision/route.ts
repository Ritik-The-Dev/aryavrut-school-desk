import { requireApiUser } from '@/lib/auth/server';
import { AppError, errorResponse } from '@/lib/errors';
import { decideReversalRequest } from '@/lib/fees/service';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser(['PRINCIPAL']);
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      throw new AppError(400, 'VALIDATION', 'Invalid JSON body.');
    }
    const result = await decideReversalRequest(
      user,
      id,
      body as Parameters<typeof decideReversalRequest>[2],
    );
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
