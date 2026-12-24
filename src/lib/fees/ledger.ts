import { diffDays } from '@/lib/dates';
import {
  LATE_FEE_CAP_PAISE,
  LATE_FEE_PER_DAY_PAISE,
  QUARTERS,
  QUARTER_DUE_DATES,
  type Quarter,
} from './policy';

export type FeeComponent = 'TUITION' | 'TRANSPORT' | 'LATE_FEE' | 'BOUNCE_FEE';
export type ChargeKind = 'TUITION' | 'TRANSPORT' | 'BOUNCE';

export interface ChargeRow {
  id: string;
  quarter: number | null;
  kind: ChargeKind;
  amountPaise: number;
  dueDate: string;
  effectiveDate: string;
  description: string;
}

export interface AllocationRow {
  component: FeeComponent;
  quarter: number | null;
  chargeId: string | null;
  amountPaise: number;
}

/** A posted (not reversed) payment effective on its paidOn date. */
export interface PostedPayment {
  id: string;
  paidOn: string;
  amountPaise: number;
  allocations: AllocationRow[];
}

export interface ChargeLine {
  chargeId: string;
  kind: ChargeKind;
  quarter: number | null;
  description: string;
  dueDate: string;
  effectiveDate: string;
  amountPaise: number;
  paidPaise: number;
  outstandingPaise: number;
}

export interface QuarterLedger {
  quarter: Quarter;
  dueDate: string;
  /** True once at least one base charge for this quarter is effective on/asOf. */
  effective: boolean;
  /** Charges for this quarter including quarters not yet due. */
  scheduledBasePaise: number;
  baseDuePaise: number;
  basePaidPaise: number;
  baseOutstandingPaise: number;
  tuitionOutstandingPaise: number;
  transportOutstandingPaise: number;
  /** Days counted through the settlement date, or through asOf if still unpaid. */
  lateFeeDays: number;
  lateFeeAssessedPaise: number;
  lateFeePaidPaise: number;
  lateFeeOutstandingPaise: number;
  totalOutstandingPaise: number;
  settledOn: string | null;
}

export interface BounceLedger {
  chargeId: string;
  description: string;
  dueDate: string;
  effectiveDate: string;
  amountPaise: number;
  paidPaise: number;
  outstandingPaise: number;
}

export interface Ledger {
  asOf: string;
  quarters: QuarterLedger[];
  bounceCharges: BounceLedger[];
  charges: ChargeLine[];
  totals: {
    scheduledBasePaise: number;
    baseDuePaise: number;
    basePaidPaise: number;
    baseOutstandingPaise: number;
    lateFeeAssessedPaise: number;
    lateFeePaidPaise: number;
    lateFeeOutstandingPaise: number;
    bounceDuePaise: number;
    bouncePaidPaise: number;
    bounceOutstandingPaise: number;
    totalPaidPaise: number;
    totalOutstandingPaise: number;
  };
}

export interface FeeLedgerInput {
  charges: ChargeRow[];
  /** Only posted payments: caller must exclude receipts with an approved reversal. */
  postedPayments: PostedPayment[];
  asOf: string;
}

function asQuarter(value: number | null): Quarter | null {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : null;
}

/**
 * Rebuild a student's fee position for any calendar date from the charge and
 * payment ledgers. Nothing here is stored as a mutable balance.
 *
 * Late fee for a quarter:
 *   min(₹1,000, ₹50 × late days)
 * where late days = max(0, days from due date to settlement date or asOf).
 * Once the quarter's tuition + transport total is fully paid, the settlement
 * date is frozen on the date the final rupee of that total was allocated.
 */
export function computeLedger(input: FeeLedgerInput, asOfOverride?: string): Ledger {
  const asOf = asOfOverride ?? input.asOf;
  const postedPayments = input.postedPayments
    .filter((p) => p.paidOn <= asOf)
    .slice()
    .sort((a, b) => (a.paidOn === b.paidOn ? a.id.localeCompare(b.id) : a.paidOn.localeCompare(b.paidOn)));

  const paidByCharge = new Map<string, number>();
  for (const payment of postedPayments) {
    for (const allocation of payment.allocations) {
      if (!allocation.chargeId) continue;
      paidByCharge.set(
        allocation.chargeId,
        (paidByCharge.get(allocation.chargeId) ?? 0) + allocation.amountPaise,
      );
    }
  }

  const allBaseCharges = input.charges.filter(
    (c): c is ChargeRow & { quarter: Quarter } =>
      (c.kind === 'TUITION' || c.kind === 'TRANSPORT') && asQuarter(c.quarter) !== null,
  );
  const effectiveCharges = input.charges
    .filter((c) => c.effectiveDate <= asOf)
    .sort((a, b) =>
      a.effectiveDate === b.effectiveDate
        ? a.dueDate === b.dueDate
          ? a.id.localeCompare(b.id)
          : a.dueDate.localeCompare(b.dueDate)
        : a.effectiveDate.localeCompare(b.effectiveDate),
    );

  const chargeLines: ChargeLine[] = effectiveCharges.map((charge) => {
    const paidPaise = charge.kind === 'BOUNCE' ? (paidByCharge.get(charge.id) ?? 0) : (paidByCharge.get(charge.id) ?? 0);
    return {
      chargeId: charge.id,
      kind: charge.kind,
      quarter: charge.quarter,
      description: charge.description,
      dueDate: charge.dueDate,
      effectiveDate: charge.effectiveDate,
      amountPaise: charge.amountPaise,
      paidPaise,
      outstandingPaise: Math.max(0, charge.amountPaise - paidPaise),
    };
  });

  const quarters: QuarterLedger[] = QUARTERS.map((quarter) => {
    const allForQuarter = allBaseCharges.filter((c) => c.quarter === quarter);
    const dueForQuarter = allForQuarter.filter((c) => c.effectiveDate <= asOf);
    const dueDate =
      dueForQuarter[0]?.dueDate ?? allForQuarter[0]?.dueDate ?? QUARTER_DUE_DATES[quarter];
    const scheduledBasePaise = allForQuarter.reduce((sum, c) => sum + c.amountPaise, 0);
    const baseDuePaise = dueForQuarter.reduce((sum, c) => sum + c.amountPaise, 0);
    const effective = dueForQuarter.length > 0;

    const linesForQuarter = chargeLines.filter(
      (line) => line.quarter === quarter && (line.kind === 'TUITION' || line.kind === 'TRANSPORT'),
    );
    const tuitionOutstandingPaise = linesForQuarter
      .filter((line) => line.kind === 'TUITION')
      .reduce((sum, line) => sum + line.outstandingPaise, 0);
    const transportOutstandingPaise = linesForQuarter
      .filter((line) => line.kind === 'TRANSPORT')
      .reduce((sum, line) => sum + line.outstandingPaise, 0);
    const baseOutstandingPaise = tuitionOutstandingPaise + transportOutstandingPaise;

    let basePaidPaise = 0;
    let settledOn: string | null = null;
    let cumulative = 0;
    for (const payment of postedPayments) {
      const baseForQuarter = payment.allocations
        .filter((a) => (a.component === 'TUITION' || a.component === 'TRANSPORT') && a.quarter === quarter)
        .reduce((sum, a) => sum + a.amountPaise, 0);
      if (baseForQuarter === 0) continue;
      basePaidPaise += baseForQuarter;
      if (settledOn === null) {
        cumulative += baseForQuarter;
        if (baseDuePaise > 0 && cumulative >= baseDuePaise) settledOn = payment.paidOn;
      }
    }
    if (settledOn === null && baseDuePaise === 0 && effective) settledOn = asOf;

    // A quarter is settled only when its effective base charges have no outstanding.
    if (baseOutstandingPaise > 0) settledOn = null;

    const lateFeePaidPaise = postedPayments.reduce(
      (sum, payment) =>
        sum +
        payment.allocations
          .filter((a) => a.component === 'LATE_FEE' && a.quarter === quarter)
          .reduce((s, a) => s + a.amountPaise, 0),
      0,
    );

    let lateFeeDays = 0;
    let lateFeeAssessedPaise = 0;
    if (effective && baseDuePaise > 0) {
      const throughDate = settledOn ?? asOf;
      lateFeeDays = Math.max(0, diffDays(dueDate, throughDate));
      lateFeeAssessedPaise = Math.min(
        LATE_FEE_CAP_PAISE,
        LATE_FEE_PER_DAY_PAISE * lateFeeDays,
      );
    }
    const lateFeeOutstandingPaise = Math.max(0, lateFeeAssessedPaise - lateFeePaidPaise);

    return {
      quarter,
      dueDate,
      effective,
      scheduledBasePaise,
      baseDuePaise,
      basePaidPaise,
      baseOutstandingPaise,
      tuitionOutstandingPaise,
      transportOutstandingPaise,
      lateFeeDays,
      lateFeeAssessedPaise,
      lateFeePaidPaise,
      lateFeeOutstandingPaise,
      totalOutstandingPaise: baseOutstandingPaise + lateFeeOutstandingPaise,
      settledOn,
    };
  });

  const bounceCharges: BounceLedger[] = chargeLines
    .filter((line) => line.kind === 'BOUNCE')
    .map((line) => ({
      chargeId: line.chargeId,
      description: line.description,
      dueDate: line.dueDate,
      effectiveDate: line.effectiveDate,
      amountPaise: line.amountPaise,
      paidPaise: line.paidPaise,
      outstandingPaise: line.outstandingPaise,
    }));

  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

  return {
    asOf,
    quarters,
    bounceCharges,
    charges: chargeLines,
    totals: {
      scheduledBasePaise: sum(quarters.map((q) => q.scheduledBasePaise)),
      baseDuePaise: sum(quarters.map((q) => q.baseDuePaise)),
      basePaidPaise: sum(quarters.map((q) => q.basePaidPaise)),
      baseOutstandingPaise: sum(quarters.map((q) => q.baseOutstandingPaise)),
      lateFeeAssessedPaise: sum(quarters.map((q) => q.lateFeeAssessedPaise)),
      lateFeePaidPaise: sum(quarters.map((q) => q.lateFeePaidPaise)),
      lateFeeOutstandingPaise: sum(quarters.map((q) => q.lateFeeOutstandingPaise)),
      bounceDuePaise: sum(bounceCharges.map((b) => b.amountPaise)),
      bouncePaidPaise: sum(bounceCharges.map((b) => b.paidPaise)),
      bounceOutstandingPaise: sum(bounceCharges.map((b) => b.outstandingPaise)),
      totalPaidPaise:
        sum(quarters.map((q) => q.basePaidPaise + q.lateFeePaidPaise)) +
        sum(bounceCharges.map((b) => b.paidPaise)),
      totalOutstandingPaise:
        sum(quarters.map((q) => q.totalOutstandingPaise)) +
        sum(bounceCharges.map((b) => b.outstandingPaise)),
    },
  };
}

export interface PlannedAllocation {
  component: FeeComponent;
  quarter: number | null;
  chargeId: string | null;
  amountPaise: number;
  label: string;
}

export type PaymentPlanResult =
  | { ok: true; amountPaise: number; allocations: PlannedAllocation[] }
  | { ok: false; code: 'INVALID_AMOUNT' | 'NO_DUES' | 'EXCEEDS_DUES'; message: string };

const COMPONENT_LABELS: Record<FeeComponent, string> = {
  TUITION: 'Tuition',
  TRANSPORT: 'Transport',
  LATE_FEE: 'Late fee',
  BOUNCE_FEE: 'Bounced cheque charge',
};

function allocationLabel(component: FeeComponent, quarter: number | null): string {
  if (component === 'LATE_FEE') return `Late fee · Q${quarter}`;
  if (component === 'BOUNCE_FEE') return 'Bounced cheque charge';
  return `${COMPONENT_LABELS[component]} · Q${quarter}`;
}

/**
 * Deterministic part-payment waterfall:
 *   1. Tuition and transport, oldest quarter first (tuition before transport).
 *   2. Late fee, oldest quarter first.
 *   3. Bounced cheque charges, oldest first.
 *
 * Fees come before penalties so a parent's rupee retires the principal fee and
 * stops the late-fee clock as early as possible. Every paise is allocated; an
 * amount above total dues is rejected rather than held as an unallocated credit.
 */
export function planPayment(ledger: Ledger, amountPaise: number): PaymentPlanResult {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    return { ok: false, code: 'INVALID_AMOUNT', message: 'Enter a payment amount greater than zero.' };
  }
  if (ledger.totals.totalOutstandingPaise <= 0) {
    return { ok: false, code: 'NO_DUES', message: 'There are no dues outstanding as of today.' };
  }
  if (amountPaise > ledger.totals.totalOutstandingPaise) {
    return {
      ok: false,
      code: 'EXCEEDS_DUES',
      message: 'Payment cannot exceed the total dues outstanding today.',
    };
  }

  let remaining = amountPaise;
  const allocations: PlannedAllocation[] = [];
  const push = (component: FeeComponent, quarter: number | null, chargeId: string | null, amount: number) => {
    if (amount <= 0) return;
    allocations.push({
      component,
      quarter,
      chargeId,
      amountPaise: amount,
      label: allocationLabel(component, quarter),
    });
    remaining -= amount;
  };

  // 1. Principal fees: oldest quarter first, and within each quarter tuition
  //    before transport. A later quarter's tuition never jumps ahead of an
  //    earlier quarter's transport: the oldest unpaid quarter is cleared first.
  for (const quarter of QUARTERS) {
    if (remaining <= 0) break;
    for (const kind of ['TUITION', 'TRANSPORT'] as const) {
      if (remaining <= 0) break;
      for (const line of ledger.charges) {
        if (remaining <= 0) break;
        if (line.kind !== kind || line.quarter !== quarter || line.outstandingPaise <= 0) continue;
        push(kind, quarter, line.chargeId, Math.min(remaining, line.outstandingPaise));
      }
    }
  }

  // 2. Late fees, oldest quarter first.
  for (const quarter of [...QUARTERS].sort((a, b) => a - b)) {
    if (remaining <= 0) break;
    const q = ledger.quarters.find((row) => row.quarter === quarter);
    if (!q || q.lateFeeOutstandingPaise <= 0) continue;
    push('LATE_FEE', quarter, null, Math.min(remaining, q.lateFeeOutstandingPaise));
  }

  // 3. Bounced cheque charges, oldest effective date first.
  const bounce = ledger.bounceCharges
    .filter((b) => b.outstandingPaise > 0)
    .slice()
    .sort((a, b) =>
      a.effectiveDate === b.effectiveDate
        ? a.chargeId.localeCompare(b.chargeId)
        : a.effectiveDate.localeCompare(b.effectiveDate),
    );
  for (const charge of bounce) {
    if (remaining <= 0) break;
    push('BOUNCE_FEE', null, charge.chargeId, Math.min(remaining, charge.outstandingPaise));
  }

  if (remaining !== 0) {
    return {
      ok: false,
      code: 'EXCEEDS_DUES',
      message: 'Payment could not be fully allocated against outstanding dues.',
    };
  }
  return { ok: true, amountPaise, allocations };
}

export function summarizePlan(allocations: Pick<AllocationRow, 'component' | 'amountPaise'>[]): {
  feesPaise: number;
  lateFeePaise: number;
  bouncePaise: number;
} {
  let feesPaise = 0;
  let lateFeePaise = 0;
  let bouncePaise = 0;
  for (const a of allocations) {
    if (a.component === 'TUITION' || a.component === 'TRANSPORT') feesPaise += a.amountPaise;
    else if (a.component === 'LATE_FEE') lateFeePaise += a.amountPaise;
    else bouncePaise += a.amountPaise;
  }
  return { feesPaise, lateFeePaise, bouncePaise };
}
