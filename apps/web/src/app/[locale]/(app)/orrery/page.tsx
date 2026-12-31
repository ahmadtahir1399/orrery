import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { WorkspaceRequiredNotice } from '@/components/layout/workspace-required-notice';
import { userHasWorkspaceAccess } from '@/lib/auth/workspace-access';
import { OrreryClient } from './orrery-client';

export async function generateMetadata(): Promise<Metadata> {
  const tNav = await getTranslations('nav');
  return { title: `${tNav('orrery')} | Orrery` };
}

export default async function OrreryPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect('/auth/signin');
  }
  if (!(await userHasWorkspaceAccess(session.user.id))) {
    return <WorkspaceRequiredNotice />;
  }
  return <OrreryClient />;
}
