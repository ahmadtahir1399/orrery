import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Building2, LockKeyhole, Plus } from 'lucide-react';
import { auth } from '@/auth';
import { Button } from '@/components/ui/button';
import { CreateOrganizationDialog } from '@/components/organization/create-organization-dialog';
import { canUserCreateOrganization } from '@/lib/auth/organization-creation';

/**
 * Shown on workspace pages when the signed-in user belongs to no
 * organization. Where self-serve creation is allowed the user can create their
 * own organization (becoming its owner); otherwise they need an invitation.
 */
export async function WorkspaceRequiredNotice() {
  const session = await auth();
  const [t, tNav, tOnboarding, canCreate] = await Promise.all([
    getTranslations('pagesProjects'),
    getTranslations('nav'),
    getTranslations('workspaceOnboarding'),
    session?.user?.id ? canUserCreateOrganization(session.user.id) : Promise.resolve(false),
  ]);

  if (canCreate) {
    return (
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="surface-card w-full max-w-lg space-y-5 p-8 text-center">
          <div className="bg-primary/10 mx-auto flex h-11 w-11 items-center justify-center rounded-lg">
            <Building2 className="text-primary h-5 w-5" />
          </div>
          <div className="space-y-2">
            <h1 className="text-foreground text-base font-semibold">{tOnboarding('title')}</h1>
            <p className="text-muted-foreground text-sm">{tOnboarding('description')}</p>
          </div>
          <CreateOrganizationDialog
            trigger={
              <Button size="sm" className="gap-2">
                <Plus className="h-4 w-4" />
                {tOnboarding('create_button')}
              </Button>
            }
          />
          <p className="text-muted-foreground text-xs">{tOnboarding('invite_hint')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="surface-card w-full max-w-lg space-y-4 p-8 text-center">
        <LockKeyhole className="text-muted-foreground mx-auto h-8 w-8" />
        <div className="space-y-2">
          <h1 className="text-foreground text-sm font-medium">{t('projectInviteRequiredTitle')}</h1>
          <p className="text-muted-foreground text-sm">{t('projectInviteRequiredDescription')}</p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href="/settings">{tNav('settings')}</Link>
        </Button>
      </div>
    </div>
  );
}
