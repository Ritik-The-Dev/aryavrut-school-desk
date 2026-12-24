import { requireApiUser } from '@/lib/auth/server';
import { AppError, errorResponse } from '@/lib/errors';
import { getTimetableWorkspace, saveTimetable } from '@/lib/cover/service';

export async function GET(request: Request) {
  try {
    await requireApiUser(['PRINCIPAL']);
    const url = new URL(request.url);
    const dayParam = url.searchParams.get('day');
    const day = dayParam && /^\d+$/.test(dayParam) ? Number(dayParam) : undefined;
    if (day !== undefined && (day < 1 || day > 5)) {
      throw new AppError(422, 'VALIDATION', 'Weekday must be Monday to Friday.');
    }
    const timetable = await getTimetableWorkspace(day);
    return Response.json({ timetable }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser(['PRINCIPAL']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new AppError(400, 'VALIDATION', 'Invalid JSON body.');
    const workspace = await saveTimetable(user, body as Parameters<typeof saveTimetable>[1]);
    return Response.json({ timetable: workspace });
  } catch (error) {
    return errorResponse(error);
  }
}
