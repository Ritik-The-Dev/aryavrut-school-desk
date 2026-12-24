'use client';

export default function PrintButton({ label = 'Print receipt' }: { label?: string }) {
  return (
    <button type="button" className="btn btn--primary no-print" onClick={() => window.print()}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 9V3h12v6" />
        <rect x="3" y="9" width="18" height="8" rx="2" />
        <path d="M6 14h12v7H6z" />
      </svg>
      {label}
    </button>
  );
}
