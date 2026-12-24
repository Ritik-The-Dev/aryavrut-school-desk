import { requireApiUser } from '@/lib/auth/server';
import { AppError, errorResponse } from '@/lib/errors';
import { generateCoverPlanForDate } from '@/lib/cover/service';

export async function POST(request: Request) {
  try {
    const user = await requireApiUser(['PRINCIPAL']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new AppError(400, 'VALIDATION', 'Invalid JSON body.');
    const plan = await generateCoverPlanForDate(user, body as Parameters<typeof generateCoverPlanForDate>[1]);
    return Response.json({ plan });
  } catch (error) {
    return errorResponse(error);
  }
}
