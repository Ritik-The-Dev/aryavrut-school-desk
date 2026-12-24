import { requirePageUser } from '@/lib/auth/server';
import { todayInSchoolTz } from '@/lib/dates';
import { getCoverWorkspace } from '@/lib/cover/service';
import CoverPlanner from '@/components/cover-planner';

export const metadata = { title: 'Cover planner' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function CoverPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser(['PRINCIPAL']);
  const today = todayInSchoolTz();
  const sp = await searchParams;
  const rawDate = Array.isArray(sp.date) ? sp.date[0] : sp.date;
  const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : today;
  const workspace = await getCoverWorkspace(date);

  return (
    <div className="page page--cover">
      <header className="page-head page-head--split">
        <div>
          <p className="eyebrow">Principal’s office · Daily cover</p>
          <h1>Teacher cover planner</h1>
          <p className="page-sub">
            Mark who is absent. For every period they teach, the planner finds the best free teacher,
            explains the choice, and lets you override it.
          </p>
        </div>
      </header>
      <CoverPlanner initial={workspace} today={today} />
    </div>
  );
}
