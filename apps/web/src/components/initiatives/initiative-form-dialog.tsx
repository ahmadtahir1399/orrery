'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useProjects } from '@/lib/hooks/use-projects';
import { useToast } from '@/hooks/use-toast';

export const INITIATIVE_STATUSES = [
  'planned',
  'active',
  'paused',
  'complete',
  'cancelled',
] as const;
export type InitiativeStatus = (typeof INITIATIVE_STATUSES)[number];

const NO_PARENT = '__none__';

/** Localised label for an initiative lifecycle status. */
export function useInitiativeStatusLabel(): (status: string) => string {
  const t = useTranslations('planning');
  const tProjects = useTranslations('pagesProjects');
  return (status: string) => {
    switch (status) {
      case 'active':
        return tProjects('statusActive');
      case 'paused':
        return t('status_paused');
      case 'complete':
        return t('status_completed');
      case 'cancelled':
        return t('status_cancelled');
      default:
        return t('status_planned');
    }
  };
}

interface FlatInitiative {
  id: string;
  name: string;
  workspaceId: string;
  parentInitiativeId: string | null;
}

export interface InitiativeFormValues {
  id: string;
  name: string;
  description: string | null;
  status: string;
  targetDate: string | null;
  parentInitiativeId: string | null;
  projectIds: string[];
}

interface InitiativeFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string | null;
  /** Present when editing an existing initiative. */
  initiative?: InitiativeFormValues;
  /** Pre-selected parent when creating a sub-initiative. */
  defaultParentId?: string | null;
}

/** Every id beneath `rootId` (exclusive) in the flat list. */
function collectDescendantIds(rootId: string, rows: FlatInitiative[]): Set<string> {
  const byParent = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.parentInitiativeId) continue;
    const list = byParent.get(row.parentInitiativeId) ?? [];
    list.push(row.id);
    byParent.set(row.parentInitiativeId, list);
  }
  const out = new Set<string>();
  const stack = [...(byParent.get(rootId) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (out.has(next)) continue;
    out.add(next);
    stack.push(...(byParent.get(next) ?? []));
  }
  return out;
}

class InitiativeSaveError extends Error {
  constructor(readonly code: string | null) {
    super(code ?? 'save_failed');
  }
}

export function InitiativeFormDialog({
  open,
  onOpenChange,
  workspaceId,
  initiative,
  defaultParentId = null,
}: InitiativeFormDialogProps) {
  const t = useTranslations('pagesHome');
  const statusLabel = useInitiativeStatusLabel();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isEdit = Boolean(initiative);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<string>('planned');
  const [targetDate, setTargetDate] = useState('');
  const [parentId, setParentId] = useState<string>(NO_PARENT);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  // Reset the form each time the dialog opens so it always reflects the
  // latest saved values (or a clean slate for a new initiative).
  useEffect(() => {
    if (!open) return;
    setName(initiative?.name ?? '');
    setDescription(initiative?.description ?? '');
    setStatus(initiative?.status ?? 'planned');
    setTargetDate(initiative?.targetDate ?? '');
    setParentId(initiative?.parentInitiativeId ?? defaultParentId ?? NO_PARENT);
    setProjectIds(initiative?.projectIds ?? []);
    setErrorCode(null);
  }, [open, initiative, defaultParentId]);

  const { data: projects, isLoading: projectsLoading } = useProjects({
    organizationId: workspaceId,
    enabled: open && Boolean(workspaceId),
  });

  const { data: initiativesData } = useQuery<{ flat: FlatInitiative[] }>({
    queryKey: ['initiatives-list'],
    queryFn: async () => {
      const res = await fetch('/api/initiatives');
      if (!res.ok) throw new Error(t('initiatives_error_generic'));
      return res.json();
    },
    enabled: open,
  });

  const parentOptions = useMemo(() => {
    const rows = (initiativesData?.flat ?? []).filter((row) => row.workspaceId === workspaceId);
    if (!initiative) return rows;
    // An initiative can't move under itself or anything beneath it.
    const blocked = collectDescendantIds(initiative.id, rows);
    blocked.add(initiative.id);
    return rows.filter((row) => !blocked.has(row.id));
  }, [initiativesData, workspaceId, initiative]);

  const workspaceProjects = useMemo(
    () => (projects ?? []).filter((project) => project.organizationId === workspaceId),
    [projects, workspaceId]
  );

  const save = useMutation({
    mutationFn: async () => {
      if (!workspaceId) throw new InitiativeSaveError('NO_WORKSPACE');
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        status,
        targetDate: targetDate || null,
        parentInitiativeId: parentId === NO_PARENT ? null : parentId,
        projectIds,
      };
      const res = await fetch(isEdit ? `/api/initiatives/${initiative!.id}` : '/api/initiatives', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isEdit ? payload : { ...payload, workspaceId }),
      });
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) throw new InitiativeSaveError(body.code ?? null);
      return body;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['initiatives-list'] });
      queryClient.invalidateQueries({ queryKey: ['initiative'] });
      queryClient.invalidateQueries({ queryKey: ['initiative-rollup'] });
      onOpenChange(false);
      toast({
        title: isEdit ? t('initiative_form_saved_title') : t('initiatives_toast_created_title'),
        description: isEdit
          ? t('initiative_form_saved_description')
          : t('initiatives_toast_created_description'),
      });
    },
    onError: (error) => {
      setErrorCode(error instanceof InitiativeSaveError ? error.code : null);
    },
  });

  const errorMessage = (() => {
    if (!save.isError) return null;
    switch (errorCode) {
      case 'NO_WORKSPACE':
        return t('initiatives_error_no_workspace');
      case 'DEPTH_EXCEEDED':
        return t('initiative_form_error_depth');
      case 'SLUG_TAKEN':
        return t('initiative_form_error_name_taken');
      case 'CYCLE':
        return t('initiative_form_error_cycle');
      default:
        return t('initiatives_error_generic');
    }
  })();

  function toggleProject(projectId: string, checked: boolean) {
    setProjectIds((current) =>
      checked
        ? Array.from(new Set([...current, projectId]))
        : current.filter((id) => id !== projectId)
    );
  }

  const canSubmit = Boolean(name.trim()) && Boolean(workspaceId) && !save.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t('initiative_form_edit_title') : t('initiatives_new')}
          </DialogTitle>
          <DialogDescription>{t('initiative_form_dialog_description')}</DialogDescription>
        </DialogHeader>

        <form
          id="initiative-form"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit) save.mutate();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="initiative-name">{t('initiatives_form_name')}</Label>
            <Input
              id="initiative-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('initiatives_form_name_placeholder')}
              maxLength={200}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="initiative-description">{t('initiatives_form_description')}</Label>
            <Textarea
              id="initiative-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('initiatives_form_description_placeholder')}
              rows={3}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="initiative-status">{t('initiatives_col_status')}</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger id="initiative-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INITIATIVE_STATUSES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {statusLabel(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="initiative-target-date">{t('initiative_form_target_date')}</Label>
              <Input
                id="initiative-target-date"
                type="date"
                value={targetDate}
                onChange={(event) => setTargetDate(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="initiative-parent">{t('initiative_form_parent')}</Label>
            <Select value={parentId} onValueChange={setParentId}>
              <SelectTrigger id="initiative-parent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PARENT}>{t('initiative_form_parent_none')}</SelectItem>
                {parentOptions.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">{t('initiative_form_parent_hint')}</p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('initiative_form_projects')}</legend>
            <p className="text-muted-foreground text-xs">{t('initiative_form_projects_hint')}</p>
            <div className="border-border max-h-48 overflow-y-auto rounded-md border">
              {projectsLoading ? (
                <div className="text-muted-foreground flex items-center justify-center py-6 text-sm">
                  <Loader2 className="me-2 h-4 w-4 animate-spin" />
                  {t('initiatives_loading')}
                </div>
              ) : workspaceProjects.length === 0 ? (
                <div className="text-muted-foreground px-3 py-6 text-center text-sm">
                  {t('initiative_form_projects_empty')}{' '}
                  <Link href="/projects" className="text-primary hover:underline">
                    {t('initiative_form_projects_create')}
                  </Link>
                </div>
              ) : (
                <ul>
                  {workspaceProjects.map((project) => {
                    const checkboxId = `initiative-project-${project.id}`;
                    return (
                      <li
                        key={project.id}
                        className="border-border flex items-center gap-3 border-b px-3 py-2 last:border-b-0"
                      >
                        <Checkbox
                          id={checkboxId}
                          checked={projectIds.includes(project.id)}
                          onCheckedChange={(checked) => toggleProject(project.id, checked === true)}
                        />
                        <label
                          htmlFor={checkboxId}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm"
                        >
                          <span className="text-muted-foreground w-12 shrink-0 font-mono text-xs">
                            {project.key}
                          </span>
                          <span className="truncate">{project.name}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </fieldset>

          {errorMessage ? (
            <p role="alert" className="text-destructive text-sm">
              {errorMessage}
            </p>
          ) : null}
        </form>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('initiatives_form_cancel')}
          </Button>
          <Button type="submit" form="initiative-form" disabled={!canSubmit}>
            {save.isPending ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
            {isEdit
              ? save.isPending
                ? t('initiative_form_saving')
                : t('initiative_form_save')
              : save.isPending
                ? t('initiatives_form_creating')
                : t('initiatives_form_submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
