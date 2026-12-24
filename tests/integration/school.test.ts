import path from 'node:path';
import { config } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';

// Integration tests run against a dedicated, disposable PostgreSQL database
// (TEST_DATABASE_URL). They never touch DATABASE_URL, which points at the dev DB.
config({ path: path.resolve(process.cwd(), '.env.local'), override: false, quiet: true });
const testUrl = process.env.TEST_DATABASE_URL;
const AS_OF = '2026-12-24';

type Actor = { id: string; role: 'CASHIER' | 'PRINCIPAL'; fullName: string };

const runIntegration = testUrl ? describe : describe.skip;

async function expectAppError(
  action: () => Promise<unknown>,
  status: number,
  code: string,
  messagePattern?: RegExp,
): Promise<Error & { status: number; code: string }> {
  let caught: unknown = null;
  try {
    await action();
  } catch (error) {
    caught = error;
  }
  expect(caught, 'expected the call to throw an AppError').not.toBeNull();
  const appError = caught as Error & { status?: number; code?: string };
  expect(appError.status).toBe(status);
  expect(appError.code).toBe(code);
  if (messagePattern) expect(appError.message).toMatch(messagePattern);
  return appError as Error & { status: number; code: string };
}

runIntegration('School Desk integration (PostgreSQL)', () => {
  let fees: typeof import('@/lib/fees/service');
  let cover: typeof import('@/lib/cover/service');
  let pool: Pool;
  let cashier: Actor;
  let principal: Actor;
  let summary: { students: number; teachers: number; timetableEntries: number; payments: number; priorCoverPlans: number };
  let aaravId: string;
  let advaitId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = testUrl!;
    const { createPool, getPool } = await import('@/db/pool');
    const { runMigrations } = await import('../../scripts/migrate');
    const { seedDatabase } = await import('../../scripts/lib/seed-core');

    const migrationPool = createPool(testUrl!);
    await runMigrations(migrationPool);
    await migrationPool.end();

    summary = await seedDatabase({
      cashierEmail: 'cashier@test.aryavrut.local',
      cashierPassword: 'cashier-test-password',
      principalEmail: 'principal@test.aryavrut.local',
      principalPassword: 'principal-test-password',
      today: AS_OF,
    });

    fees = await import('@/lib/fees/service');
    cover = await import('@/lib/cover/service');
    pool = getPool();

    const users = await pool.query<{ id: string; role: 'CASHIER' | 'PRINCIPAL'; full_name: string }>(
      'SELECT id, role, full_name FROM users ORDER BY role',
    );
    const cashierRow = users.rows.find((u) => u.role === 'CASHIER')!;
    const principalRow = users.rows.find((u) => u.role === 'PRINCIPAL')!;
    cashier = { id: cashierRow.id, role: 'CASHIER', fullName: cashierRow.full_name };
    principal = { id: principalRow.id, role: 'PRINCIPAL', fullName: principalRow.full_name };

    const students = await pool.query<{ id: string; full_name: string }>(
      "SELECT id, full_name FROM students WHERE full_name IN ('Aarav Mehta', 'Advait Joshi')",
    );
    aaravId = students.rows.find((s) => s.full_name === 'Aarav Mehta')!.id;
    advaitId = students.rows.find((s) => s.full_name === 'Advait Joshi')!.id;
  }, 120_000);

  afterAll(async () => {
    if (pool) await pool.end();
  });

  describe('seeded school and derived ledger', () => {
    it('loads 72 students, 30 teachers, a conflict-free timetable, and starting payments', async () => {
      expect(summary).toMatchObject({
        students: 72,
        teachers: 30,
        timetableEntries: 300,
        payments: 139,
        priorCoverPlans: 8,
      });

      const counts = await pool.query<{
        students: string;
        teachers: string;
        timetable: string;
        payments: string;
        plans: string;
        covers: string;
      }>(`SELECT
            (SELECT count(*) FROM students) AS students,
            (SELECT count(*) FROM teachers) AS teachers,
            (SELECT count(*) FROM timetable_entries) AS timetable,
            (SELECT count(*) FROM payments) AS payments,
            (SELECT count(*) FROM cover_plans) AS plans,
            (SELECT count(*) FROM cover_assignments) AS covers`);
      expect(counts.rows[0]).toMatchObject({
        students: '72',
        teachers: '30',
        timetable: '300',
        payments: '139',
        plans: '8',
      });
      expect(Number(counts.rows[0].covers)).toBeGreaterThan(0);

      // Every class band has students.
      const classes = await pool.query<{ class_level: string; n: string }>(
        'SELECT class_level, count(*) AS n FROM students GROUP BY class_level ORDER BY class_level',
      );
      expect(classes.rows.map((r) => Number(r.class_level))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(classes.rows.every((r) => Number(r.n) >= 6)).toBe(true);

      // Receipt numbers are a gapless sequence R-000001..R-000139.
      const numbers = await pool.query<{ receipt_number: string }>(
        'SELECT receipt_number FROM payments ORDER BY receipt_number',
      );
      expect(numbers.rows[0].receipt_number).toBe('R-000001');
      expect(numbers.rows[138].receipt_number).toBe('R-000139');
      expect(numbers.rows.every((r) => /^R-\d{6}$/.test(r.receipt_number))).toBe(true);

      // No teacher is double-booked in the seeded timetable.
      const clashes = await pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM (
           SELECT day_of_week, period_id, teacher_id FROM timetable_entries
           GROUP BY 1, 2, 3 HAVING count(*) > 1
         ) x`,
      );
      expect(clashes.rows[0].n).toBe('0');
    });

    it("derives Aarav Mehta's dues from charges and receipts (₹12,000 on 24 Dec 2026)", async () => {
      const account = await fees.getStudentAccount(aaravId, AS_OF);
      expect(account).not.toBeNull();
      const { student, ledger, receipts, traces } = account!;

      expect(student.fullName).toBe('Aarav Mehta');
      expect(student.classLevel).toBe(4);
      expect(student.isStaffChild).toBe(true);
      expect(student.siblingRank).toBe(2);
      expect(student.transportOptIn).toBe(true);

      // ₹2,500 left on Q2 plus ₹7,500 for Q3; Q2's and Q3's late fees are each capped at ₹1,000.
      expect(ledger.totals.baseOutstandingPaise).toBe(250_000 + 750_000);
      expect(ledger.totals.lateFeeOutstandingPaise).toBe(200_000);
      expect(ledger.totals.bounceOutstandingPaise).toBe(0);
      expect(ledger.totals.totalOutstandingPaise).toBe(1_200_000);

      // Q1 settled on 8 April, Q2 is part paid, Q3 untouched and Q4 not yet invoiced.
      expect(ledger.quarters[0].settledOn).toBe('2026-04-08');
      expect(ledger.quarters[0].lateFeeAssessedPaise).toBe(0);
      expect(ledger.quarters[1].settledOn).toBeNull();
      expect(ledger.quarters[1].baseOutstandingPaise).toBe(250_000);
      expect(ledger.quarters[1].lateFeeAssessedPaise).toBe(100_000);
      expect(ledger.quarters[2].baseOutstandingPaise).toBe(750_000);
      expect(ledger.quarters[2].lateFeeAssessedPaise).toBe(100_000);
      expect(ledger.quarters[3].effective).toBe(false);
      expect(ledger.quarters[3].scheduledBasePaise).toBe(750_000);

      expect(receipts).toHaveLength(2);
      expect(receipts.every((r) => r.status === 'POSTED')).toBe(true);
      expect(traces.length).toBeGreaterThanOrEqual(8);
      expect(traces.filter((t) => t.appliedReceipts.length > 0)).toHaveLength(4);
    });

    it('shows the seeded bounced cheque as a reversed receipt plus an outstanding ₹500 charge', async () => {
      const account = await fees.getStudentAccount(advaitId, AS_OF);
      expect(account).not.toBeNull();
      const reversed = account!.receipts.filter((r) => r.status === 'REVERSED');
      expect(reversed.length).toBeGreaterThanOrEqual(1);
      expect(reversed[0].reversalType).toBe('BOUNCED');
      expect(account!.ledger.totals.bounceOutstandingPaise).toBe(50_000);
      expect(account!.ledger.bounceCharges.some((c) => c.outstandingPaise === 50_000)).toBe(true);

      // The original receipt and its allocations are still in the database; nothing was deleted.
      const original = await fees.getReceiptById(reversed[0].id);
      expect(original?.status).toBe('REVERSED');
      expect(original?.reversal?.type).toBe('BOUNCED');
      expect(original?.reversal?.reason).toBeTruthy();
      expect(original?.allocations.length).toBeGreaterThan(0);
    });
  });

  describe('dues for any past date are recomputed from the ledger', () => {
    it('recalculates Aarav Mehta as of several dates, deterministically', async () => {
      const totalsAt = async (date: string) => {
        const account = await fees.getStudentAccount(aaravId, date);
        return account!.ledger.totals;
      };

      expect((await totalsAt('2026-03-31')).totalOutstandingPaise).toBe(0); // before the year starts
      expect((await totalsAt('2026-04-09')).totalOutstandingPaise).toBe(0); // Q1 paid on 8 Apr
      expect((await totalsAt('2026-04-11')).totalOutstandingPaise).toBe(0); // still settled; clock frozen at zero

      const july10 = await totalsAt('2026-07-10');
      expect(july10.baseOutstandingPaise).toBe(750_000);
      expect(july10.lateFeeOutstandingPaise).toBe(0); // due date itself is not late

      const july15 = await totalsAt('2026-07-15'); // ₹5,000 part payment posted that day
      expect(july15.baseOutstandingPaise).toBe(250_000);
      expect(july15.lateFeeOutstandingPaise).toBe(25_000); // 5 days × ₹50
      expect(july15.totalOutstandingPaise).toBe(275_000);

      const first = await fees.getStudentAccount(aaravId, '2026-07-15');
      const second = await fees.getStudentAccount(aaravId, '2026-07-15');
      expect(second!.ledger.totals).toEqual(first!.ledger.totals);
    });

    it('filters the dues report by class and reconciles every total', async () => {
      const all = await fees.getDuesReport({ asOf: AS_OF, onlyWithDues: false });
      expect(all.rows).toHaveLength(72);
      expect(all.classSummaries).toHaveLength(11);

      const sumOfClasses = all.classSummaries.reduce((sum, c) => sum + c.totalOutstandingPaise, 0);
      expect(sumOfClasses).toBe(all.overall.totalOutstandingPaise);
      expect(all.overall.studentCount).toBe(72);
      expect(all.overall.studentsWithDues).toBeLessThan(72);
      expect(all.overall.studentsWithDues).toBeGreaterThan(0);

      const withDuesOnly = await fees.getDuesReport({ asOf: AS_OF });
      expect(withDuesOnly.rows).toHaveLength(all.overall.studentsWithDues);
      expect(withDuesOnly.rows.every((r) => r.totalOutstandingPaise > 0)).toBe(true);
      const rowsSum = withDuesOnly.rows.reduce((sum, r) => sum + r.totalOutstandingPaise, 0);
      expect(rowsSum).toBe(all.overall.totalOutstandingPaise);
      for (const row of withDuesOnly.rows) {
        expect(row.totalOutstandingPaise).toBe(
          row.baseOutstandingPaise + row.lateOutstandingPaise + row.bounceOutstandingPaise,
        );
      }

      const class4 = await fees.getDuesReport({ asOf: AS_OF, classLevel: 4 });
      expect(class4.rows.length).toBeGreaterThan(0);
      expect(class4.rows.every((r) => r.classLevel === 4)).toBe(true);
      expect(class4.rows.some((r) => r.id === aaravId)).toBe(true);
      expect(class4.rows.some((r) => r.id === advaitId)).toBe(false);
      const class4Summary = class4.classSummaries.find((c) => c.classLevel === 4)!;
      expect(class4Summary.totalOutstandingPaise).toBe(
        class4.rows.reduce((sum, r) => sum + r.totalOutstandingPaise, 0),
      );

      // An earlier date has smaller dues than today: Q3 wasn't invoiced and late fees were smaller.
      const april9 = await fees.getDuesReport({ asOf: '2026-04-09' });
      const april9Total = april9.overall.totalOutstandingPaise;
      expect(april9Total).toBeLessThan(all.overall.totalOutstandingPaise);
      expect((await fees.getDuesReport({ asOf: '2026-04-09' })).overall.totalOutstandingPaise).toBe(april9Total);
    });
  });

  describe('recording payments: waterfall, validation and idempotency', () => {
    const aaravKey = 'int-aarav-payment-0001';
    let aaravReceiptId = '';

    it('rejects payments from the principal and bad input before touching the ledger', async () => {
      const before = await fees.getStudentAccount(aaravId, AS_OF);
      const base = {
        studentId: aaravId,
        amountPaise: 300_000,
        method: 'UPI' as const,
        reference: 'UPI-INT-1',
        idempotencyKey: aaravKey,
      };

      await expectAppError(() => fees.createPayment(principal, base, { today: AS_OF }), 403, 'FORBIDDEN');
      await expectAppError(
        () => fees.createPayment(cashier, { ...base, amountPaise: 0, idempotencyKey: 'int-invalid-zero' }, { today: AS_OF }),
        422,
        'VALIDATION',
      );
      await expectAppError(
        () =>
          fees.createPayment(
            cashier,
            { ...base, method: 'CHEQUE', reference: null, idempotencyKey: 'int-invalid-cheque' },
            { today: AS_OF },
          ),
        422,
        'VALIDATION',
        /cheque/i,
      );
      await expectAppError(
        () =>
          fees.createPayment(
            cashier,
            { ...base, amountPaise: before!.ledger.totals.totalOutstandingPaise + 1, idempotencyKey: 'int-overpay-0001' },
            { today: AS_OF },
          ),
        422,
        'EXCEEDS_DUES',
      );

      const after = await fees.getStudentAccount(aaravId, AS_OF);
      expect(after!.ledger.totals.totalOutstandingPaise).toBe(before!.ledger.totals.totalOutstandingPaise);
      expect(after!.receipts).toHaveLength(before!.receipts.length);
    });

    it('records a part payment with the waterfall (oldest quarter first) and replays it idempotently', async () => {
      const input = {
        studentId: aaravId,
        amountPaise: 300_000, // ₹3,000
        method: 'UPI' as const,
        reference: 'UPI-INT-1',
        idempotencyKey: aaravKey,
      };
      const first = await fees.createPayment(cashier, input, { today: AS_OF });
      expect(first.replayed).toBe(false);
      expect(first.receiptNumber).toBe('R-000140');
      aaravReceiptId = first.receiptId;

      // Same key + same payload: returns the same receipt, does not post again.
      const replay = await fees.createPayment(cashier, input, { today: AS_OF });
      expect(replay).toEqual({ receiptId: first.receiptId, receiptNumber: first.receiptNumber, replayed: true });

      // Same key + different payload: conflict, never a second receipt.
      await expectAppError(
        () => fees.createPayment(cashier, { ...input, amountPaise: 301_000 }, { today: AS_OF }),
        409,
        'IDEMPOTENCY_MISMATCH',
      );
      await expectAppError(
        () => fees.createPayment(cashier, { ...input, studentId: advaitId }, { today: AS_OF }),
        409,
        'IDEMPOTENCY_MISMATCH',
      );

      const count = await pool.query<{ n: string }>(
        "SELECT count(*) AS n FROM payments WHERE idempotency_key = 'int-aarav-payment-0001'",
      );
      expect(count.rows[0].n).toBe('1');

      const receipt = await fees.getReceiptById(first.receiptId);
      expect(receipt).not.toBeNull();
      expect(receipt!.status).toBe('POSTED');
      expect(receipt!.amountPaise).toBe(300_000);
      expect(receipt!.student.id).toBe(aaravId);
      expect(receipt!.receivedBy.fullName).toBe('Priya Kulkarni');
      expect(receipt!.method).toBe('UPI');
      expect(receipt!.paidOn).toBe(AS_OF);
      expect(
        receipt!.allocations.map((a) => ({ component: a.component, quarter: a.quarter, amountPaise: a.amountPaise })),
      ).toEqual([
        { component: 'TRANSPORT', quarter: 2, amountPaise: 250_000 },
        { component: 'TUITION', quarter: 3, amountPaise: 50_000 },
      ]);
      expect(receipt!.totalLateFeePaidPaise).toBe(0);

      const account = await fees.getStudentAccount(aaravId, AS_OF);
      expect(account!.ledger.totals.totalOutstandingPaise).toBe(900_000);
      expect(account!.ledger.quarters[1].baseOutstandingPaise).toBe(0);
      expect(account!.ledger.quarters[1].settledOn).toBe(AS_OF);
      // Q2's late-fee clock freezes on the day its fees are fully paid: 10 Jul → 24 Dec = 167 days, capped at ₹1,000.
      expect(account!.ledger.quarters[1].lateFeeDays).toBe(167);
      expect(account!.ledger.quarters[1].lateFeeAssessedPaise).toBe(100_000);
      expect(account!.ledger.quarters[2].baseOutstandingPaise).toBe(700_000);
      expect(account!.ledger.quarters[2].lateFeeAssessedPaise).toBe(100_000);

      // The clock no longer moves for Q2 after the settlement date.
      const later = await fees.getStudentAccount(aaravId, '2027-01-15');
      expect(later!.ledger.quarters[1].settledOn).toBe(AS_OF);
      expect(later!.ledger.quarters[1].lateFeeDays).toBe(167);
      expect(later!.ledger.quarters[1].lateFeeAssessedPaise).toBe(100_000);
    });

    it('posts exactly one receipt when five identical requests race', async () => {
      const report = await fees.getDuesReport({ asOf: AS_OF, classLevel: null });
      const candidate = report.rows.find(
        (s) => s.totalOutstandingPaise >= 200_000 && s.id !== aaravId && s.id !== advaitId,
      );
      expect(candidate, 'need a third student with at least ₹2,000 dues').toBeTruthy();
      const studentId = candidate!.id;
      const before = (await fees.getStudentAccount(studentId, AS_OF))!.ledger.totals.totalOutstandingPaise;

      const input = {
        studentId,
        amountPaise: 100_000,
        method: 'CASH' as const,
        reference: null,
        idempotencyKey: 'int-race-payment-0001',
      };
      const results = await Promise.all(
        Array.from({ length: 5 }, () => fees.createPayment(cashier, input, { today: AS_OF })),
      );

      expect(new Set(results.map((r) => r.receiptId)).size).toBe(1);
      expect(new Set(results.map((r) => r.receiptNumber)).size).toBe(1);
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      expect(results.filter((r) => r.replayed)).toHaveLength(4);
      expect(results[0].receiptNumber).toBe('R-000141');

      const rows = await pool.query<{ n: string }>(
        "SELECT count(*) AS n FROM payments WHERE idempotency_key = 'int-race-payment-0001'",
      );
      expect(rows.rows[0].n).toBe('1');
      const alloc = await pool.query<{ total: string; n: string }>(
        'SELECT sum(amount_paise) AS total, count(*) AS n FROM payment_allocations WHERE payment_id = $1',
        [results[0].receiptId],
      );
      expect(Number(alloc.rows[0].total)).toBe(100_000);
      expect(Number(alloc.rows[0].n)).toBeGreaterThan(0);

      const after = (await fees.getStudentAccount(studentId, AS_OF))!.ledger.totals.totalOutstandingPaise;
      expect(after).toBe(before - 100_000);
    });
  });

  describe('reversals: maker-checker, bounced cheque charge and append-only ledger', () => {
    it('only the principal can approve, and a bounced cheque voids the receipt and adds ₹500 from the approval date', async () => {
      const race = await pool.query<{ id: string; student_id: string }>(
        "SELECT id, student_id FROM payments WHERE idempotency_key = 'int-race-payment-0001'",
      );
      const receiptId = race.rows[0].id;
      const studentId = race.rows[0].student_id;
      const beforePayment = (await fees.getStudentAccount(studentId, '2026-12-23'))!.ledger.totals.totalOutstandingPaise;
      const afterPayment = (await fees.getStudentAccount(studentId, AS_OF))!.ledger.totals.totalOutstandingPaise;
      expect(afterPayment).toBe(beforePayment - 100_000);

      // Request only: nothing moves yet.
      const request = await fees.createReversalRequest(cashier, receiptId, {
        kind: 'BOUNCED',
        reason: 'Bank returned the cheque unpaid; memo received.',
      });
      expect(request.status).toBe('PENDING');
      expect(request.kind).toBe('BOUNCED');
      expect(request.requestedBy.id).toBe(cashier.id);

      const pending = await fees.listReversalRequests();
      expect(pending.some((r) => r.id === request.id && r.status === 'PENDING')).toBe(true);
      expect((await fees.getStudentAccount(studentId, AS_OF))!.ledger.totals.totalOutstandingPaise).toBe(afterPayment);
      expect((await fees.getReceiptById(receiptId))!.status).toBe('POSTED');
      expect((await fees.getStudentAccount(studentId, AS_OF))!.receipts.find((r) => r.id === receiptId)!.pendingReversal).toBe(true);

      // The cashier cannot decide, and duplicate requests are rejected while one is pending.
      await expectAppError(
        () => fees.decideReversalRequest(cashier, request.id, { decision: 'APPROVE', note: 'self-approval' }, { today: AS_OF }),
        403,
        'FORBIDDEN',
      );
      await expectAppError(
        () => fees.createReversalRequest(cashier, receiptId, { kind: 'BOUNCED', reason: 'Second request while one is pending.' }),
        409,
        'INVALID_STATE',
      );
      // Rejection requires a note; a valid rejection changes nothing in the ledger.
      await expectAppError(
        () => fees.decideReversalRequest(principal, request.id, { decision: 'REJECT', note: '' }, { today: AS_OF }),
        422,
        'VALIDATION',
      );
      const rejected = await fees.decideReversalRequest(
        principal,
        request.id,
        { decision: 'REJECT', note: 'Parent paid the same amount by UPI; keep this receipt.' },
        { today: AS_OF },
      );
      expect(rejected.status).toBe('REJECTED');
      expect(rejected.reversalId).toBeNull();
      expect((await fees.getReceiptById(receiptId))!.status).toBe('POSTED');
      expect((await fees.getStudentAccount(studentId, AS_OF))!.ledger.totals.totalOutstandingPaise).toBe(afterPayment);

      // A fresh request can be raised after a rejection and this time approved.
      const second = await fees.createReversalRequest(cashier, receiptId, {
        kind: 'BOUNCED',
        reason: 'Bank return memo verified by the accounts office.',
      });
      expect(second.id).not.toBe(request.id);
      const approved = await fees.decideReversalRequest(
        principal,
        second.id,
        { decision: 'APPROVE', note: 'Bank return memo checked.' },
        { today: AS_OF },
      );
      expect(approved).toMatchObject({ requestId: second.id, paymentId: receiptId, status: 'APPROVED' });
      expect(approved.reversalId).toBeTruthy();
      expect(approved.bounceChargeId).toBeTruthy();

      // The same request cannot be decided twice.
      await expectAppError(
        () => fees.decideReversalRequest(principal, second.id, { decision: 'APPROVE', note: 'again' }, { today: AS_OF }),
        409,
        'INVALID_STATE',
      );

      // Receipt now reads as reversed, with who/when/why; its original rows remain untouched.
      const receipt = await fees.getReceiptById(receiptId);
      expect(receipt!.status).toBe('REVERSED');
      expect(receipt!.reversal).toMatchObject({
        type: 'BOUNCED',
        reason: 'Bank return memo verified by the accounts office.',
        approvedBy: { id: principal.id, fullName: principal.fullName },
      });
      expect(receipt!.allocations.length).toBeGreaterThan(0);

      // Dues as of 24 Dec: the payment is treated as never made, plus the ₹500 bounced cheque charge.
      const ledgerNow = (await fees.getStudentAccount(studentId, AS_OF))!.ledger;
      expect(ledgerNow.totals.totalOutstandingPaise).toBe(beforePayment + 50_000);
      expect(ledgerNow.totals.bounceOutstandingPaise).toBe(50_000);
      expect(ledgerNow.bounceCharges).toHaveLength(1);
      expect(ledgerNow.bounceCharges[0]).toMatchObject({
        amountPaise: 50_000,
        outstandingPaise: 50_000,
        effectiveDate: AS_OF,
        dueDate: AS_OF,
      });
      expect(ledgerNow.bounceCharges[0].description).toContain('R-000141');

      // Before the approval date the ₹500 charge does not exist yet, and the receipt counts as never paid.
      const ledgerYesterday = (await fees.getStudentAccount(studentId, '2026-12-23'))!.ledger;
      expect(ledgerYesterday.bounceCharges).toHaveLength(0);
      expect(ledgerYesterday.totals.totalOutstandingPaise).toBe(beforePayment);

      // A reversed receipt cannot be reversed again.
      await expectAppError(
        () => fees.createReversalRequest(cashier, receiptId, { kind: 'BOUNCED', reason: 'Trying to reverse a second time.' }),
        409,
        'INVALID_STATE',
      );

      // The approval is recorded in the audit view with the principal's name and note.
      const history = await fees.listReversalRequests();
      const decided = history.find((r) => r.id === second.id)!;
      expect(decided.status).toBe('APPROVED');
      expect(decided.decidedBy).toEqual({ id: principal.id, fullName: principal.fullName });
      expect(decided.decisionNote).toBe('Bank return memo checked.');
      expect(decided.decidedAt).toBeTruthy();
    });

    it('a plain correction reversal removes the payment without adding the ₹500 charge', async () => {
      const report = await fees.getDuesReport({ asOf: AS_OF });
      const usedNames = await pool.query<{ student_id: string }>(
        `SELECT DISTINCT student_id FROM payments WHERE idempotency_key IN
           ('int-aarav-payment-0001', 'int-race-payment-0001')`,
      );
      const used = new Set(usedNames.rows.map((r) => r.student_id));
      const candidate = report.rows.find((s) => s.totalOutstandingPaise >= 100_000 && !used.has(s.id) && s.id !== advaitId);
      expect(candidate).toBeTruthy();
      const studentId = candidate!.id;

      const before = (await fees.getStudentAccount(studentId, AS_OF))!;
      const beforeTotal = before.ledger.totals.totalOutstandingPaise;
      const beforeBounce = before.ledger.totals.bounceOutstandingPaise;

      const payment = await fees.createPayment(
        cashier,
        {
          studentId,
          amountPaise: 50_000,
          method: 'CARD',
          reference: 'CARD-INT-7781',
          idempotencyKey: 'int-card-payment-0001',
        },
        { today: AS_OF },
      );
      expect(payment.replayed).toBe(false);
      expect((await fees.getStudentAccount(studentId, AS_OF))!.ledger.totals.totalOutstandingPaise).toBe(beforeTotal - 50_000);

      const request = await fees.createReversalRequest(cashier, payment.receiptId, {
        kind: 'REVERSAL',
        reason: 'Posted to the wrong student by mistake.',
      });
      const decision = await fees.decideReversalRequest(
        principal,
        request.id,
        { decision: 'APPROVE', note: 'Confirmed wrong student.' },
        { today: AS_OF },
      );
      expect(decision.status).toBe('APPROVED');
      expect(decision.reversalId).toBeTruthy();
      expect(decision.bounceChargeId).toBeNull();

      const after = (await fees.getStudentAccount(studentId, AS_OF))!;
      expect(after.ledger.totals.totalOutstandingPaise).toBe(beforeTotal);
      expect(after.ledger.totals.bounceOutstandingPaise).toBe(beforeBounce);
      expect(after.receipts.find((r) => r.id === payment.receiptId)!.status).toBe('REVERSED');
      expect(after.receipts.find((r) => r.id === payment.receiptId)!.reversalType).toBe('REVERSAL');
      expect((await fees.getReceiptById(payment.receiptId))!.reversal?.type).toBe('REVERSAL');
    });

    it('the database refuses UPDATE and DELETE on ledger rows (append-only triggers)', async () => {
      const payment = await pool.query<{ id: string; amount_paise: string }>(
        'SELECT id, amount_paise FROM payments ORDER BY receipt_number LIMIT 1',
      );
      const paymentId = payment.rows[0].id;
      const originalAmount = payment.rows[0].amount_paise;

      await expect(pool.query('UPDATE payments SET amount_paise = amount_paise + 100 WHERE id = $1', [paymentId])).rejects.toThrow(
        /append-only/i,
      );
      await expect(pool.query('DELETE FROM payments WHERE id = $1', [paymentId])).rejects.toThrow(/append-only/i);
      await expect(
        pool.query('UPDATE payment_allocations SET amount_paise = amount_paise + 1 WHERE payment_id = $1', [paymentId]),
      ).rejects.toThrow(/append-only/i);
      await expect(
        pool.query('DELETE FROM payment_allocations WHERE payment_id = $1', [paymentId]),
      ).rejects.toThrow(/append-only/i);
      await expect(
        pool.query("UPDATE fee_charges SET amount_paise = 1 WHERE kind = 'TUITION'"),
      ).rejects.toThrow(/append-only/i);
      await expect(pool.query('DELETE FROM fee_charges WHERE kind = \'TUITION\'')).rejects.toThrow(/append-only/i);
      await expect(
        pool.query("UPDATE payment_reversals SET reason = 'tampered'"),
      ).rejects.toThrow(/append-only/i);
      await expect(pool.query('DELETE FROM payment_reversals')).rejects.toThrow(/append-only/i);

      const check = await pool.query<{ amount_paise: string }>('SELECT amount_paise FROM payments WHERE id = $1', [paymentId]);
      expect(check.rows[0].amount_paise).toBe(originalAmount);
    });
  });

  describe('teacher cover planner against the seeded timetable', () => {
    const DATE = '2027-01-06'; // Wednesday
    let absentIds: string[] = [];
    let assignmentId = '';
    let originalTeacherId = '';
    let replacementId = '';

    it('shows 30 teachers with recent cover counts and no plan yet for the date', async () => {
      const workspace = await cover.getCoverWorkspace(DATE);
      expect(workspace.dayOfWeek).toBe(3);
      expect(workspace.weekdayName).toBe('Wednesday');
      expect(workspace.plan).toBeNull();
      expect(workspace.teachers).toHaveLength(30);
      expect(workspace.teachers.reduce((sum, t) => sum + t.recentCovers, 0)).toBeGreaterThan(0);
      await expectAppError(() => cover.getCoverWorkspace('2026-13-40'), 422, 'VALIDATION');
    });

    it('generates a plan that honours every hard constraint and saves it', async () => {
      const rows = await pool.query<{ teacher_id: string; n: string }>(
        `SELECT teacher_id, count(*) AS n FROM timetable_entries
          WHERE day_of_week = 3 GROUP BY teacher_id HAVING count(*) >= 3
          ORDER BY teacher_id LIMIT 2`,
      );
      absentIds = rows.rows.map((r) => r.teacher_id);
      expect(absentIds).toHaveLength(2);
      const expectedVacancies = rows.rows.reduce((sum, r) => sum + Number(r.n), 0);

      // Only the principal may generate plans.
      await expectAppError(
        () => cover.generateCoverPlanForDate(cashier, { date: DATE, absentTeacherIds: absentIds }),
        403,
        'FORBIDDEN',
      );
      await expectAppError(
        () => cover.generateCoverPlanForDate(principal, { date: '2026-12-26', absentTeacherIds: [] }),
        422,
        'VALIDATION',
        /Monday to Friday/i,
      );

      const plan = await cover.generateCoverPlanForDate(principal, { date: DATE, absentTeacherIds: absentIds });
      expect(plan.date).toBe(DATE);
      expect(plan.dayOfWeek).toBe(3);
      expect(plan.absentTeacherIds.slice().sort()).toEqual(absentIds.slice().sort());
      expect(plan.createdByName).toBe(principal.fullName);
      expect(plan.assignments).toHaveLength(expectedVacancies);

      // Load the real timetable rows for Wednesday to verify hard constraints independently.
      const timetable = await pool.query<{ period_id: string; class_id: string; teacher_id: string }>(
        'SELECT period_id, class_id, teacher_id FROM timetable_entries WHERE day_of_week = 3',
      );
      const busy = new Set(timetable.rows.map((t) => `${t.period_id}:${t.teacher_id}`));
      const absent = new Set(absentIds);
      const perTeacher = new Map<string, number>();
      const perPeriod = new Map<string, Set<string>>();

      for (const a of plan.assignments) {
        expect(a.absentTeacherId === absentIds[0] || a.absentTeacherId === absentIds[1]).toBe(true);
        expect(a.reason.length).toBeGreaterThan(5);
        expect(a.unfilled).toBe(a.assignedTeacherId === null);
        if (!a.assignedTeacherId) continue;
        expect(absent.has(a.assignedTeacherId)).toBe(false);
        expect(busy.has(`${a.periodId}:${a.assignedTeacherId}`)).toBe(false);
        expect(a.dailyCoversAfter).toBe((perTeacher.get(a.assignedTeacherId) ?? 0) + 1);
        expect(a.dailyCoversAfter).toBeLessThanOrEqual(2);
        perTeacher.set(a.assignedTeacherId, a.dailyCoversAfter);
        if (!perPeriod.has(a.periodId)) perPeriod.set(a.periodId, new Set());
        const inPeriod = perPeriod.get(a.periodId)!;
        expect(inPeriod.has(a.assignedTeacherId)).toBe(false); // never double-booked as a cover
        inPeriod.add(a.assignedTeacherId);
      }

      const covered = plan.assignments.filter((a) => a.assignedTeacherId).length;
      expect(plan.summary).toMatchObject({
        absentCount: 2,
        vacancies: expectedVacancies,
        covered,
        unfilled: expectedVacancies - covered,
        sameSubject: plan.assignments.filter((a) => a.sameSubject).length,
        overrideCount: 0,
      });

      // Saved and reloaded identically.
      const workspace = await cover.getCoverWorkspace(DATE);
      expect(workspace.plan?.id).toBe(plan.id);
      expect(
        workspace.plan!.assignments.map((a) => [a.periodId, a.classId, a.assignedTeacherId]),
      ).toEqual(plan.assignments.map((a) => [a.periodId, a.classId, a.assignedTeacherId]));
    });

    it('is deterministic regardless of the order absences were selected', async () => {
      const first = await cover.generateCoverPlanForDate(principal, { date: DATE, absentTeacherIds: absentIds });
      const second = await cover.generateCoverPlanForDate(principal, {
        date: DATE,
        absentTeacherIds: [...absentIds].reverse(),
      });
      const picks = (plan: typeof first) => plan.assignments.map((a) => [a.periodId, a.classId, a.assignedTeacherId]);
      expect(picks(second)).toEqual(picks(first));
      expect(second.id).not.toBe(first.id);
      // Regenerating replaced the old plan rather than piling up duplicates for the same date.
      const plans = await pool.query<{ n: string }>('SELECT count(*) AS n FROM cover_plans WHERE plan_date = $1::date', [DATE]);
      expect(plans.rows[0].n).toBe('1');
    });

    it('applies an admin override only to eligible teachers and records who overrode it', async () => {
      const workspace = await cover.getCoverWorkspace(DATE);
      const plan = workspace.plan!;
      const target = plan.assignments.find((a) => a.assignedTeacherId && a.overrideOptions.some((c) => !c.isCurrent))!;
      expect(target).toBeTruthy();
      assignmentId = target.id;
      originalTeacherId = target.assignedTeacherId!;
      const candidate = target.overrideOptions.find((c) => !c.isCurrent && c.teacherId)!;
      replacementId = candidate.teacherId;

      await expectAppError(
        () => cover.overrideCoverAssignment(cashier, assignmentId, { assignedTeacherId: replacementId }),
        403,
        'FORBIDDEN',
      );

      // Absent teacher is blocked.
      await expectAppError(
        () => cover.overrideCoverAssignment(principal, assignmentId, { assignedTeacherId: absentIds[0] }),
        422,
        'INVALID_STATE',
        /absent/i,
      );

      // A teacher who is teaching another class in that period is blocked.
      const busyRow = await pool.query<{ teacher_id: string }>(
        `SELECT teacher_id FROM timetable_entries
          WHERE day_of_week = 3 AND period_id = $1 AND class_id <> $2
            AND teacher_id <> ALL($3::uuid[])
          LIMIT 1`,
        [target.periodId, target.classId, absentIds],
      );
      expect(busyRow.rows[0]).toBeTruthy();
      await expectAppError(
        () => cover.overrideCoverAssignment(principal, assignmentId, { assignedTeacherId: busyRow.rows[0].teacher_id }),
        422,
        'INVALID_STATE',
        /another class|already covering|daily limit|not eligible/i,
      );
      // Nothing changed after the failed overrides.
      expect((await cover.getCoverWorkspace(DATE)).plan!.assignments.find((a) => a.id === assignmentId)!.assignedTeacherId).toBe(
        originalTeacherId,
      );

      const overridden = await cover.overrideCoverAssignment(principal, assignmentId, { assignedTeacherId: replacementId });
      const changed = overridden.assignments.find((a) => a.id === assignmentId)!;
      expect(changed.assignedTeacherId).toBe(replacementId);
      expect(changed.isOverride).toBe(true);
      expect(changed.overriddenByName).toBe(principal.fullName);
      expect(changed.overriddenAt).toBeTruthy();
      expect(changed.reason).toMatch(new RegExp(`^Override by ${principal.fullName}`));
      expect(changed.reason).toContain('cover');
      expect(overridden.summary.overrideCount).toBe(plan.summary.overrideCount + 1);

      // Hard constraints still hold after the override.
      const allAssigned = overridden.assignments.filter((a) => a.assignedTeacherId);
      const inPeriod = allAssigned.filter((a) => a.periodId === changed.periodId).map((a) => a.assignedTeacherId);
      expect(new Set(inPeriod).size).toBe(inPeriod.length);
      const countForReplacement = allAssigned.filter((a) => a.assignedTeacherId === replacementId).length;
      expect(countForReplacement).toBeLessThanOrEqual(2);

      // Leaving a period unfilled is allowed and clearly flagged.
      const unfilledPlan = await cover.overrideCoverAssignment(principal, assignmentId, { assignedTeacherId: null });
      const unfilled = unfilledPlan.assignments.find((a) => a.id === assignmentId)!;
      expect(unfilled.assignedTeacherId).toBeNull();
      expect(unfilled.unfilled).toBe(true);
      expect(unfilled.isOverride).toBe(true);
      expect(unfilled.reason).toMatch(/unfilled/i);
      expect(unfilledPlan.summary.unfilled).toBe(plan.summary.unfilled + 1);
    });
  });

  describe('weekly timetable editor', () => {
    it('saves a weekday unchanged, refuses double-bookings, and reserves edits for the principal', async () => {
      const friday = await cover.getTimetableWorkspace(5);
      expect(friday.cells).toHaveLength(70);
      const filled = friday.cells.filter((c) => c.teacherId).length;
      expect(filled).toBeGreaterThan(0);

      await expectAppError(() => cover.saveTimetable(cashier, { dayOfWeek: 5, cells: friday.cells }), 403, 'FORBIDDEN');

      // Saving the exact same grid succeeds and leaves the day as it was.
      const saved = await cover.saveTimetable(principal, { dayOfWeek: 5, cells: friday.cells });
      expect(saved.cells).toEqual(friday.cells);

      // Force a double-booking: copy one filled cell's teacher into another class in the same period.
      const firstFilled = friday.cells.find((c) => c.teacherId)!;
      const clash = friday.cells.map((c) =>
        c.periodId === firstFilled.periodId && c.classId !== firstFilled.classId && !c.teacherId
          ? { ...c, teacherId: firstFilled.teacherId }
          : c,
      );
      if (clash.filter((c) => c.periodId === firstFilled.periodId && c.teacherId === firstFilled.teacherId).length < 2) {
        const other = clash.find((c) => c.periodId === firstFilled.periodId && c.classId !== firstFilled.classId)!;
        other.teacherId = firstFilled.teacherId;
      }
      await expectAppError(
        () => cover.saveTimetable(principal, { dayOfWeek: 5, cells: clash }),
        409,
        'CONFLICT',
        /two classes in the same period/i,
      );

      // The rejected save did not partially wipe Friday.
      const after = await cover.getTimetableWorkspace(5);
      expect(after.cells).toEqual(friday.cells);

      // Incomplete grids are rejected before touching the timetable.
      await expectAppError(
        () => cover.saveTimetable(principal, { dayOfWeek: 5, cells: friday.cells.slice(0, 10) }),
        422,
        'VALIDATION',
      );
    });
  });
});
