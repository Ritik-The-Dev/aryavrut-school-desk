import { requirePageUser } from '@/lib/auth/server';
import { getTimetableWorkspace } from '@/lib/cover/service';
import TimetableEditor from '@/components/timetable-editor';

export const metadata = { title: 'Weekly timetable' };

export default async function TimetablePage() {
  await requirePageUser(['PRINCIPAL']);
  const workspace = await getTimetableWorkspace(1);
  return (
    <div className="page page--timetable">
      <header className="page-head page-head--split">
        <div>
          <p className="eyebrow">Principal’s office · Master timetable</p>
          <h1>Weekly timetable</h1>
          <p className="page-sub">
            Enter which teacher takes each class in each period, Monday to Friday. The cover planner
            reads this grid to find who is busy, who is free and who already teaches a class.
          </p>
        </div>
      </header>
      <TimetableEditor initial={workspace} />
    </div>
  );
}
