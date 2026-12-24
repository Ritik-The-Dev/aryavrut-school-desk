import { notFound } from 'next/navigation';
import { requirePageUser } from '@/lib/auth/server';
import { getStudentAccount } from '@/lib/fees/service';
import StudentDetail from '@/components/student-detail';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ studentId: string }> }) {
  const { studentId } = await params;
  if (!UUID.test(studentId)) return { title: 'Student' };
  const account = await getStudentAccount(studentId);
  return { title: account ? account.student.fullName : 'Student' };
}

export default async function PrincipalStudentPage({ params }: { params: Promise<{ studentId: string }> }) {
  await requirePageUser(['PRINCIPAL']);
  const { studentId } = await params;
  if (!UUID.test(studentId)) notFound();
  const account = await getStudentAccount(studentId);
  if (!account) notFound();
  return (
    <div className="page page--student">
      <StudentDetail account={account} mode="principal" />
    </div>
  );
}
