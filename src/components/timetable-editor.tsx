'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { WEEKDAYS } from '@/lib/dates';

export interface TimetableWorkspaceData {
  dayOfWeek: number;
  teachers: { id: string; employeeCode: string; fullName: string; primarySubject: string }[];
  classes: { id: string; name: string; sortOrder: number }[];
  periods: { id: string; periodNo: number; label: string; startTime: string; endTime: string }[];
  cells: { periodId: string; classId: string; teacherId: string | null }[];
}

interface ApiError {
  error?: { message?: string };
}

function cellKey(periodId: string, classId: string): string {
  return `${periodId}:${classId}`;
}

function timeLabel(value: string): string {
  const [h, m] = value.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`;
}

export default function TimetableEditor({ initial }: { initial: TimetableWorkspaceData }) {
  const [workspace, setWorkspace] = useState(initial);
  const [assignments, setAssignments] = useState<Record<string, string | null>>(() => {
    const map: Record<string, string | null> = {};
    for (const cell of initial.cells) map[cellKey(cell.periodId, cell.classId)] = cell.teacherId;
    return map;
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingDay, setLoadingDay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const teacherById = useMemo(
    () => new Map(workspace.teachers.map((t) => [t.id, t])),
    [workspace.teachers],
  );

  // A teacher cannot take two classes in the same period.
  const conflicts = useMemo(() => {
    const keys = new Set<string>();
    for (const period of workspace.periods) {
      const seen = new Map<string, string[]>();
      for (const klass of workspace.classes) {
        const teacherId = assignments[cellKey(period.id, klass.id)];
        if (!teacherId) continue;
        const list = seen.get(teacherId) ?? [];
        list.push(cellKey(period.id, klass.id));
        seen.set(teacherId, list);
      }
      for (const list of seen.values()) {
        if (list.length > 1) for (const key of list) keys.add(key);
      }
    }
    return keys;
  }, [assignments, workspace.periods, workspace.classes]);

  function applyWorkspace(next: TimetableWorkspaceData) {
    setWorkspace(next);
    const map: Record<string, string | null> = {};
    for (const cell of next.cells) map[cellKey(cell.periodId, cell.classId)] = cell.teacherId;
    setAssignments(map);
    setDirty(false);
  }

  async function switchDay(dayOfWeek: number) {
    if (dayOfWeek === workspace.dayOfWeek || loadingDay) return;
    if (dirty && !window.confirm('You have unsaved timetable changes. Discard them and switch day?')) {
      return;
    }
    setLoadingDay(true);
    setError(null);
    setFlash(null);
    try {
      const params = new URLSearchParams({ day: String(dayOfWeek) });
      const res = await fetch(`/api/cover/timetable?${params.toString()}`, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { timetable?: TimetableWorkspaceData } & ApiError;
      if (!res.ok || !data.timetable) {
        setError(data.error?.message ?? 'Could not load that weekday.');
        return;
      }
      applyWorkspace(data.timetable);
    } catch {
      setError('Cannot reach the school desk right now. Try again.');
    } finally {
      setLoadingDay(false);
    }
  }

  function setCell(periodId: string, classId: string, teacherId: string | null) {
    setAssignments((current) => ({ ...current, [cellKey(periodId, classId)]: teacherId }));
    setDirty(true);
    setFlash(null);
    setError(null);
  }

  async function save() {
    if (saving) return;
    if (conflicts.size > 0) {
      setError('Resolve the highlighted double-bookings before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    setFlash(null);
    const cells = workspace.periods.flatMap((period) =>
      workspace.classes.map((klass) => ({
        periodId: period.id,
        classId: klass.id,
        teacherId: assignments[cellKey(period.id, klass.id)] ?? null,
      })),
    );
    try {
      const response = await fetch('/api/cover/timetable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dayOfWeek: workspace.dayOfWeek, cells }),
      });
      const data = (await response.json().catch(() => ({}))) as { timetable?: TimetableWorkspaceData } & ApiError;
      if (!response.ok || !data.timetable) {
        setError(data.error?.message ?? 'Could not save the timetable.');
        return;
      }
      applyWorkspace(data.timetable);
      const dayName = WEEKDAYS.find((d) => d.value === data.timetable!.dayOfWeek)?.label ?? 'Day';
      setFlash(`${dayName}’s timetable saved. Cover suggestions will use it straight away.`);
    } catch {
      setError('Cannot reach the school desk right now. The timetable was not saved.');
    } finally {
      setSaving(false);
    }
  }

  const filled = Object.values(assignments).filter(Boolean).length;
  const total = workspace.periods.length * workspace.classes.length;
  const free = total - filled;

  return (
    <div className="timetable-workspace">
      <div className="timetable-bar">
        <div className="weekday-tabs" role="tablist" aria-label="Weekday">
          {WEEKDAYS.map((day) => (
            <button
              key={day.value}
              type="button"
              role="tab"
              aria-selected={workspace.dayOfWeek === day.value}
              className={`weekday-tab${workspace.dayOfWeek === day.value ? ' weekday-tab--active' : ''}`}
              onClick={() => void switchDay(day.value)}
              disabled={loadingDay || saving}
            >
              {day.label}
            </button>
          ))}
        </div>
        <div className="timetable-actions">
          <span className="timetable-count">
            {filled} of {total} slots filled · {free} free
          </span>
          <Link href="/cover" className="btn btn--ghost">
            Cover planner
          </Link>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void save()}
            disabled={saving || loadingDay || !dirty || conflicts.size > 0}
          >
            {saving ? 'Saving…' : dirty ? 'Save weekday timetable' : 'Saved'}
          </button>
        </div>
      </div>

      {error ? (
        <div className="banner banner--danger" role="alert">
          <span className="banner-icon">!</span>
          <div>
            <strong>Timetable not saved</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="text-btn text-btn--dark" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      {flash ? (
        <div className="banner banner--success" role="status">
          <span className="banner-icon">✓</span>
          <div>
            <strong>{flash}</strong>
          </div>
          <button type="button" className="text-btn text-btn--dark" onClick={() => setFlash(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      {conflicts.size > 0 ? (
        <div className="banner banner--warning" role="alert">
          <span className="banner-icon">!</span>
          <div>
            <strong>
              {conflicts.size} double-booked slot{conflicts.size === 1 ? '' : 's'}
            </strong>
            <p>
              A teacher cannot take two classes in the same period. The highlighted cells below need a
              different teacher (or leave one free) before you can save.
            </p>
          </div>
        </div>
      ) : null}

      <div className="timetable-legend">
        <span>
          <i className="legend-dot legend-dot--green" /> Set every class every period. Leave a cell
          “Free” when no teacher is assigned.
        </span>
        <span>
          <i className="legend-dot legend-dot--red" /> Red border = same teacher twice in one period.
        </span>
      </div>

      <div className="table-wrap timetable-wrap">
        <table className="timetable-table">
          <thead>
            <tr>
              <th className="timetable-corner">Period</th>
              {workspace.classes.map((klass) => (
                <th key={klass.id}>{klass.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {workspace.periods.map((period) => (
              <tr key={period.id}>
                <th scope="row" className="timetable-period">
                  <strong>{period.label}</strong>
                  <small>
                    {timeLabel(period.startTime)} – {timeLabel(period.endTime)}
                  </small>
                </th>
                {workspace.classes.map((klass) => {
                  const key = cellKey(period.id, klass.id);
                  const teacherId = assignments[key] ?? null;
                  const teacher = teacherId ? teacherById.get(teacherId) : null;
                  const conflict = conflicts.has(key);
                  return (
                    <td key={klass.id} className={conflict ? 'timetable-cell--conflict' : undefined}>
                      <label className="sr-only" htmlFor={`cell-${key}`}>
                        {klass.name}, {period.label}
                      </label>
                      <select
                        id={`cell-${key}`}
                        className={`cell-select${teacher ? ' cell-select--filled' : ''}`}
                        value={teacherId ?? ''}
                        onChange={(event) => setCell(period.id, klass.id, event.target.value || null)}
                        disabled={saving || loadingDay}
                      >
                        <option value="">Free</option>
                        {workspace.teachers.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.fullName} · {t.primarySubject}
                          </option>
                        ))}
                      </select>
                      {conflict && teacher ? (
                        <span className="cell-warning">{teacher.fullName} is in two places</span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="timetable-foot">
        Saving replaces the whole weekday in one step, so the planner never sees half a timetable. Each
        cell’s subject comes from the teacher’s primary subject.
      </p>
    </div>
  );
}
