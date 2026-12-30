'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { Check, ChevronsUpDown, Building2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useOrganization } from '@/lib/hooks/use-organization';
import { useOrganizations } from '@/lib/hooks/use-organizations';
import { cn } from '@/lib/utils';
import { CreateOrganizationDialog } from './create-organization-dialog';

function OrgAvatar({ name }: { name: string }) {
  const initials = name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  return (
    <span className="bg-current/10 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold text-current">
      {initials}
    </span>
  );
}

const EMPTY_ORGANIZATIONS: NonNullable<
  ReturnType<typeof useOrganizations>['data']
>['organizations'] = [];

export function OrganizationSwitcher() {
  const [open, setOpen] = useState(false);
  const { currentOrganizationId } = useOrganization();
  const t = useTranslations('projectsPages');
  // Shared ['organizations'] query: the dashboard and projects page reuse it,
  // and invalidating it after creating or renaming an organization refreshes
  // this menu too.
  const { data: organizationsData, isPending: loading } = useOrganizations();
  const organizations = organizationsData?.organizations ?? EMPTY_ORGANIZATIONS;
  const canCreateOrganizations = organizationsData?.canCreateOrganizations === true;

  useEffect(() => {
    if (loading) return;

    const organizationState = useOrganization.getState();
    const storedOrganizationId = organizationState.currentOrganizationId;
    const hasCurrentOrganization = organizations.some((org) => org.id === storedOrganizationId);

    if (organizations.length === 0) {
      if (storedOrganizationId) {
        organizationState.clearContext();
      }
      return;
    }

    if (!storedOrganizationId || !hasCurrentOrganization) {
      const firstOrganization = organizations[0];
      if (firstOrganization) {
        organizationState.setCurrentOrganization(firstOrganization.id);
      }
    }
  }, [currentOrganizationId, loading, organizations]);

  const currentOrg = organizations.find((org) => org.id === currentOrganizationId);

  if (loading) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="w-[180px] justify-between px-2 text-current"
        disabled
      >
        <span className="flex items-center gap-2 truncate">
          <Building2 className="h-4 w-4 shrink-0" />
          <span className="truncate text-sm">{t('loading')}</span>
        </span>
      </Button>
    );
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          role="combobox"
          aria-expanded={open}
          aria-label={t('org_switch_aria')}
          className="h-9 w-[180px] justify-between gap-2 px-2 text-current transition-colors duration-150"
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            {currentOrg ? (
              <OrgAvatar name={currentOrg.name} />
            ) : (
              <Building2 className="h-4 w-4 shrink-0 text-current opacity-60" />
            )}
            <span className="truncate text-sm font-medium">
              {currentOrg?.name || t('org_select')}
            </span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-current opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="data-[state=open]:animate-scale-in w-[200px] shadow-sm"
        align="start"
        sideOffset={4}
      >
        {organizations.length === 0 ? (
          <DropdownMenuItem disabled className="text-muted-foreground text-sm">
            {t('org_none')}
          </DropdownMenuItem>
        ) : (
          organizations.map((org) => {
            const isActive = org.id === currentOrganizationId;
            return (
              <DropdownMenuItem
                key={org.id}
                className={cn(
                  'flex min-h-[36px] items-center gap-2 px-2 transition-colors duration-200',
                  isActive && 'bg-accent'
                )}
                onSelect={() => {
                  useOrganization.getState().setCurrentOrganization(org.id);
                  setOpen(false);
                }}
              >
                <OrgAvatar name={org.name} />
                <span className="flex-1 truncate text-sm">{org.name}</span>
                {isActive ? (
                  <Check className="text-primary h-3.5 w-3.5 shrink-0" />
                ) : org.memberCount != null ? (
                  <span className="chip text-[10px]">{org.memberCount}</span>
                ) : null}
              </DropdownMenuItem>
            );
          })
        )}
        {canCreateOrganizations ? (
          <>
            <DropdownMenuSeparator />
            <CreateOrganizationDialog
              trigger={
                <DropdownMenuItem
                  className="min-h-[36px] gap-2 px-2 text-sm transition-colors duration-200"
                  onSelect={(e) => e.preventDefault()}
                >
                  <Plus className="text-muted-foreground h-4 w-4 shrink-0" />
                  {t('org_create_title')}
                </DropdownMenuItem>
              }
            />
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
