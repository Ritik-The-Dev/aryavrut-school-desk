import Link from 'next/link';
import { requirePageUser } from '@/lib/auth/server';
import { addDays, formatDate, formatDateLong, isIsoDate, todayInSchoolTz } from '@/lib/dates';
import { CLASS_LEVELS, classLabel, classShortLabel } from '@/lib/fees/policy';
import { getDuesReport } from '@/lib/fees/service';
import { formatInr } from '@/lib/money';

export const metadata = { title: 'Dues by class' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function buildHref(params: {
  classLevel: number | null;
  asOf: string;
  onlyWithDues: boolean;
}): string {
  const q = new URLSearchParams();
  if (params.classLevel !== null) q.set('class', String(params.classLevel));
  if (params.onlyWithDues === false) q.set('onlyWithDues', 'false');
  q.set('asOf', params.asOf);
  return `/dues?${q.toString()}`;
}

export default async function DuesPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser(['PRINCIPAL']);
  const sp = await searchParams;
  const today = todayInSchoolTz();
  const rawAsOf = first(sp.asOf);
  const asOf = rawAsOf && isIsoDate(rawAsOf) && rawAsOf <= today ? rawAsOf : today;
  const rawClass = first(sp.class);
  const classLevel =
    rawClass !== undefined && /^\d+$/.test(rawClass) && Number(rawClass) >= 0 && Number(rawClass) <= 10
      ? Number(rawClass)
      : null;
  const onlyWithDues = first(sp.onlyWithDues) !== 'false';
  const report = await getDuesReport({ asOf, classLevel, onlyWithDues });
  const overall = report.overall;

  const exportParams = new URLSearchParams();
  exportParams.set('asOf', asOf);
  if (classLevel !== null) exportParams.set('class', String(classLevel));
  exportParams.set('onlyWithDues', String(onlyWithDues));
  const exportHref = `/api/dues/export?${exportParams.toString()}`;
  const quickDates = [
    { label: 'Today', date: today },
    { label: '7 days ago', date: addDays(today, -7) },
    { label: '30 days ago', date: addDays(today, -30) },
  ];

  return (
    <div className="page page--dues">
      <header className="page-head page-head--split">
        <div>
          <p className="eyebrow">Principal’s office · Academic year 2026–27</p>
          <h1>Dues by class</h1>
          <p className="page-sub">
            Every figure is rebuilt from charges and posted receipts as of{' '}
            <strong>{formatDateLong(asOf)}</strong>. Changed a past date? It recalculates.
          </p>
        </div>
        <div className="page-head-actions">
          <a href={exportHref} className="btn btn--primary" download>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />
            </svg>
            Export CSV
          </a>
        </div>
      </header>

      <section className="stat-grid stat-grid--four" aria-label="Dues summary">
        <div className="stat-card stat-card--green">
          <span className="stat-label">Total outstanding</span>
          <strong>{formatInr(overall.totalOutstandingPaise)}</strong>
          <small>
            {overall.studentsWithDues} of {overall.studentCount} students shown have dues
          </small>
        </div>
        <div className="stat-card">
          <span className="stat-label">Fees due</span>
          <strong>{formatInr(overall.baseOutstandingPaise)}</strong>
          <small>Tuition and transport</small>
        </div>
        <div className="stat-card stat-card--amber">
          <span className="stat-label">Late fee due</span>
          <strong>{formatInr(overall.lateOutstandingPaise)}</strong>
          <small>₹50/day, capped at ₹1,000 per quarter</small>
        </div>
        <div className="stat-card">
          <span className="stat-label">Bounce charges due</span>
          <strong>{formatInr(overall.bounceOutstandingPaise)}</strong>
          <small>₹500 per returned cheque</small>
        </div>
      </section>

      <section className="filter-panel" aria-label="Filter dues">
        <div className="class-pills" role="navigation" aria-label="Filter by class">
          <Link
            href={buildHref({ classLevel: null, asOf, onlyWithDues })}
            className={`class-pill${classLevel === null ? ' class-pill--active' : ''}`}
          >
            <span>All classes</span>
            <small>{formatInr(report.classSummaries.reduce((s, c) => s + c.totalOutstandingPaise, 0))}</small>
          </Link>
          {CLASS_LEVELS.map((level) => {
            const summary = report.classSummaries.find((s) => s.classLevel === level);
            return (
              <Link
                key={level}
                href={buildHref({ classLevel: level, asOf, onlyWithDues })}
                className={`class-pill${classLevel === level ? ' class-pill--active' : ''}`}
                title={classLabel(level)}
              >
                <span>{level === 0 ? 'Nursery' : `Class ${level}`}</span>
                <small>{formatInr(summary?.totalOutstandingPaise ?? 0)}</small>
              </Link>
            );
          })}
        </div>

        <form method="get" action="/dues" className="dues-filter-form">
          {classLevel !== null ? <input type="hidden" name="class" value={classLevel} /> : null}
          <label className="field field--inline">
            <span>As of date</span>
            <input type="date" name="asOf" defaultValue={asOf} max={today} />
          </label>
          <label className="field field--inline">
            <span>Show</span>
            <select name="onlyWithDues" defaultValue={String(onlyWithDues)}>
              <option value="true">Only students with dues</option>
              <option value="false">All students</option>
            </select>
          </label>
          <button type="submit" className="btn btn--dark">
            Apply
          </button>
          <div className="quick-dates">
            {quickDates.map((item) => (
              <Link
                key={item.label}
                href={buildHref({ classLevel, asOf: item.date, onlyWithDues })}
                className={`quick-date${asOf === item.date ? ' quick-date--active' : ''}`}
              >
                {item.label}
              </Link>
            ))}
          </div>
        </form>
      </section>

      <section aria-labelledby="class-summary-heading">
        <div className="section-head">
          <div>
            <p className="eyebrow">Class overview</p>
            <h2 id="class-summary-heading">Where the dues sit</h2>
          </div>
          <p className="section-note">Collection is posted receipts effective on or before {formatDate(asOf, { year: undefined })}</p>
        </div>
        <div className="table-wrap">
          <table className="data-table class-summary-table">
            <thead>
              <tr>
                <th>Class</th>
                <th className="num">Students</th>
                <th className="num">With dues</th>
                <th className="num">Collected</th>
                <th className="num">Fees due</th>
                <th className="num">Late fee</th>
                <th className="num">Bounce</th>
                <th className="num">Total due</th>
              </tr>
            </thead>
            <tbody>
              {report.classSummaries.map((row) => (
                <tr key={row.classLevel} className={classLevel === row.classLevel ? 'row-selected' : undefined}>
                  <td>
                    <Link href={buildHref({ classLevel: row.classLevel, asOf, onlyWithDues })} className="table-link">
                      {classLabel(row.classLevel)}
                    </Link>
                  </td>
                  <td className="num">{row.studentCount}</td>
                  <td className="num">{row.studentsWithDues}</td>
                  <td className="num">{formatInr(row.collectedPaise)}</td>
                  <td className="num">{formatInr(row.baseOutstandingPaise)}</td>
                  <td className="num">{formatInr(row.lateOutstandingPaise)}</td>
                  <td className="num">{formatInr(row.bounceOutstandingPaise)}</td>
                  <td className="num">
                    <strong>{formatInr(row.totalOutstandingPaise)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="student-dues-heading">
        <div className="section-head">
          <div>
            <p className="eyebrow">
              {classLevel === null ? 'All classes' : classLabel(classLevel)} · {report.rows.length} student
              {report.rows.length === 1 ? '' : 's'}
            </p>
            <h2 id="student-dues-heading">Student dues</h2>
          </div>
          <a href={exportHref} className="text-link" download>
            Export these rows as CSV →
          </a>
        </div>

        {report.rows.length === 0 ? (
          <div className="empty-panel">
            <strong>No students match this filter</strong>
            <p>
              Switch “Show” to all students, choose another class, or pick a different as-of date.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table student-dues-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Class</th>
                  <th>Parent</th>
                  <th className="num">Fees due</th>
                  <th className="num">Late fee</th>
                  <th className="num">Bounce</th>
                  <th className="num">Total due</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {report.rows.map((student) => (
                  <tr key={student.id}>
                    <td>
                      <Link href={`/students/${student.id}`} className="student-cell">
                        <strong>{student.fullName}</strong>
                        <small>{student.admissionNo}</small>
                      </Link>
                    </td>
                    <td>
                      <span className="class-chip">
                        {student.classLevel === 0 ? 'NUR' : classShortLabel(student.classLevel)}-{student.section}
                      </span>
                    </td>
                    <td>
                      <span className="parent-cell">
                        {student.parentName}
                        <small>{student.parentPhone}</small>
                      </span>
                    </td>
                    <td className="num">{formatInr(student.baseOutstandingPaise)}</td>
                    <td className="num">{formatInr(student.lateOutstandingPaise)}</td>
                    <td className="num">
                      {student.bounceOutstandingPaise > 0 ? (
                        <span className="text-danger">{formatInr(student.bounceOutstandingPaise)}</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="num">
                      <strong>{formatInr(student.totalOutstandingPaise)}</strong>
                    </td>
                    <td>
                      <Link href={`/students/${student.id}`} className="row-arrow" aria-label={`Open ${student.fullName}`}>
                        →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>
                    <strong>Showing {report.rows.length} students</strong>
                  </td>
                  <td className="num">
                    <strong>{formatInr(overall.baseOutstandingPaise)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatInr(overall.lateOutstandingPaise)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatInr(overall.bounceOutstandingPaise)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatInr(overall.totalOutstandingPaise)}</strong>
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
