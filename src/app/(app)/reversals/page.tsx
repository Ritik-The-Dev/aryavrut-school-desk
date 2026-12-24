import { requirePageUser } from '@/lib/auth/server';
import { listReversalRequests } from '@/lib/fees/service';
import ReversalQueue from '@/components/reversal-queue';

export const metadata = { title: 'Reversals' };

export default async function ReversalsPage() {
  await requirePageUser(['PRINCIPAL']);
  const requests = await listReversalRequests();
  const pending = requests.filter((r) => r.status === 'PENDING');
  const history = requests.filter((r) => r.status !== 'PENDING');

  return (
    <div className="page page--reversals">
      <header className="page-head page-head--split">
        <div>
          <p className="eyebrow">Principal’s office · Maker-checker</p>
          <h1>Reversals</h1>
          <p className="page-sub">
            The cashier can ask for a correction, but only you can approve it. Nothing is edited or
            deleted — an approval adds a reversal memo and rebuilds dues.
          </p>
        </div>
        <div className="reversal-counts">
          <div className="mini-count mini-count--amber">
            <strong>{pending.length}</strong>
            <span>awaiting you</span>
          </div>
          <div className="mini-count">
            <strong>{history.length}</strong>
            <span>decided</span>
          </div>
        </div>
      </header>

      <div className="policy-strip">
        <div>
          <span className="policy-number">01</span>
          <p>
            <strong>Cashier requests.</strong> The receipt stays valid and dues do not move.
          </p>
        </div>
        <div>
          <span className="policy-number">02</span>
          <p>
            <strong>Principal decides.</strong> Approval voids the receipt for every date, as if it
            was never paid.
          </p>
        </div>
        <div>
          <span className="policy-number">03</span>
          <p>
            <strong>Bounced cheque.</strong> A ₹500 charge is added on the approval date; the late
            fee clock is recalculated.
          </p>
        </div>
      </div>

      <ReversalQueue pending={pending} history={history} />
    </div>
  );
}
