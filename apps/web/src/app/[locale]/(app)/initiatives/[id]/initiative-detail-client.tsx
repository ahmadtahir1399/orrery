'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, Loader2, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { PageFrame } from '@/components/ui/page-frame';
import { PageHeader } from '@/components/ui/page-header';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  InitiativeFormDialog,
  useInitiativeStatusLabel,
  type InitiativeFormValues,
} from '@/components/initiatives/initiative-form-dialog';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

function InitiativeStatusBadge({ status }: { status: string }) {
  const statusLabel = useInitiativeStatusLabel();
  const tone: Record<string, string> = {
    planned: 'bg-muted text-muted-foreground',
    active: 'bg-accent-blue/10 text-accent-blue',
    paused: 'bg-accent-amber/10 text-accent-amber',
    complete: 'bg-accent-emerald/10 text-accent-emerald',
    cancelled: 'bg-accent-rose/10 text-accent-rose',
  };

  return (
    <Badge
      variant="outline"
      className={cn('uppercase tracking-wider', tone[status] ?? tone.planned)}
    >
      {statusLabel(status)}
    </Badge>
  );
}

function InitiativeHealthBadge({ status }: { status: string }) {
  const t = useTranslations('pagesHome');
  const labelKey: Record<string, string> = {
    green: 'initiative_detail_status_green',
    yellow: 'initiative_detail_status_yellow',
    red: 'initiative_detail_status_red',
  };
  const tone: Record<string, string> = {
    green: 'bg-accent-emerald/10 text-accent-emerald',
    yellow: 'bg-accent-amber/10 text-accent-amber',
    red: 'bg-accent-rose/10 text-accent-rose',
  };

  return (
    <Badge
      variant="outline"
      className={cn('uppercase tracking-wider', tone[status] ?? tone.yellow)}
    >
      {t(labelKey[status] ?? 'initiative_detail_status_yellow')}
    </Badge>
  );
}

interface InitiativeDetail {
  initiative: {
    id: string;
    name: string;
    description: string | null;
    status: string;
    targetDate: string | null;
    color: string | null;
    workspaceId: string;
    parentInitiativeId: string | null;
  };
  projects: Array<{
    projectId: string;
    projectName: string | null;
    projectKey: string | null;
    projectStatus: string | null;
  }>;
  children: Array<{ id: string; name: string; status: string }>;
  parent: { id: string; name: string } | null;
}

interface InitiativeUpdate {
  id: string;
  status: string;
  summary: string;
  blockers: string | null;
  nextSteps: string | null;
  weekOf: string;
  createdAt: string;
  authorName: string | null;
  authorImage: string | null;
}

interface RollUpResponse {
  done: number;
  total: number;
  percent: number;
  projectCount: number;
  perProject: Array<{
    projectId: string;
    projectName: string | null;
    projectKey: string | null;
    done: number;
    total: number;
    percent: number;
  }>;
}

export function InitiativeDetailClient({ initiativeId }: { initiativeId: string }) {
  const t = useTranslations('pagesHome');
  const errorT = useTranslations('componentErrors.initiatives');
  const formatter = useFormatter();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { toast } = useToast();

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isSubCreateOpen, setIsSubCreateOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);

  const {
    data: detail,
    error: detailError,
    isLoading,
  } = useQuery<InitiativeDetail>({
    queryKey: ['initiative', initiativeId],
    queryFn: async () => {
      const res = await fetch(`/api/initiatives/${initiativeId}`);
      if (!res.ok) {
        const message =
          res.status === 401 || res.status === 403
            ? t('toast_access_denied_description')
            : t('initiative_detail_error_load');
        throw new Error(message);
      }
      return res.json();
    },
  });

  const { data: rollup } = useQuery<RollUpResponse>({
    queryKey: ['initiative-rollup', initiativeId],
    queryFn: async () => {
      const res = await fetch(`/api/initiatives/${initiativeId}/roll-up`);
      if (!res.ok) throw new Error(errorT('loadRollup'));
      return res.json();
    },
  });

  const { data: updates } = useQuery<{ updates: InitiativeUpdate[] }>({
    queryKey: ['initiative-updates', initiativeId],
    queryFn: async () => {
      const res = await fetch(`/api/initiatives/${initiativeId}/updates`);
      if (!res.ok) throw new Error(errorT('loadUpdates'));
      return res.json();
    },
  });

  // Post-update form state
  const [status, setStatus] = useState<'green' | 'yellow' | 'red'>('green');
  const [summary, setSummary] = useState('');
  const [blockers, setBlockers] = useState('');
  const [nextSteps, setNextSteps] = useState('');

  const postUpdate = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/initiatives/${initiativeId}/updates`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status, summary, blockers, nextSteps }),
      });
      if (!res.ok) throw new Error(t('initiative_detail_error_post'));
      return res.json();
    },
    onSuccess: () => {
      setSummary('');
      setBlockers('');
      setNextSteps('');
      queryClient.invalidateQueries({ queryKey: ['initiative-updates', initiativeId] });
    },
  });

  // Stable reference for the edit dialog: it resets its fields whenever this
  // value changes, so it must only change when the saved data does.
  const formValues = useMemo<InitiativeFormValues | undefined>(
    () =>
      detail
        ? {
            id: detail.initiative.id,
            name: detail.initiative.name,
            description: detail.initiative.description,
            status: detail.initiative.status,
            targetDate: detail.initiative.targetDate,
            parentInitiativeId: detail.initiative.parentInitiativeId,
            projectIds: detail.projects.map((p) => p.projectId),
          }
        : undefined,
    [detail]
  );

  const deleteInitiative = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/initiatives/${initiativeId}`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) throw new Error(body.code ?? 'delete_failed');
      return body;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['initiatives-list'] });
      queryClient.removeQueries({ queryKey: ['initiative', initiativeId] });
      setIsDeleteOpen(false);
      toast({ title: t('initiative_detail_deleted_title') });
      router.push(detail?.parent ? `/initiatives/${detail.parent.id}` : '/initiatives');
    },
  });

  if (isLoading) {
    return (
      <PageFrame contentClassName="flex min-h-[50vh] max-w-6xl items-center justify-center">
        <h1 className="sr-only">{t('initiative_detail_kicker')}</h1>
        <div className="text-muted-foreground flex items-center text-sm">
          <Loader2 className="me-2 h-4 w-4 animate-spin" />
          {t('initiative_detail_loading')}
        </div>
      </PageFrame>
    );
  }

  if (detailError || !detail) {
    return (
      <PageFrame contentClassName="flex min-h-[50vh] max-w-6xl items-center justify-center">
        <h1 className="sr-only">{t('initiative_detail_kicker')}</h1>
        <Alert className="max-w-lg">
          <AlertTitle>{t('toast_access_denied_title')}</AlertTitle>
          <AlertDescription>
            {detailError instanceof Error ? detailError.message : t('initiative_detail_error_load')}
          </AlertDescription>
        </Alert>
      </PageFrame>
    );
  }

  const parsedTarget = detail.initiative.targetDate
    ? new Date(`${detail.initiative.targetDate}T00:00:00`)
    : null;
  const targetDateLabel =
    parsedTarget && !Number.isNaN(parsedTarget.getTime())
      ? formatter.dateTime(parsedTarget, { year: 'numeric', month: 'short', day: 'numeric' })
      : null;

  return (
    <PageFrame className="animate-fade-in" contentClassName="max-w-7xl">
      <Link
        href="/initiatives"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -mb-1 inline-flex min-h-8 items-center gap-1 rounded-sm text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
      >
        <ChevronLeft className="h-3 w-3 rtl:rotate-180" />
        {t('initiative_detail_all_initiatives')}
      </Link>
      <PageHeader
        kicker={t('initiative_detail_kicker')}
        title={detail.initiative.name}
        description={detail.initiative.description}
        actions={
          <>
            <InitiativeStatusBadge status={detail.initiative.status} />
            <Button size="sm" variant="outline" onClick={() => setIsEditOpen(true)}>
              <Pencil className="me-2 h-3.5 w-3.5" />
              {t('initiative_detail_edit')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              onClick={() => {
                deleteInitiative.reset();
                setIsDeleteOpen(true);
              }}
              aria-label={t('initiative_detail_delete')}
              title={t('initiative_detail_delete')}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </>
        }
      />

      <dl className="text-muted-foreground flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <div className="flex items-center gap-1.5">
          <CalendarDays className="h-4 w-4" />
          <dt className="sr-only">{t('initiative_form_target_date')}</dt>
          <dd>
            {targetDateLabel
              ? t('initiative_detail_target', { date: targetDateLabel })
              : t('initiative_detail_no_target')}
          </dd>
        </div>
        {detail.parent ? (
          <div className="flex items-center gap-1.5">
            <dt>{t('initiative_detail_parent')}</dt>
            <dd>
              <Link
                href={`/initiatives/${detail.parent.id}`}
                className="text-foreground hover:text-primary font-medium"
              >
                {detail.parent.name}
              </Link>
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,0.8fr)]">
        {/* Roll-up + member projects */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('initiative_detail_rollup')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-3">
                <Progress
                  value={rollup?.percent ?? 0}
                  className="h-3 flex-1"
                  aria-label={t('initiative_detail_rollup')}
                />
                <div className="w-16 text-end font-mono text-sm tabular-nums">
                  {rollup?.percent ?? 0}%
                </div>
              </div>
              <p className="text-muted-foreground text-xs">
                {rollup
                  ? t('initiative_detail_rollup_summary', {
                      done: rollup.done,
                      total: rollup.total,
                      count: rollup.projectCount,
                    })
                  : t('initiative_detail_no_data')}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
              <CardTitle className="text-base">{t('initiative_detail_member_projects')}</CardTitle>
              <Button size="sm" variant="ghost" onClick={() => setIsEditOpen(true)}>
                <Pencil className="me-2 h-3.5 w-3.5" />
                {t('initiative_detail_manage_projects')}
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {detail.projects.length === 0 ? (
                <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
                  <p className="text-muted-foreground text-sm">
                    {t('initiative_detail_no_projects')}
                  </p>
                  <Button size="sm" variant="outline" onClick={() => setIsEditOpen(true)}>
                    <Plus className="me-2 h-3.5 w-3.5" />
                    {t('initiative_detail_link_projects')}
                  </Button>
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="border-border bg-surface border-b">
                    <tr className="text-muted-foreground text-start text-[10px] uppercase tracking-wider">
                      <th className="px-4 py-2">{t('initiative_detail_col_key')}</th>
                      <th className="px-4 py-2">{t('initiative_detail_col_project')}</th>
                      <th className="px-4 py-2">{t('initiative_detail_col_issues')}</th>
                      <th className="px-4 py-2 text-end">{t('initiative_detail_col_progress')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.projects.map((p) => {
                      const stats = rollup?.perProject.find((r) => r.projectId === p.projectId);
                      return (
                        <tr key={p.projectId} className="border-border border-b last:border-b-0">
                          <td className="text-muted-foreground px-4 py-2 font-mono text-xs">
                            {p.projectKey ?? '—'}
                          </td>
                          <td className="px-4 py-2">
                            {p.projectKey ? (
                              <Link
                                href={`/projects/${p.projectKey.toLowerCase()}/views`}
                                className="hover:text-primary"
                              >
                                {p.projectName ?? p.projectKey}
                              </Link>
                            ) : (
                              (p.projectName ?? p.projectId)
                            )}
                          </td>
                          <td className="text-muted-foreground px-4 py-2 text-xs">
                            {stats ? `${stats.done}/${stats.total}` : '—'}
                          </td>
                          <td className="px-4 py-2 text-end font-mono text-xs tabular-nums">
                            {stats ? `${stats.percent}%` : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
              <CardTitle className="text-base">{t('initiative_detail_sub_initiatives')}</CardTitle>
              <Button size="sm" variant="ghost" onClick={() => setIsSubCreateOpen(true)}>
                <Plus className="me-2 h-3.5 w-3.5" />
                {t('initiative_detail_add_sub_initiative')}
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {detail.children.length === 0 ? (
                <p className="text-muted-foreground px-6 py-6 text-center text-sm">
                  {t('initiative_detail_no_sub_initiatives')}
                </p>
              ) : (
                <ul>
                  {detail.children.map((child) => (
                    <li
                      key={child.id}
                      className="border-border flex items-center justify-between border-b px-4 py-2 last:border-b-0"
                    >
                      <Link
                        href={`/initiatives/${child.id}`}
                        className="text-foreground hover:text-primary text-sm"
                      >
                        {child.name}
                      </Link>
                      <InitiativeStatusBadge status={child.status} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Updates feed + post-update form */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('initiative_detail_post_update')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="initiative-update-status" className="kicker text-[10px]">
                  {t('initiative_detail_status')}
                </label>
                <Select
                  value={status}
                  onValueChange={(v) => setStatus(v as 'green' | 'yellow' | 'red')}
                >
                  <SelectTrigger id="initiative-update-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="green">{t('initiative_detail_status_green')}</SelectItem>
                    <SelectItem value="yellow">{t('initiative_detail_status_yellow')}</SelectItem>
                    <SelectItem value="red">{t('initiative_detail_status_red')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="kicker text-[10px]">{t('initiative_detail_summary')}</label>
                <Textarea
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder={t('initiative_detail_summary_placeholder')}
                  rows={3}
                />
              </div>
              <div className="space-y-1">
                <label className="kicker text-[10px]">{t('initiative_detail_blockers')}</label>
                <Input
                  value={blockers}
                  onChange={(e) => setBlockers(e.target.value)}
                  placeholder={t('initiative_detail_blockers_placeholder')}
                />
              </div>
              <div className="space-y-1">
                <label className="kicker text-[10px]">{t('initiative_detail_next_steps')}</label>
                <Input
                  value={nextSteps}
                  onChange={(e) => setNextSteps(e.target.value)}
                  placeholder={t('initiative_detail_next_steps_placeholder')}
                />
              </div>
              <Button
                onClick={() => postUpdate.mutate()}
                disabled={!summary || postUpdate.isPending}
                className="w-full"
              >
                {postUpdate.isPending ? (
                  <Loader2 className="me-2 h-3 w-3 animate-spin" />
                ) : (
                  <Send className="me-2 h-3 w-3" />
                )}
                {t('initiative_detail_post_update')}
              </Button>
              {postUpdate.error ? (
                <p className="text-destructive text-xs">{t('initiative_detail_error_post')}</p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('initiative_detail_updates')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 p-4">
              {!updates?.updates || updates.updates.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('initiative_detail_no_updates')}</p>
              ) : (
                updates.updates.map((u) => (
                  <div key={u.id} className="border-border bg-surface rounded-md border p-3">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="text-foreground text-xs font-medium">
                        {u.authorName ?? t('initiative_detail_anonymous')}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <InitiativeHealthBadge status={u.status} />
                        <span className="text-muted-foreground text-[10px]">{u.weekOf}</span>
                      </div>
                    </div>
                    <p className="text-sm">{u.summary}</p>
                    {u.blockers ? (
                      <p className="text-muted-foreground mt-1 text-xs">
                        <span className="font-medium">{t('initiative_detail_blockers_label')}</span>{' '}
                        {u.blockers}
                      </p>
                    ) : null}
                    {u.nextSteps ? (
                      <p className="text-muted-foreground mt-1 text-xs">
                        <span className="font-medium">{t('initiative_detail_next_label')}</span>{' '}
                        {u.nextSteps}
                      </p>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <InitiativeFormDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        workspaceId={detail.initiative.workspaceId}
        initiative={formValues}
      />
      <InitiativeFormDialog
        open={isSubCreateOpen}
        onOpenChange={setIsSubCreateOpen}
        workspaceId={detail.initiative.workspaceId}
        defaultParentId={detail.initiative.id}
      />

      <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('initiative_detail_delete_title')}</DialogTitle>
            <DialogDescription>
              {t('initiative_detail_delete_description', { name: detail.initiative.name })}
            </DialogDescription>
          </DialogHeader>
          {deleteInitiative.isError ? (
            <p role="alert" className="text-destructive text-sm">
              {deleteInitiative.error instanceof Error &&
              deleteInitiative.error.message === 'has_children'
                ? t('initiative_detail_delete_has_children')
                : t('initiatives_error_generic')}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsDeleteOpen(false)}>
              {t('initiatives_form_cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteInitiative.mutate()}
              disabled={deleteInitiative.isPending}
            >
              {deleteInitiative.isPending ? (
                <Loader2 className="me-2 h-4 w-4 animate-spin" />
              ) : null}
              {t('initiative_detail_delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageFrame>
  );
}
