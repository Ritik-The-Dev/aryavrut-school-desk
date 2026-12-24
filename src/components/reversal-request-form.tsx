'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { ReversalKind } from '@/lib/fees/types';

interface ApiResult {
  error?: { message?: string };
}

export default function ReversalRequestForm({
  receiptId,
  receiptNumber,
  amountLabel,
  hadRejectedRequest,
}: {
  receiptId: string;
  receiptNumber: string;
  amountLabel: string;
  hadRejectedRequest: boolean;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<ReversalKind>('BOUNCED');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (reason.trim().length < 5) {
      setError('Add a short reason (at least 5 characters) for the principal.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/payments/${receiptId}/reversal-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, reason: reason.trim() }),
      });
      const data = (await response.json().catch(() => ({}))) as ApiResult;
      if (!response.ok) {
        setError(data.error?.message ?? 'Could not send the request. Please try again.');
        setSubmitting(false);
        return;
      }
      setReason('');
      setSubmitting(false);
      router.refresh();
    } catch {
      setError('Cannot reach the school desk right now. Your request was not sent.');
      setSubmitting(false);
    }
  }

  return (
    <section className="reversal-form-card no-print" aria-labelledby="reversal-form-heading">
      <p className="eyebrow">Something wrong with this receipt?</p>
      <h2 id="reversal-form-heading">Ask the principal to reverse it</h2>
      <p className="reversal-form-lede">
        A receipt is never edited or deleted. Send a request for {receiptNumber} ({amountLabel}).
        The ledger changes only after the principal approves it.
      </p>

      {hadRejectedRequest ? (
        <p className="inline-note">The previous request was rejected. You can submit a fresh request with clearer details.</p>
      ) : null}

      <form onSubmit={onSubmit} className="form-stack" noValidate>
        <fieldset className="reversal-kind-fieldset">
          <legend>What happened?</legend>
          <div className="reversal-kind-grid">
            <label className={`reversal-kind${kind === 'BOUNCED' ? ' reversal-kind--active' : ''}`}>
              <input
                type="radio"
                name="reversal-kind"
                value="BOUNCED"
                checked={kind === 'BOUNCED'}
                onChange={() => setKind('BOUNCED')}
                disabled={submitting}
              />
              <span>
                <strong>Cheque bounced</strong>
                <small>Receipt is voided as if never paid, and a ₹500 charge is added.</small>
              </span>
            </label>
            <label className={`reversal-kind${kind === 'REVERSAL' ? ' reversal-kind--active' : ''}`}>
              <input
                type="radio"
                name="reversal-kind"
                value="REVERSAL"
                checked={kind === 'REVERSAL'}
                onChange={() => setKind('REVERSAL')}
                disabled={submitting}
              />
              <span>
                <strong>Other correction</strong>
                <small>Wrong student, wrong amount or a duplicate entry. No ₹500 charge.</small>
              </span>
            </label>
          </div>
        </fieldset>

        <label className="field">
          <span>Reason for the principal</span>
          <textarea
            name="reason"
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={submitting}
            placeholder={
              kind === 'BOUNCED'
                ? 'e.g. Cheque CHQ-104522 returned unpaid — bank memo dated 24 Dec.'
                : 'e.g. Payment was entered against the wrong student by mistake.'
            }
            maxLength={500}
            required
          />
        </label>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <button type="submit" className="btn btn--outline btn--full" disabled={submitting}>
          {submitting ? 'Sending request…' : 'Send reversal request'}
        </button>
        <p className="field-hint">Only the principal can approve or reject. You will see the decision here.</p>
      </form>
    </section>
  );
}
