import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { z } from 'zod';
import { getPool, withTransaction } from '@/db';
import { addDays, formatTime, isIsoDate, isoWeekday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import type { SessionUser } from '@/lib/auth/server';
import {
  explainChoice,
  generateCoverPlan as buildCoverPlan,
  getOverrideCandidates,
  type OverrideCandidate,
  type PlannerClass,
  type PlannerPeriod,
  type PlannerTeacher,
  type PlannerTimetableSlot,
  type PlanSuggestion,
} from './planner';

interface Db {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

export interface CoverTeacherOption {
  id: string;
  employeeCode: string;
  fullName: string;
  primarySubject: string;
  subjects: string[];
  recentCovers: number;
}

export interface CoverAssignmentView {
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
  overrideOptions: OverrideCandidate[];
}

export interface CoverPlanView {
  id: string;
  date: string;
  dayOfWeek: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  absentTeacherIds: string[];
  absentTeachers: { id: string; fullName: string; primarySubject: string }[];
  assignments: CoverAssignmentView[];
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

export interface CoverWorkspace {
  date: string;
  dayOfWeek: number;
  weekdayName: string;
  plan: CoverPlanView | null;
  teachers: CoverTeacherOption[];
}

interface BaseData {
  date: string;
  dayOfWeek: number;
  teachers: PlannerTeacher[];
  teacherCodes: Map<string, string>;
  classes: PlannerClass[];
  periods: PlannerPeriod[];
  timetable: PlannerTimetableSlot[];
  priorCovers: { teacherId: string; date: string }[];
  priorCount: Map<string, number>;
}

function assertPrincipal(actor: Pick<SessionUser, 'role'>): void {
  if (actor.role !== 'PRINCIPAL') {
    throw new AppError(403, 'FORBIDDEN', 'Only the principal can use the cover planner.');
  }
}

async function loadBaseData(db: Db, date: string): Promise<BaseData> {
  const dayOfWeek = isoWeekday(date);
  // Queries run sequentially so this helper is safe inside a single pg client transaction.
  const teachersRes = await db.query<{
    id: string;
    employee_code: string;
    full_name: string;
    primary_subject: string;
    subjects: string[];
  }>(
    `SELECT id, employee_code, full_name, primary_subject, subjects
       FROM teachers WHERE active = true ORDER BY full_name, id`,
  );
  const classesRes = await db.query<{ id: string; name: string; class_level: number; sort_order: number }>(
    `SELECT id, name, class_level, sort_order FROM school_classes ORDER BY sort_order, name`,
  );
  const periodsRes = await db.query<{
    id: string;
    period_no: number;
    label: string;
    start_time: string;
    end_time: string;
  }>(
    `SELECT id, period_no, label,
            to_char(start_time, 'HH24:MI') AS start_time,
            to_char(end_time, 'HH24:MI') AS end_time
       FROM periods ORDER BY period_no`,
  );
  const timetableRes = await db.query<{
    day_of_week: number;
    period_id: string;
    class_id: string;
    teacher_id: string;
    subject: string;
  }>(
    `SELECT day_of_week, period_id, class_id, teacher_id, subject
       FROM timetable_entries ORDER BY day_of_week, period_id, class_id`,
  );
  const priorRes = await db.query<{ teacher_id: string; plan_date: string }>(
    `SELECT ca.assigned_teacher_id AS teacher_id,
            to_char(cp.plan_date, 'YYYY-MM-DD') AS plan_date
       FROM cover_assignments ca
       JOIN cover_plans cp ON cp.id = ca.plan_id
      WHERE ca.assigned_teacher_id IS NOT NULL
        AND cp.plan_date >= $1::date
        AND cp.plan_date < $2::date
      ORDER BY cp.plan_date, ca.period_id`,
    [addDays(date, -30), date],
  );

  const teacherCodes = new Map<string, string>();
  const teachers: PlannerTeacher[] = teachersRes.rows.map((t) => {
    teacherCodes.set(t.id, t.employee_code);
    return {
      id: t.id,
      fullName: t.full_name,
      primarySubject: t.primary_subject,
      subjects: t.subjects ?? [],
    };
  });
  const classes: PlannerClass[] = classesRes.rows.map((c) => ({
    id: c.id,
    name: c.name,
    classLevel: Number(c.class_level),
    sortOrder: Number(c.sort_order),
  }));
  const periods: PlannerPeriod[] = periodsRes.rows.map((p) => ({
    id: p.id,
    periodNo: Number(p.period_no),
    label: p.label,
    startTime: p.start_time,
    endTime: p.end_time,
  }));
  const timetable: PlannerTimetableSlot[] = timetableRes.rows.map((s) => ({
    dayOfWeek: Number(s.day_of_week),
    periodId: s.period_id,
    classId: s.class_id,
    teacherId: s.teacher_id,
    subject: s.subject,
  }));
  const priorCovers = priorRes.rows.map((r) => ({ teacherId: r.teacher_id, date: r.plan_date }));
  const priorCount = new Map<string, number>();
  for (const cover of priorCovers) {
    priorCount.set(cover.teacherId, (priorCount.get(cover.teacherId) ?? 0) + 1);
  }
  return { date, dayOfWeek, teachers, teacherCodes, classes, periods, timetable, priorCovers, priorCount };
}

interface PlanRow {
  id: string;
  plan_date: string;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
}

interface AssignmentRow {
  id: string;
  period_id: string;
  period_no: number;
  period_label: string;
  period_start: string;
  period_end: string;
  class_id: string;
  class_name: string;
  subject: string;
  absent_teacher_id: string;
  absent_teacher_name: string;
  assigned_teacher_id: string | null;
  assigned_teacher_name: string | null;
  reason: string;
  same_subject: boolean;
  teaches_class: boolean;
  prior_covers: number;
  is_override: boolean;
  overridden_by_name: string | null;
  overridden_at: Date | null;
}

const ASSIGNMENT_SELECT = `
  SELECT ca.id, ca.period_id, p.period_no, p.label AS period_label,
         to_char(p.start_time, 'HH24:MI') AS period_start,
         to_char(p.end_time, 'HH24:MI') AS period_end,
         ca.class_id, c.name AS class_name, ca.subject,
         ca.absent_teacher_id, absent.full_name AS absent_teacher_name,
         ca.assigned_teacher_id, assigned.full_name AS assigned_teacher_name,
         ca.reason, ca.same_subject, ca.teaches_class, ca.prior_covers,
         ca.is_override, overrider.full_name AS overridden_by_name, ca.overridden_at
    FROM cover_assignments ca
    JOIN periods p ON p.id = ca.period_id
    JOIN school_classes c ON c.id = ca.class_id
    JOIN teachers absent ON absent.id = ca.absent_teacher_id
    LEFT JOIN teachers assigned ON assigned.id = ca.assigned_teacher_id
    LEFT JOIN users overrider ON overrider.id = ca.overridden_by
`;

function emptyPlanSummary(): CoverPlanView['summary'] {
  return { absentCount: 0, vacancies: 0, covered: 0, unfilled: 0, sameSubject: 0, overrideCount: 0, byFairness: 0 };
}

function rowToSuggestion(row: AssignmentRow): PlanSuggestion {
  return {
    periodId: row.period_id,
    periodNo: Number(row.period_no),
    periodLabel: row.period_label,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    classId: row.class_id,
    className: row.class_name,
    subject: row.subject,
    absentTeacherId: row.absent_teacher_id,
    absentTeacherName: row.absent_teacher_name,
    assignedTeacherId: row.assigned_teacher_id,
    assignedTeacherName: row.assigned_teacher_name,
    reason: row.reason,
    sameSubject: row.same_subject,
    teachesClass: row.teaches_class,
    priorCovers: row.prior_covers,
    dailyCoversAfter: 0,
    unfilled: row.assigned_teacher_id === null,
  };
}

async function loadPlanView(db: Db, date: string, baseOverride?: BaseData): Promise<CoverPlanView | null> {
  const planRes = await db.query<PlanRow>(
    `SELECT cp.id, to_char(cp.plan_date, 'YYYY-MM-DD') AS plan_date, u.full_name AS created_by_name,
            cp.created_at, cp.updated_at
       FROM cover_plans cp JOIN users u ON u.id = cp.created_by
      WHERE cp.plan_date = $1::date`,
    [date],
  );
  const plan = planRes.rows[0];
  if (!plan) return null;

  const base = baseOverride ?? (await loadBaseData(db, date));
  const absenceRes = await db.query<{ teacher_id: string; full_name: string; primary_subject: string }>(
    `SELECT cpa.teacher_id, t.full_name, t.primary_subject
       FROM cover_plan_absences cpa JOIN teachers t ON t.id = cpa.teacher_id
      WHERE cpa.plan_id = $1 ORDER BY t.full_name`,
    [plan.id],
  );
  const assignmentRes = await db.query<AssignmentRow>(
    `${ASSIGNMENT_SELECT}
      WHERE ca.plan_id = $1
      ORDER BY p.period_no, c.sort_order, ca.class_id`,
    [plan.id],
  );

  const suggestions = assignmentRes.rows.map(rowToSuggestion);
  const runningDaily = new Map<string, number>();
  for (const suggestion of suggestions) {
    if (!suggestion.assignedTeacherId) continue;
    const next = (runningDaily.get(suggestion.assignedTeacherId) ?? 0) + 1;
    runningDaily.set(suggestion.assignedTeacherId, next);
    suggestion.dailyCoversAfter = next;
  }
  const absentTeacherIds = absenceRes.rows.map((r) => r.teacher_id);

  const assignments: CoverAssignmentView[] = assignmentRes.rows.map((row, index) => {
    const suggestion = suggestions[index];
    const options = getOverrideCandidates({
      suggestions,
      target: suggestion,
      teachers: base.teachers,
      timetable: base.timetable,
      absentTeacherIds,
      dayOfWeek: base.dayOfWeek,
      priorCount: base.priorCount,
    });
    return {
      ...suggestion,
      id: row.id,
      unfilled: row.assigned_teacher_id === null,
      isOverride: row.is_override,
      overriddenByName: row.overridden_by_name,
      overriddenAt: row.overridden_at ? row.overridden_at.toISOString() : null,
      overrideOptions: options,
    };
  });

  const summary = emptyPlanSummary();
  summary.absentCount = absentTeacherIds.length;
  summary.vacancies = assignments.length;
  summary.covered = assignments.filter((a) => !a.unfilled).length;
  summary.unfilled = assignments.filter((a) => a.unfilled).length;
  summary.sameSubject = assignments.filter((a) => !a.unfilled && a.sameSubject && !a.isOverride).length;
  summary.overrideCount = assignments.filter((a) => a.isOverride).length;
  summary.byFairness = assignments.filter(
    (a) => !a.unfilled && !a.isOverride && !a.sameSubject && !a.teachesClass,
  ).length;

  return {
    id: plan.id,
    date: plan.plan_date,
    dayOfWeek: base.dayOfWeek,
    createdByName: plan.created_by_name,
    createdAt: plan.created_at.toISOString(),
    updatedAt: plan.updated_at.toISOString(),
    absentTeacherIds,
    absentTeachers: absenceRes.rows.map((r) => ({
      id: r.teacher_id,
      fullName: r.full_name,
      primarySubject: r.primary_subject,
    })),
    assignments,
    summary,
  };
}

export async function getCoverWorkspace(date: string): Promise<CoverWorkspace> {
  if (!isIsoDate(date)) throw new AppError(422, 'VALIDATION', 'Choose a valid date.');
  const dayOfWeek = isoWeekday(date);
  const weekdays = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const db = getPool();
  const base = await loadBaseData(db, date);
  const plan = await loadPlanView(db, date, base);
  return {
    date,
    dayOfWeek,
    weekdayName: weekdays[dayOfWeek] ?? '',
    plan,
    teachers: base.teachers.map((t) => ({
      id: t.id,
      employeeCode: base.teacherCodes.get(t.id) ?? '',
      fullName: t.fullName,
      primarySubject: t.primarySubject,
      subjects: t.subjects,
      recentCovers: base.priorCount.get(t.id) ?? 0,
    })),
  };
}

const generateSchema = z.object({
  date: z.string(),
  absentTeacherIds: z.array(z.string().uuid()).max(60),
});

export type GenerateCoverInput = z.input<typeof generateSchema>;

/**
 * Generates and saves a cover plan for one weekday, replacing any prior plan
 * for that date (and its overrides). Only the principal may call this.
 */
export async function generateCoverPlanForDate(
  actor: Pick<SessionUser, 'id' | 'role'>,
  rawInput: GenerateCoverInput,
): Promise<CoverPlanView> {
  assertPrincipal(actor);
  const parsed = generateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(422, 'VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid cover plan request.');
  }
  const { date } = parsed.data;
  if (!isIsoDate(date)) throw new AppError(422, 'VALIDATION', 'Choose a valid date.');
  const dayOfWeek = isoWeekday(date);
  if (dayOfWeek < 1 || dayOfWeek > 5) {
    throw new AppError(422, 'VALIDATION', 'Cover plans run Monday to Friday only.');
  }

  await withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`cover:${date}`]);
    const base = await loadBaseData(client, date);
    const teacherIds = new Set(base.teachers.map((t) => t.id));
    const absentTeacherIds = [...new Set(parsed.data.absentTeacherIds)];
    const unknown = absentTeacherIds.find((id) => !teacherIds.has(id));
    if (unknown) throw new AppError(422, 'VALIDATION', 'One of the selected teachers no longer exists.');

    const result = buildCoverPlan({
      date,
      dayOfWeek,
      teachers: base.teachers,
      classes: base.classes,
      periods: base.periods,
      timetable: base.timetable,
      absentTeacherIds,
      priorCovers: base.priorCovers,
    });

    await client.query('DELETE FROM cover_plans WHERE plan_date = $1::date', [date]);
    const planRes = await client.query<{ id: string }>(
      `INSERT INTO cover_plans (plan_date, created_by) VALUES ($1::date, $2) RETURNING id`,
      [date, actor.id],
    );
    const planId = planRes.rows[0].id;
    for (const teacherId of absentTeacherIds) {
      await client.query('INSERT INTO cover_plan_absences (plan_id, teacher_id) VALUES ($1, $2)', [
        planId,
        teacherId,
      ]);
    }
    for (const s of result.suggestions) {
      await client.query(
        `INSERT INTO cover_assignments
           (plan_id, period_id, class_id, subject, absent_teacher_id, assigned_teacher_id,
            reason, same_subject, teaches_class, prior_covers)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          planId,
          s.periodId,
          s.classId,
          s.subject,
          s.absentTeacherId,
          s.assignedTeacherId,
          s.reason,
          s.sameSubject,
          s.teachesClass,
          s.priorCovers,
        ],
      );
    }
  });

  const plan = await loadPlanView(getPool(), date);
  if (!plan) throw new AppError(500, 'INVALID_STATE', 'Cover plan could not be loaded.');
  return plan;
}

const overrideSchema = z.object({
  assignedTeacherId: z.string().uuid().nullable(),
});

export type OverrideAssignmentInput = z.input<typeof overrideSchema>;

/**
 * Admin override for one vacancy. The server re-validates every hard constraint
 * (present, free, not already covering, max two covers today) and records who
 * overrode the suggestion and when.
 */
export async function overrideCoverAssignment(
  actor: Pick<SessionUser, 'id' | 'role' | 'fullName'>,
  assignmentId: string,
  rawInput: OverrideAssignmentInput,
): Promise<CoverPlanView> {
  assertPrincipal(actor);
  if (!z.string().uuid().safeParse(assignmentId).success) {
    throw new AppError(404, 'NOT_FOUND', 'Cover assignment not found.');
  }
  const parsed = overrideSchema.safeParse(rawInput);
  if (!parsed.success) throw new AppError(422, 'VALIDATION', 'Choose a teacher or leave the period unfilled.');
  const newTeacherId = parsed.data.assignedTeacherId;

  const date = await withTransaction(async (client) => {
    const locator = await client.query<{ plan_date: string; plan_id: string }>(
      `SELECT to_char(cp.plan_date, 'YYYY-MM-DD') AS plan_date, cp.id AS plan_id
         FROM cover_assignments ca JOIN cover_plans cp ON cp.id = ca.plan_id
        WHERE ca.id = $1`,
      [assignmentId],
    );
    if (!locator.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Cover assignment not found.');
    const planDate = locator.rows[0].plan_date;

    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`cover:${planDate}`]);
    // Lock the plan so a concurrent re-plan or override cannot interleave.
    const planRes = await client.query<{ id: string }>(
      `SELECT id FROM cover_plans WHERE plan_date = $1::date FOR UPDATE`,
      [planDate],
    );
    if (!planRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Cover plan not found.');
    const planId = planRes.rows[0].id;

    const absenceRes = await client.query<{ teacher_id: string }>(
      'SELECT teacher_id FROM cover_plan_absences WHERE plan_id = $1',
      [planId],
    );
    const assignmentRes = await client.query<AssignmentRow>(
      `${ASSIGNMENT_SELECT} WHERE ca.plan_id = $1 ORDER BY p.period_no, c.sort_order, ca.class_id`,
      [planId],
    );
    const targetIndex = assignmentRes.rows.findIndex((row) => row.id === assignmentId);
    if (targetIndex < 0) throw new AppError(404, 'NOT_FOUND', 'Cover assignment not found.');
    const targetRow = assignmentRes.rows[targetIndex];

    if (newTeacherId === targetRow.assigned_teacher_id) {
      return planDate;
    }

    if (newTeacherId === null) {
      await client.query(
        `UPDATE cover_assignments
            SET assigned_teacher_id = NULL,
                reason = 'Left unfilled by admin override.',
                same_subject = false,
                teaches_class = false,
                prior_covers = 0,
                is_override = true,
                overridden_by = $2,
                overridden_at = now()
          WHERE id = $1`,
        [assignmentId, actor.id],
      );
    } else {
      const base = await loadBaseData(client, planDate);
      const teacher = base.teachers.find((t) => t.id === newTeacherId);
      if (!teacher) throw new AppError(422, 'VALIDATION', 'Selected teacher not found.');
      const absentTeacherIds = absenceRes.rows.map((r) => r.teacher_id);
      const suggestions = assignmentRes.rows.map(rowToSuggestion);
      const target = suggestions[targetIndex];
      const candidates = getOverrideCandidates({
        suggestions,
        target,
        teachers: base.teachers,
        timetable: base.timetable,
        absentTeacherIds,
        dayOfWeek: base.dayOfWeek,
        priorCount: base.priorCount,
      });
      const chosen = candidates.find((c) => c.teacherId === newTeacherId);
      if (!chosen) {
        // Explain precisely which hard constraint blocked the choice.
        if (absentTeacherIds.includes(newTeacherId)) {
          throw new AppError(422, 'INVALID_STATE', `${teacher.fullName} is marked absent on this date.`);
        }
        const busy = base.timetable.some(
          (slot) =>
            slot.dayOfWeek === base.dayOfWeek &&
            slot.periodId === target.periodId &&
            slot.teacherId === newTeacherId,
        );
        const coveringElsewhere = suggestions.some(
          (s) =>
            s.periodId === target.periodId &&
            s.classId !== target.classId &&
            s.assignedTeacherId === newTeacherId,
        );
        const daily = suggestions.filter((s) => s.assignedTeacherId === newTeacherId).length;
        if (busy) {
          throw new AppError(
            422,
            'INVALID_STATE',
            `${teacher.fullName} teaches another class in ${target.periodLabel}, so is not free.`,
          );
        }
        if (coveringElsewhere) {
          throw new AppError(
            422,
            'INVALID_STATE',
            `${teacher.fullName} is already covering another class in ${target.periodLabel}.`,
          );
        }
        if (daily >= 2) {
          throw new AppError(
            422,
            'INVALID_STATE',
            `${teacher.fullName} has reached the 2-cover daily limit.`,
          );
        }
        throw new AppError(422, 'INVALID_STATE', `${teacher.fullName} is not eligible for this period.`);
      }

      const reason = explainChoice({
        subject: target.subject,
        className: target.className,
        sameSubject: chosen.sameSubject,
        teachesClass: chosen.teachesClass,
        priorCovers: chosen.priorCovers,
        dailyCoversAfter: chosen.dailyCoversAfter,
        prefix: `Override by ${actor.fullName}`,
      });
      await client.query(
        `UPDATE cover_assignments
            SET assigned_teacher_id = $2,
                reason = $3,
                same_subject = $4,
                teaches_class = $5,
                prior_covers = $6,
                is_override = true,
                overridden_by = $7,
                overridden_at = now()
          WHERE id = $1`,
        [
          assignmentId,
          chosen.teacherId,
          reason,
          chosen.sameSubject,
          chosen.teachesClass,
          chosen.priorCovers,
          actor.id,
        ],
      );
    }
    await client.query('UPDATE cover_plans SET updated_at = now() WHERE id = $1', [planId]);
    return planDate;
  });

  const plan = await loadPlanView(getPool(), date);
  if (!plan) throw new AppError(500, 'INVALID_STATE', 'Cover plan could not be loaded.');
  return plan;
}

// ---------------------------------------------------------------------------
// Timetable editor
// ---------------------------------------------------------------------------

export interface TimetableCell {
  periodId: string;
  classId: string;
  teacherId: string | null;
}

export interface TimetableWorkspace {
  dayOfWeek: number;
  teachers: { id: string; employeeCode: string; fullName: string; primarySubject: string }[];
  classes: { id: string; name: string; sortOrder: number }[];
  periods: { id: string; periodNo: number; label: string; startTime: string; endTime: string }[];
  cells: TimetableCell[];
}

export async function getTimetableWorkspace(dayOfWeekInput?: number): Promise<TimetableWorkspace> {
  const dayOfWeek = dayOfWeekInput && dayOfWeekInput >= 1 && dayOfWeekInput <= 5 ? dayOfWeekInput : 1;
  const db = getPool();
  const [teachersRes, classesRes, periodsRes, entriesRes] = await Promise.all([
    db.query<{ id: string; employee_code: string; full_name: string; primary_subject: string }>(
      `SELECT id, employee_code, full_name, primary_subject FROM teachers WHERE active = true ORDER BY full_name`,
    ),
    db.query<{ id: string; name: string; sort_order: number }>(
      `SELECT id, name, sort_order FROM school_classes ORDER BY sort_order, name`,
    ),
    db.query<{ id: string; period_no: number; label: string; start_time: string; end_time: string }>(
      `SELECT id, period_no, label,
              to_char(start_time, 'HH24:MI') AS start_time,
              to_char(end_time, 'HH24:MI') AS end_time
         FROM periods ORDER BY period_no`,
    ),
    db.query<{ period_id: string; class_id: string; teacher_id: string }>(
      `SELECT period_id, class_id, teacher_id FROM timetable_entries WHERE day_of_week = $1`,
      [dayOfWeek],
    ),
  ]);
  const byCell = new Map(entriesRes.rows.map((e) => [`${e.period_id}:${e.class_id}`, e.teacher_id]));
  const periods = periodsRes.rows.map((p) => ({
    id: p.id,
    periodNo: Number(p.period_no),
    label: p.label,
    startTime: p.start_time,
    endTime: p.end_time,
  }));
  const classes = classesRes.rows.map((c) => ({
    id: c.id,
    name: c.name,
    sortOrder: Number(c.sort_order),
  }));
  const cells: TimetableCell[] = [];
  for (const period of periods) {
    for (const klass of classes) {
      cells.push({
        periodId: period.id,
        classId: klass.id,
        teacherId: byCell.get(`${period.id}:${klass.id}`) ?? null,
      });
    }
  }
  return {
    dayOfWeek,
    teachers: teachersRes.rows.map((t) => ({
      id: t.id,
      employeeCode: t.employee_code,
      fullName: t.full_name,
      primarySubject: t.primary_subject,
    })),
    classes,
    periods,
    cells,
  };
}

const timetableSchema = z.object({
  dayOfWeek: z.number().int().min(1).max(5),
  cells: z.array(
    z.object({
      periodId: z.string().uuid(),
      classId: z.string().uuid(),
      teacherId: z.string().uuid().nullable(),
    }),
  ),
});

export type SaveTimetableInput = z.input<typeof timetableSchema>;

/**
 * Replaces one weekday's timetable atomically. Rejects double-booked teachers
 * before touching the existing rows. Only the principal may edit the timetable.
 */
export async function saveTimetable(
  actor: Pick<SessionUser, 'id' | 'role'>,
  rawInput: SaveTimetableInput,
): Promise<TimetableWorkspace> {
  assertPrincipal(actor);
  const parsed = timetableSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(422, 'VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid timetable.');
  }
  const { dayOfWeek, cells } = parsed.data;

  await withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['timetable']);
    const periodsRes = await client.query<{ id: string; period_no: number; label: string }>(
      'SELECT id, period_no, label FROM periods ORDER BY period_no',
    );
    const classesRes = await client.query<{ id: string }>('SELECT id FROM school_classes');
    const teachersRes = await client.query<{ id: string; full_name: string; primary_subject: string }>(
      'SELECT id, full_name, primary_subject FROM teachers WHERE active = true',
    );
    const periodById = new Map(periodsRes.rows.map((p) => [p.id, p]));
    const classIds = new Set(classesRes.rows.map((c) => c.id));
    const teacherById = new Map(teachersRes.rows.map((t) => [t.id, t]));

    const expected = periodsRes.rows.length * classesRes.rows.length;
    if (cells.length !== expected) {
      throw new AppError(
        422,
        'VALIDATION',
        `Send all ${expected} period × class cells for the day (${cells.length} received).`,
      );
    }
    const seenCells = new Set<string>();
    const teacherPeriod = new Map<string, { className: string; periodLabel: string }>();
    for (const cell of cells) {
      if (!periodById.has(cell.periodId) || !classIds.has(cell.classId)) {
        throw new AppError(422, 'VALIDATION', 'Unknown period or class in timetable.');
      }
      const cellKey = `${cell.periodId}:${cell.classId}`;
      if (seenCells.has(cellKey)) throw new AppError(422, 'VALIDATION', 'Duplicate timetable cell.');
      seenCells.add(cellKey);
      if (!cell.teacherId) continue;
      if (!teacherById.has(cell.teacherId)) {
        throw new AppError(422, 'VALIDATION', 'One of the selected teachers no longer exists.');
      }
      const bookingKey = `${cell.periodId}:${cell.teacherId}`;
      if (teacherPeriod.has(bookingKey)) {
        const teacher = teacherById.get(cell.teacherId)!;
        const period = periodById.get(cell.periodId)!;
        throw new AppError(
          409,
          'CONFLICT',
          `${teacher.full_name} is already assigned in ${period.label}. A teacher cannot take two classes in the same period.`,
        );
      }
      teacherPeriod.set(bookingKey, { className: cell.classId, periodLabel: periodById.get(cell.periodId)!.label });
    }

    await client.query('DELETE FROM timetable_entries WHERE day_of_week = $1', [dayOfWeek]);
    for (const cell of cells) {
      if (!cell.teacherId) continue;
      const teacher = teacherById.get(cell.teacherId)!;
      await client.query(
        `INSERT INTO timetable_entries (day_of_week, period_id, class_id, teacher_id, subject)
         VALUES ($1, $2, $3, $4, $5)`,
        [dayOfWeek, cell.periodId, cell.classId, cell.teacherId, teacher.primary_subject],
      );
    }
  });

  return getTimetableWorkspace(dayOfWeek);
}

export function formatPeriodTime(period: { startTime: string; endTime: string }): string {
  return `${formatTime(period.startTime)} – ${formatTime(period.endTime)}`;
}

export type { PoolClient };
