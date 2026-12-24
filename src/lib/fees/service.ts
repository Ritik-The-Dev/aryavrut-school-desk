import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { z } from 'zod';
import { withTransaction } from '@/db';
import { getPool } from '@/db/pool';
import { todayInSchoolTz } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import type { SessionUser, UserRole } from '@/lib/auth/server';
import { computeLedger, planPayment, type ChargeRow, type PostedPayment } from './ledger';
import {
  BOUNCE_CHARGE_PAISE,
  CLASS_LEVELS,
  QUARTERS,
  type Quarter,
} from './policy';
import type {
  AllocationView,
  FeeTrace,
  PaymentMethod,
  ReceiptSummary,
  ReceiptView,
  ReversalKind,
  ReversalRequestStatus,
  ReversalRequestView,
  Student,
  StudentAccount,
  StudentWithDues,
} from './types';

export interface Db {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

interface StudentRow {
  id: string;
  admission_no: string;
  full_name: string;
  class_level: number;
  section: string;
  parent_name: string;
  parent_phone: string;
  sibling_rank: number;
  is_staff_child: boolean;
  transport_opt_in: boolean;
}

const STUDENT_COLUMNS = `
  id, admission_no, full_name, class_level, section, parent_name, parent_phone,
  sibling_rank, is_staff_child, transport_opt_in
`;

function mapStudent(row: StudentRow): Student {
  return {
    id: row.id,
    admissionNo: row.admission_no,
    fullName: row.full_name,
    classLevel: Number(row.class_level),
    section: row.section,
    parentName: row.parent_name,
    parentPhone: row.parent_phone,
    siblingRank: Number(row.sibling_rank),
    isStaffChild: row.is_staff_child,
    transportOptIn: row.transport_opt_in,
  };
}

function n(value: unknown): number {
  return Number(value ?? 0);
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

// ---------------------------------------------------------------------------
// Ledger loading
// ---------------------------------------------------------------------------

interface LedgerInputBundle {
  charges: ChargeRow[];
  postedPayments: PostedPayment[];
}

async function loadLedgerInputs(db: Db, studentIds: string[]): Promise<Map<string, LedgerInputBundle>> {
  const result = new Map<string, LedgerInputBundle>();
  for (const id of studentIds) result.set(id, { charges: [], postedPayments: [] });
  if (studentIds.length === 0) return result;

  const chargeRows = await db.query<{
    id: string;
    student_id: string;
    quarter: number | null;
    kind: 'TUITION' | 'TRANSPORT' | 'BOUNCE';
    amount_paise: string;
    due_date: string;
    effective_date: string;
    description: string;
  }>(
    `SELECT id, student_id, quarter, kind, amount_paise,
            to_char(due_date, 'YYYY-MM-DD') AS due_date,
            to_char(effective_date, 'YYYY-MM-DD') AS effective_date,
            description
       FROM fee_charges
      WHERE student_id = ANY($1::uuid[])
      ORDER BY effective_date, due_date, kind, id`,
    [studentIds],
  );
  for (const row of chargeRows.rows) {
    result.get(row.student_id)?.charges.push({
      id: row.id,
      quarter: row.quarter === null ? null : Number(row.quarter),
      kind: row.kind,
      amountPaise: n(row.amount_paise),
      dueDate: row.due_date,
      effectiveDate: row.effective_date,
      description: row.description,
    });
  }

  // A receipt with an approved reversal is excluded for every date: the
  // reversal is effective as if the payment was never made.
  const paymentRows = await db.query<{
    id: string;
    student_id: string;
    paid_on: string;
    amount_paise: string;
  }>(
    `SELECT p.id, p.student_id, to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, p.amount_paise
       FROM payments p
       LEFT JOIN payment_reversals r ON r.payment_id = p.id
      WHERE p.student_id = ANY($1::uuid[]) AND r.id IS NULL
      ORDER BY p.paid_on, p.id`,
    [studentIds],
  );

  const paymentOwner = new Map<string, string>();
  for (const row of paymentRows.rows) {
    paymentOwner.set(row.id, row.student_id);
    result.get(row.student_id)?.postedPayments.push({
      id: row.id,
      paidOn: row.paid_on,
      amountPaise: n(row.amount_paise),
      allocations: [],
    });
  }

  if (paymentOwner.size > 0) {
    const allocationRows = await db.query<{
      payment_id: string;
      component: 'TUITION' | 'TRANSPORT' | 'LATE_FEE' | 'BOUNCE_FEE';
      quarter: number | null;
      charge_id: string | null;
      amount_paise: string;
    }>(
      `SELECT payment_id, component, quarter, charge_id, amount_paise
         FROM payment_allocations
        WHERE payment_id = ANY($1::uuid[])
        ORDER BY created_at, id`,
      [[...paymentOwner.keys()]],
    );
    for (const alloc of allocationRows.rows) {
      const owner = paymentOwner.get(alloc.payment_id);
      if (!owner) continue;
      const payment = result.get(owner)?.postedPayments.find((p) => p.id === alloc.payment_id);
      payment?.allocations.push({
        component: alloc.component,
        quarter: alloc.quarter === null ? null : Number(alloc.quarter),
        chargeId: alloc.charge_id,
        amountPaise: n(alloc.amount_paise),
      });
    }
  }

  return result;
}

async function loadStudentLedgers(
  db: Db,
  studentIds: string[],
  asOf: string,
): Promise<Map<string, ReturnType<typeof computeLedger>>> {
  const inputs = await loadLedgerInputs(db, studentIds);
  const ledgers = new Map<string, ReturnType<typeof computeLedger>>();
  for (const id of studentIds) {
    const bundle = inputs.get(id) ?? { charges: [], postedPayments: [] };
    ledgers.set(id, computeLedger({ ...bundle, asOf }));
  }
  return ledgers;
}

// ---------------------------------------------------------------------------
// Queries for screens
// ---------------------------------------------------------------------------

export async function getStudentById(db: Db, studentId: string): Promise<Student | null> {
  const result = await db.query<StudentRow>(
    `SELECT ${STUDENT_COLUMNS} FROM students WHERE id = $1 AND active = true`,
    [studentId],
  );
  return result.rows[0] ? mapStudent(result.rows[0]) : null;
}

export async function listStudentsWithDues(options: {
  asOf?: string;
  classLevel?: number | null;
  search?: string;
}): Promise<StudentWithDues[]> {
  const asOf = options.asOf ?? todayInSchoolTz();
  const db = getPool();
  const where = ['active = true'];
  const params: unknown[] = [];
  if (options.classLevel !== null && options.classLevel !== undefined) {
    params.push(options.classLevel);
    where.push(`class_level = $${params.length}`);
  }
  const search = options.search?.trim();
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(full_name ILIKE $${params.length} OR admission_no ILIKE $${params.length} OR parent_phone ILIKE $${params.length} OR parent_name ILIKE $${params.length})`,
    );
  }
  const students = await db.query<StudentRow>(
    `SELECT ${STUDENT_COLUMNS} FROM students WHERE ${where.join(' AND ')}
     ORDER BY class_level, section, full_name`,
    params,
  );
  const mapped = students.rows.map(mapStudent);
  const ledgers = await loadStudentLedgers(
    db,
    mapped.map((s) => s.id),
    asOf,
  );
  return mapped
    .map((student) => {
      const ledger = ledgers.get(student.id)!;
      return {
        ...student,
        ledger,
        totalOutstandingPaise: ledger.totals.totalOutstandingPaise,
        baseOutstandingPaise: ledger.totals.baseOutstandingPaise,
        lateOutstandingPaise: ledger.totals.lateFeeOutstandingPaise,
        bounceOutstandingPaise: ledger.totals.bounceOutstandingPaise,
      };
    })
    .sort((a, b) =>
      a.classLevel === b.classLevel
        ? a.section === b.section
          ? a.fullName.localeCompare(b.fullName)
          : a.section.localeCompare(b.section)
        : a.classLevel - b.classLevel,
    );
}

export interface DuesClassSummary {
  classLevel: number;
  studentCount: number;
  studentsWithDues: number;
  totalOutstandingPaise: number;
  baseOutstandingPaise: number;
  lateOutstandingPaise: number;
  bounceOutstandingPaise: number;
  collectedPaise: number;
}

export interface DuesReport {
  asOf: string;
  rows: StudentWithDues[];
  classSummaries: DuesClassSummary[];
  overall: DuesClassSummary;
}

export async function getDuesReport(options: {
  asOf?: string;
  classLevel?: number | null;
  onlyWithDues?: boolean;
}): Promise<DuesReport> {
  const asOf = options.asOf ?? todayInSchoolTz();
  const all = await listStudentsWithDues({ asOf });
  const rows = all.filter(
    (s) =>
      (options.classLevel === null || options.classLevel === undefined || s.classLevel === options.classLevel) &&
      (options.onlyWithDues === false || s.totalOutstandingPaise > 0),
  );

  const summarize = (group: StudentWithDues[], classLevel = -1): DuesClassSummary => ({
    classLevel,
    studentCount: group.length,
    studentsWithDues: group.filter((s) => s.totalOutstandingPaise > 0).length,
    totalOutstandingPaise: group.reduce((sum, s) => sum + s.totalOutstandingPaise, 0),
    baseOutstandingPaise: group.reduce((sum, s) => sum + s.baseOutstandingPaise, 0),
    lateOutstandingPaise: group.reduce((sum, s) => sum + s.lateOutstandingPaise, 0),
    bounceOutstandingPaise: group.reduce((sum, s) => sum + s.bounceOutstandingPaise, 0),
    collectedPaise: group.reduce((sum, s) => sum + s.ledger.totals.totalPaidPaise, 0),
  });

  const classSummaries = CLASS_LEVELS.map((level) =>
    summarize(
      all.filter((s) => s.classLevel === level),
      level,
    ),
  );
  return { asOf, rows, classSummaries, overall: summarize(rows) };
}

export async function getStudentAccount(
  studentId: string,
  asOf: string = todayInSchoolTz(),
): Promise<StudentAccount | null> {
  const db = getPool();
  const student = await getStudentById(db, studentId);
  if (!student) return null;
  const ledgers = await loadStudentLedgers(db, [studentId], asOf);
  const ledger = ledgers.get(studentId)!;

  const receiptRows = await db.query<{
    id: string;
    receipt_number: string;
    amount_paise: string;
    method: PaymentMethod;
    reference: string | null;
    paid_on: string;
    received_at: Date;
    received_by_name: string;
    reversal_type: ReversalKind | null;
    pending_reversal: boolean;
  }>(
    `SELECT p.id, p.receipt_number, p.amount_paise, p.method, p.reference,
            to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, p.received_at,
            u.full_name AS received_by_name,
            r.reversal_type,
            EXISTS (
              SELECT 1 FROM reversal_requests rr
               WHERE rr.payment_id = p.id AND rr.status = 'PENDING'
            ) AS pending_reversal
       FROM payments p
       JOIN users u ON u.id = p.received_by
       LEFT JOIN payment_reversals r ON r.payment_id = p.id
      WHERE p.student_id = $1
      ORDER BY p.received_at DESC, p.receipt_number DESC`,
    [studentId],
  );
  const receipts: ReceiptSummary[] = receiptRows.rows.map((row) => ({
    id: row.id,
    receiptNumber: row.receipt_number,
    amountPaise: n(row.amount_paise),
    method: row.method,
    reference: row.reference,
    paidOn: row.paid_on,
    receivedAt: iso(row.received_at),
    receivedByName: row.received_by_name,
    status: row.reversal_type ? 'REVERSED' : 'POSTED',
    reversalType: row.reversal_type,
    pendingReversal: row.pending_reversal,
  }));

  const traceChargeRows = await db.query<{
    id: string;
    kind: 'TUITION' | 'TRANSPORT' | 'BOUNCE';
    quarter: number | null;
    description: string;
    amount_paise: string;
  }>(
    `SELECT id, kind, quarter, description, amount_paise
       FROM fee_charges WHERE student_id = $1
      ORDER BY effective_date, due_date, kind, id`,
    [studentId],
  );
  const traceAllocRows = await db.query<{
    charge_id: string;
    payment_id: string;
    receipt_number: string;
    paid_on: string;
    amount_paise: string;
  }>(
    `SELECT a.charge_id, p.id AS payment_id, p.receipt_number,
            to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, a.amount_paise
       FROM payment_allocations a
       JOIN fee_charges c ON c.id = a.charge_id
       JOIN payments p ON p.id = a.payment_id
       LEFT JOIN payment_reversals r ON r.payment_id = p.id
      WHERE c.student_id = $1 AND r.id IS NULL
      ORDER BY p.paid_on, p.receipt_number`,
    [studentId],
  );
  const traces: FeeTrace[] = traceChargeRows.rows.map((charge) => {
    const applied = traceAllocRows.rows
      .filter((a) => a.charge_id === charge.id)
      .map((a) => ({
        receiptId: a.payment_id,
        receiptNumber: a.receipt_number,
        paidOn: a.paid_on,
        amountPaise: n(a.amount_paise),
      }));
    const paidPaise = applied.reduce((sum, a) => sum + a.amountPaise, 0);
    return {
      chargeId: charge.id,
      kind: charge.kind,
      quarter: charge.quarter === null ? null : Number(charge.quarter),
      description: charge.description,
      amountPaise: n(charge.amount_paise),
      paidPaise,
      outstandingPaise: Math.max(0, n(charge.amount_paise) - paidPaise),
      appliedReceipts: applied,
    };
  });

  return { student, ledger, receipts, traces };
}

// ---------------------------------------------------------------------------
// Receipts and reversal requests
// ---------------------------------------------------------------------------

function allocationLabel(component: AllocationView['component'], quarter: number | null): string {
  if (component === 'LATE_FEE') return `Late fee · Q${quarter}`;
  if (component === 'BOUNCE_FEE') return 'Bounced cheque charge';
  return `${component === 'TUITION' ? 'Tuition' : 'Transport'} · Q${quarter}`;
}

interface ReversalRequestJoinRow {
  id: string;
  payment_id: string;
  kind: ReversalKind;
  reason: string;
  status: ReversalRequestStatus;
  requested_at: Date;
  requested_by: string;
  requested_by_name: string;
  decided_at: Date | null;
  decided_by: string | null;
  decided_by_name: string | null;
  decision_note: string | null;
  receipt_number: string;
  amount_paise: string;
  method: PaymentMethod;
  reference: string | null;
  paid_on: string;
  student_id: string;
  student_name: string;
  admission_no: string;
  class_level: number;
  section: string;
}

function mapReversalRequest(row: ReversalRequestJoinRow): ReversalRequestView {
  return {
    id: row.id,
    paymentId: row.payment_id,
    receiptNumber: row.receipt_number,
    kind: row.kind,
    reason: row.reason,
    status: row.status,
    requestedAt: iso(row.requested_at),
    requestedBy: { id: row.requested_by, fullName: row.requested_by_name },
    decidedAt: row.decided_at ? iso(row.decided_at) : null,
    decidedBy: row.decided_by ? { id: row.decided_by, fullName: row.decided_by_name ?? '' } : null,
    decisionNote: row.decision_note,
    student: {
      id: row.student_id,
      fullName: row.student_name,
      admissionNo: row.admission_no,
      classLevel: Number(row.class_level),
      section: row.section,
    },
    amountPaise: n(row.amount_paise),
    method: row.method,
    reference: row.reference,
    paidOn: row.paid_on,
  };
}

const REVERSAL_REQUEST_SELECT = `
  SELECT rr.id, rr.payment_id, rr.kind, rr.reason, rr.status, rr.requested_at,
         rr.requested_by, req.full_name AS requested_by_name,
         rr.decided_at, rr.decided_by, dec.full_name AS decided_by_name, rr.decision_note,
         p.receipt_number, p.amount_paise, p.method, p.reference,
         to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on,
         s.id AS student_id, s.full_name AS student_name, s.admission_no,
         s.class_level, s.section
    FROM reversal_requests rr
    JOIN payments p ON p.id = rr.payment_id
    JOIN students s ON s.id = p.student_id
    JOIN users req ON req.id = rr.requested_by
    LEFT JOIN users dec ON dec.id = rr.decided_by
`;

export async function getReceiptById(receiptId: string, db: Db = getPool()): Promise<ReceiptView | null> {
  const result = await db.query<{
    id: string;
    receipt_number: string;
    amount_paise: string;
    method: PaymentMethod;
    reference: string | null;
    paid_on: string;
    received_at: Date;
    received_by: string;
    received_by_name: string;
    student_id: string;
    admission_no: string;
    full_name: string;
    class_level: number;
    section: string;
    parent_name: string;
    parent_phone: string;
    sibling_rank: number;
    is_staff_child: boolean;
    transport_opt_in: boolean;
    reversal_id: string | null;
    reversal_type: ReversalKind | null;
    reversal_reason: string | null;
    reversal_at: Date | null;
    reversal_by: string | null;
    reversal_by_name: string | null;
  }>(
    `SELECT p.id, p.receipt_number, p.amount_paise, p.method, p.reference,
            to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, p.received_at,
            p.received_by, u.full_name AS received_by_name,
            s.id AS student_id, s.admission_no, s.full_name, s.class_level, s.section,
            s.parent_name, s.parent_phone, s.sibling_rank, s.is_staff_child, s.transport_opt_in,
            r.id AS reversal_id, r.reversal_type, r.reason AS reversal_reason,
            r.approved_at AS reversal_at, r.approved_by AS reversal_by,
            ru.full_name AS reversal_by_name
       FROM payments p
       JOIN users u ON u.id = p.received_by
       JOIN students s ON s.id = p.student_id
       LEFT JOIN payment_reversals r ON r.payment_id = p.id
       LEFT JOIN users ru ON ru.id = r.approved_by
      WHERE p.id = $1`,
    [receiptId],
  );
  const row = result.rows[0];
  if (!row) return null;

  const allocRows = await db.query<{
    component: AllocationView['component'];
    quarter: number | null;
    charge_id: string | null;
    amount_paise: string;
    charge_description: string | null;
  }>(
    `SELECT a.component, a.quarter, a.charge_id, a.amount_paise, c.description AS charge_description
       FROM payment_allocations a
       LEFT JOIN fee_charges c ON c.id = a.charge_id
      WHERE a.payment_id = $1
      ORDER BY a.quarter NULLS LAST,
               CASE a.component
                 WHEN 'TUITION' THEN 1
                 WHEN 'TRANSPORT' THEN 2
                 WHEN 'LATE_FEE' THEN 3
                 ELSE 4
               END,
               a.created_at, a.id`,
    [receiptId],
  );
  const allocations: AllocationView[] = allocRows.rows.map((a) => ({
    component: a.component,
    quarter: a.quarter === null ? null : Number(a.quarter),
    chargeId: a.charge_id,
    amountPaise: n(a.amount_paise),
    label: allocationLabel(a.component, a.quarter === null ? null : Number(a.quarter)),
    detail: a.charge_description,
  }));

  const requestResult = await db.query<ReversalRequestJoinRow>(
    `${REVERSAL_REQUEST_SELECT} WHERE rr.payment_id = $1 ORDER BY rr.requested_at DESC LIMIT 1`,
    [receiptId],
  );
  const latestRequest = requestResult.rows[0] ? mapReversalRequest(requestResult.rows[0]) : null;

  return {
    id: row.id,
    receiptNumber: row.receipt_number,
    student: {
      id: row.student_id,
      admissionNo: row.admission_no,
      fullName: row.full_name,
      classLevel: Number(row.class_level),
      section: row.section,
      parentName: row.parent_name,
      parentPhone: row.parent_phone,
      siblingRank: Number(row.sibling_rank),
      isStaffChild: row.is_staff_child,
      transportOptIn: row.transport_opt_in,
    },
    amountPaise: n(row.amount_paise),
    method: row.method,
    reference: row.reference,
    paidOn: row.paid_on,
    receivedAt: iso(row.received_at),
    receivedBy: { id: row.received_by, fullName: row.received_by_name },
    status: row.reversal_id ? 'REVERSED' : 'POSTED',
    reversal:
      row.reversal_id && row.reversal_type && row.reversal_at && row.reversal_by
        ? {
            id: row.reversal_id,
            type: row.reversal_type,
            reason: row.reversal_reason ?? '',
            approvedAt: iso(row.reversal_at),
            approvedBy: { id: row.reversal_by, fullName: row.reversal_by_name ?? '' },
          }
        : null,
    latestRequest,
    allocations,
    totalLateFeePaidPaise: allocations
      .filter((a) => a.component === 'LATE_FEE')
      .reduce((sum, a) => sum + a.amountPaise, 0),
  };
}

export async function listReversalRequests(): Promise<ReversalRequestView[]> {
  const result = await getPool().query<ReversalRequestJoinRow>(
    `${REVERSAL_REQUEST_SELECT}
     ORDER BY CASE WHEN rr.status = 'PENDING' THEN 0 ELSE 1 END, rr.requested_at DESC`,
  );
  return result.rows.map(mapReversalRequest);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function assertRole(actor: Pick<SessionUser, 'role'>, role: UserRole): void {
  if (actor.role !== role) {
    throw new AppError(403, 'FORBIDDEN', `Only the ${role.toLowerCase()} can perform this action.`);
  }
}

const createPaymentSchema = z
  .object({
    studentId: z.string().uuid(),
    amountPaise: z.number().int().positive().max(100_000_000),
    method: z.enum(['CASH', 'UPI', 'CARD', 'CHEQUE']),
    reference: z.string().trim().max(80).optional().nullable(),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .superRefine((value, ctx) => {
    if (value.method === 'CHEQUE' && (!value.reference || value.reference.length < 3)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reference'],
        message: 'Cheque number / bank reference is required for cheque payments.',
      });
    }
  });

export type CreatePaymentInput = z.input<typeof createPaymentSchema>;

export interface CreatePaymentResult {
  receiptId: string;
  receiptNumber: string;
  replayed: boolean;
}

function paymentFingerprint(input: {
  studentId: string;
  amountPaise: number;
  method: PaymentMethod;
  reference: string | null;
}): string {
  // Deliberately excludes paidOn so a retry after midnight still returns the
  // original receipt rather than failing or recording a second payment.
  return [input.studentId, input.amountPaise, input.method, input.reference ?? ''].join('|');
}

/**
 * Records a payment. Only a cashier may call this. The whole operation runs in
 * one transaction and is idempotent per (cashier, Idempotency-Key).
 */
export async function createPayment(
  actor: Pick<SessionUser, 'id' | 'role'>,
  rawInput: CreatePaymentInput,
  options: { today?: string; now?: Date } = {},
): Promise<CreatePaymentResult> {
  assertRole(actor, 'CASHIER');
  const parsed = createPaymentSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION',
      parsed.error.issues[0]?.message ?? 'Invalid payment details.',
      parsed.error.flatten(),
    );
  }
  const input = parsed.data;
  const reference = input.reference?.trim() || null;
  const paidOn = options.today ?? todayInSchoolTz(options.now);
  const fingerprint = paymentFingerprint({
    studentId: input.studentId,
    amountPaise: input.amountPaise,
    method: input.method,
    reference,
  });

  return withTransaction(async (client) => {
    // Serialise retries for the same cashier + key before checking for an existing receipt.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `payment:${actor.id}:${input.idempotencyKey}`,
    ]);

    const existing = await client.query<{
      id: string;
      receipt_number: string;
      request_fingerprint: string;
    }>(
      `SELECT id, receipt_number, request_fingerprint
         FROM payments WHERE received_by = $1 AND idempotency_key = $2`,
      [actor.id, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].request_fingerprint !== fingerprint) {
        throw new AppError(
          409,
          'IDEMPOTENCY_MISMATCH',
          'This payment attempt key was already used for different payment details.',
        );
      }
      return {
        receiptId: existing.rows[0].id,
        receiptNumber: existing.rows[0].receipt_number,
        replayed: true,
      };
    }

    const studentLock = await client.query<{ id: string }>(
      'SELECT id FROM students WHERE id = $1 AND active = true FOR UPDATE',
      [input.studentId],
    );
    if (!studentLock.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Student not found.');
    }

    const ledgerInputs = await loadLedgerInputs(client, [input.studentId]);
    const bundle = ledgerInputs.get(input.studentId)!;
    const ledger = computeLedger({ ...bundle, asOf: paidOn });
    const plan = planPayment(ledger, input.amountPaise);
    if (!plan.ok) {
      throw new AppError(422, plan.code, plan.message);
    }

    const academicYear = await client.query<{ id: string }>(
      'SELECT id FROM academic_years WHERE is_current = true LIMIT 1',
    );
    if (!academicYear.rows[0]) {
      throw new AppError(500, 'INVALID_STATE', 'No current academic year is configured.');
    }

    const inserted = await client.query<{ id: string; receipt_number: string }>(
      `INSERT INTO payments
         (student_id, academic_year_id, amount_paise, method, reference, paid_on,
          received_by, idempotency_key, request_fingerprint)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9)
       RETURNING id, receipt_number`,
      [
        input.studentId,
        academicYear.rows[0].id,
        input.amountPaise,
        input.method,
        reference,
        paidOn,
        actor.id,
        input.idempotencyKey,
        fingerprint,
      ],
    );
    const payment = inserted.rows[0];

    for (const allocation of plan.allocations) {
      await client.query(
        `INSERT INTO payment_allocations
           (payment_id, student_id, academic_year_id, quarter, component, charge_id, amount_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          payment.id,
          input.studentId,
          academicYear.rows[0].id,
          allocation.quarter,
          allocation.component,
          allocation.chargeId,
          allocation.amountPaise,
        ],
      );
    }

    return { receiptId: payment.id, receiptNumber: payment.receipt_number, replayed: false };
  });
}

const reversalRequestSchema = z.object({
  kind: z.enum(['REVERSAL', 'BOUNCED']),
  reason: z.string().trim().min(5, 'Give a short reason (at least 5 characters).').max(500),
});

export type ReversalRequestInput = z.input<typeof reversalRequestSchema>;

/** Cashier submits a reversal request. It does not change the ledger until approved. */
export async function createReversalRequest(
  actor: Pick<SessionUser, 'id' | 'role'>,
  paymentId: string,
  rawInput: ReversalRequestInput,
): Promise<ReversalRequestView> {
  assertRole(actor, 'CASHIER');
  if (!z.string().uuid().safeParse(paymentId).success) {
    throw new AppError(404, 'NOT_FOUND', 'Receipt not found.');
  }
  const parsed = reversalRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(422, 'VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid request.');
  }
  const input = parsed.data;

  const requestId = await withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`reversal:${paymentId}`]);
    const payment = await client.query<{ id: string }>('SELECT id FROM payments WHERE id = $1', [paymentId]);
    if (!payment.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Receipt not found.');

    const reversed = await client.query('SELECT 1 FROM payment_reversals WHERE payment_id = $1', [paymentId]);
    if (reversed.rows[0]) {
      throw new AppError(409, 'INVALID_STATE', 'This receipt has already been reversed.');
    }
    const pending = await client.query(
      `SELECT 1 FROM reversal_requests WHERE payment_id = $1 AND status = 'PENDING'`,
      [paymentId],
    );
    if (pending.rows[0]) {
      throw new AppError(409, 'INVALID_STATE', 'A reversal request is already pending for this receipt.');
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO reversal_requests (payment_id, kind, reason, requested_by)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [paymentId, input.kind, input.reason, actor.id],
    );
    return inserted.rows[0].id;
  });

  const result = await getPool().query<ReversalRequestJoinRow>(
    `${REVERSAL_REQUEST_SELECT} WHERE rr.id = $1`,
    [requestId],
  );
  return mapReversalRequest(result.rows[0]);
}

const decisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(500).optional().nullable(),
});

export type ReversalDecisionInput = z.input<typeof decisionSchema>;

export interface ReversalDecisionResult {
  requestId: string;
  paymentId: string;
  status: 'APPROVED' | 'REJECTED';
  reversalId: string | null;
  bounceChargeId: string | null;
}

/**
 * Principal approves or rejects a pending reversal request. Approval inserts an
 * append-only payment_reversals row (and, for a bounced cheque, a ₹500 charge).
 * The original receipt row is never updated or deleted.
 */
export async function decideReversalRequest(
  actor: Pick<SessionUser, 'id' | 'role'>,
  requestId: string,
  rawInput: ReversalDecisionInput,
  options: { today?: string; now?: Date } = {},
): Promise<ReversalDecisionResult> {
  assertRole(actor, 'PRINCIPAL');
  if (!z.string().uuid().safeParse(requestId).success) {
    throw new AppError(404, 'NOT_FOUND', 'Reversal request not found.');
  }
  const parsed = decisionSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(422, 'VALIDATION', 'Invalid decision.');
  }
  const { decision } = parsed.data;
  const note = parsed.data.note?.trim() || null;
  if (decision === 'REJECT' && (!note || note.length < 3)) {
    throw new AppError(422, 'VALIDATION', 'Add a short note explaining the rejection.');
  }
  const today = options.today ?? todayInSchoolTz(options.now);

  return withTransaction(async (client) => {
    const requestResult = await client.query<{
      id: string;
      payment_id: string;
      kind: ReversalKind;
      reason: string;
      status: ReversalRequestStatus;
      student_id: string;
      academic_year_id: string;
      receipt_number: string;
    }>(
      `SELECT rr.id, rr.payment_id, rr.kind, rr.reason, rr.status,
              p.student_id, p.academic_year_id, p.receipt_number
         FROM reversal_requests rr
         JOIN payments p ON p.id = rr.payment_id
        WHERE rr.id = $1
        FOR UPDATE OF rr`,
      [requestId],
    );
    const request = requestResult.rows[0];
    if (!request) throw new AppError(404, 'NOT_FOUND', 'Reversal request not found.');
    if (request.status !== 'PENDING') {
      throw new AppError(409, 'INVALID_STATE', 'This request has already been decided.');
    }

    if (decision === 'REJECT') {
      await client.query(
        `UPDATE reversal_requests
            SET status = 'REJECTED', decided_by = $2, decided_at = now(), decision_note = $3
          WHERE id = $1`,
        [requestId, actor.id, note],
      );
      return {
        requestId,
        paymentId: request.payment_id,
        status: 'REJECTED' as const,
        reversalId: null,
        bounceChargeId: null,
      };
    }

    // Serialise with payment recording for the same student before re-checking state.
    await client.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [request.student_id]);
    const alreadyReversed = await client.query('SELECT 1 FROM payment_reversals WHERE payment_id = $1', [
      request.payment_id,
    ]);
    if (alreadyReversed.rows[0]) {
      throw new AppError(409, 'INVALID_STATE', 'This receipt has already been reversed.');
    }

    const reversal = await client.query<{ id: string }>(
      `INSERT INTO payment_reversals (payment_id, request_id, reversal_type, reason, approved_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [request.payment_id, request.id, request.kind, request.reason, actor.id],
    );
    const reversalId = reversal.rows[0].id;

    let bounceChargeId: string | null = null;
    if (request.kind === 'BOUNCED') {
      const charge = await client.query<{ id: string }>(
        `INSERT INTO fee_charges
           (student_id, academic_year_id, quarter, kind, amount_paise, due_date, effective_date,
            description, source_reversal_id)
         VALUES ($1, $2, NULL, 'BOUNCE', $3, $4::date, $4::date, $5, $6)
         RETURNING id`,
        [
          request.student_id,
          request.academic_year_id,
          BOUNCE_CHARGE_PAISE,
          today,
          `Bounced cheque charge · Receipt ${request.receipt_number}`,
          reversalId,
        ],
      );
      bounceChargeId = charge.rows[0].id;
    }

    await client.query(
      `UPDATE reversal_requests
          SET status = 'APPROVED', decided_by = $2, decided_at = now(), decision_note = $3
        WHERE id = $1`,
      [requestId, actor.id, note],
    );

    return {
      requestId,
      paymentId: request.payment_id,
      status: 'APPROVED' as const,
      reversalId,
      bounceChargeId,
    };
  });
}

// ---------------------------------------------------------------------------
// Small reporting helpers used by dashboards
// ---------------------------------------------------------------------------

export async function getDeskStats(asOf: string = todayInSchoolTz()): Promise<{
  students: number;
  studentsWithDues: number;
  totalOutstandingPaise: number;
  collectedTodayPaise: number;
  receiptsToday: number;
  pendingReversals: number;
}> {
  const db = getPool();
  const [studentCount, ledgers, todayRow, pendingRow] = await Promise.all([
    db.query<{ count: string }>('SELECT count(*) FROM students WHERE active = true'),
    loadAllTotals(db, asOf),
    db.query<{ total: string; count: string }>(
      `SELECT COALESCE(sum(p.amount_paise), 0) AS total, count(*) AS count
         FROM payments p
         LEFT JOIN payment_reversals r ON r.payment_id = p.id
        WHERE p.paid_on = $1::date AND r.id IS NULL`,
      [asOf],
    ),
    db.query<{ count: string }>(`SELECT count(*) FROM reversal_requests WHERE status = 'PENDING'`),
  ]);
  return {
    students: n(studentCount.rows[0]?.count),
    studentsWithDues: ledgers.studentsWithDues,
    totalOutstandingPaise: ledgers.totalOutstandingPaise,
    collectedTodayPaise: n(todayRow.rows[0]?.total),
    receiptsToday: n(todayRow.rows[0]?.count),
    pendingReversals: n(pendingRow.rows[0]?.count),
  };
}

async function loadAllTotals(
  db: Db,
  asOf: string,
): Promise<{ studentsWithDues: number; totalOutstandingPaise: number }> {
  const students = await db.query<{ id: string }>('SELECT id FROM students WHERE active = true');
  const ids = students.rows.map((r) => r.id);
  const ledgers = await loadStudentLedgers(db, ids, asOf);
  let studentsWithDues = 0;
  let totalOutstandingPaise = 0;
  for (const ledger of ledgers.values()) {
    if (ledger.totals.totalOutstandingPaise > 0) studentsWithDues += 1;
    totalOutstandingPaise += ledger.totals.totalOutstandingPaise;
  }
  return { studentsWithDues, totalOutstandingPaise };
}

export function quarterLabel(quarter: number | null): string {
  const q = QUARTERS.find((item) => item === quarter) as Quarter | undefined;
  return q ? `Q${q}` : '';
}

export type { PoolClient };
