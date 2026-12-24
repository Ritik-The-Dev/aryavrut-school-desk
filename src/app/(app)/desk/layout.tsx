import { requirePageUser } from '@/lib/auth/server';
import StudentBrowser from '@/components/student-browser';

export default async function DeskLayout({ children }: { children: React.ReactNode }) {
  await requirePageUser(['CASHIER']);
  return (
    <div className="desk-layout">
      <StudentBrowser />
      <div className="desk-content">{children}</div>
    </div>
  );
}
