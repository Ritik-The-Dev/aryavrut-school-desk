export interface PlannerTeacher {
  id: string;
  fullName: string;
  primarySubject: string;
  subjects: string[];
}

export interface PlannerClass {
  id: string;
  name: string;
  classLevel: number;
  sortOrder: number;
}

export interface PlannerPeriod {
  id: string;
  periodNo: number;
  label: string;
  startTime: string;
  endTime: string;
}

export interface PlannerTimetableSlot {
  dayOfWeek: number;
  periodId: string;
  classId: string;
  teacherId: string;
  subject: string;
}

export interface PlannerInput {
  date: string;
  dayOfWeek: number;
  teachers: PlannerTeacher[];
  classes: PlannerClass[];
  periods: PlannerPeriod[];
  timetable: PlannerTimetableSlot[];
  absentTeacherIds: string[];
  /** Cover periods assigned on dates strictly before `date` within the last 30 days. */
  priorCovers: { teacherId: string; date: string }[];
}

export interface PlanSuggestion {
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
}

export interface PlanResult {
  date: string;
  dayOfWeek: number;
  absentTeacherIds: string[];
  suggestions: PlanSuggestion[];
  summary: {
    absentCount: number;
    vacancies: number;
    covered: number;
    unfilled: number;
    sameSubject: number;
    byFairness: number;
  };
}

export interface OverrideCandidate {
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

interface Candidate {
  teacher: PlannerTeacher;
  sameSubject: boolean;
  teachesClass: boolean;
  priorCovers: number;
}

/**
 * Rank candidates lexicographically:
 *   1. teaches the same subject
 *   2. teaches this class (somewhere in the weekly timetable)
 *   3. fewer cover periods in the last 30 days
 *   4. name / id as a deterministic tie-breaker
 */
export function rankCandidates(candidates: Candidate[]): Candidate[] {
  return candidates.slice().sort((a, b) => {
    if (a.sameSubject !== b.sameSubject) return a.sameSubject ? -1 : 1;
    if (a.teachesClass !== b.teachesClass) return a.teachesClass ? -1 : 1;
    if (a.priorCovers !== b.priorCovers) return a.priorCovers - b.priorCovers;
    const byName = a.teacher.fullName.localeCompare(b.teacher.fullName);
    return byName !== 0 ? byName : a.teacher.id.localeCompare(b.teacher.id);
  });
}

export function explainChoice(input: {
  subject: string;
  className: string;
  sameSubject: boolean;
  teachesClass: boolean;
  priorCovers: number;
  dailyCoversAfter: number;
  prefix?: string;
}): string {
  const parts: string[] = [];
  if (input.sameSubject && input.teachesClass) {
    parts.push(`Same subject (${input.subject}) and teaches ${input.className}`);
  } else if (input.sameSubject) {
    parts.push(`Same subject (${input.subject})`);
  } else if (input.teachesClass) {
    parts.push(`Teaches ${input.className}`);
  } else {
    parts.push('Free period');
  }
  parts.push(
    `${input.priorCovers} cover${input.priorCovers === 1 ? '' : 's'} in last 30 days`,
  );
  parts.push(`cover ${input.dailyCoversAfter} of 2 today`);
  return input.prefix ? `${input.prefix} · ${parts.join(' · ')}` : parts.join(' · ');
}

/**
 * Builds a cover plan for one school day.
 *
 * Hard constraints: a cover teacher must be present, free in that period, not
 * already covering another class in that period, and take at most two cover
 * periods that day. Vacancies are filled greedily in timetable order
 * (period, then class); this keeps the result deterministic and explainable.
 */
export function generateCoverPlan(input: PlannerInput): PlanResult {
  const teachers = input.teachers.filter((t) => t.subjects.length > 0);
  const teacherById = new Map(teachers.map((t) => [t.id, t]));
  const absent = new Set(input.absentTeacherIds.filter((id) => teacherById.has(id)));
  const priorCount = new Map<string, number>();
  for (const cover of input.priorCovers) {
    priorCount.set(cover.teacherId, (priorCount.get(cover.teacherId) ?? 0) + 1);
  }

  const daySlots = input.timetable.filter((slot) => slot.dayOfWeek === input.dayOfWeek);
  const busyInPeriod = new Map<string, Set<string>>();
  for (const slot of daySlots) {
    if (!busyInPeriod.has(slot.periodId)) busyInPeriod.set(slot.periodId, new Set());
    busyInPeriod.get(slot.periodId)!.add(slot.teacherId);
  }
  const teachesClass = new Set<string>();
  for (const slot of input.timetable) teachesClass.add(`${slot.teacherId}:${slot.classId}`);

  const classById = new Map(input.classes.map((c) => [c.id, c]));
  const periodById = new Map(input.periods.map((p) => [p.id, p]));

  const vacancies = daySlots
    .filter((slot) => absent.has(slot.teacherId))
    .slice()
    .sort((a, b) => {
      const pa = periodById.get(a.periodId)?.periodNo ?? 0;
      const pb = periodById.get(b.periodId)?.periodNo ?? 0;
      if (pa !== pb) return pa - pb;
      const ca = classById.get(a.classId);
      const cb = classById.get(b.classId);
      if ((ca?.sortOrder ?? 0) !== (cb?.sortOrder ?? 0)) {
        return (ca?.sortOrder ?? 0) - (cb?.sortOrder ?? 0);
      }
      return a.classId.localeCompare(b.classId);
    });

  const dailyCount = new Map<string, number>();
  const coveringInPeriod = new Map<string, Set<string>>();
  const suggestions: PlanSuggestion[] = [];

  for (const vacancy of vacancies) {
    const period = periodById.get(vacancy.periodId)!;
    const klass = classById.get(vacancy.classId)!;
    const absentTeacher = teacherById.get(vacancy.teacherId)!;
    const busy = busyInPeriod.get(vacancy.periodId) ?? new Set<string>();
    const covering = coveringInPeriod.get(vacancy.periodId) ?? new Set<string>();

    const eligible: Candidate[] = [];
    let blockedByPeriod = 0;
    let blockedByDailyCap = 0;

    for (const teacher of teachers) {
      if (absent.has(teacher.id)) continue;
      if (busy.has(teacher.id)) continue;
      if (covering.has(teacher.id)) {
        blockedByPeriod += 1;
        continue;
      }
      if ((dailyCount.get(teacher.id) ?? 0) >= 2) {
        blockedByDailyCap += 1;
        continue;
      }
      eligible.push({
        teacher,
        sameSubject: teacher.subjects.includes(vacancy.subject),
        teachesClass: teachesClass.has(`${teacher.id}:${vacancy.classId}`),
        priorCovers: priorCount.get(teacher.id) ?? 0,
      });
    }

    const ranked = rankCandidates(eligible);
    const chosen = ranked[0];

    if (!chosen) {
      let reason = 'No free teacher available under the 2-cover daily limit.';
      if (blockedByPeriod > 0 && blockedByDailyCap === 0) {
        reason = 'No eligible teacher: every free teacher is already covering another class this period.';
      } else if (blockedByDailyCap > 0 && blockedByPeriod === 0) {
        reason = 'No eligible teacher: every free teacher has reached the 2-cover daily limit.';
      } else if (blockedByDailyCap > 0 && blockedByPeriod > 0) {
        reason = 'No eligible teacher: free teachers are either already covering a class this period or at the 2-cover daily limit.';
      }
      suggestions.push({
        periodId: period.id,
        periodNo: period.periodNo,
        periodLabel: period.label,
        periodStart: period.startTime,
        periodEnd: period.endTime,
        classId: klass.id,
        className: klass.name,
        subject: vacancy.subject,
        absentTeacherId: absentTeacher.id,
        absentTeacherName: absentTeacher.fullName,
        assignedTeacherId: null,
        assignedTeacherName: null,
        reason,
        sameSubject: false,
        teachesClass: false,
        priorCovers: 0,
        dailyCoversAfter: 0,
        unfilled: true,
      });
      continue;
    }

    const after = (dailyCount.get(chosen.teacher.id) ?? 0) + 1;
    dailyCount.set(chosen.teacher.id, after);
    if (!coveringInPeriod.has(period.id)) coveringInPeriod.set(period.id, new Set());
    coveringInPeriod.get(period.id)!.add(chosen.teacher.id);

    suggestions.push({
      periodId: period.id,
      periodNo: period.periodNo,
      periodLabel: period.label,
      periodStart: period.startTime,
      periodEnd: period.endTime,
      classId: klass.id,
      className: klass.name,
      subject: vacancy.subject,
      absentTeacherId: absentTeacher.id,
      absentTeacherName: absentTeacher.fullName,
      assignedTeacherId: chosen.teacher.id,
      assignedTeacherName: chosen.teacher.fullName,
      reason: explainChoice({
        subject: vacancy.subject,
        className: klass.name,
        sameSubject: chosen.sameSubject,
        teachesClass: chosen.teachesClass,
        priorCovers: chosen.priorCovers,
        dailyCoversAfter: after,
      }),
      sameSubject: chosen.sameSubject,
      teachesClass: chosen.teachesClass,
      priorCovers: chosen.priorCovers,
      dailyCoversAfter: after,
      unfilled: false,
    });
  }

  return {
    date: input.date,
    dayOfWeek: input.dayOfWeek,
    absentTeacherIds: [...absent],
    suggestions,
    summary: {
      absentCount: absent.size,
      vacancies: suggestions.length,
      covered: suggestions.filter((s) => !s.unfilled).length,
      unfilled: suggestions.filter((s) => s.unfilled).length,
      sameSubject: suggestions.filter((s) => !s.unfilled && s.sameSubject).length,
      byFairness: suggestions.filter((s) => !s.unfilled && !s.sameSubject && !s.teachesClass).length,
    },
  };
}

/**
 * Lists the teachers who could legally take a specific assignment right now.
 * Used by the admin override dropdown and by server-side override validation.
 * The current assignee is always considered after removing their existing cover.
 */
export function getOverrideCandidates(args: {
  suggestions: PlanSuggestion[];
  target: PlanSuggestion;
  teachers: PlannerTeacher[];
  timetable: PlannerTimetableSlot[];
  absentTeacherIds: string[];
  dayOfWeek: number;
  priorCount: Map<string, number>;
}): OverrideCandidate[] {
  const { suggestions, target, teachers, timetable, absentTeacherIds, dayOfWeek, priorCount } = args;
  const absent = new Set(absentTeacherIds);
  const busy = new Set(
    timetable
      .filter((slot) => slot.dayOfWeek === dayOfWeek && slot.periodId === target.periodId)
      .map((slot) => slot.teacherId),
  );
  const coveringSamePeriod = new Map<string, string[]>();
  for (const s of suggestions) {
    if (s.periodId !== target.periodId || !s.assignedTeacherId) continue;
    const list = coveringSamePeriod.get(s.assignedTeacherId) ?? [];
    list.push(s.classId);
    coveringSamePeriod.set(s.assignedTeacherId, list);
  }
  const daily = new Map<string, number>();
  for (const s of suggestions) {
    if (s.assignedTeacherId) daily.set(s.assignedTeacherId, (daily.get(s.assignedTeacherId) ?? 0) + 1);
  }
  const teachesClass = new Set(timetable.map((slot) => `${slot.teacherId}:${slot.classId}`));

  const candidates: OverrideCandidate[] = [];
  for (const teacher of teachers) {
    if (absent.has(teacher.id)) continue;
    if (busy.has(teacher.id)) continue;
    const isCurrent = target.assignedTeacherId === teacher.id;
    // A teacher already covering a different class in this period is unavailable.
    const otherClasses = coveringSamePeriod.get(teacher.id) ?? [];
    if (otherClasses.some((classId) => classId !== target.classId)) continue;
    const currentDaily = daily.get(teacher.id) ?? 0;
    const withoutTarget = currentDaily - (isCurrent ? 1 : 0);
    if (withoutTarget >= 2) continue;
    candidates.push({
      teacherId: teacher.id,
      fullName: teacher.fullName,
      primarySubject: teacher.primarySubject,
      priorCovers: priorCount.get(teacher.id) ?? 0,
      currentDailyCovers: currentDaily,
      dailyCoversAfter: withoutTarget + 1,
      sameSubject: teacher.subjects.includes(target.subject),
      teachesClass: teachesClass.has(`${teacher.id}:${target.classId}`),
      isCurrent,
    });
  }
  return candidates.sort((a, b) => {
    if (a.sameSubject !== b.sameSubject) return a.sameSubject ? -1 : 1;
    if (a.teachesClass !== b.teachesClass) return a.teachesClass ? -1 : 1;
    if (a.priorCovers !== b.priorCovers) return a.priorCovers - b.priorCovers;
    return a.fullName.localeCompare(b.fullName);
  });
}
