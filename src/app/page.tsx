import { redirect } from 'next/navigation';
import { getCurrentUser, homePathFor } from '@/lib/auth/server';

export default async function HomePage() {
  const user = await getCurrentUser();
  redirect(user ? homePathFor(user.role) : '/login');
}
