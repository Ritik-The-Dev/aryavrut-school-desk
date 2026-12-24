import { requireApiUser } from '@/lib/auth/server';
import { isIsoDate, todayInSchoolTz } from '@/lib/dates';
import { AppError, errorResponse } from '@/lib/errors';
import { getCoverWorkspace } from '@/lib/cover/service';

export async function GET(request: Request) {
  try {
    await requireApiUser(['PRINCIPAL']);
    const url = new URL(request.url);
    const date = url.searchParams.get('date') ?? todayInSchoolTz();
    if (!isIsoDate(date)) throw new AppError(422, 'VALIDATION', 'Invalid date.');
    const workspace = await getCoverWorkspace(date);
    return Response.json(workspace, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
