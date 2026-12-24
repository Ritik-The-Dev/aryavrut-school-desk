import { redirect } from 'next/navigation';
import { getCurrentUser, homePathFor } from '@/lib/auth/server';
import LoginForm from './login-form';

export const metadata = { title: 'Sign in' };

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect(homePathFor(user.role));
  const demoMode = process.env.DEMO_MODE === 'true';
  return (
    <main className="login-shell">
      <section className="login-story" aria-label="About this desk">
        <div className="brand brand--light">
          <span className="brand-mark" aria-hidden="true">
            A<span className="brand-dot" />
          </span>
          <span className="brand-text">
            <strong>Aryavrut</strong>
            <small>School Desk</small>
          </span>
        </div>

        <div className="login-story-body">
          <p className="eyebrow eyebrow--cream">Fee desk · Teacher cover</p>
          <h1>
            A calmer school office starts at the counter.
          </h1>
          <p className="login-lede">
            One dependable place for 600 families, every fee rupee and every missed period — built
            for the way a small-town school actually runs.
          </p>

          <div className="login-proof">
            <div className="proof-card">
              <span className="proof-kicker">Every rupee</span>
              <strong>Charge → receipt</strong>
              <p>Part payments split by rule. Mistakes reversed, never erased.</p>
            </div>
            <div className="proof-card proof-card--offset">
              <span className="proof-kicker">Every morning</span>
              <strong>Absent → covered</strong>
              <p>Free, fair cover suggestions that explain themselves.</p>
            </div>
          </div>
        </div>

        <footer className="login-foot">
          <span>Academic year 2026–27</span>
          <span className="dot-sep">•</span>
          <span>Made for Aryavrut</span>
        </footer>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <p className="eyebrow">Welcome back</p>
          <h2>Sign in to the school desk</h2>
          <p className="muted login-sub">
            Use your staff email. Cashiers record payments; the principal reviews dues and
            reversals.
          </p>
          <LoginForm demoMode={demoMode} />
        </div>
        <p className="login-note">
          Synthetic school data for the Aryavrut trial assignment. No real student, parent or staff
          information is used.
        </p>
      </section>
    </main>
  );
}
