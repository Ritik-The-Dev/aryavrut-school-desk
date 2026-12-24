'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDate, formatDateTime } from '@/lib/dates';
import { classLabel } from '@/lib/fees/policy';
import type { ReversalRequestView } from '@/lib/fees/types';
import { formatInr } from '@/lib/money';

interface ApiResult {
  error?: { message?: string };
  status?: string;
}

function methodLabel(method: string): string {
  return method === 'UPI' ? 'UPI' : method === 'CARD' ? 'Card' : method === 'CHEQUE' ? 'Cheque' : 'Cash';
}

export default function ReversalQueue({
  pending,
  history,
}: {
  pending: ReversalRequestView[];
  history: ReversalRequestView[];
}) {
  const router = useRouter();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function openDecision(request: ReversalRequestView, next: 'APPROVE' | 'REJECT') {
    setActiveId(request.id);
    setDecision(next);
    setNote('');
    setError(null);
  }

  function closeDecision() {
    setActiveId(null);
    setError(null);
    setNote('');
  }

  async function submitDecision(request: ReversalRequestView) {
    if (submitting) return;
    if (decision === 'REJECT' && note.trim().length < 3) {
      setError('Add a short note explaining why the request is rejected.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/reversal-requests/${request.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note: note.trim() || null }),
      });
      const data = (await response.json().catch(() => ({}))) as ApiResult;
      if (!response.ok) {
        setError(data.error?.message ?? 'Could not save the decision. Please try again.');
        setSubmitting(false);
        return;
      }
      setMessage(
        decision === 'APPROVE'
          ? `${request.receiptNumber} reversed${request.kind === 'BOUNCED' ? ' · ₹500 bounce charge added' : ''}. Dues are updated.`
          : `${request.receiptNumber} kept as posted. Request rejected.`,
      );
      setActiveId(null);
      setNote('');
      setSubmitting(false);
      router.refresh();
    } catch {
      setError('Cannot reach the school desk right now. The decision was not saved.');
      setSubmitting(false);
    }
  }

  return (
    <div className="reversal-queue">
      {message ? (
        <div className="banner banner--success" role="status">
          <span className="banner-icon">✓</span>
          <div>
            <strong>{message}</strong>
            <p>The receipt and the student ledger now reflect this decision.</p>
          </div>
          <button type="button" className="text-btn text-btn--dark" onClick={() => setMessage(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      <section aria-labelledby="pending-heading">
        <div className="section-head">
          <div>
            <p className="eyebrow">Needs your decision</p>
            <h2 id="pending-heading">Pending requests</h2>
          </div>
          <p className="section-note">Server checks the principal role on every decision</p>
        </div>

        {pending.length === 0 ? (
          <div className="empty-panel empty-panel--calm">
            <span className="empty-check" aria-hidden="true">✓</span>
            <div>
              <strong>No reversals waiting</strong>
              <p>When the cashier asks to cancel a receipt, it will appear here for your approval.</p>
            </div>
          </div>
        ) : (
          <div className="pending-list">
            {pending.map((request) => {
              const open = activeId === request.id;
              return (
                <article key={request.id} className={`reversal-card${open ? ' reversal-card--open' : ''}`}>
                  <div className="reversal-card-main">
                    <div className="reversal-card-head">
                      <span className={`status-chip ${request.kind === 'BOUNCED' ? 'status-chip--void' : 'status-chip--partial'}`}>
                        {request.kind === 'BOUNCED' ? 'Bounced cheque' : 'Correction'}
                      </span>
                      <Link href={`/receipts/${request.paymentId}`} className="receipt-chip receipt-chip--lg">
                        {request.receiptNumber} ↗
                      </Link>
                      <span className="reversal-amount">{formatInr(request.amountPaise)}</span>
                    </div>

                    <div className="reversal-student">
                      <strong>{request.student.fullName}</strong>
                      <span>
                        {classLabel(request.student.classLevel)}-{request.student.section} ·{' '}
                        {request.student.admissionNo}
                      </span>
                    </div>

                    <dl className="reversal-facts">
                      <div>
                        <dt>Original payment</dt>
                        <dd>
                          {formatDate(request.paidOn)} · {methodLabel(request.method)}
                          {request.reference ? ` · ${request.reference}` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt>Requested by</dt>
                        <dd>
                          {request.requestedBy.fullName} · {formatDateTime(request.requestedAt)}
                        </dd>
                      </div>
                      <div className="reversal-fact--reason">
                        <dt>Reason given</dt>
                        <dd>“{request.reason}”</dd>
                      </div>
                    </dl>

                    <div className={`effect-note${request.kind === 'BOUNCED' ? ' effect-note--danger' : ''}`}>
                      <strong>If approved</strong>
                      <p>
                        {request.receiptNumber} is voided for every date, as if the payment was never
                        made.{' '}
                        {request.kind === 'BOUNCED'
                          ? 'A ₹500 bounced cheque charge is added on the approval date, and any unpaid late fee is recalculated.'
                          : 'No ₹500 bounce charge applies. Unpaid fees and late fee are recalculated.'}
                      </p>
                    </div>

                    {!open ? (
                      <div className="reversal-actions">
                        <button
                          type="button"
                          className="btn btn--danger"
                          onClick={() => openDecision(request, 'APPROVE')}
                        >
                          Approve reversal
                        </button>
                        <button
                          type="button"
                          className="btn btn--outline"
                          onClick={() => openDecision(request, 'REJECT')}
                        >
                          Reject request
                        </button>
                      </div>
                    ) : (
                      <div className="decision-panel">
                        <div className="decision-panel-head">
                          <strong>
                            {decision === 'APPROVE' ? 'Approve this reversal?' : 'Reject this request?'}
                          </strong>
                          <button type="button" className="text-btn" onClick={closeDecision} disabled={submitting}>
                            Cancel
                          </button>
                        </div>
                        <p className="decision-lede">
                          {decision === 'APPROVE'
                            ? `This will immediately reverse ${request.receiptNumber}. The action is recorded against your name and cannot be undone.`
                            : 'The receipt stays posted and the cashier will see your note.'}
                        </p>
                        <label className="field">
                          <span>
                            {decision === 'APPROVE'
                              ? 'Decision note (optional)'
                              : 'Reason for rejection (required)'}
                          </span>
                          <textarea
                            rows={2}
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            disabled={submitting}
                            maxLength={500}
                            placeholder={
                              decision === 'APPROVE'
                                ? 'e.g. Bank return memo verified by the accounts office.'
                                : 'e.g. Cheque cleared in the next bank statement; no reversal needed.'
                            }
                          />
                        </label>
                        {error ? (
                          <p className="form-error" role="alert">
                            {error}
                          </p>
                        ) : null}
                        <div className="decision-actions">
                          <button
                            type="button"
                            className={`btn ${decision === 'APPROVE' ? 'btn--danger' : 'btn--dark'}`}
                            onClick={() => void submitDecision(request)}
                            disabled={submitting}
                          >
                            {submitting
                              ? 'Saving…'
                              : decision === 'APPROVE'
                                ? `Yes, approve and reverse ${request.receiptNumber}`
                                : 'Reject request'}
                          </button>
                          <button type="button" className="btn btn--ghost" onClick={closeDecision} disabled={submitting}>
                            Go back
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="history-heading">
        <div className="section-head">
          <div>
            <p className="eyebrow">Audit trail</p>
            <h2 id="history-heading">Decision history</h2>
          </div>
          <p className="section-note">Every reversal records who, when and why</p>
        </div>
        {history.length === 0 ? (
          <div className="empty-panel">
            <strong>No decisions yet</strong>
            <p>Approved and rejected requests will be listed here with their notes.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table history-table">
              <thead>
                <tr>
                  <th>Receipt</th>
                  <th>Student</th>
                  <th>Type</th>
                  <th className="num">Amount</th>
                  <th>Decision</th>
                  <th>Decided by</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link href={`/receipts/${item.paymentId}`} className="table-link">
                        {item.receiptNumber}
                      </Link>
                    </td>
                    <td>
                      <strong>{item.student.fullName}</strong>
                      <small className="cell-sub">
                        {classLabel(item.student.classLevel)}-{item.student.section}
                      </small>
                    </td>
                    <td>{item.kind === 'BOUNCED' ? 'Bounced cheque' : 'Correction'}</td>
                    <td className="num">{formatInr(item.amountPaise)}</td>
                    <td>
                      <span className={`status-chip ${item.status === 'APPROVED' ? 'status-chip--void' : 'status-chip--neutral'}`}>
                        {item.status === 'APPROVED' ? 'Reversed' : 'Rejected'}
                      </span>
                    </td>
                    <td>
                      {item.decidedBy?.fullName ?? '—'}
                      <small className="cell-sub">{item.decidedAt ? formatDateTime(item.decidedAt) : ''}</small>
                    </td>
                    <td className="note-cell">
                      {item.decisionNote ? item.decisionNote : <span className="muted">No note</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
