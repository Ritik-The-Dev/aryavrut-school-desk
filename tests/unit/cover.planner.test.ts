import { describe, expect, it } from 'vitest';
import {
  generateCoverPlan,
  getOverrideCandidates,
  rankCandidates,
  type PlannerClass,
  type PlannerInput,
  type PlannerPeriod,
  type PlannerTeacher,
  type PlannerTimetableSlot,
} from '@/lib/cover/planner';

function period(periodNo: number): PlannerPeriod {
  return {
    id: `p${periodNo}`,
    periodNo,
    label: `Period ${periodNo}`,
    startTime: `0${7 + periodNo}:00`,
    endTime: `0${7 + periodNo}:45`,
  };
}

function klass(sortOrder: number): PlannerClass {
  return { id: `class-${sortOrder}`, name: `Class ${sortOrder}`, classLevel: sortOrder, sortOrder };
}

function teacher(id: string, fullName: string, subject: string): PlannerTeacher {
  return { id, fullName, primarySubject: subject, subjects: [subject] };
}

function slot(
  periodId: string,
  classId: string,
  teacherId: string,
  subject: string,
  dayOfWeek = 1,
): PlannerTimetableSlot {
  return { dayOfWeek, periodId, classId, teacherId, subject };
}

describe('cover planner ranking and reasons', () => {
  const teachers = [
    teacher('t1', 'Anita Absent', 'Mathematics'),
    teacher('t2', 'Bharat Math', 'Mathematics'),
    teacher('t5', 'Esha Math', 'Mathematics'),
    teacher('t3', 'Chitra Science', 'Science'),
    teacher('t4', 'Dinesh English', 'English'),
  ];
  const classes = [klass(1), klass(2), klass(3)];
  const periods = [period(1), period(2), period(3)];
  const timetable: PlannerTimetableSlot[] = [
    // Monday: t1 teaches Class 1 in every period.
    slot('p1', 'class-1', 't1', 'Mathematics'),
    slot('p1', 'class-2', 't3', 'Science'),
    slot('p1', 'class-3', 't4', 'English'),
    slot('p2', 'class-1', 't1', 'Mathematics'),
    slot('p2', 'class-2', 't2', 'Mathematics'),
    slot('p2', 'class-3', 't5', 'Mathematics'),
    slot('p3', 'class-1', 't1', 'Mathematics'),
    slot('p3', 'class-2', 't4', 'English'),
    slot('p3', 'class-3', 't3', 'Science'),
    // Bharat also teaches Class 1 on another day — this is the "teaches this class" signal.
    slot('p1', 'class-1', 't2', 'Mathematics', 2),
  ];

  const input: PlannerInput = {
    date: '2026-12-24',
    dayOfWeek: 1,
    teachers,
    classes,
    periods,
    timetable,
    absentTeacherIds: ['t1'],
    priorCovers: [
      { teacherId: 't2', date: '2026-12-01' },
      { teacherId: 't2', date: '2026-12-02' },
      { teacherId: 't4', date: '2026-12-03' },
    ],
  };

  it('prefers same subject, then teaches the class, then fewer recent covers', () => {
    const plan = generateCoverPlan(input);
    expect(plan.suggestions).toHaveLength(3);
    const [p1, p2, p3] = plan.suggestions;

    // Period 1: t2 and t5 are both free Maths teachers. t2 teaches Class 1 (despite
    // having 2 recent covers vs t5's 0), so the "teaches class" rule outranks fairness.
    expect(p1.assignedTeacherId).toBe('t2');
    expect(p1.sameSubject).toBe(true);
    expect(p1.teachesClass).toBe(true);
    expect(p1.priorCovers).toBe(2);
    expect(p1.dailyCoversAfter).toBe(1);
    expect(p1.reason).toBe(
      'Same subject (Mathematics) and teaches Class 1 · 2 covers in last 30 days · cover 1 of 2 today',
    );

    // Period 2: every Maths teacher is absent or busy, so a fairness pick is made between
    // the free Science (t3, 0 recent covers) and English (t4, 1 recent cover) teachers.
    expect(p2.assignedTeacherId).toBe('t3');
    expect(p2.sameSubject).toBe(false);
    expect(p2.teachesClass).toBe(false);
    expect(p2.priorCovers).toBe(0);
    expect(p2.reason).toBe('Free period · 0 covers in last 30 days · cover 1 of 2 today');

    // Period 3: t2 is free again, teaches Class 1 and the subject, and takes a second cover.
    expect(p3.assignedTeacherId).toBe('t2');
    expect(p3.sameSubject).toBe(true);
    expect(p3.teachesClass).toBe(true);
    expect(p3.dailyCoversAfter).toBe(2);
    expect(p3.reason).toContain('cover 2 of 2 today');
  });

  it('summarises covered, same-subject and fairness picks', () => {
    const plan = generateCoverPlan(input);
    expect(plan.summary).toEqual({
      absentCount: 1,
      vacancies: 3,
      covered: 3,
      unfilled: 0,
      sameSubject: 2, // p1 and p3
      byFairness: 1, // p2
    });
  });

  it('never suggests an absent or busy teacher and is deterministic', () => {
    const first = generateCoverPlan(input);
    const second = generateCoverPlan(input);
    expect(second).toEqual(first);
    for (const suggestion of first.suggestions) {
      expect(suggestion.assignedTeacherId).not.toBe('t1');
      expect(['t2', 't3', 't4', 't5']).toContain(suggestion.assignedTeacherId);
    }
    // Period 1: t3/t4 are busy teaching Class 2/3; P2: t2/t5 are busy; P3: t4/t3 are busy.
    expect(first.suggestions.map((s) => s.assignedTeacherId)).toEqual(['t2', 't3', 't2']);
  });
});

describe('cover hard constraints', () => {
  it('caps a teacher at 2 cover periods per day and leaves the third unfilled with a reason', () => {
    const teachers = [
      teacher('t1', 'Anita Absent', 'Mathematics'),
      teacher('t2', 'Bharat Math', 'Mathematics'),
      teacher('t3', 'Chitra Science', 'Science'),
      teacher('t4', 'Dinesh English', 'English'),
      teacher('t5', 'Esha Hindi', 'Hindi'),
    ];
    const classes = [klass(1), klass(2), klass(3), klass(4), klass(5)];
    const periods = [period(1), period(2), period(3)];
    const timetable: PlannerTimetableSlot[] = [];
    for (const p of periods) {
      timetable.push(
        slot(p.id, 'class-1', 't1', 'Mathematics'), // absent teacher's class
        slot(p.id, 'class-2', 't3', 'Science'), // everyone else is busy every period
        slot(p.id, 'class-3', 't4', 'English'),
        slot(p.id, 'class-4', 't5', 'Hindi'),
      );
    }
    const plan = generateCoverPlan({
      date: '2026-12-24',
      dayOfWeek: 1,
      teachers,
      classes,
      periods,
      timetable,
      absentTeacherIds: ['t1'],
      priorCovers: [],
    });

    expect(plan.suggestions).toHaveLength(3);
    // t2 is the only free teacher for all three periods.
    expect(plan.suggestions.map((s) => s.assignedTeacherId)).toEqual(['t2', 't2', null]);
    expect(plan.suggestions.map((s) => s.dailyCoversAfter)).toEqual([1, 2, 0]);
    expect(plan.suggestions[2].unfilled).toBe(true);
    expect(plan.suggestions[2].reason).toContain('2-cover daily limit');
    expect(plan.summary.covered).toBe(2);
    expect(plan.summary.unfilled).toBe(1);
  });

  it('leaves a period unfilled when nobody is free, and says so', () => {
    const teachers = [
      teacher('t1', 'Anita Absent', 'Mathematics'),
      teacher('t2', 'Bharat Math', 'Mathematics'),
      teacher('t3', 'Chitra Science', 'Science'),
      teacher('t4', 'Dinesh English', 'English'),
      teacher('t5', 'Esha Hindi', 'Hindi'),
      teacher('t6', 'Farah Computer', 'Computer Science'),
    ];
    const classes = [klass(1), klass(2), klass(3), klass(4), klass(5), klass(6)];
    const periods = [period(1), period(2)];
    const timetable: PlannerTimetableSlot[] = [];
    for (const p of periods) {
      timetable.push(
        slot(p.id, 'class-1', 't1', 'Mathematics'),
        slot(p.id, 'class-2', 't2', 'Mathematics'),
        slot(p.id, 'class-3', 't3', 'Science'),
        slot(p.id, 'class-4', 't4', 'English'),
        slot(p.id, 'class-5', 't5', 'Hindi'),
        slot(p.id, 'class-6', 't6', 'Computer Science'),
      );
    }
    const plan = generateCoverPlan({
      date: '2026-12-24',
      dayOfWeek: 1,
      teachers,
      classes,
      periods,
      timetable,
      absentTeacherIds: ['t1'],
      priorCovers: [],
    });

    expect(plan.suggestions).toHaveLength(2);
    for (const s of plan.suggestions) {
      expect(s.unfilled).toBe(true);
      expect(s.assignedTeacherId).toBeNull();
      expect(s.reason).toContain('No free teacher available');
    }
    expect(plan.summary).toMatchObject({ covered: 0, unfilled: 2 });
  });

  it('does not double-book a cover teacher who is already covering another class in the same period', () => {
    const teachers = [
      teacher('t1', 'Anita Absent', 'Mathematics'),
      teacher('t7', 'Girish Absent', 'Science'),
      teacher('t2', 'Bharat Math', 'Mathematics'),
      teacher('t3', 'Chitra Science', 'Science'),
      teacher('t4', 'Dinesh English', 'English'),
      teacher('t5', 'Esha Hindi', 'Hindi'),
    ];
    const classes = [klass(1), klass(2), klass(3), klass(4), klass(5), klass(6)];
    const periods = [period(1)];
    const timetable: PlannerTimetableSlot[] = [
      slot('p1', 'class-1', 't1', 'Mathematics'), // vacancy A
      slot('p1', 'class-2', 't7', 'Science'), // vacancy B in the same period
      slot('p1', 'class-3', 't3', 'Science'), // busy
      slot('p1', 'class-4', 't4', 'English'), // busy
      slot('p1', 'class-5', 't5', 'Hindi'), // busy
    ];
    const plan = generateCoverPlan({
      date: '2026-12-24',
      dayOfWeek: 1,
      teachers,
      classes,
      periods,
      timetable,
      absentTeacherIds: ['t1', 't7'],
      priorCovers: [],
    });

    // Only t2 is free. It takes the first vacancy (Class 1, Maths); for Class 2 it is
    // already covering another class in Period 1, so that vacancy goes unfilled.
    expect(plan.suggestions).toHaveLength(2);
    expect(plan.suggestions[0].assignedTeacherId).toBe('t2');
    expect(plan.suggestions[1].assignedTeacherId).toBeNull();
    expect(plan.suggestions[1].reason).toContain('already covering another class');
    const assigned = plan.suggestions.filter((s) => s.assignedTeacherId);
    expect(new Set(assigned.map((s) => s.assignedTeacherId)).size).toBe(assigned.length);
  });

  it('ignores timetables for other weekdays', () => {
    const teachers = [teacher('t1', 'Anita Absent', 'Mathematics'), teacher('t2', 'Bharat Math', 'Mathematics')];
    const classes = [klass(1), klass(2)];
    const periods = [period(1)];
    const timetable: PlannerTimetableSlot[] = [
      slot('p1', 'class-1', 't1', 'Mathematics', 1),
      slot('p1', 'class-1', 't1', 'Mathematics', 2),
      slot('p1', 'class-2', 't2', 'Mathematics', 1),
    ];
    const monday = generateCoverPlan({
      date: '2026-12-21',
      dayOfWeek: 1,
      teachers,
      classes,
      periods,
      timetable,
      absentTeacherIds: ['t1'],
      priorCovers: [],
    });
    expect(monday.suggestions).toHaveLength(1);
    expect(monday.suggestions[0].assignedTeacherId).toBeNull();

    const tuesday = generateCoverPlan({
      date: '2026-12-22',
      dayOfWeek: 2,
      teachers,
      classes,
      periods,
      timetable,
      absentTeacherIds: ['t1'],
      priorCovers: [],
    });
    expect(tuesday.suggestions).toHaveLength(1);
    expect(tuesday.suggestions[0].assignedTeacherId).toBe('t2');
    expect(tuesday.suggestions[0].reason).toBe(
      'Same subject (Mathematics) · 0 covers in last 30 days · cover 1 of 2 today',
    );
  });
});

describe('rankCandidates', () => {
  it('sorts by same subject, teaches class, prior covers, then name and id', () => {
    const mk = (id: string, fullName: string, subjectMatches: boolean, classMatch: boolean, covers: number) => ({
      teacher: teacher(id, fullName, subjectMatches ? 'Mathematics' : 'Science'),
      sameSubject: subjectMatches,
      teachesClass: classMatch,
      priorCovers: covers,
    });
    const ranked = rankCandidates([
      mk('a', 'Zoya', false, false, 0),
      mk('b', 'Bharat', true, false, 5),
      mk('c', 'Chitra', true, true, 9),
      mk('d', 'Dinesh', true, false, 1),
      mk('e', 'Esha', false, true, 0),
      mk('f', 'Farah', true, false, 1),
    ]);
    expect(ranked.map((c) => c.teacher.id)).toEqual(['c', 'd', 'f', 'b', 'e', 'a']);
  });
});

describe('override candidates', () => {
  const teachers = [
    teacher('t1', 'Anita Absent', 'Mathematics'),
    teacher('t2', 'Bharat Math', 'Mathematics'),
    teacher('t3', 'Chitra Science', 'Science'),
    teacher('t4', 'Dinesh English', 'English'),
  ];
  const classes = [klass(1), klass(2)];
  const periods = [period(1), period(2)];
  const timetable: PlannerTimetableSlot[] = [
    slot('p1', 'class-1', 't1', 'Mathematics'),
    slot('p1', 'class-2', 't3', 'Science'),
    slot('p2', 'class-1', 't1', 'Mathematics'),
    slot('p2', 'class-2', 't3', 'Science'),
  ];
  const input: PlannerInput = {
    date: '2026-12-24',
    dayOfWeek: 1,
    teachers,
    classes,
    periods,
    timetable,
    absentTeacherIds: ['t1'],
    priorCovers: [],
  };

  it('lists only eligible teachers (present, free, under the daily cap) and includes the current pick', () => {
    const plan = generateCoverPlan(input);
    expect(plan.suggestions.map((s) => s.assignedTeacherId)).toEqual(['t2', 't2']);
    const priorCount = new Map<string, number>();

    const p2Candidates = getOverrideCandidates({
      suggestions: plan.suggestions,
      target: plan.suggestions[1],
      teachers,
      timetable,
      absentTeacherIds: ['t1'],
      dayOfWeek: 1,
      priorCount,
    });
    // Period 2: t1 is absent and t3 is busy teaching Class 2. Eligible: current t2
    // (same subject) and free t4 (English, no cover yet).
    expect(p2Candidates.map((c) => c.teacherId)).toEqual(['t2', 't4']);
    expect(p2Candidates[0]).toMatchObject({ isCurrent: true, dailyCoversAfter: 2, sameSubject: true });
    expect(p2Candidates[1]).toMatchObject({
      isCurrent: false,
      dailyCoversAfter: 1,
      sameSubject: false,
      teachesClass: false,
    });

    const p1Candidates = getOverrideCandidates({
      suggestions: plan.suggestions,
      target: plan.suggestions[0],
      teachers,
      timetable,
      absentTeacherIds: ['t1'],
      dayOfWeek: 1,
      priorCount,
    });
    // Period 1: t1 is absent and t3/t4 are busy teaching. t2 stays eligible as the current
    // pick because removing its P1 cover leaves only 1 of its 2 covers.
    expect(p1Candidates.map((c) => c.teacherId)).toEqual(['t2', 't4']);
    expect(p1Candidates[0]).toMatchObject({ isCurrent: true, currentDailyCovers: 2, dailyCoversAfter: 2 });
    expect(p1Candidates[1]).toMatchObject({ isCurrent: false, sameSubject: false, teachesClass: false });
  });

  it('never offers a teacher who is absent, busy, or already at the daily cap elsewhere', () => {
    const suggestions = generateCoverPlan(input).suggestions;
    const target = suggestions[0];
    const candidates = getOverrideCandidates({
      suggestions: [
        // t4 is already covering another class (Class 2) in Period 1, not the target (Class 1).
        { ...suggestions[1], periodId: 'p1', classId: 'class-2', assignedTeacherId: 't4' },
        suggestions[1],
      ],
      target,
      teachers,
      timetable: timetable.map((s) =>
        s.periodId === 'p2' && s.teacherId === 't3' ? { ...s, periodId: 'p1' } : s,
      ),
      absentTeacherIds: ['t1'],
      dayOfWeek: 1,
      priorCount: new Map(),
    });
    // t1 absent; t3 busy in P1; t4 already covering another class in P1; only current t2 remains.
    expect(candidates.map((c) => c.teacherId)).toEqual(['t2']);
  });
});
