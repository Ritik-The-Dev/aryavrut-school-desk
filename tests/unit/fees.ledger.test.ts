import { describe, expect, it } from 'vitest';
import {
  computeLedger,
  planPayment,
  summarizePlan,
  type AllocationRow,
  type ChargeRow,
  type FeeLedgerInput,
  type Ledger,
  type PostedPayment,
} from '@/lib/fees/ledger';
import {
  buildBaseCharges,
  concessionFor,
  LATE_FEE_CAP_PAISE,
  quarterlyTuitionListPaise,
  QUARTER_DUE_DATES,
  QUARTER_START_DATES,
  type StudentFeeProfile,
} from '@/lib/fees/policy';

interface AccountState extends Omit<FeeLedgerInput, 'asOf'> {
  payments: PostedPayment[];
}

function makeAccount(profile: StudentFeeProfile): AccountState {
  const charges: ChargeRow[] = buildBaseCharges(profile).map((charge, index) => ({
    id: `c-${String(index + 1).padStart(2, '0')}-${charge.kind}-Q${charge.quarter}`,
    ...charge,
  }));
  return { charges, postedPayments: [], payments: [] };
}

function ledgerAsOf(account: AccountState, asOf: string): Ledger {
  return computeLedger({ charges: account.charges, postedPayments: account.postedPayments, asOf });
}

/** Records a payment using the same waterfall the app uses, on a chosen date. */
function pay(account: AccountState, amountPaise: number, paidOn: string, id?: string): PostedPayment {
  const ledger = ledgerAsOf(account, paidOn);
  const plan = planPayment(ledger, amountPaise);
  if (!plan.ok) throw new Error(`Payment plan failed: ${plan.message}`);
  const payment: PostedPayment = {
    id: id ?? `p-${String(account.payments.length + 1).padStart(3, '0')}`,
    paidOn,
    amountPaise,
    allocations: plan.allocations.map((a) => ({
      component: a.component,
      quarter: a.quarter,
      chargeId: a.chargeId,
      amountPaise: a.amountPaise,
    })),
  };
  account.payments.push(payment);
  account.postedPayments = account.payments;
  return payment;
}

function addBounceCharge(
  account: AccountState,
  effectiveDate: string,
  id = `bounce-${account.charges.length + 1}`,
): void {
  account.charges.push({
    id,
    quarter: null,
    kind: 'BOUNCE',
    amountPaise: 50_000,
    dueDate: effectiveDate,
    effectiveDate,
    description: 'Bounced cheque charge (₹500)',
  });
}

const PLAIN_CLASS_4: StudentFeeProfile = {
  classLevel: 4,
  siblingRank: 1,
  isStaffChild: false,
  transportOptIn: false,
};

const CLASS_6_WITH_TRANSPORT: StudentFeeProfile = {
  classLevel: 6,
  siblingRank: 1,
  isStaffChild: false,
  transportOptIn: true,
};

describe('fee policy', () => {
  it('uses the four quarter due dates from the brief and invoices from quarter start', () => {
    expect(QUARTER_DUE_DATES).toEqual({
      1: '2026-04-10',
      2: '2026-07-10',
      3: '2026-10-10',
      4: '2027-01-10',
    });
    expect(QUARTER_START_DATES).toEqual({
      1: '2026-04-01',
      2: '2026-07-01',
      3: '2026-10-01',
      4: '2027-01-01',
    });
  });

  it('prices tuition at ₹9,000 / ₹12,000 / ₹15,000 per quarter by class band', () => {
    expect(quarterlyTuitionListPaise(0)).toBe(900_000);
    expect(quarterlyTuitionListPaise(5)).toBe(900_000);
    expect(quarterlyTuitionListPaise(6)).toBe(1_200_000);
    expect(quarterlyTuitionListPaise(8)).toBe(1_200_000);
    expect(quarterlyTuitionListPaise(9)).toBe(1_500_000);
    expect(quarterlyTuitionListPaise(10)).toBe(1_500_000);

    const nursery = buildBaseCharges({ ...PLAIN_CLASS_4, classLevel: 0 });
    expect(nursery).toHaveLength(4);
    expect(nursery.every((c) => c.kind === 'TUITION' && c.amountPaise === 900_000)).toBe(true);
    expect(nursery.map((c) => c.dueDate)).toEqual([
      '2026-04-10',
      '2026-07-10',
      '2026-10-10',
      '2027-01-10',
    ]);
    expect(nursery.every((c) => c.effectiveDate.endsWith('-01'))).toBe(true);
  });

  it('applies second-child 10% and staff-child 50% to tuition only, larger wins', () => {
    expect(concessionFor({ siblingRank: 1, isStaffChild: false })).toEqual({ type: 'NONE', percent: 0 });
    expect(concessionFor({ siblingRank: 2, isStaffChild: false })).toEqual({
      type: 'SECOND_CHILD',
      percent: 10,
    });
    expect(concessionFor({ siblingRank: 1, isStaffChild: true })).toEqual({
      type: 'STAFF_CHILD',
      percent: 50,
    });
    expect(concessionFor({ siblingRank: 2, isStaffChild: true })).toEqual({
      type: 'STAFF_CHILD',
      percent: 50,
    });

    const secondChild = buildBaseCharges({
      classLevel: 9,
      siblingRank: 2,
      isStaffChild: false,
      transportOptIn: true,
    });
    const q1Tuition = secondChild.find((c) => c.quarter === 1 && c.kind === 'TUITION')!;
    const q1Transport = secondChild.find((c) => c.quarter === 1 && c.kind === 'TRANSPORT')!;
    expect(q1Tuition.amountPaise).toBe(1_350_000); // ₹15,000 − 10%
    expect(q1Transport.amountPaise).toBe(300_000); // transport never discounted

    const staffChild = buildBaseCharges({
      classLevel: 9,
      siblingRank: 2,
      isStaffChild: true,
      transportOptIn: true,
    });
    const staffTuition = staffChild.find((c) => c.quarter === 1 && c.kind === 'TUITION')!;
    expect(staffTuition.amountPaise).toBe(750_000); // 50% only, not 60%
    expect(staffChild).toHaveLength(8);

    const noTransport = buildBaseCharges({ ...PLAIN_CLASS_4, transportOptIn: false });
    expect(noTransport).toHaveLength(4);
    expect(noTransport.every((c) => c.kind === 'TUITION')).toBe(true);
  });
});

describe('late fee rule', () => {
  it('charges nothing on the due date and ₹50 for each day after it', () => {
    const account = makeAccount(PLAIN_CLASS_4);

    const onDue = ledgerAsOf(account, '2026-04-10').quarters[0];
    expect(onDue.lateFeeDays).toBe(0);
    expect(onDue.lateFeeAssessedPaise).toBe(0);

    const nextDay = ledgerAsOf(account, '2026-04-11').quarters[0];
    expect(nextDay.lateFeeDays).toBe(1);
    expect(nextDay.lateFeeAssessedPaise).toBe(5_000);

    const weekLater = ledgerAsOf(account, '2026-04-17').quarters[0];
    expect(weekLater.lateFeeDays).toBe(7);
    expect(weekLater.lateFeeAssessedPaise).toBe(35_000);
  });

  it('caps late fee at ₹1,000 per quarter (20 late days)', () => {
    const account = makeAccount(PLAIN_CLASS_4);
    expect(ledgerAsOf(account, '2026-04-29').quarters[0].lateFeeAssessedPaise).toBe(95_000);
    expect(ledgerAsOf(account, '2026-04-30').quarters[0].lateFeeAssessedPaise).toBe(LATE_FEE_CAP_PAISE);
    expect(ledgerAsOf(account, '2026-12-24').quarters[0].lateFeeAssessedPaise).toBe(LATE_FEE_CAP_PAISE);
    expect(ledgerAsOf(account, '2026-12-24').quarters[0].lateFeeDays).toBeGreaterThan(20);
  });

  it('keeps the late fee clock running while fees are only part paid', () => {
    const account = makeAccount(PLAIN_CLASS_4);
    pay(account, 500_000, '2026-04-12');

    const partial = ledgerAsOf(account, '2026-05-15').quarters[0];
    expect(partial.baseOutstandingPaise).toBe(400_000);
    expect(partial.settledOn).toBeNull();
    expect(partial.lateFeeDays).toBe(35);
    expect(partial.lateFeeAssessedPaise).toBe(LATE_FEE_CAP_PAISE);
  });

  it('stops the clock on the date tuition + transport for that quarter are fully paid', () => {
    const account = makeAccount(CLASS_6_WITH_TRANSPORT); // Q1 base = ₹12,000 + ₹3,000
    pay(account, 900_000, '2026-04-05'); // tuition on time
    pay(account, 300_000, '2026-04-12'); // transport part 1 (2 days late)
    pay(account, 300_000, '2026-04-15'); // transport part 2: quarter settled

    const settled = ledgerAsOf(account, '2026-04-15').quarters[0];
    expect(settled.baseOutstandingPaise).toBe(0);
    expect(settled.settledOn).toBe('2026-04-15');
    expect(settled.lateFeeDays).toBe(5);
    expect(settled.lateFeeAssessedPaise).toBe(25_000); // ₹250, not capped

    // Five months later the Q1 late fee has not grown.
    const later = ledgerAsOf(account, '2026-12-24').quarters[0];
    expect(later.lateFeeDays).toBe(5);
    expect(later.lateFeeAssessedPaise).toBe(25_000);
    expect(later.lateFeeOutstandingPaise).toBe(25_000);

    // A later payment settles the frozen late fee without reopening the clock.
    // (On 16 Apr only Q1 is effective, so the waterfall puts the whole ₹250 on Q1's late fee.)
    pay(account, 25_000, '2026-04-16');
    const laterPaid = ledgerAsOf(account, '2026-12-24').quarters[0];
    expect(laterPaid.lateFeeOutstandingPaise).toBe(0);
    expect(laterPaid.totalOutstandingPaise).toBe(0);
    expect(laterPaid.settledOn).toBe('2026-04-15');
    expect(laterPaid.lateFeeDays).toBe(5);
  });

  it('does not charge late fee for a quarter that is not yet invoiced', () => {
    const account = makeAccount(PLAIN_CLASS_4);
    const dec = ledgerAsOf(account, '2026-12-31');
    expect(dec.quarters[3].effective).toBe(false);
    expect(dec.quarters[3].baseDuePaise).toBe(0);
    expect(dec.quarters[3].lateFeeAssessedPaise).toBe(0);
    expect(dec.quarters[3].scheduledBasePaise).toBe(900_000);
    expect(dec.totals.baseDuePaise).toBe(2_700_000); // Q1–Q3 only

    const jan1 = ledgerAsOf(account, '2027-01-01');
    expect(jan1.quarters[3].effective).toBe(true);
    expect(jan1.quarters[3].baseDuePaise).toBe(900_000);
    expect(jan1.quarters[3].lateFeeAssessedPaise).toBe(0);

    const jan15 = ledgerAsOf(account, '2027-01-15');
    expect(jan15.quarters[3].lateFeeDays).toBe(5);
    expect(jan15.quarters[3].lateFeeAssessedPaise).toBe(25_000);
  });
});

describe('payment waterfall and part payments', () => {
  it('clears the oldest quarter first, tuition before transport within it', () => {
    const account = makeAccount(CLASS_6_WITH_TRANSPORT); // Q1 = ₹15,000, Q2 = ₹15,000
    const first = pay(account, 1_300_000, '2026-07-05');
    expect(first.allocations.map((a) => [a.component, a.quarter, a.amountPaise])).toEqual([
      ['TUITION', 1, 1_200_000],
      ['TRANSPORT', 1, 100_000],
    ]);

    // Next rupee finishes Q1 transport before touching Q2 tuition.
    const second = pay(account, 300_000, '2026-07-06');
    expect(second.allocations.map((a) => [a.component, a.quarter, a.amountPaise])).toEqual([
      ['TRANSPORT', 1, 200_000],
      ['TUITION', 2, 100_000],
    ]);

    const ledger = ledgerAsOf(account, '2026-07-06');
    expect(ledger.quarters[0].baseOutstandingPaise).toBe(0);
    expect(ledger.quarters[0].settledOn).toBe('2026-07-06');
    expect(ledger.quarters[1].basePaidPaise).toBe(100_000);
    expect(ledger.totals.basePaidPaise).toBe(1_600_000);
  });

  it('pays fees before late fee and late fee before bounced cheque charges', () => {
    const account = makeAccount(PLAIN_CLASS_4);
    pay(account, 800_000, '2026-04-12'); // ₹1,000 tuition left; 2 days late at this point
    addBounceCharge(account, '2026-04-12', 'bounce-1');

    const ledger = ledgerAsOf(account, '2026-04-12');
    expect(ledger.quarters[0].baseOutstandingPaise).toBe(100_000);
    expect(ledger.quarters[0].lateFeeAssessedPaise).toBe(10_000); // 2 days × ₹50
    expect(ledger.totals.bounceOutstandingPaise).toBe(50_000);

    const clearing = pay(account, 160_000, '2026-04-12'); // ₹1,000 fee + ₹100 late + ₹500 bounce
    expect(clearing.allocations.map((a) => [a.component, a.amountPaise])).toEqual([
      ['TUITION', 100_000],
      ['LATE_FEE', 10_000],
      ['BOUNCE_FEE', 50_000],
    ]);
  });

  it('splits a payment across fees, late fee and a bounce charge in one receipt', () => {
    const account = makeAccount(PLAIN_CLASS_4);
    pay(account, 800_000, '2026-04-12');
    addBounceCharge(account, '2026-04-12', 'bounce-1');
    const ledger = ledgerAsOf(account, '2026-04-12');

    const plan = planPayment(ledger, 160_000);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(summarizePlan(plan.allocations)).toEqual({
      feesPaise: 100_000,
      lateFeePaise: 10_000,
      bouncePaise: 50_000,
    });
  });

  it('rejects overpayment, zero, negative and non-integer amounts and payments when nothing is due', () => {
    const account = makeAccount(PLAIN_CLASS_4);
    const ledger = ledgerAsOf(account, '2026-05-01');

    const tooMuch = planPayment(ledger, ledger.totals.totalOutstandingPaise + 1);
    expect(tooMuch.ok).toBe(false);
    if (!tooMuch.ok) expect(tooMuch.code).toBe('EXCEEDS_DUES');

    for (const amount of [0, -100, 10.5, Number.NaN]) {
      const result = planPayment(ledger, amount);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('INVALID_AMOUNT');
    }

    pay(account, ledger.totals.totalOutstandingPaise, '2026-05-01');
    const cleared = ledgerAsOf(account, '2026-05-01');
    expect(cleared.totals.totalOutstandingPaise).toBe(0);
    const nothingDue = planPayment(cleared, 100);
    expect(nothingDue.ok).toBe(false);
    if (!nothingDue.ok) expect(nothingDue.code).toBe('NO_DUES');
  });

  it('does not allow paying for a future quarter before it is invoiced', () => {
    const account = makeAccount(CLASS_6_WITH_TRANSPORT); // annual ₹60,000
    const december = ledgerAsOf(account, '2026-12-24');
    expect(december.totals.baseDuePaise).toBe(4_500_000); // Q1–Q3 only
    expect(december.totals.scheduledBasePaise).toBe(6_000_000);

    const attempt = planPayment(december, 6_000_000);
    expect(attempt.ok).toBe(false);
    if (!attempt.ok) expect(attempt.code).toBe('EXCEEDS_DUES');

    const accepted = planPayment(december, december.totals.totalOutstandingPaise);
    expect(accepted.ok).toBe(true);
  });
});

describe('bounced cheque and reversals', () => {
  it('treats a cancelled payment as never made and adds the ₹500 charge only from approval date', () => {
    const paid = makeAccount(PLAIN_CLASS_4);
    const receipt = pay(paid, 900_000, '2026-04-08');
    expect(ledgerAsOf(paid, '2026-04-20').totals.totalOutstandingPaise).toBe(0);

    // Reversal approved on 2026-12-20: drop the receipt, add a bounce charge effective that day.
    const reversed = makeAccount(PLAIN_CLASS_4);
    reversed.postedPayments = reversed.payments;
    addBounceCharge(reversed, '2026-12-20', 'bounce-1');

    // Before the receipt date: identical either way.
    expect(ledgerAsOf(reversed, '2026-04-07').totals).toEqual(ledgerAsOf(paid, '2026-04-07').totals);

    // After the receipt date but before approval: as if the payment was never made (no bounce charge yet).
    const beforeApproval = ledgerAsOf(reversed, '2026-12-19');
    expect(beforeApproval.bounceCharges).toHaveLength(0);
    expect(beforeApproval.quarters[0].basePaidPaise).toBe(0);
    expect(beforeApproval.quarters[0].baseOutstandingPaise).toBe(900_000);
    expect(beforeApproval.quarters[0].lateFeeDays).toBe(253); // 10 Apr → 19 Dec
    expect(beforeApproval.quarters[0].lateFeeAssessedPaise).toBe(LATE_FEE_CAP_PAISE);

    // On and after approval: the bounce charge is due.
    const onApproval = ledgerAsOf(reversed, '2026-12-20');
    expect(onApproval.totals.bounceOutstandingPaise).toBe(50_000);
    expect(onApproval.totals.totalOutstandingPaise).toBe(
      onApproval.totals.baseOutstandingPaise + onApproval.totals.lateFeeOutstandingPaise + 50_000,
    );
    const receiptBefore = ledgerAsOf(paid, '2026-12-19').totals.totalOutstandingPaise;
    const receiptAfterReversal = ledgerAsOf(reversed, '2026-12-19').totals.totalOutstandingPaise;
    expect(receiptAfterReversal).toBe(receiptBefore + 900_000 + LATE_FEE_CAP_PAISE);
    // ^ Q1 fee restored (+₹9,000) and Q1's capped late fee is due again because the quarter
    //   is unsettled. Q2/Q3 were already unpaid in both ledgers.
    expect(receipt).toBeDefined();
  });

  it('rebuilds historical dues for any past date from the same ledger', () => {
    const account = makeAccount(CLASS_6_WITH_TRANSPORT);
    pay(account, 1_500_000, '2026-04-08'); // Q1 on time
    pay(account, 500_000, '2026-07-15'); // Q2 part payment

    const april9 = ledgerAsOf(account, '2026-04-09');
    expect(april9.quarters[0].baseOutstandingPaise).toBe(0);
    expect(april9.quarters[0].lateFeeAssessedPaise).toBe(0);
    expect(april9.totals.totalOutstandingPaise).toBe(0); // Q2 not yet invoiced on 9 Apr? It starts 1 Jul.

    const july10 = ledgerAsOf(account, '2026-07-10');
    expect(july10.quarters[1].baseDuePaise).toBe(1_500_000);
    expect(july10.quarters[1].basePaidPaise).toBe(0);
    expect(july10.quarters[1].lateFeeAssessedPaise).toBe(0);
    expect(july10.totals.totalOutstandingPaise).toBe(1_500_000);

    const july15 = ledgerAsOf(account, '2026-07-15');
    expect(july15.quarters[1].basePaidPaise).toBe(500_000);
    expect(july15.quarters[1].baseOutstandingPaise).toBe(1_000_000);
    expect(july15.quarters[1].lateFeeDays).toBe(5);
    expect(july15.quarters[1].lateFeeAssessedPaise).toBe(25_000);
    expect(july15.totals.totalOutstandingPaise).toBe(1_025_000);

    const sept15 = ledgerAsOf(account, '2026-09-15');
    expect(sept15.quarters[1].lateFeeAssessedPaise).toBe(LATE_FEE_CAP_PAISE);
    expect(sept15.quarters[2].effective).toBe(false);
    expect(sept15.totals.totalOutstandingPaise).toBe(1_100_000);

    // Recomputing the same as-of date twice is deterministic and does not mutate input.
    const first = ledgerAsOf(account, '2026-07-15');
    const second = ledgerAsOf(account, '2026-07-15');
    expect(second).toEqual(first);
    expect(account.payments).toHaveLength(2);
  });
});

describe('summarizePlan', () => {
  it('adds allocations by bucket', () => {
    const allocations: AllocationRow[] = [
      { component: 'TUITION', quarter: 1, chargeId: 'a', amountPaise: 1000 },
      { component: 'TRANSPORT', quarter: 1, chargeId: 'b', amountPaise: 2000 },
      { component: 'LATE_FEE', quarter: 1, chargeId: null, amountPaise: 300 },
      { component: 'BOUNCE_FEE', quarter: null, chargeId: 'c', amountPaise: 500 },
    ];
    expect(summarizePlan(allocations)).toEqual({ feesPaise: 3000, lateFeePaise: 300, bouncePaise: 500 });
  });
});
