import Link from 'next/link';
import { formatDate, formatDateTime } from '@/lib/dates';
import {
  BOUNCE_CHARGE_PAISE,
  classLabel,
  concessionFor,
  concessionLabel,
  LATE_FEE_CAP_PAISE,
  QUARTER_START_DATES,
} from '@/lib/fees/policy';
import type { QuarterLedger } from '@/lib/fees/ledger';
import type { StudentAccount } from '@/lib/fees/types';
import { formatInr } from '@/lib/money';
import PaymentPanel from './payment-panel';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function quarterStatus(q: QuarterLedger): { label: string; tone: 'paid' | 'due' | 'partial' | 'upcoming' | 'late' } {
  if (!q.effective) return { label: 'Upcoming', tone: 'upcoming' };
  if (q.baseDuePaise === 0) return { label: 'No charge', tone: 'paid' };
  if (q.baseOutstandingPaise === 0 && q.lateFeeOutstandingPaise === 0) {
    return { label: 'Paid', tone: 'paid' };
  }
  if (q.baseOutstandingPaise === 0 && q.lateFeeOutstandingPaise > 0) {
    return { label: 'Fees paid · late fee due', tone: 'late' };
  }
  if (q.basePaidPaise > 0) return { label: 'Part paid', tone: 'partial' };
  return { label: 'Due', tone: 'due' };
}

function methodLabel(method: string): string {
  return method === 'UPI' ? 'UPI' : method === 'CARD' ? 'Card' : method === 'CHEQUE' ? 'Cheque' : 'Cash';
}

export default function StudentDetail({
  account,
  mode,
}: {
  account: StudentAccount;
  mode: 'cashier' | 'principal';
}) {
  const { student, ledger, receipts, traces } = account;
  const concession = concessionFor(student);
  const concessionText = concessionLabel(student);
  const totals = ledger.totals;
  const effectiveChargeIds = new Set(ledger.charges.map((c) => c.chargeId));

  const tuitionByQuarter = (quarter: number) =>
    traces.find((t) => t.kind === 'TUITION' && t.quarter === quarter)?.amountPaise ?? 0;
  const transportByQuarter = (quarter: number) =>
    traces.find((t) => t.kind === 'TRANSPORT' && t.quarter === quarter)?.amountPaise ?? 0;

  return (
    <div className="student-detail">
      <Link href={mode === 'cashier' ? '/desk' : '/dues'} className="back-link mobile-only">
        ← {mode === 'cashier' ? 'All students' : 'Back to dues'}
      </Link>

      <header className="student-header">
        <div className="student-identity">
          <span className="avatar avatar--xl">{initials(student.fullName)}</span>
          <div>
            <div className="student-title-row">
              <h1>{student.fullName}</h1>
              <span className="tag tag--neutral">
                {classLabel(student.classLevel)}-{student.section}
              </span>
            </div>
            <p className="student-meta">
              {student.admissionNo} <span className="dot-sep">•</span> Parent: {student.parentName}{' '}
              <span className="dot-sep">•</span> {student.parentPhone}
            </p>
            <div className="tag-row">
              {concessionText ? <span className="tag tag--amber">{concessionText}</span> : null}
              <span className="tag tag--neutral">
                {student.transportOptIn ? 'Transport opted · ₹3,000/quarter' : 'No transport'}
              </span>
              {student.siblingRank >= 2 && student.isStaffChild ? (
                <span className="tag tag--soft">Staff 50% applied (larger concession)</span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="dues-summary">
          <span className="eyebrow">Due as of {formatDate(ledger.asOf)}</span>
          <strong className="dues-total">{formatInr(totals.totalOutstandingPaise)}</strong>
          <div className="dues-breakdown">
            <span>
              <i className="legend-dot legend-dot--green" /> Fees {formatInr(totals.baseOutstandingPaise)}
            </span>
            <span>
              <i className="legend-dot legend-dot--amber" /> Late fee {formatInr(totals.lateFeeOutstandingPaise)}
            </span>
            <span>
              <i className="legend-dot legend-dot--red" /> Bounce {formatInr(totals.bounceOutstandingPaise)}
            </span>
          </div>
          <p className="dues-foot">
            {formatInr(totals.totalPaidPaise)} received so far this year
            {totals.bounceDuePaise > 0 ? ` · ${formatInr(BOUNCE_CHARGE_PAISE)} bounce charge per returned cheque` : ''}
          </p>
        </div>
      </header>

      <div className="student-grid">
        <div className="student-main">
          <section aria-labelledby="quarters-heading">
            <div className="section-head">
              <div>
                <p className="eyebrow">Academic year 2026–27</p>
                <h2 id="quarters-heading">Quarter by quarter</h2>
              </div>
              <p className="section-note">Late fee ₹50/day after the 10th · capped at ₹1,000 per quarter</p>
            </div>

            <div className="quarter-grid">
              {ledger.quarters.map((q) => {
                const status = quarterStatus(q);
                const tuition = tuitionByQuarter(q.quarter);
                const transport = transportByQuarter(q.quarter);
                const paidPercent =
                  q.effective && q.baseDuePaise > 0
                    ? Math.min(100, Math.round((q.basePaidPaise / q.baseDuePaise) * 100))
                    : 0;
                return (
                  <article key={q.quarter} className={`quarter-card quarter-card--${status.tone}`}>
                    <header className="quarter-head">
                      <div>
                        <span className="quarter-no">Quarter {q.quarter}</span>
                        <small>
                          {q.effective
                            ? `Due ${formatDate(q.dueDate, { year: undefined })}`
                            : `Invoiced ${formatDate(QUARTER_START_DATES[q.quarter], { year: undefined })} · due ${formatDate(q.dueDate, { year: undefined })}`}
                        </small>
                      </div>
                      <span className={`status-chip status-chip--${status.tone}`}>{status.label}</span>
                    </header>

                    <dl className="quarter-rows">
                      <div>
                        <dt>Tuition</dt>
                        <dd>{formatInr(tuition)}</dd>
                      </div>
                      {transport > 0 ? (
                        <div>
                          <dt>Transport</dt>
                          <dd>{formatInr(transport)}</dd>
                        </div>
                      ) : null}
                      <div className="quarter-row--total">
                        <dt>{q.effective ? 'Fees paid' : 'Quarter total'}</dt>
                        <dd>
                          {q.effective
                            ? `${formatInr(q.basePaidPaise)} / ${formatInr(q.baseDuePaise)}`
                            : formatInr(q.scheduledBasePaise)}
                        </dd>
                      </div>
                    </dl>

                    {q.effective ? (
                      <>
                        <div className="progress" aria-label={`${paidPercent}% of fees paid`}>
                          <span style={{ width: `${paidPercent}%` }} />
                        </div>
                        <div className="late-row">
                          <span>
                            Late fee
                            {q.lateFeeDays > 0 ? ` · ${q.lateFeeDays} day${q.lateFeeDays === 1 ? '' : 's'}` : ''}
                          </span>
                          <strong>
                            {q.lateFeeAssessedPaise === 0
                              ? '—'
                              : `${formatInr(q.lateFeePaidPaise)} / ${formatInr(q.lateFeeAssessedPaise)}`}
                          </strong>
                        </div>
                        {q.settledOn ? (
                          <p className="quarter-foot quarter-foot--calm">
                            Fees settled {formatDate(q.settledOn)}. Late fee clock stopped at{' '}
                            {formatInr(q.lateFeeAssessedPaise)}.
                          </p>
                        ) : q.lateFeeOutstandingPaise > 0 ? (
                          <p className="quarter-foot">
                            Late fee continues until this quarter’s fees are fully paid (cap{' '}
                            {formatInr(LATE_FEE_CAP_PAISE)}).
                          </p>
                        ) : (
                          <p className="quarter-foot quarter-foot--calm">No late fee accrued.</p>
                        )}
                      </>
                    ) : (
                      <p className="quarter-foot quarter-foot--upcoming">
                        Not yet invoiced. It will appear in dues from the first day of the quarter.
                      </p>
                    )}

                    <footer className="quarter-foot-total">
                      <span>Outstanding</span>
                      <strong>{formatInr(q.totalOutstandingPaise)}</strong>
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>

          {ledger.bounceCharges.length > 0 ? (
            <section className="bounce-section" aria-labelledby="bounce-heading">
              <div className="section-head">
                <div>
                  <p className="eyebrow">Cheque exceptions</p>
                  <h2 id="bounce-heading">Bounced cheque charges</h2>
                </div>
              </div>
              {ledger.bounceCharges.map((b) => (
                <div key={b.chargeId} className="bounce-row">
                  <div>
                    <strong>{b.description}</strong>
                    <small>
                      Charged {formatDate(b.effectiveDate)} · ₹500 per returned cheque
                    </small>
                  </div>
                  <div className="bounce-amounts">
                    <span>Paid {formatInr(b.paidPaise)}</span>
                    <strong>Due {formatInr(b.outstandingPaise)}</strong>
                  </div>
                </div>
              ))}
            </section>
          ) : null}

          <section aria-labelledby="trace-heading">
            <div className="section-head">
              <div>
                <p className="eyebrow">Audit trail</p>
                <h2 id="trace-heading">Charge-to-receipt trail</h2>
              </div>
              <p className="section-note">Each charge, and the receipts that settled it</p>
            </div>
            <div className="table-wrap">
              <table className="data-table trace-table">
                <thead>
                  <tr>
                    <th>Charge</th>
                    <th className="num">Amount</th>
                    <th className="num">Paid</th>
                    <th>Applied receipts</th>
                  </tr>
                </thead>
                <tbody>
                  {traces.map((trace) => {
                    const isEffective = effectiveChargeIds.has(trace.chargeId);
                    return (
                      <tr key={trace.chargeId} className={!isEffective ? 'row-muted' : undefined}>
                        <td>
                          <strong>{trace.description}</strong>
                          {!isEffective ? <span className="mini-note"> · not yet invoiced</span> : null}
                        </td>
                        <td className="num">{formatInr(trace.amountPaise)}</td>
                        <td className="num">{isEffective ? formatInr(trace.paidPaise) : '—'}</td>
                        <td>
                          {isEffective && trace.appliedReceipts.length > 0 ? (
                            <span className="receipt-links">
                              {trace.appliedReceipts.map((r) => (
                                <Link key={r.receiptId} href={`/receipts/${r.receiptId}`} className="receipt-chip">
                                  {r.receiptNumber} · {formatInr(r.amountPaise)}
                                </Link>
                              ))}
                            </span>
                          ) : (
                            <span className="muted">{isEffective ? 'No receipt yet' : 'Upcoming'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="receipts-heading">
            <div className="section-head">
              <div>
                <p className="eyebrow">History</p>
                <h2 id="receipts-heading">Receipts</h2>
              </div>
              <p className="section-note">Receipts are never edited or deleted</p>
            </div>
            {receipts.length === 0 ? (
              <div className="empty-panel">
                <strong>No payments recorded yet</strong>
                <p>Receipts will appear here as soon as the first payment is posted.</p>
              </div>
            ) : (
              <div className="receipt-list">
                {receipts.map((receipt) => (
                  <Link key={receipt.id} href={`/receipts/${receipt.id}`} className="receipt-row">
                    <span className="receipt-icon" aria-hidden="true">
                      ₹
                    </span>
                    <span className="receipt-row-copy">
                      <strong>
                        {receipt.receiptNumber} · {formatInr(receipt.amountPaise)}
                      </strong>
                      <small>
                        {formatDate(receipt.paidOn)} · {methodLabel(receipt.method)}
                        {receipt.reference ? ` · ${receipt.reference}` : ''} · {receipt.receivedByName}
                      </small>
                    </span>
                    <span className="receipt-row-right">
                      {receipt.status === 'REVERSED' ? (
                        <span className="status-chip status-chip--void">
                          {receipt.reversalType === 'BOUNCED' ? 'Bounced' : 'Reversed'}
                        </span>
                      ) : receipt.pendingReversal ? (
                        <span className="status-chip status-chip--partial">Reversal pending</span>
                      ) : (
                        <span className="status-chip status-chip--paid">Posted</span>
                      )}
                      <small>{formatDateTime(receipt.receivedAt)}</small>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="student-aside">
          {mode === 'cashier' ? (
            <PaymentPanel
              studentId={student.id}
              studentName={student.fullName}
              ledger={ledger}
            />
          ) : (
            <div className="principal-view-card">
              <p className="eyebrow">Principal view</p>
              <h2>Read-only ledger</h2>
              <p>
                This view shows what the family owes as of {formatDate(ledger.asOf)}. Only the fee
                counter can record payments.
              </p>
              <ul className="plain-list">
                <li>Concessions apply to tuition only.</li>
                <li>Late fee is rebuilt from the ledger for any date.</li>
                <li>Approved reversals void a receipt for every date and add a ₹500 bounce charge when applicable.</li>
              </ul>
              <Link href="/reversals" className="btn btn--outline btn--full">
                Review reversal requests
              </Link>
              <Link href="/dues" className="btn btn--ghost btn--full">
                Back to dues by class
              </Link>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
