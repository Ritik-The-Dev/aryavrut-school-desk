import { query } from '@/db';
import { requirePageUser } from '@/lib/auth/server';
import AppShell from '@/components/app-shell';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  let pendingReversals = 0;
  if (user.role === 'PRINCIPAL') {
    const res = await query<{ count: string }>(
      `SELECT count(*) FROM reversal_requests WHERE status = 'PENDING'`,
    );
    pendingReversals = Number(res.rows[0]?.count ?? 0);
  }
  return (
    <AppShell user={user} pendingReversals={pendingReversals}>
      {children}
    </AppShell>
  );
}
