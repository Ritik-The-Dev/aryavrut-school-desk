'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import type { Ledger } from '@/lib/fees/ledger';
import { planPayment, summarizePlan } from '@/lib/fees/ledger';
import type { PaymentMethod } from '@/lib/fees/types';
import { formatInr, paiseToRupees, rupeesToPaise } from '@/lib/money';

const METHODS: { value: PaymentMethod; label: string; hint: string }[] = [
  { value: 'CASH', label: 'Cash', hint: 'Counter cash' },
  { value: 'UPI', label: 'UPI', hint: 'PhonePe / GPay / Paytm' },
  { value: 'CARD', label: 'Card', hint: 'Debit / credit' },
  { value: 'CHEQUE', label: 'Cheque', hint: 'Bank cheque' },
];

interface PaymentResponse {
  receiptId?: string;
  receiptNumber?: string;
  replayed?: boolean;
  error?: { code?: string; message?: string };
}

export default function PaymentPanel({
  studentId,
  studentName,
  ledger,
}: {
  studentId: string;
  studentName: string;
  ledger: Ledger;
}) {
  const router = useRouter();
  const duePaise = ledger.totals.totalOutstandingPaise;
  const [amountInput, setAmountInput] = useState(() =>
    duePaise > 0 ? String(paiseToRupees(duePaise)) : '',
  );
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // True when the request may have reached the server but no response came back.
  const [uncertain, setUncertain] = useState(false);
  const idempotencyKeyRef = useRef<string | null>(null);

  const parsedPaise = useMemo(() => rupeesToPaise(amountInput), [amountInput]);
  const plan = useMemo(
    () => (parsedPaise === null ? null : planPayment(ledger, parsedPaise)),
    [ledger, parsedPaise],
  );
  const summary = plan?.ok ? summarizePlan(plan.allocations) : null;

  function newAttemptKey() {
    idempotencyKeyRef.current = null;
  }

  function changeAmount(value: string) {
    setAmountInput(value);
    setError(null);
    newAttemptKey();
  }

  function changeMethod(next: PaymentMethod) {
    setMethod(next);
    setError(null);
    newAttemptKey();
    if (next === 'CASH') setReference('');
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (parsedPaise === null || parsedPaise <= 0) {
      setError('Enter a valid rupee amount, for example 7500 or 7500.50.');
      return;
    }
    if (!plan || !plan.ok) {
      setError(plan?.ok === false ? plan.message : 'Enter a valid payment amount.');
      return;
    }
    if (method === 'CHEQUE' && reference.trim().length < 3) {
      setError('Enter the cheque number and bank reference.');
      return;
    }
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID();
    }
    const key = idempotencyKeyRef.current;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify({
          studentId,
          amountPaise: parsedPaise,
          method,
          reference: reference.trim() || null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as PaymentResponse;
      if (!response.ok || !data.receiptId) {
        if (data.error?.code === 'IDEMPOTENCY_MISMATCH') {
          setUncertain(true);
          setError(
            'An earlier attempt with this key may already have been saved with different details. Reload the student account before taking another payment.',
          );
        } else {
          setError(data.error?.message ?? 'The payment could not be saved. Please try again.');
          setUncertain(false);
        }
        setSubmitting(false);
        return;
      }
      router.push(`/receipts/${data.receiptId}?new=1`);
      router.refresh();
    } catch {
      // Network drop: keep the same key and lock the fields. Retrying is safe.
      setUncertain(true);
      setSubmitting(false);
      setError(
        'The connection dropped before we heard back. Press “Retry payment” — the same safety key is reused, so the receipt can only be saved once.',
      );
    }
  }

  if (duePaise <= 0) {
    return (
      <section className="payment-panel payment-panel--clear" aria-label="Take payment">
        <div className="clear-seal" aria-hidden="true">
          ✓
        </div>
        <p className="eyebrow">Take payment</p>
        <h2>All clear for {studentName.split(' ')[0]}</h2>
        <p>
          Nothing is due as of {ledger.asOf}. Upcoming quarters will appear here once they are
          invoiced.
        </p>
        <Link href="/desk" className="btn btn--outline btn--full">
          Find another student
        </Link>
      </section>
    );
  }

  return (
    <section className="payment-panel" aria-label="Take payment">
      <header className="payment-head">
        <p className="eyebrow">Take payment</p>
        <h2>Collect at the counter</h2>
        <p>
          Part payments are welcome. The split below is applied automatically and cannot be edited
          by hand.
        </p>
      </header>

      <div className="payment-due-banner">
        <span>Due today</span>
        <strong>{formatInr(duePaise)}</strong>
      </div>

      <form onSubmit={onSubmit} className="payment-form" noValidate>
        <div className="field">
          <div className="label-row">
            <label htmlFor="payment-amount">Amount received</label>
            <button
              type="button"
              className="text-btn"
              onClick={() => changeAmount(String(paiseToRupees(duePaise)))}
              disabled={submitting || uncertain}
            >
              Full dues
            </button>
          </div>
          <div className="money-input">
            <span aria-hidden="true">₹</span>
            <input
              id="payment-amount"
              name="amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={amountInput}
              onChange={(event) => changeAmount(event.target.value)}
              disabled={submitting || uncertain}
              aria-invalid={Boolean(error)}
              placeholder="0"
            />
          </div>
          <p className="field-hint">
            Outstanding: fees {formatInr(ledger.totals.baseOutstandingPaise)} · late fee{' '}
            {formatInr(ledger.totals.lateFeeOutstandingPaise)}
            {ledger.totals.bounceOutstandingPaise > 0
              ? ` · bounce ${formatInr(ledger.totals.bounceOutstandingPaise)}`
              : ''}
          </p>
        </div>

        <div className={`split-preview${plan && !plan.ok ? ' split-preview--error' : ''}`} aria-live="polite">
          {parsedPaise === null ? (
            <p className="split-placeholder">Enter an amount to see how it will be split.</p>
          ) : plan && !plan.ok ? (
            <p className="split-placeholder">{plan.message}</p>
          ) : plan && plan.ok && summary ? (
            <>
              <div className="split-head">
                <span>This payment will be split as</span>
                <strong>{formatInr(plan.amountPaise)}</strong>
              </div>
              {summary.feesPaise > 0 || summary.lateFeePaise > 0 || summary.bouncePaise > 0 ? (
                <div className="split-tags">
                  {summary.feesPaise > 0 ? <span>Fees {formatInr(summary.feesPaise)}</span> : null}
                  {summary.lateFeePaise > 0 ? (
                    <span className="split-tag--amber">Late fee {formatInr(summary.lateFeePaise)}</span>
                  ) : null}
                  {summary.bouncePaise > 0 ? (
                    <span className="split-tag--red">Bounce charge {formatInr(summary.bouncePaise)}</span>
                  ) : null}
                </div>
              ) : null}
              <ul className="split-lines">
                {plan.allocations.map((allocation, index) => (
                  <li key={`${allocation.component}-${allocation.quarter ?? 'b'}-${allocation.chargeId ?? index}`}>
                    <span>{allocation.label}</span>
                    <strong>{formatInr(allocation.amountPaise)}</strong>
                  </li>
                ))}
              </ul>
              <p className="split-rule">
                Oldest quarter first · fees before late fee · bounce charges last
              </p>
            </>
          ) : null}
        </div>

        <fieldset className="method-fieldset" disabled={submitting || uncertain}>
          <legend>Payment method</legend>
          <div className="method-grid">
            {METHODS.map((option) => (
              <label
                key={option.value}
                className={`method-option${method === option.value ? ' method-option--active' : ''}`}
              >
                <input
                  type="radio"
                  name="method"
                  value={option.value}
                  checked={method === option.value}
                  onChange={() => changeMethod(option.value)}
                />
                <span>
                  <strong>{option.label}</strong>
                  <small>{option.hint}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {method !== 'CASH' ? (
          <label className="field">
            <span>
              {method === 'CHEQUE' ? 'Cheque number & bank' : 'Transaction reference (optional)'}
            </span>
            <input
              type="text"
              name="reference"
              value={reference}
              onChange={(event) => {
                setReference(event.target.value);
                newAttemptKey();
              }}
              disabled={submitting || uncertain}
              placeholder={method === 'CHEQUE' ? 'e.g. CHQ-104522 · SBI Main Branch' : 'e.g. UPI ref 4839201'}
              required={method === 'CHEQUE'}
              maxLength={80}
            />
          </label>
        ) : null}

        {error ? (
          <div className="form-error form-error--block" role="alert">
            <span>{error}</span>
            {uncertain ? (
              <button
                type="button"
                className="text-btn text-btn--dark"
                onClick={() => router.refresh()}
              >
                Reload student account
              </button>
            ) : null}
          </div>
        ) : null}

        <button
          type="submit"
          className="btn btn--primary btn--full btn--large"
          disabled={submitting || !plan?.ok}
        >
          {submitting
            ? 'Saving receipt…'
            : uncertain
              ? 'Retry payment (safe)'
              : `Record payment · ${formatInr(parsedPaise ?? 0)}`}
        </button>
        <p className="payment-safety">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3 5 6v6c0 4.2 2.9 7.7 7 9 4.1-1.3 7-4.8 7-9V6l-7-3Z" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          Duplicate-safe: retries reuse this payment’s key, and the server saves it once.
        </p>
      </form>
    </section>
  );
}
