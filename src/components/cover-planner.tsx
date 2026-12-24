'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { addDays, formatDateLong, isoWeekday } from '@/lib/dates';

export interface OverrideOption {
  teacherId: string;
  fullName: string;
  primarySubject: string;
  priorCovers: number;
  currentDailyCovers: number;
  dailyCoversAfter: number;
  sameSubject: boolean;
  teachesClass: boolean;
  isCurrent: boolean;
}

export interface AssignmentView {
  id: string;
  periodId: string;
  periodNo: number;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  classId: string;
  className: string;
  subject: string;
  absentTeacherId: string;
  absentTeacherName: string;
  assignedTeacherId: string | null;
  assignedTeacherName: string | null;
  reason: string;
  sameSubject: boolean;
  teachesClass: boolean;
  priorCovers: number;
  dailyCoversAfter: number;
  unfilled: boolean;
  isOverride: boolean;
  overriddenByName: string | null;
  overriddenAt: string | null;
  overrideOptions: OverrideOption[];
}

export interface CoverPlan {
  id: string;
  date: string;
  dayOfWeek: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  absentTeacherIds: string[];
  absentTeachers: { id: string; fullName: string; primarySubject: string }[];
  assignments: AssignmentView[];
  summary: {
    absentCount: number;
    vacancies: number;
    covered: number;
    unfilled: number;
    sameSubject: number;
    overrideCount: number;
    byFairness: number;
  };
}

export interface CoverTeacher {
  id: string;
  employeeCode: string;
  fullName: string;
  primarySubject: string;
  subjects: string[];
  recentCovers: number;
}

export interface CoverWorkspaceData {
  date: string;
  dayOfWeek: number;
  weekdayName: string;
  plan: CoverPlan | null;
  teachers: CoverTeacher[];
}

interface ApiError {
  error?: { message?: string };
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function timeLabel(value: string): string {
  const [h, m] = value.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`;
}

function nearestWeekday(date: string): string {
  let next = date;
  const weekday = isoWeekday(next);
  if (weekday === 6) next = addDays(next, 2);
  if (weekday === 7) next = addDays(next, 1);
  return next;
}

function shiftSchoolDay(date: string, direction: 1 | -1): string {
  let next = addDays(date, direction);
  while (isoWeekday(next) > 5) next = addDays(next, direction);
  return next;
}

function optionLabel(option: OverrideOption, subject: string, className: string): string {
  const tags: string[] = [`${option.primarySubject}`];
  if (option.sameSubject) tags.push('same subject');
  if (option.teachesClass) tags.push(`teaches ${className}`);
  tags.push(`${option.priorCovers} in 30 days`);
  tags.push(`cover ${option.dailyCoversAfter} of 2 today`);
  return `${option.fullName} — ${tags.join(' · ')}`;
}

export default function CoverPlanner({
  initial,
  today,
}: {
  initial: CoverWorkspaceData;
  today: string;
}) {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<CoverWorkspaceData>(initial);
  const [dateInput, setDateInput] = useState(initial.date);
  const [selectedAbsent, setSelectedAbsent] = useState<string[]>(
    initial.plan ? initial.plan.absentTeacherIds : [],
  );
  const [teacherQuery, setTeacherQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [generating, setGenerating] = useState(false);
  const [busyAssignmentId, setBusyAssignmentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(!initial.plan);

  const plan = workspace.plan;
  const subjects = useMemo(
    () => [...new Set(workspace.teachers.map((t) => t.primarySubject))].sort(),
    [workspace.teachers],
  );
  const filteredTeachers = useMemo(() => {
    const q = teacherQuery.trim().toLowerCase();
    return workspace.teachers.filter((teacher) => {
      if (subjectFilter !== 'all' && teacher.primarySubject !== subjectFilter) return false;
      if (!q) return true;
      return (
        teacher.fullName.toLowerCase().includes(q) ||
        teacher.employeeCode.toLowerCase().includes(q) ||
        teacher.primarySubject.toLowerCase().includes(q)
      );
    });
  }, [workspace.teachers, teacherQuery, subjectFilter]);

  async function loadDate(rawDate: string, options: { openPicker?: boolean; message?: string } = {}) {
    setError(null);
    setFlash(null);
    setGenerating(true);
    try {
      const response = await fetch(`/api/cover/plan?date=${encodeURIComponent(rawDate)}`, {
        cache: 'no-store',
      });
      const data = (await response.json().catch(() => ({}))) as CoverWorkspaceData & ApiError;
      if (!response.ok) {
        setError(data.error?.message ?? 'Could not load that date.');
        return;
      }
      setWorkspace(data);
      setDateInput(data.date);
      setSelectedAbsent(data.plan ? data.plan.absentTeacherIds : []);
      setPickerOpen(Boolean(options.openPicker) || !data.plan);
      if (options.message) setFlash(options.message);
    } catch {
      setError('Cannot reach the school desk right now. Check the connection and try again.');
    } finally {
      setGenerating(false);
    }
  }

  function goToDate(rawDate: string) {
    setDateInput(rawDate);
    void loadDate(rawDate);
  }

  function submitDate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
      setError('Choose a valid date.');
      return;
    }
    if (isoWeekday(dateInput) > 5) {
      setError('Cover plans run Monday to Friday. Choose a weekday.');
      return;
    }
    goToDate(dateInput);
  }

  function toggleAbsent(teacherId: string) {
    setError(null);
    setFlash(null);
    setSelectedAbsent((current) =>
      current.includes(teacherId) ? current.filter((id) => id !== teacherId) : [...current, teacherId],
    );
  }

  async function generate(absentTeacherIds: string[]) {
    if (generating) return;
    setError(null);
    setFlash(null);
    setGenerating(true);
    try {
      const response = await fetch('/api/cover/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: workspace.date, absentTeacherIds }),
      });
      const data = (await response.json().catch(() => ({}))) as { plan?: CoverPlan } & ApiError;
      if (!response.ok || !data.plan) {
        setError(data.error?.message ?? 'Could not build the cover plan.');
        return;
      }
      const nextPlan = data.plan;
      setWorkspace((current) => ({ ...current, plan: nextPlan }));
      setSelectedAbsent(nextPlan.absentTeacherIds);
      setPickerOpen(false);
      setFlash(
        nextPlan.summary.vacancies === 0
          ? 'No absent teacher has periods on this day, so there is nothing to cover.'
          : `Cover plan built · ${nextPlan.summary.covered} of ${nextPlan.summary.vacancies} periods covered${
              nextPlan.summary.unfilled > 0 ? `, ${nextPlan.summary.unfilled} left unfilled` : ''
            }.`,
      );
      router.refresh();
    } catch {
      setError('Cannot reach the school desk right now. The cover plan was not saved.');
    } finally {
      setGenerating(false);
    }
  }

  async function overrideAssignment(assignment: AssignmentView, teacherId: string | null) {
    if (busyAssignmentId) return;
    setError(null);
    setFlash(null);
    setBusyAssignmentId(assignment.id);
    try {
      const response = await fetch(`/api/cover/assignments/${assignment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedTeacherId: teacherId }),
      });
      const data = (await response.json().catch(() => ({}))) as { plan?: CoverPlan } & ApiError;
      if (!response.ok || !data.plan) {
        setError(data.error?.message ?? 'Could not update that assignment.');
        return;
      }
      const nextPlan = data.plan;
      setWorkspace((current) => ({ ...current, plan: nextPlan }));
      const updated = nextPlan.assignments.find((a) => a.id === assignment.id);
      setFlash(
        teacherId === null
          ? `${assignment.periodLabel} ${assignment.className} left unfilled by your override.`
          : `${assignment.periodLabel} ${assignment.className} reassigned to ${updated?.assignedTeacherName ?? 'the selected teacher'} by your override.`,
      );
      router.refresh();
    } catch {
      setError('Cannot reach the school desk right now. The override was not saved.');
    } finally {
      setBusyAssignmentId(null);
    }
  }

  const minDate = addDays(today, -60);
  const maxDate = addDays(today, 60);

  return (
    <div className="cover-workspace">
      <section className="cover-toolbar" aria-label="Choose the school day">
        <div className="cover-date-block">
          <span className="eyebrow">School day</span>
          <div className="cover-date-row">
            <button
              type="button"
              className="icon-btn icon-btn--paper"
              onClick={() => goToDate(shiftSchoolDay(workspace.date, -1))}
              aria-label="Previous school day"
              disabled={generating}
            >
              ←
            </button>
            <form onSubmit={submitDate} className="cover-date-form">
              <label className="sr-only" htmlFor="cover-date">
                School day
              </label>
              <input
                id="cover-date"
                type="date"
                value={dateInput}
                min={minDate}
                max={maxDate}
                onChange={(event) => setDateInput(event.target.value)}
                disabled={generating}
              />
              <button type="submit" className="btn btn--dark btn--small" disabled={generating}>
                Open
              </button>
            </form>
            <button
              type="button"
              className="icon-btn icon-btn--paper"
              onClick={() => goToDate(shiftSchoolDay(workspace.date, 1))}
              aria-label="Next school day"
              disabled={generating}
            >
              →
            </button>
          </div>
          <p className="cover-date-caption">
            {formatDateLong(workspace.date)}
            {workspace.date === today ? ' · Today' : ''}
          </p>
        </div>

        <div className="cover-toolbar-actions">
          <button
            type="button"
            className="btn btn--outline"
            onClick={() => {
              setPickerOpen((open) => !open);
              setError(null);
            }}
          >
            {pickerOpen ? 'Hide absence list' : 'Mark absent teachers'}
          </button>
          {plan && !pickerOpen ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void generate(plan.absentTeacherIds)}
              disabled={generating}
            >
              {generating ? 'Rebuilding…' : 'Rebuild suggestions'}
            </button>
          ) : null}
        </div>
      </section>

      {error ? (
        <div className="banner banner--danger" role="alert">
          <span className="banner-icon">!</span>
          <div>
            <strong>That action did not go through</strong>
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

      {pickerOpen ? (
        <section className="absence-panel" aria-labelledby="absence-heading">
          <div className="absence-head">
            <div>
              <p className="eyebrow">Step 1 · Mark absences</p>
              <h2 id="absence-heading">
                Who is absent on {formatDateLong(workspace.date).split(',').slice(0, 2).join(',')}?
              </h2>
              <p className="section-lede">
                Select every teacher who is away. The planner looks up their periods for that weekday
                and finds a free teacher for each one.
              </p>
            </div>
            <div className="absence-count">
              <strong>{selectedAbsent.length}</strong>
              <span>selected</span>
            </div>
          </div>

          <div className="absence-filters">
            <label className="search-box search-box--light">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span className="sr-only">Search teachers</span>
              <input
                type="search"
                placeholder="Search teacher, code or subject"
                value={teacherQuery}
                onChange={(event) => setTeacherQuery(event.target.value)}
              />
            </label>
            <label className="select-box select-box--light">
              <span className="sr-only">Filter by subject</span>
              <select value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)}>
                <option value="all">All subjects</option>
                {subjects.map((subject) => (
                  <option key={subject} value={subject}>
                    {subject}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="teacher-pick-grid">
            {filteredTeachers.map((teacher) => {
              const selected = selectedAbsent.includes(teacher.id);
              return (
                <button
                  key={teacher.id}
                  type="button"
                  className={`teacher-pick${selected ? ' teacher-pick--selected' : ''}`}
                  onClick={() => toggleAbsent(teacher.id)}
                  aria-pressed={selected}
                >
                  <span className={`pick-check${selected ? ' pick-check--on' : ''}`} aria-hidden="true">
                    {selected ? '✓' : ''}
                  </span>
                  <span className="teacher-pick-copy">
                    <strong>{teacher.fullName}</strong>
                    <small>
                      {teacher.employeeCode} · {teacher.primarySubject}
                    </small>
                  </span>
                  <span className="cover-count" title="Cover periods in the last 30 days">
                    {teacher.recentCovers} <small>in 30d</small>
                  </span>
                </button>
              );
            })}
            {filteredTeachers.length === 0 ? (
              <p className="inline-note">No teacher matches that search.</p>
            ) : null}
          </div>

          <div className="absence-foot">
            <div>
              {selectedAbsent.length > 0 ? (
                <div className="absent-chips">
                  {selectedAbsent.map((id) => {
                    const teacher = workspace.teachers.find((t) => t.id === id);
                    if (!teacher) return null;
                    return (
                      <button
                        key={id}
                        type="button"
                        className="absent-chip"
                        onClick={() => toggleAbsent(id)}
                        title="Remove from absent list"
                      >
                        {teacher.fullName} <span aria-hidden="true">×</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="field-hint">No one selected yet. Pick at least one absent teacher.</p>
              )}
            </div>
            <div className="absence-foot-actions">
              {selectedAbsent.length > 0 ? (
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => setSelectedAbsent([])}
                  disabled={generating}
                >
                  Clear all
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn--primary btn--large"
                onClick={() => void generate(selectedAbsent)}
                disabled={generating || selectedAbsent.length === 0}
              >
                {generating
                  ? 'Finding cover…'
                  : plan
                    ? 'Rebuild cover plan'
                    : 'Suggest cover for every period'}
              </button>
            </div>
          </div>
          {plan ? (
            <p className="absence-warning">
              Rebuilding replaces the current plan for this date, including any manual overrides.
            </p>
          ) : null}
        </section>
      ) : null}

      {!plan && !pickerOpen ? (
        <section className="empty-panel empty-panel--cover">
          <strong>No cover plan for {formatDateLong(workspace.date)} yet</strong>
          <p>Open the absence list, mark who is away and the planner will suggest cover for every affected period.</p>
          <button type="button" className="btn btn--primary" onClick={() => setPickerOpen(true)}>
            Mark absent teachers
          </button>
        </section>
      ) : null}

      {plan ? (
        <>
          <section className="cover-summary" aria-label="Plan summary">
            <div className="stat-card stat-card--green">
              <span className="stat-label">Periods covered</span>
              <strong>
                {plan.summary.covered}
                <span className="stat-of"> / {plan.summary.vacancies}</span>
              </strong>
              <small>
                {plan.summary.vacancies - plan.summary.unfilled === plan.summary.covered
                  ? plan.summary.unfilled > 0
                    ? `${plan.summary.unfilled} period${plan.summary.unfilled === 1 ? '' : 's'} need a manual look`
                    : 'Every affected period has cover'
                  : ''}
              </small>
            </div>
            <div className="stat-card">
              <span className="stat-label">Same-subject picks</span>
              <strong>{plan.summary.sameSubject}</strong>
              <small>First preference for every vacancy</small>
            </div>
            <div className="stat-card stat-card--amber">
              <span className="stat-label">Overrides</span>
              <strong>{plan.summary.overrideCount}</strong>
              <small>Manual changes by the principal</small>
            </div>
            <div className="stat-card">
              <span className="stat-label">Absent teachers</span>
              <strong>{plan.summary.absentCount}</strong>
              <small>Plan saved by {plan.createdByName}</small>
            </div>
          </section>

          <section className="plan-absent-strip" aria-label="Absent teachers on this plan">
            <span className="eyebrow">Absent today</span>
            <div className="absent-chips">
              {plan.absentTeachers.map((teacher) => (
                <span key={teacher.id} className="absent-chip absent-chip--static">
                  <span className="avatar avatar--tiny">{initials(teacher.fullName)}</span>
                  {teacher.fullName}
                  <small>{teacher.primarySubject}</small>
                </span>
              ))}
            </div>
          </section>

          <section aria-labelledby="suggestions-heading">
            <div className="section-head">
              <div>
                <p className="eyebrow">Step 2 · Review &amp; adjust</p>
                <h2 id="suggestions-heading">Cover suggestions</h2>
              </div>
              <p className="section-note">
                Hard rules: present, free in that period, and at most 2 covers a day. Every suggestion
                says why it was chosen.
              </p>
            </div>

            {plan.assignments.length === 0 ? (
              <div className="empty-panel empty-panel--calm">
                <span className="empty-check" aria-hidden="true">✓</span>
                <div>
                  <strong>No periods to cover</strong>
                  <p>The absent teacher{plan.absentTeachers.length === 1 ? ' has' : 's have'} no classes on this weekday.</p>
                </div>
              </div>
            ) : (
              <div className="cover-list">
                {plan.assignments.map((assignment) => {
                  const busy = busyAssignmentId === assignment.id;
                  const currentOption = assignment.overrideOptions.find((o) => o.isCurrent);
                  return (
                    <article
                      key={assignment.id}
                      className={`cover-card${assignment.unfilled ? ' cover-card--unfilled' : ''}${
                        assignment.isOverride ? ' cover-card--override' : ''
                      }`}
                    >
                      <div className="cover-card-when">
                        <span className="period-badge">{assignment.periodLabel.replace('Period ', 'P')}</span>
                        <strong>{timeLabel(assignment.periodStart)}</strong>
                        <small>{timeLabel(assignment.periodEnd)}</small>
                      </div>

                      <div className="cover-card-vacancy">
                        <span className="eyebrow">Class needing cover</span>
                        <strong>
                          {assignment.className} · {assignment.subject}
                        </strong>
                        <small>
                          <span className="avatar avatar--tiny">{initials(assignment.absentTeacherName)}</span>
                          {assignment.absentTeacherName} is absent
                        </small>
                      </div>

                      <div className="cover-card-pick">
                        {assignment.unfilled ? (
                          <>
                            <span className="status-chip status-chip--void">Unfilled</span>
                            <p className="cover-reason">{assignment.reason}</p>
                          </>
                        ) : (
                          <>
                            <div className="pick-head">
                              <span className="avatar avatar--soft">{initials(assignment.assignedTeacherName ?? '')}</span>
                              <div>
                                <strong>{assignment.assignedTeacherName}</strong>
                                <div className="pick-tags">
                                  {assignment.isOverride ? (
                                    <span className="tag tag--override">Override</span>
                                  ) : null}
                                  {assignment.sameSubject ? (
                                    <span className="tag tag--green">Same subject</span>
                                  ) : null}
                                  {assignment.teachesClass ? (
                                    <span className="tag tag--blue">Teaches this class</span>
                                  ) : null}
                                  {!assignment.sameSubject && !assignment.teachesClass ? (
                                    <span className="tag tag--neutral">Fairness pick</span>
                                  ) : null}
                                  <span className="tag tag--neutral">
                                    Cover {assignment.dailyCoversAfter} of 2 today
                                  </span>
                                </div>
                              </div>
                            </div>
                            <p className="cover-reason">{assignment.reason}</p>
                          </>
                        )}
                      </div>

                      <div className="cover-card-override">
                        <label>
                          <span className="eyebrow">{assignment.isOverride ? 'Overridden' : 'Not right? Override'}</span>
                          <select
                            value={assignment.assignedTeacherId ?? '__unfilled__'}
                            onChange={(event) => {
                              const value = event.target.value;
                              void overrideAssignment(assignment, value === '__unfilled__' ? null : value);
                            }}
                            disabled={busy}
                            aria-label={`Cover teacher for ${assignment.periodLabel} ${assignment.className}`}
                          >
                            <option value="" disabled hidden>
                              {assignment.unfilled ? 'Unfilled — choose a teacher…' : 'Choose another teacher…'}
                            </option>
                            {assignment.overrideOptions
                              .filter((option) => option.isCurrent)
                              .map((option) => (
                                <option key={option.teacherId} value={option.teacherId}>
                                  {option.fullName} — current pick
                                </option>
                              ))}
                            {assignment.overrideOptions.some((option) => option.isCurrent) &&
                            assignment.overrideOptions.some((option) => !option.isCurrent) ? (
                              <option disabled>──────────</option>
                            ) : null}
                            {assignment.overrideOptions
                              .filter((option) => !option.isCurrent)
                              .map((option) => (
                                <option key={option.teacherId} value={option.teacherId}>
                                  {optionLabel(option, assignment.subject, assignment.className)}
                                </option>
                              ))}
                            {!assignment.unfilled ? (
                              <option value="__unfilled__">Leave unfilled (no free teacher)</option>
                            ) : null}
                          </select>
                        </label>
                        <p className="override-hint">
                          {busy
                            ? 'Saving override…'
                            : assignment.overrideOptions.length <= 1
                              ? 'No other teacher is free and under the daily limit for this period.'
                              : 'Only present, free teachers under the 2-cover limit are listed.'}
                        </p>
                        {assignment.isOverride && assignment.overriddenByName ? (
                          <p className="override-by">
                            Changed by {assignment.overriddenByName}
                            {assignment.overriddenAt
                              ? ` · ${new Date(assignment.overriddenAt).toLocaleTimeString('en-IN', {
                                  hour: 'numeric',
                                  minute: '2-digit',
                                  hour12: true,
                                  timeZone: 'Asia/Kolkata',
                                })}`
                              : ''}
                          </p>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="cover-legend" aria-label="How suggestions are ranked">
            <p className="eyebrow">How the pick is made</p>
            <ol>
              <li>
                <strong>Hard rules first.</strong> A cover teacher must be present, not teaching in that
                period, not already covering another class, and under 2 covers today.
              </li>
              <li>
                <strong>Same subject.</strong> A Science teacher is preferred for a Science period.
              </li>
              <li>
                <strong>Knows the class.</strong> Next preference is a teacher who already teaches that
                class this year.
              </li>
              <li>
                <strong>Share the load.</strong> Fewer cover periods in the last 30 days wins, with name
                as a stable tie-breaker.
              </li>
              <li>
                <strong>You decide.</strong> Override any pick with another eligible teacher, or leave
                the period unfilled for a free period or substitution.
              </li>
            </ol>
            <Link href="/cover/timetable" className="text-link">
              Open weekly timetable →
            </Link>
          </section>
        </>
      ) : null}
    </div>
  );
}
