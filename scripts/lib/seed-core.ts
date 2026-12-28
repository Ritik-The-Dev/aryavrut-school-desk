import { getPool } from '../../src/db/pool';
import { hashPassword } from '../../src/lib/auth/password';
import type { SessionUser } from '../../src/lib/auth/server';
import { addDays, isSchoolWeekday, isoWeekday, todayInSchoolTz } from '../../src/lib/dates';
import {
  ACADEMIC_YEAR,
  buildBaseCharges,
  classLabel,
  type StudentFeeProfile,
} from '../../src/lib/fees/policy';
import {
  createPayment,
  createReversalRequest,
  decideReversalRequest,
} from '../../src/lib/fees/service';
import { generateCoverPlanForDate } from '../../src/lib/cover/service';

export interface SeedOptions {
  databaseUrl?: string;
  today?: string;
  cashierEmail?: string;
  cashierPassword?: string;
  principalEmail?: string;
  principalPassword?: string;
}

interface SeedStudent {
  admissionNo: string;
  fullName: string;
  classLevel: number;
  section: string;
  parentName: string;
  parentPhone: string;
  siblingRank: number;
  isStaffChild: boolean;
  transportOptIn: boolean;
}

const FEATURED_STUDENTS: Omit<SeedStudent, 'admissionNo' | 'parentPhone'>[] = [
  { fullName: 'Aarav Mehta', classLevel: 4, section: 'A', parentName: 'Rohan Mehta', siblingRank: 2, isStaffChild: true, transportOptIn: true },
  { fullName: 'Diya Sharma', classLevel: 0, section: 'A', parentName: 'Anil Sharma', siblingRank: 1, isStaffChild: false, transportOptIn: false },
  { fullName: 'Vivaan Sharma', classLevel: 3, section: 'A', parentName: 'Anil Sharma', siblingRank: 2, isStaffChild: false, transportOptIn: true },
  { fullName: 'Ananya Iyer', classLevel: 9, section: 'A', parentName: 'Lakshmi Iyer', siblingRank: 1, isStaffChild: true, transportOptIn: true },
  { fullName: 'Kabir Nair', classLevel: 10, section: 'A', parentName: 'Suresh Nair', siblingRank: 1, isStaffChild: false, transportOptIn: true },
  { fullName: 'Meera Nair', classLevel: 6, section: 'A', parentName: 'Suresh Nair', siblingRank: 2, isStaffChild: false, transportOptIn: false },
  { fullName: 'Rohan Verma', classLevel: 8, section: 'A', parentName: 'Deepak Verma', siblingRank: 1, isStaffChild: false, transportOptIn: true },
  { fullName: 'Isha Verma', classLevel: 5, section: 'A', parentName: 'Deepak Verma', siblingRank: 2, isStaffChild: false, transportOptIn: true },
  { fullName: 'Arjun Patel', classLevel: 7, section: 'A', parentName: 'Mahesh Patel', siblingRank: 1, isStaffChild: false, transportOptIn: false },
  { fullName: 'Saanvi Rao', classLevel: 2, section: 'A', parentName: 'Kavita Rao', siblingRank: 2, isStaffChild: true, transportOptIn: false },
  { fullName: 'Nisha Joshi', classLevel: 10, section: 'A', parentName: 'Prakash Joshi', siblingRank: 1, isStaffChild: false, transportOptIn: true },
  { fullName: 'Advait Joshi', classLevel: 9, section: 'A', parentName: 'Prakash Joshi', siblingRank: 2, isStaffChild: false, transportOptIn: true },
];

const FIRST_NAMES = [
  'Aadhya', 'Aarohi', 'Aryan', 'Bhavya', 'Chirag', 'Dhruv', 'Esha', 'Farhan', 'Gauri', 'Harsh',
  'Ira', 'Ishaan', 'Jiya', 'Kavya', 'Krish', 'Lavanya', 'Manav', 'Myra', 'Neel', 'Netra',
  'Om', 'Pari', 'Pranav', 'Riya', 'Rudra', 'Sara', 'Shaurya', 'Tara', 'Veer', 'Zoya',
];

const LAST_NAMES_1 = [
  'Agarwal', 'Bansal', 'Chatterjee', 'Deshmukh', 'Ghosh', 'Gupta', 'Jain', 'Kapoor', 'Kulkarni', 'Malhotra',
];
const LAST_NAMES_2 = [
  'Mishra', 'Pillai', 'Reddy', 'Saxena', 'Singh', 'Tiwari', 'Yadav', 'Bose', 'Dutta', 'Fernandes',
];

const GUARDIAN_FIRST = [
  'Rajesh', 'Sunita', 'Manoj', 'Geeta', 'Sanjay', 'Poonam', 'Vikram', 'Rekha', 'Ashok', 'Neelam',
  'Imran', 'Farida', 'Ajay', 'Seema', 'Nitin', 'Swati', 'Harish', 'Meenakshi', 'Ravi', 'Shobha',
  'Amit', 'Priya', 'Sandeep', 'Alka',
];

const TEACHER_NAMES = [
  'Anita Deshpande', 'Bharat Kulkarni', 'Chitra Menon', 'Dinesh Rawat', 'Ekta Bose',
  'Farah Khan', 'Girish Kamat', 'Hema Bisht', 'Imran Shaikh', 'Jaya Pillai',
  'Kedar Apte', 'Leela Varma', 'Mohan Tandon', 'Neha Bhandari', 'Omkar Jadhav',
  'Pallavi Sen', 'Qamar Ali', 'Rekha Sood', 'Sandeep Kale', 'Trupti Naik',
  'Uday Bhat', 'Vandana Rathi', 'Wasim Ansari', 'Yashica Arora', 'Zubin Mistry',
  'Amrita Dey', 'Bhaskar Rao', 'Charu Mathur', 'Devendra Negi', 'Elina Dsouza',
];

const SUBJECTS = ['English', 'Hindi', 'Mathematics', 'Science', 'Social Studies', 'Computer Science'];

const PERIODS = [
  { no: 1, label: 'Period 1', start: '08:00', end: '08:45' },
  { no: 2, label: 'Period 2', start: '08:50', end: '09:35' },
  { no: 3, label: 'Period 3', start: '09:40', end: '10:25' },
  { no: 4, label: 'Period 4', start: '10:45', end: '11:30' },
  { no: 5, label: 'Period 5', start: '11:35', end: '12:20' },
  { no: 6, label: 'Period 6', start: '12:25', end: '13:10' },
  { no: 7, label: 'Period 7', start: '13:50', end: '14:35' },
];

function buildStudents(): SeedStudent[] {
  const students: SeedStudent[] = [];
  const usedNames = new Set<string>();

  FEATURED_STUDENTS.forEach((s, index) => {
    students.push({
      ...s,
      admissionNo: `AV/2026/${String(index + 1).padStart(4, '0')}`,
      parentPhone: String(9800000000 + index * 1234579),
    });
    usedNames.add(s.fullName);
  });

  for (let g = 0; g < 60; g += 1) {
    const first = FIRST_NAMES[g % 30];
    const last = g < 30 ? LAST_NAMES_1[(g * 3) % 10] : LAST_NAMES_2[(g * 3) % 10];
    let fullName = `${first} ${last}`;
    let bump = 1;
    while (usedNames.has(fullName)) {
      fullName = `${first} ${last} ${bump}`;
      bump += 1;
    }
    usedNames.add(fullName);
    const index = students.length;
    students.push({
      admissionNo: `AV/2026/${String(index + 1).padStart(4, '0')}`,
      fullName,
      classLevel: g % 11,
      section: g % 2 === 0 ? 'A' : 'B',
      parentName: `${GUARDIAN_FIRST[(g * 5) % GUARDIAN_FIRST.length]} ${last}`,
      parentPhone: String(9800000000 + index * 1234579),
      siblingRank: g % 5 === 0 ? 2 : 1,
      isStaffChild: g % 13 === 0,
      transportOptIn: g % 4 !== 0,
    });
  }
  return students;
}

function quarterBase(profile: StudentFeeProfile): Record<number, number> {
  const charges = buildBaseCharges(profile);
  const total: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const charge of charges) total[charge.quarter] += charge.amountPaise;
  return total;
}

/**
 * Resets the database and loads a realistic synthetic school:
 *   - 72 students (Nursery–Class 10), including sibling/staff concessions, transport opt-outs
 *   - payments across cash/UPI/card/cheque, part payments and a seeded bounced cheque
 *   - 30 teachers, 10 classes, 7 periods, a conflict-free weekly timetable
 *   - cover plans for recent weekdays so 30-day fairness counts are meaningful
 */
export async function seedDatabase(options: SeedOptions = {}): Promise<{
  students: number;
  teachers: number;
  timetableEntries: number;
  payments: number;
  priorCoverPlans: number;
}> {
  if (options.databaseUrl) process.env.DATABASE_URL = options.databaseUrl;
  const today = options.today ?? todayInSchoolTz();
  const cashierEmail = options.cashierEmail ?? process.env.SEED_CASHIER_EMAIL;
  const cashierPassword = options.cashierPassword ?? process.env.SEED_CASHIER_PASSWORD;
  const principalEmail = options.principalEmail ?? process.env.SEED_PRINCIPAL_EMAIL;
  const principalPassword = options.principalPassword ?? process.env.SEED_PRINCIPAL_PASSWORD;
  if (!cashierEmail || !cashierPassword || !principalEmail || !principalPassword) {
    throw new Error('Seed credentials are missing. Set SEED_CASHIER_* and SEED_PRINCIPAL_* in .env.local.');
  }

  const pool = getPool();
  const client = await pool.connect();
  let paymentCount = 0;
  try {
    await client.query(`
      TRUNCATE TABLE
        cover_assignments, cover_plan_absences, cover_plans,
        timetable_entries, periods, school_classes, teachers,
        payment_reversals, reversal_requests, payment_allocations, payments,
        fee_charges, students, academic_years, users
      RESTART IDENTITY CASCADE
    `);
    await client.query('ALTER SEQUENCE receipt_number_seq RESTART WITH 1');

    const cashierRes = await client.query<{ id: string }>(
      `INSERT INTO users (email, full_name, role, password_hash)
       VALUES ($1, 'Priya Kulkarni', 'CASHIER', $2) RETURNING id`,
      [cashierEmail.toLowerCase(), hashPassword(cashierPassword)],
    );
    const principalRes = await client.query<{ id: string }>(
      `INSERT INTO users (email, full_name, role, password_hash)
       VALUES ($1, 'Dr. Suresh Menon', 'PRINCIPAL', $2) RETURNING id`,
      [principalEmail.toLowerCase(), hashPassword(principalPassword)],
    );
    const cashierId = cashierRes.rows[0].id;
    const principalId = principalRes.rows[0].id;
    const cashierActor: Pick<SessionUser, 'id' | 'role' | 'fullName'> = {
      id: cashierId,
      role: 'CASHIER',
      fullName: 'Priya Kulkarni',
    };
    const principalActor: Pick<SessionUser, 'id' | 'role' | 'fullName'> = {
      id: principalId,
      role: 'PRINCIPAL',
      fullName: 'Dr. Suresh Menon',
    };

    const yearRes = await client.query<{ id: string }>(
      `INSERT INTO academic_years (label, start_date, end_date, is_current)
       VALUES ($1, $2::date, $3::date, true) RETURNING id`,
      [ACADEMIC_YEAR.label, ACADEMIC_YEAR.startDate, ACADEMIC_YEAR.endDate],
    );
    const yearId = yearRes.rows[0].id;

    const students = buildStudents();
    const studentIds: string[] = [];
    for (const student of students) {
      const res = await client.query<{ id: string }>(
        `INSERT INTO students
           (admission_no, full_name, class_level, section, parent_name, parent_phone,
            sibling_rank, is_staff_child, transport_opt_in)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          student.admissionNo,
          student.fullName,
          student.classLevel,
          student.section,
          student.parentName,
          student.parentPhone,
          student.siblingRank,
          student.isStaffChild,
          student.transportOptIn,
        ],
      );
      const studentId = res.rows[0].id;
      studentIds.push(studentId);
      const profile: StudentFeeProfile = {
        classLevel: student.classLevel,
        siblingRank: student.siblingRank,
        isStaffChild: student.isStaffChild,
        transportOptIn: student.transportOptIn,
      };
      for (const charge of buildBaseCharges(profile)) {
        await client.query(
          `INSERT INTO fee_charges
             (student_id, academic_year_id, quarter, kind, amount_paise, due_date, effective_date, description)
           VALUES ($1,$2,$3,$4,$5,$6::date,$7::date,$8)`,
          [
            studentId,
            yearId,
            charge.quarter,
            charge.kind,
            charge.amountPaise,
            charge.dueDate,
            charge.effectiveDate,
            charge.description,
          ],
        );
      }
    }

    // Payments are seeded through the real payment service, so allocations,
    // late-fee treatment and receipts obey the same rules as the app.
    let keyCounter = 0;
    const pay = async (
      studentId: string,
      amountPaise: number,
      method: 'CASH' | 'UPI' | 'CARD' | 'CHEQUE',
      paidOn: string,
      reference: string | null = null,
    ) => {
      keyCounter += 1;
      const result = await createPayment(
        cashierActor,
        {
          studentId,
          amountPaise,
          method,
          reference,
          idempotencyKey: `seed-payment-${String(keyCounter).padStart(4, '0')}`,
        },
        { today: paidOn },
      );
      paymentCount += 1;
      return result;
    };

    const baseFor = (index: number) => {
      const s = students[index];
      return quarterBase({
        classLevel: s.classLevel,
        siblingRank: s.siblingRank,
        isStaffChild: s.isStaffChild,
        transportOptIn: s.transportOptIn,
      });
    };

    const methods: ('CASH' | 'UPI' | 'CARD')[] = ['CASH', 'UPI', 'UPI', 'CARD', 'CASH'];

    // Featured student 1: Aarav Mehta (both concessions → staff 50%, transport).
    // Q1 paid before the due date; Q2 part-paid; Q3 unpaid.
    {
      const b = baseFor(0);
      await pay(studentIds[0], b[1], 'UPI', '2026-04-08', 'UPI-APR-8841');
      await pay(studentIds[0], 500_000, 'CASH', '2026-07-15');
    }
    // Diya Sharma: Q1 and Q2 paid, Q3 part-paid.
    {
      const b = baseFor(1);
      await pay(studentIds[1], b[1], 'CASH', '2026-04-09');
      await pay(studentIds[1], b[2], 'UPI', '2026-07-09', 'UPI-JUL-2190');
      await pay(studentIds[1], 400_000, 'CASH', '2026-10-20');
    }
    // Vivaan Sharma: second child, transport; all three quarters paid on time.
    {
      const b = baseFor(2);
      await pay(studentIds[2], b[1], 'UPI', '2026-04-05', 'UPI-APR-1102');
      await pay(studentIds[2], b[2], 'UPI', '2026-07-08', 'UPI-JUL-6574');
      await pay(studentIds[2], b[3], 'CARD', '2026-10-09', 'CARD-3341');
    }
    // Ananya Iyer: staff child, transport; all paid on the due date.
    {
      const b = baseFor(3);
      await pay(studentIds[3], b[1], 'CASH', '2026-04-10');
      await pay(studentIds[3], b[2], 'UPI', '2026-07-10', 'UPI-JUL-7720');
      await pay(studentIds[3], b[3], 'UPI', '2026-10-10', 'UPI-OCT-6192');
    }
    // Kabir Nair: Class 10 with transport; fully paid.
    {
      const b = baseFor(4);
      await pay(studentIds[4], b[1], 'CHEQUE', '2026-04-08', 'CHQ-201811');
      await pay(studentIds[4], b[2], 'UPI', '2026-07-09', 'UPI-JUL-5502');
      await pay(studentIds[4], b[3], 'CARD', '2026-10-08', 'CARD-9981');
    }
    // Meera Nair: Q1 paid late including the capped ₹1,000 late fee; Q2 on time.
    {
      const b = baseFor(5);
      await pay(studentIds[5], b[1] + 100_000, 'CASH', '2026-05-02');
      await pay(studentIds[5], b[2], 'UPI', '2026-07-09', 'UPI-JUL-8823');
    }
    // Rohan Verma: Q1 paid, Q2 part-paid, Q3 unpaid.
    {
      const b = baseFor(6);
      await pay(studentIds[6], b[1], 'CARD', '2026-04-09', 'CARD-1044');
      await pay(studentIds[6], 500_000, 'CASH', '2026-08-20');
    }
    // Isha Verma: second child, transport; all paid.
    {
      const b = baseFor(7);
      await pay(studentIds[7], b[1], 'UPI', '2026-04-07', 'UPI-APR-6650');
      await pay(studentIds[7], b[2], 'UPI', '2026-07-07', 'UPI-JUL-4431');
      await pay(studentIds[7], b[3], 'CASH', '2026-10-07');
    }
    // Arjun Patel: nothing paid yet.
    // Saanvi Rao: staff + second child (50% counts), no transport; fully paid.
    {
      const b = baseFor(9);
      await pay(studentIds[9], b[1], 'CASH', '2026-04-09');
      await pay(studentIds[9], b[2], 'UPI', '2026-07-09', 'UPI-JUL-9012');
      await pay(studentIds[9], b[3], 'UPI', '2026-10-09', 'UPI-OCT-3187');
    }
    // Nisha Joshi: Q1 paid, Q2 part-paid.
    {
      const b = baseFor(10);
      await pay(studentIds[10], b[1], 'UPI', '2026-04-09', 'UPI-APR-2201');
      await pay(studentIds[10], 700_000, 'CASH', '2026-08-05');
    }
    // Advait Joshi: Q1 by cheque, then bounced; Q2 and Q3 paid. The bounce charge
    // and restored Q1 dues give the principal a ready-made exception to inspect.
    {
      const b = baseFor(11);
      const chequePayment = await pay(studentIds[11], b[1], 'CHEQUE', '2026-04-08', 'CHQ-104521');
      await pay(studentIds[11], b[2], 'UPI', '2026-07-08', 'UPI-JUL-3348');
      await pay(studentIds[11], b[3], 'CARD', '2026-10-08', 'CARD-7745');
      const request = await createReversalRequest(cashierActor, chequePayment.receiptId, {
        kind: 'BOUNCED',
        reason: 'Cheque CHQ-104521 returned unpaid by the bank (insufficient funds).',
      });
      await decideReversalRequest(
        principalActor,
        request.id,
        {
          decision: 'APPROVE',
          note: 'Bank return memo verified by the accounts office.',
        },
        // Deterministic approval date after the Q2/Q3 payments (so their allocations
        // remain valid) and before the demo cut-off: keeps seeded history and tests
        // independent of the day the seed is run.
        { today: '2026-10-12' },
      );
    }

    // 60 generated students follow six deterministic payment profiles.
    for (let g = 0; g < 60; g += 1) {
      const studentIndex = 12 + g;
      const studentId = studentIds[studentIndex];
      const b = baseFor(studentIndex);
      const pattern = g % 6;
      const method = (n: number) => methods[(g + n) % methods.length];
      if (pattern === 5) {
        await pay(studentId, b[1] + 100_000, method(0), '2026-05-05');
      } else if (pattern !== 3) {
        await pay(studentId, b[1], method(0), '2026-04-08');
      }
      if (pattern === 0 || pattern === 1 || pattern === 4) {
        await pay(studentId, b[2], method(1), '2026-07-08');
      } else if (pattern === 2) {
        await pay(studentId, Math.round(b[2] * 0.4), method(1), '2026-08-12');
      }
      if (pattern === 0) {
        await pay(studentId, b[3], method(2), '2026-10-08');
      } else if (pattern === 4) {
        await pay(studentId, b[3] + 75_000, method(2), '2026-10-25');
      }
    }
  } finally {
    client.release();
  }

  // -------------------------------------------------------------------------
  // Teacher cover planner data
  // -------------------------------------------------------------------------
  const db = getPool();
  const teacherIds: string[] = [];
  let teacherIndex = 0;
  for (let subjectIndex = 0; subjectIndex < SUBJECTS.length; subjectIndex += 1) {
    for (let k = 0; k < 5; k += 1) {
      const fullName = TEACHER_NAMES[teacherIndex];
      teacherIndex += 1;
      const res = await db.query<{ id: string }>(
        `INSERT INTO teachers (employee_code, full_name, primary_subject, subjects)
         VALUES ($1, $2, $3, ARRAY[$3::text]) RETURNING id`,
        [`T${String(teacherIndex).padStart(3, '0')}`, fullName, SUBJECTS[subjectIndex]],
      );
      teacherIds.push(res.rows[0].id);
    }
  }

  const classIds: string[] = [];
  for (let level = 1; level <= 10; level += 1) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO school_classes (name, class_level, sort_order) VALUES ($1, $2, $2) RETURNING id`,
      [classLabel(level), level],
    );
    classIds.push(res.rows[0].id);
  }

  const periodIds: string[] = [];
  for (const period of PERIODS) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO periods (period_no, label, start_time, end_time)
       VALUES ($1, $2, $3::time, $4::time) RETURNING id`,
      [period.no, period.label, period.start, period.end],
    );
    periodIds.push(res.rows[0].id);
  }

  // Deterministic conflict-free timetable: every class studies all six subjects
  // each day across six of the seven periods, and has one free period.
  let timetableEntries = 0;
  for (let day = 1; day <= 5; day += 1) {
    for (let subjectIndex = 0; subjectIndex < SUBJECTS.length; subjectIndex += 1) {
      for (let c = 0; c < 10; c += 1) {
        const periodIndex = (subjectIndex + c + day) % 7;
        const teacherInSubject = (Math.floor(c / 7) + day * 2 + subjectIndex + (c % 7)) % 5;
        const teacherId = teacherIds[subjectIndex * 5 + teacherInSubject];
        await db.query(
          `INSERT INTO timetable_entries (day_of_week, period_id, class_id, teacher_id, subject)
           VALUES ($1, $2, $3, $4, $5)`,
          [day, periodIds[periodIndex], classIds[c], teacherId, SUBJECTS[subjectIndex]],
        );
        timetableEntries += 1;
      }
    }
  }

  const principal = await db.query<{ id: string; full_name: string }>(
    `SELECT id, full_name FROM users WHERE role = 'PRINCIPAL' LIMIT 1`,
  );
  const principalActor = {
    id: principal.rows[0].id,
    role: 'PRINCIPAL' as const,
    fullName: principal.rows[0].full_name,
  };

  // Build a few recent weekday cover plans. This makes the 30-day fairness
  // counts non-zero and gives the date picker some real history to show.
  const offsets = [2, 4, 7, 9, 11, 14, 16, 18, 21, 23, 28];
  const priorDates = offsets
    .map((offset) => addDays(today, -offset))
    .filter((date) => isSchoolWeekday(date))
    .sort();
  let priorCoverPlans = 0;
  for (let i = 0; i < priorDates.length; i += 1) {
    const date = priorDates[i];
    const weekday = isoWeekday(date);
    const dayNumber = Number(date.replaceAll('-', ''));
    const absent = new Set<string>();
    let k = 0;
    while (absent.size < 3 && k < 30) {
      const idx = (dayNumber + weekday * 3 + k * 7) % 30;
      absent.add(teacherIds[idx]);
      k += 1;
    }
    await generateCoverPlanForDate(principalActor, { date, absentTeacherIds: [...absent] });
    priorCoverPlans += 1;
  }

  return {
    students: 72,
    teachers: 30,
    timetableEntries,
    payments: paymentCount,
    priorCoverPlans,
  };
}
