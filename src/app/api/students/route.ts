import { requireApiUser } from '@/lib/auth/server';
import { errorResponse } from '@/lib/errors';
import { listStudentsWithDues } from '@/lib/fees/service';
import { todayInSchoolTz } from '@/lib/dates';

export async function GET(request: Request) {
  try {
    await requireApiUser(['CASHIER', 'PRINCIPAL']);
    const url = new URL(request.url);
    const search = url.searchParams.get('q') ?? undefined;
    const classParam = url.searchParams.get('class');
    const classLevel =
      classParam !== null && classParam !== '' && /^\d+$/.test(classParam) ? Number(classParam) : null;
    const rows = await listStudentsWithDues({ search, classLevel, asOf: todayInSchoolTz() });
    return Response.json(
      {
        students: rows.map((s) => ({
          id: s.id,
          admissionNo: s.admissionNo,
          fullName: s.fullName,
          classLevel: s.classLevel,
          section: s.section,
          parentName: s.parentName,
          totalOutstandingPaise: s.totalOutstandingPaise,
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
