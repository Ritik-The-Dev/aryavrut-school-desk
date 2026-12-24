import { requireApiUser } from '@/lib/auth/server';
import { isIsoDate, todayInSchoolTz } from '@/lib/dates';
import { AppError, errorResponse } from '@/lib/errors';
import { classLabel } from '@/lib/fees/policy';
import { getDuesReport } from '@/lib/fees/service';

function csvCell(value: string | number): string {
  let text = String(value);
  // Stop spreadsheet formula injection for text fields.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function amount(paise: number): string {
  return (paise / 100).toFixed(2);
}

export async function GET(request: Request) {
  try {
    await requireApiUser(['PRINCIPAL']);
    const url = new URL(request.url);
    const asOfParam = url.searchParams.get('asOf');
    const asOf = asOfParam ?? todayInSchoolTz();
    if (!isIsoDate(asOf)) throw new AppError(422, 'VALIDATION', 'Invalid as-of date.');
    const classParam = url.searchParams.get('class');
    let classLevel: number | null = null;
    if (classParam !== null && classParam !== '' && classParam !== 'all') {
      if (!/^\d+$/.test(classParam) || Number(classParam) > 10) {
        throw new AppError(422, 'VALIDATION', 'Invalid class filter.');
      }
      classLevel = Number(classParam);
    }
    const onlyWithDues = url.searchParams.get('onlyWithDues') !== 'false';
    const report = await getDuesReport({ asOf, classLevel, onlyWithDues });

    const lines: string[] = [];
    lines.push(
      [
        'Admission No',
        'Student',
        'Class',
        'Section',
        'Parent',
        'Phone',
        'Base dues (INR)',
        'Late fee dues (INR)',
        'Bounce charge dues (INR)',
        'Total dues (INR)',
        'As of',
      ]
        .map(csvCell)
        .join(','),
    );
    for (const row of report.rows) {
      lines.push(
        [
          row.admissionNo,
          row.fullName,
          classLabel(row.classLevel),
          row.section,
          row.parentName,
          row.parentPhone,
          amount(row.baseOutstandingPaise),
          amount(row.lateOutstandingPaise),
          amount(row.bounceOutstandingPaise),
          amount(row.totalOutstandingPaise),
          report.asOf,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    lines.push('');
    lines.push(
      [
        'Summary',
        'Class',
        'Students',
        'Students with dues',
        'Base dues (INR)',
        'Late fee dues (INR)',
        'Bounce charge dues (INR)',
        'Total dues (INR)',
      ]
        .map(csvCell)
        .join(','),
    );
    const summaries =
      classLevel === null
        ? report.classSummaries.filter((s) => s.studentCount > 0)
        : report.classSummaries.filter((s) => s.classLevel === classLevel);
    for (const s of summaries) {
      lines.push(
        [
          'Class summary',
          classLabel(s.classLevel),
          s.studentCount,
          s.studentsWithDues,
          amount(s.baseOutstandingPaise),
          amount(s.lateOutstandingPaise),
          amount(s.bounceOutstandingPaise),
          amount(s.totalOutstandingPaise),
        ]
          .map(csvCell)
          .join(','),
      );
    }

    const csv = `\uFEFF${lines.join('\r\n')}\r\n`;
    const filename = `dues-${classLevel === null ? 'all-classes' : `class-${classLevel}`}-${report.asOf}.csv`;
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
