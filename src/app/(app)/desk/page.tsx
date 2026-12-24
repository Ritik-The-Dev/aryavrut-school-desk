import { todayInSchoolTz, formatDateLong } from '@/lib/dates';
import { formatInr } from '@/lib/money';
import { getDeskStats } from '@/lib/fees/service';

export const metadata = { title: 'Fee desk' };

export default async function DeskHomePage() {
  const today = todayInSchoolTz();
  const stats = await getDeskStats(today);
  return (
    <div className="page page--desk-empty">
      <header className="page-head">
        <div>
          <p className="eyebrow">{formatDateLong(today)}</p>
          <h1>Fee desk</h1>
          <p className="page-sub">Pick a student from the directory to see dues and record a payment.</p>
        </div>
      </header>

      <section className="counter-stats" aria-label="Today at a glance">
        <div className="stat-card stat-card--green">
          <span className="stat-label">Collected today</span>
          <strong>{formatInr(stats.collectedTodayPaise)}</strong>
          <small>{stats.receiptsToday} receipt{stats.receiptsToday === 1 ? '' : 's'} posted</small>
        </div>
        <div className="stat-card">
          <span className="stat-label">Students with dues</span>
          <strong>
            {stats.studentsWithDues}
            <span className="stat-of"> / {stats.students}</span>
          </strong>
          <small>Across Nursery to Class 10</small>
        </div>
        <div className="stat-card">
          <span className="stat-label">Outstanding today</span>
          <strong>{formatInr(stats.totalOutstandingPaise)}</strong>
          <small>Fees, late fee and bounce charges</small>
        </div>
      </section>

      <section className="desk-guide">
        <div className="desk-guide-art" aria-hidden="true">
          <span className="guide-receipt">
            <span className="guide-receipt-top">ARYAVRUT</span>
            <span className="guide-line guide-line--wide" />
            <span className="guide-line" />
            <span className="guide-line guide-line--mid" />
            <span className="guide-total">
              <span>Total</span>
              <span>₹7,500</span>
            </span>
            <span className="guide-stamp">PAID</span>
          </span>
        </div>
        <div className="desk-guide-copy">
          <p className="eyebrow">How the counter works</p>
          <h2>Three quiet steps, one trustworthy receipt.</h2>
          <ol className="guide-steps">
            <li>
              <span>01</span>
              <div>
                <strong>Find the family</strong>
                <p>Search by student name, admission number or parent phone, or narrow by class.</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>Check what is due today</strong>
                <p>Tuition and transport come first, then late fee, then any bounced cheque charge.</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>Record and print</strong>
                <p>Every payment gets a numbered receipt. Part payments are welcome; double-clicks are not.</p>
              </div>
            </li>
          </ol>
        </div>
      </section>
    </div>
  );
}
