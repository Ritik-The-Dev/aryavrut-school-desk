import Link from 'next/link';
import { notFound } from 'next/navigation';
import PrintButton from '@/components/print-button';
import ReversalRequestForm from '@/components/reversal-request-form';
import { requirePageUser } from '@/lib/auth/server';
import { formatDate, formatDateTime } from '@/lib/dates';
import { classLabel } from '@/lib/fees/policy';
import { getReceiptById } from '@/lib/fees/service';
import { amountInWords, formatInr } from '@/lib/money';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function methodLabel(method: string): string {
  return method === 'UPI' ? 'UPI' : method === 'CARD' ? 'Card' : method === 'CHEQUE' ? 'Cheque' : 'Cash';
}

export async function generateMetadata({ params }: { params: Promise<{ receiptId: string }> }) {
  const { receiptId } = await params;
  if (!UUID.test(receiptId)) return { title: 'Receipt' };
  const receipt = await getReceiptById(receiptId);
  return { title: receipt ? `Receipt ${receipt.receiptNumber}` : 'Receipt' };
}

export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ receiptId: string }>;
  searchParams: Promise<{ new?: string }>;
}) {
  const user = await requirePageUser();
  const { receiptId } = await params;
  const { new: isNewParam } = await searchParams;
  if (!UUID.test(receiptId)) notFound();
  const receipt = await getReceiptById(receiptId);
  if (!receipt) notFound();

  const isCashier = user.role === 'CASHIER';
  const backHref = isCashier ? `/desk/${receipt.student.id}` : `/students/${receipt.student.id}`;
  const latest = receipt.latestRequest;
  const pending = latest?.status === 'PENDING' ? latest : null;
  const rejected = latest?.status === 'REJECTED' ? latest : null;
  const reversed = receipt.status === 'REVERSED';
  const showNewBanner = isNewParam === '1' && !reversed && !pending;

  return (
    <div className="page page--receipt">
      <div className="receipt-topbar no-print">
        <Link href={backHref} className="back-link">
          ← {isCashier ? `Back to ${receipt.student.fullName}` : 'Back to student ledger'}
        </Link>
        <div className="receipt-topbar-actions">
          <Link href={isCashier ? '/desk' : '/dues'} className="btn btn--ghost">
            {isCashier ? 'Fee desk' : 'Dues by class'}
          </Link>
          <PrintButton label="Print receipt" />
        </div>
      </div>

      {showNewBanner ? (
        <div className="banner banner--success no-print" role="status">
          <span className="banner-icon">✓</span>
          <div>
            <strong>Payment recorded · {receipt.receiptNumber}</strong>
            <p>The receipt is saved. Print it for the parent, or continue to the next student.</p>
          </div>
          <Link href="/desk" className="btn btn--outline btn--small">
            Next student
          </Link>
        </div>
      ) : null}

      {reversed && receipt.reversal ? (
        <div className="banner banner--danger no-print" role="status">
          <span className="banner-icon">!</span>
          <div>
            <strong>
              Receipt {receipt.receiptNumber} was cancelled by{' '}
              {receipt.reversal.type === 'BOUNCED' ? 'a bounced cheque reversal' : 'a reversal'}
            </strong>
            <p>
              Approved by {receipt.reversal.approvedBy.fullName} on{' '}
              {formatDateTime(receipt.reversal.approvedAt)}. It is treated as if the payment was never
              made{receipt.reversal.type === 'BOUNCED' ? ', and a ₹500 bounced cheque charge was added' : ''}.
            </p>
          </div>
        </div>
      ) : null}

      {pending ? (
        <div className="banner banner--warning no-print" role="status">
          <span className="banner-icon">…</span>
          <div>
            <strong>Reversal request pending with the principal</strong>
            <p>
              Requested by {pending.requestedBy.fullName} on {formatDateTime(pending.requestedAt)} ·{' '}
              {pending.kind === 'BOUNCED' ? 'bounced cheque' : 'correction'}. Reason: “{pending.reason}”.
              The receipt stays valid until the principal decides.
            </p>
          </div>
          {!isCashier ? (
            <Link href="/reversals" className="btn btn--outline btn--small">
              Review request
            </Link>
          ) : null}
        </div>
      ) : null}

      {rejected ? (
        <div className="banner banner--neutral no-print" role="status">
          <span className="banner-icon">×</span>
          <div>
            <strong>Reversal request rejected by {rejected.decidedBy?.fullName ?? 'the principal'}</strong>
            <p>
              {formatDateTime(rejected.decidedAt ?? rejected.requestedAt)}
              {rejected.decisionNote ? ` · “${rejected.decisionNote}”` : ''}. The original receipt
              stands unchanged.
            </p>
          </div>
        </div>
      ) : null}

      <article className={`receipt-paper${reversed ? ' receipt-paper--void' : ''}`} aria-label="Fee receipt">
        {reversed ? (
          <div className="void-watermark" aria-hidden="true">
            CANCELLED
          </div>
        ) : null}

        <header className="receipt-header">
          <div className="receipt-school">
            <span className="brand-mark brand-mark--ink" aria-hidden="true">
              A<span className="brand-dot" />
            </span>
            <div>
              <strong>Aryavrut Public School</strong>
              <small>School Office · Fee Receipt</small>
            </div>
          </div>
          <div className="receipt-number-block">
            <span>{reversed ? 'Cancelled receipt' : 'Receipt number'}</span>
            <strong>{receipt.receiptNumber}</strong>
            <small>{formatDate(receipt.paidOn, { weekday: 'short' })}</small>
          </div>
        </header>

        <div className="receipt-rule" />

        <section className="receipt-meta">
          <div>
            <span>Received from</span>
            <strong>{receipt.student.parentName}</strong>
            <small>Parent / guardian of {receipt.student.fullName}</small>
          </div>
          <div>
            <span>Student</span>
            <strong>{receipt.student.fullName}</strong>
            <small>
              {classLabel(receipt.student.classLevel)}-{receipt.student.section} · {receipt.student.admissionNo}
            </small>
          </div>
          <div>
            <span>Payment method</span>
            <strong>{methodLabel(receipt.method)}</strong>
            <small>{receipt.reference ? receipt.reference : 'No reference'}</small>
          </div>
          <div>
            <span>Received by</span>
            <strong>{receipt.receivedBy.fullName}</strong>
            <small>Posted {formatDateTime(receipt.receivedAt)}</small>
          </div>
        </section>

        <table className="receipt-table">
          <thead>
            <tr>
              <th>Particulars</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {receipt.allocations.map((allocation, index) => (
              <tr key={`${allocation.component}-${allocation.quarter ?? 'x'}-${index}`}>
                <td>
                  <strong>{allocation.label}</strong>
                  {allocation.detail ? <small>{allocation.detail}</small> : null}
                </td>
                <td className="num">{formatInr(allocation.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>
                <strong>Total received</strong>
                {receipt.totalLateFeePaidPaise > 0 ? (
                  <small>Includes late fee {formatInr(receipt.totalLateFeePaidPaise)}</small>
                ) : null}
              </td>
              <td className="num">
                <strong>{formatInr(receipt.amountPaise)}</strong>
              </td>
            </tr>
          </tfoot>
        </table>

        <p className="receipt-words">
          <span>Amount in words</span>
          <strong>{amountInWords(receipt.amountPaise)}</strong>
        </p>

        {reversed && receipt.reversal ? (
          <section className="receipt-memo">
            <div className="receipt-memo-title">
              <span>Reversal memo</span>
              <strong>{receipt.reversal.type === 'BOUNCED' ? 'Bounced cheque' : 'Correction'}</strong>
            </div>
            <dl>
              <div>
                <dt>Reason</dt>
                <dd>{receipt.reversal.reason}</dd>
              </div>
              <div>
                <dt>Approved by</dt>
                <dd>
                  {receipt.reversal.approvedBy.fullName} · {formatDateTime(receipt.reversal.approvedAt)}
                </dd>
              </div>
              {receipt.reversal.type === 'BOUNCED' ? (
                <div>
                  <dt>Effect</dt>
                  <dd>
                    Payment cancelled as if never made. A ₹500 bounced cheque charge was added to the
                    student’s ledger on the approval date.
                  </dd>
                </div>
              ) : (
                <div>
                  <dt>Effect</dt>
                  <dd>Payment cancelled as if never made. No bounce charge applies.</dd>
                </div>
              )}
            </dl>
          </section>
        ) : null}

        <footer className="receipt-footer">
          <p>This is a computer-generated receipt. Original receipt rows are never edited or deleted.</p>
          <p>Aryavrut School Desk · Academic year 2026–27 · Synthetic data for trial assignment</p>
        </footer>
      </article>

      {isCashier && !reversed && !pending ? (
        <ReversalRequestForm
          receiptId={receipt.id}
          receiptNumber={receipt.receiptNumber}
          amountLabel={formatInr(receipt.amountPaise)}
          hadRejectedRequest={Boolean(rejected)}
        />
      ) : null}

      {isCashier && reversed ? (
        <div className="receipt-closed-card no-print">
          <strong>This receipt is closed.</strong>
          <p>A reversed receipt cannot be reversed again or edited. Record a fresh payment from the student’s fee desk if money is received again.</p>
          <Link href={`/desk/${receipt.student.id}`} className="btn btn--outline">
            Open {receipt.student.fullName.split(' ')[0]}’s fee desk
          </Link>
        </div>
      ) : null}

      {!isCashier && pending ? (
        <div className="receipt-closed-card no-print">
          <strong>Awaiting your decision.</strong>
          <p>Approve or reject this request from the reversals queue. Approval will void this receipt and, for a bounced cheque, add ₹500.</p>
          <Link href="/reversals" className="btn btn--primary">
            Go to reversals queue
          </Link>
        </div>
      ) : null}
    </div>
  );
}
