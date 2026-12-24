'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

interface LoginResponse {
  redirectTo?: string;
  error?: { message?: string };
}

export default function LoginForm({ demoMode }: { demoMode: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'form' | 'CASHIER' | 'PRINCIPAL' | null>(null);

  async function signIn(path: string, body: Record<string, unknown>, mode: 'form' | 'CASHIER' | 'PRINCIPAL') {
    setBusy(mode);
    setError(null);
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as LoginResponse;
      if (!response.ok) {
        setError(data.error?.message ?? 'Could not sign in. Please try again.');
        setBusy(null);
        return;
      }
      router.replace(data.redirectTo ?? '/');
      router.refresh();
    } catch {
      setError('Cannot reach the school desk right now. Check the connection and try again.');
      setBusy(null);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void signIn('/api/auth/login', { email, password }, 'form');
  }

  return (
    <div className="login-form-wrap">
      <form onSubmit={onSubmit} className="form-stack" noValidate>
        <label className="field">
          <span>Email address</span>
          <input
            type="email"
            name="email"
            autoComplete="username"
            placeholder="you@school.in"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={busy !== null}
            required
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy !== null}
            required
          />
        </label>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn--primary btn--full" disabled={busy !== null}>
          {busy === 'form' ? 'Signing in…' : 'Sign in'}
        </button>
      </form>

      {demoMode ? (
        <div className="demo-access">
          <div className="demo-divider">
            <span>or open a demo desk</span>
          </div>
          <div className="demo-grid">
            <button
              type="button"
              className="demo-card"
              onClick={() => void signIn('/api/auth/demo', { role: 'CASHIER' }, 'CASHIER')}
              disabled={busy !== null}
            >
              <span className="demo-avatar demo-avatar--amber">PK</span>
              <span className="demo-copy">
                <strong>Cashier</strong>
                <small>Priya Kulkarni · take payments</small>
              </span>
              <span className="demo-arrow" aria-hidden="true">
                {busy === 'CASHIER' ? '…' : '→'}
              </span>
            </button>
            <button
              type="button"
              className="demo-card"
              onClick={() => void signIn('/api/auth/demo', { role: 'PRINCIPAL' }, 'PRINCIPAL')}
              disabled={busy !== null}
            >
              <span className="demo-avatar demo-avatar--green">SM</span>
              <span className="demo-copy">
                <strong>Principal</strong>
                <small>Dr. Suresh Menon · dues & approvals</small>
              </span>
              <span className="demo-arrow" aria-hidden="true">
                {busy === 'PRINCIPAL' ? '…' : '→'}
              </span>
            </button>
          </div>
          <p className="demo-hint">Demo mode is on. One click signs in to a synthetic account.</p>
        </div>
      ) : null}
    </div>
  );
}
