export type Quarter = 1 | 2 | 3 | 4;

export const ACADEMIC_YEAR = {
  label: '2026–27',
  startDate: '2026-04-01',
  endDate: '2027-03-31',
} as const;

/** Quarter due dates for academic year 2026–27. */
export const QUARTER_DUE_DATES: Record<Quarter, string> = {
  1: '2026-04-10',
  2: '2026-07-10',
  3: '2026-10-10',
  4: '2027-01-10',
};

/**
 * A quarter is invoiced from the first day of that quarter. It is payable from
 * this date (so parents can pay before the 10th), but late fee only starts the
 * day after the due date.
 */
export const QUARTER_START_DATES: Record<Quarter, string> = {
  1: '2026-04-01',
  2: '2026-07-01',
  3: '2026-10-01',
  4: '2027-01-01',
};

export const QUARTERS: Quarter[] = [1, 2, 3, 4];

export const QUARTER_LABELS: Record<Quarter, string> = {
  1: 'Q1 · Apr–Jun',
  2: 'Q2 · Jul–Sep',
  3: 'Q3 · Oct–Dec',
  4: 'Q4 · Jan–Mar',
};

export const TRANSPORT_PER_QUARTER_PAISE = 300_000;

/** Late fee: ₹50 per late day, capped at ₹1,000 per quarter. */
export const LATE_FEE_PER_DAY_PAISE = 5_000;
export const LATE_FEE_CAP_PAISE = 100_000;

/** Bounced cheque charge: ₹500, created when a bounced reversal is approved. */
export const BOUNCE_CHARGE_PAISE = 50_000;

export const CLASS_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export function classLabel(level: number): string {
  if (level <= 0) return 'Nursery';
  return `Class ${level}`;
}

export function classShortLabel(level: number): string {
  if (level <= 0) return 'NUR';
  return `C${String(level).padStart(2, '0')}`;
}

/** Annual tuition list price for a class, in paise (₹9,000 / ₹12,000 / ₹15,000 per quarter). */
export function quarterlyTuitionListPaise(classLevel: number): number {
  if (classLevel <= 5) return 900_000;
  if (classLevel <= 8) return 1_200_000;
  return 1_500_000;
}

export type ConcessionType = 'NONE' | 'SECOND_CHILD' | 'STAFF_CHILD';

export function concessionFor(profile: { siblingRank: number; isStaffChild: boolean }): {
  type: ConcessionType;
  percent: 0 | 10 | 50;
} {
  // If both apply, only the larger (staff, 50%) counts.
  if (profile.isStaffChild) return { type: 'STAFF_CHILD', percent: 50 };
  if (profile.siblingRank >= 2) return { type: 'SECOND_CHILD', percent: 10 };
  return { type: 'NONE', percent: 0 };
}

export function concessionLabel(profile: { siblingRank: number; isStaffChild: boolean }): string | null {
  const { type } = concessionFor(profile);
  if (type === 'STAFF_CHILD') return 'Staff child · 50% off tuition';
  if (type === 'SECOND_CHILD') return 'Second child · 10% off tuition';
  return null;
}

export interface StudentFeeProfile {
  classLevel: number;
  siblingRank: number;
  isStaffChild: boolean;
  transportOptIn: boolean;
}

export interface PlannedCharge {
  quarter: Quarter;
  kind: 'TUITION' | 'TRANSPORT';
  amountPaise: number;
  effectiveDate: string;
  dueDate: string;
  description: string;
}

/** Generate the four quarters of base charges for a newly admitted student. */
export function buildBaseCharges(profile: StudentFeeProfile): PlannedCharge[] {
  const listPaise = quarterlyTuitionListPaise(profile.classLevel);
  const concession = concessionFor(profile);
  const netTuition = listPaise - Math.round((listPaise * concession.percent) / 100);
  const charges: PlannedCharge[] = [];

  for (const quarter of QUARTERS) {
    const dueDate = QUARTER_DUE_DATES[quarter];
    const suffix =
      concession.percent > 0
        ? ` (list ₹${listPaise / 100}, ${concession.percent}% concession)`
        : '';
    const effectiveDate = QUARTER_START_DATES[quarter];
    charges.push({
      quarter,
      kind: 'TUITION',
      amountPaise: netTuition,
      effectiveDate,
      dueDate,
      description: `Tuition · Q${quarter}${suffix}`,
    });
    if (profile.transportOptIn) {
      charges.push({
        quarter,
        kind: 'TRANSPORT',
        amountPaise: TRANSPORT_PER_QUARTER_PAISE,
        effectiveDate,
        dueDate,
        description: `Transport · Q${quarter}`,
      });
    }
  }
  return charges;
}
