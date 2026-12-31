'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  BookOpenText,
  Bot,
  FolderKanban,
  Inbox,
  Layers,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Shield,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useInbox } from '@/lib/hooks/use-inbox';
import { useOrganization } from '@/lib/hooks/use-organization';
import { useOrganizationPermissions, type Permission } from '@/lib/hooks/use-permissions';
import { stripLocalePrefix } from '@/components/layout/nav-paths';
import { UserProfileDropdown } from '@/components/user/user-profile-dropdown';

interface RailItem {
  name: string;
  href: string;
  icon: LucideIcon;
  showBadge?: boolean;
  requiredAnyPermissions?: Permission[];
}

// Rail items declare a translation key (resolved against `nav`) instead of
// inline English so the rail respects the user's chosen locale. The
// `href` stays language-agnostic; next-intl handles the `/[locale]` prefix
// at render time via `useTranslations('nav')`.
type RailItemKey =
  | 'home'
  | 'inbox'
  | 'my_issues'
  | 'orrery'
  | 'projects'
  | 'docs'
  | 'team'
  | 'settings';

const railItems: (Omit<RailItem, 'name'> & { key: RailItemKey })[] = [
  { key: 'home', href: '/dashboard', icon: LayoutDashboard },
  { key: 'inbox', href: '/inbox', icon: Inbox, showBadge: true },
  { key: 'my_issues', href: '/my-issues', icon: Layers },
  { key: 'orrery', href: '/orrery', icon: Bot },
  { key: 'projects', href: '/projects', icon: FolderKanban },
  { key: 'docs', href: '/docs', icon: BookOpenText },
  { key: 'team', href: '/team', icon: Users, requiredAnyPermissions: ['member:view', 'team:view'] },
  { key: 'settings', href: '/settings', icon: Settings },
];

export function AppRail({
  hasWorkspaceAccess = true,
  isSuperAdmin = false,
  contextCollapsed = false,
  onToggleContext,
}: {
  hasWorkspaceAccess?: boolean;
  isSuperAdmin?: boolean;
  contextCollapsed?: boolean;
  onToggleContext?: () => void;
}) {
  const pathname = usePathname();
  const normalizedPathname = stripLocalePrefix(pathname);
  const tNav = useTranslations('nav');
  const tLayout = useTranslations('layoutNav');
  const tShell = useTranslations('collab.shell');
  const { currentOrganizationId } = useOrganization();
  const { hasAny: hasAnyOrgPermission, isLoading: isLoadingOrgPermissions } =
    useOrganizationPermissions(currentOrganizationId ?? undefined);
  // Lightweight unread count — keys on { unread: true } so the response is
  // small (just unread items, first page). Refetches every minute via the
  // hook's `refetchInterval`.
  const { data: inboxUnread } = useInbox({
    unread: true,
    limit: 50,
    enabled: hasWorkspaceAccess,
  });
  const unreadInboxCount = inboxUnread?.items?.length ?? 0;
  const visibleRailItems = railItems.filter((item) => {
    if (!hasWorkspaceAccess) {
      return item.key === 'home' || item.key === 'settings';
    }
    if (!item.requiredAnyPermissions) {
      return true;
    }
    return !isLoadingOrgPermissions && hasAnyOrgPermission(item.requiredAnyPermissions);
  });

  return (
    <TooltipProvider delayDuration={150}>
      <nav
        aria-label={tLayout('workspaceRail')}
        className="workbench-rail border-rail-border flex h-dvh w-12 shrink-0 flex-col items-center border-e py-2"
      >
        {onToggleContext ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleContext}
                aria-label={contextCollapsed ? tShell('expand') : tShell('collapse')}
                aria-expanded={!contextCollapsed}
                aria-controls="workbench-context-panel"
                className="ease-snap text-rail-foreground hover:bg-rail-hover hover:text-rail-active focus-visible:ring-rail-active/45 mb-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2"
              >
                {contextCollapsed ? (
                  <PanelLeftOpen className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {contextCollapsed ? tShell('expand') : tShell('collapse')}
            </TooltipContent>
          </Tooltip>
        ) : null}

        <ul className="flex flex-1 flex-col items-center gap-1">
          {visibleRailItems.map((item) => {
            const label = tNav(item.key);
            const isActive =
              normalizedPathname === item.href ||
              normalizedPathname.startsWith(item.href + '/') ||
              (item.href === '/dashboard' &&
                (normalizedPathname === '/' ||
                  normalizedPathname.startsWith('/drafts') ||
                  normalizedPathname.startsWith('/templates'))) ||
              (item.href === '/my-issues' && normalizedPathname.startsWith('/issues/'));
            const Icon = item.icon;
            const showInboxBadge = item.showBadge && unreadInboxCount > 0;
            const unreadLabel = tNav('inbox_unread', { count: unreadInboxCount });

            return (
              <li key={item.key} className="w-full">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link
                      href={item.href}
                      data-active={isActive ? 'true' : undefined}
                      aria-label={showInboxBadge ? `${label} · ${unreadLabel}` : label}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'ease-snap text-rail-foreground hover:bg-rail-hover hover:text-rail-active focus-visible:ring-rail-active/45 group relative mx-auto flex h-9 w-9 items-center justify-center rounded-md transition-[color,background-color,border-color,box-shadow,opacity] duration-150 focus-visible:outline-none focus-visible:ring-2',
                        isActive &&
                          'bg-rail-selected text-rail-active hover:bg-rail-selected hover:text-rail-active'
                      )}
                    >
                      {isActive ? (
                        <span
                          aria-hidden="true"
                          className="bg-primary absolute inset-y-2 start-[-7px] w-0.5 rounded-e-sm"
                        />
                      ) : null}
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                      {showInboxBadge && (
                        <span
                          aria-hidden="true"
                          data-testid="inbox-unread-badge"
                          className="bg-primary text-primary-foreground ring-rail absolute end-0.5 top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[9px] font-semibold ring-1"
                        >
                          {unreadInboxCount > 9 ? '9+' : unreadInboxCount}
                        </span>
                      )}
                      <span className="sr-only">{label}</span>
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    {label}
                    {showInboxBadge ? ` · ${unreadLabel}` : ''}
                  </TooltipContent>
                </Tooltip>
              </li>
            );
          })}
        </ul>

        <div className="mt-1 flex flex-col items-center gap-1 pb-1">
          {isSuperAdmin ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/admin"
                  data-active={normalizedPathname.startsWith('/admin') ? 'true' : undefined}
                  aria-label={tNav('admin')}
                  className={cn(
                    'ease-snap text-rail-foreground hover:bg-rail-hover hover:text-rail-active focus-visible:ring-rail-active/45 group relative mx-auto flex h-9 w-9 items-center justify-center rounded-md transition-[color,background-color,border-color,box-shadow,opacity] duration-150 focus-visible:outline-none focus-visible:ring-2',
                    normalizedPathname.startsWith('/admin') &&
                      'bg-rail-selected text-rail-active hover:bg-rail-selected hover:text-rail-active'
                  )}
                >
                  {normalizedPathname.startsWith('/admin') ? (
                    <span
                      aria-hidden="true"
                      className="bg-primary absolute inset-y-2 start-[-7px] w-0.5 rounded-e-sm"
                    />
                  ) : null}
                  <Shield className="h-[18px] w-[18px] shrink-0" />
                  <span className="sr-only">{tNav('admin')}</span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right">{tNav('admin')}</TooltipContent>
            </Tooltip>
          ) : null}

          <UserProfileDropdown
            side="right"
            align="end"
            triggerClassName="group mx-auto h-8 w-8 rounded-full border-0 bg-transparent p-0 text-rail-active ring-0 hover:bg-transparent hover:text-rail-active focus-visible:ring-2 focus-visible:ring-rail-active/45 focus-visible:ring-offset-0"
            avatarClassName="h-8 w-8 rounded-full ring-1 ring-rail-border transition-colors duration-150 group-hover:ring-rail-active/45"
            fallbackClassName="rounded-full bg-rail-hover text-[11px] font-semibold text-rail-active ring-0 group-hover:bg-rail-selected group-hover:text-rail-active"
          />
        </div>
      </nav>
    </TooltipProvider>
  );
}

export default AppRail;
