'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { classLabel, CLASS_LEVELS } from '@/lib/fees/policy';
import { formatInr } from '@/lib/money';

interface StudentListItem {
  id: string;
  admissionNo: string;
  fullName: string;
  classLevel: number;
  section: string;
  parentName: string;
  totalOutstandingPaise: number;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export default function StudentBrowser() {
  const pathname = usePathname();
  const [query, setQuery] = useState('');
  const [classLevel, setClassLevel] = useState('');
  const [students, setStudents] = useState<StudentListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (classLevel !== '') params.set('class', classLevel);
        const response = await fetch(`/api/students?${params.toString()}`, {
          signal: controller.signal,
          cache: 'no-store',
        });
        const data = (await response.json()) as { students?: StudentListItem[]; error?: { message?: string } };
        if (!response.ok) throw new Error(data.error?.message ?? 'Could not load students.');
        setStudents(data.students ?? []);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load students.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, query ? 180 : 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, classLevel]);

  return (
    <aside className="student-browser" aria-label="Find a student">
      <div className="browser-head">
        <div>
          <p className="eyebrow">Student directory</p>
          <h2>Find a student</h2>
        </div>
        <span className="count-pill">{loading ? '…' : students.length}</span>
      </div>

      <div className="browser-filters">
        <label className="search-box">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span className="sr-only">Search by name, admission number or phone</span>
          <input
            type="search"
            placeholder="Name, admission no. or phone"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoComplete="off"
          />
        </label>
        <label className="select-box">
          <span className="sr-only">Filter by class</span>
          <select value={classLevel} onChange={(event) => setClassLevel(event.target.value)}>
            <option value="">All classes</option>
            {CLASS_LEVELS.map((level) => (
              <option key={level} value={level}>
                {classLabel(level)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="browser-list" aria-live="polite">
        {error ? <p className="inline-error">{error}</p> : null}
        {!error && loading && students.length === 0 ? (
          <>
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </>
        ) : null}
        {!error && !loading && students.length === 0 ? (
          <div className="browser-empty">
            <strong>No student found</strong>
            <p>Try part of a name, an admission number like “0007”, or a parent’s phone number.</p>
          </div>
        ) : null}
        {students.map((student) => {
          const href = `/desk/${student.id}`;
          const active = pathname === href;
          const due = student.totalOutstandingPaise;
          return (
            <Link key={student.id} href={href} className={`student-row${active ? ' student-row--active' : ''}`}>
              <span className="avatar avatar--paper">{initials(student.fullName)}</span>
              <span className="student-row-copy">
                <strong>{student.fullName}</strong>
                <small>
                  {classLabel(student.classLevel)}-{student.section} · {student.admissionNo}
                </small>
              </span>
              <span className={`due-pill${due === 0 ? ' due-pill--clear' : ''}`}>
                {due === 0 ? 'Clear' : formatInr(due)}
              </span>
            </Link>
          );
        })}
      </div>
    </aside>
  );
}
