'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Building2, Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useOrganization } from '@/lib/hooks/use-organization';

interface CreateOrganizationDialogProps {
  /** Optional custom trigger element. Defaults to a "New Organization" button. */
  trigger?: React.ReactNode;
}

/** Error codes returned by POST /api/organizations. */
type CreateOrganizationErrorCode = 'SLUG_TAKEN' | 'ORG_LIMIT_REACHED' | 'ORG_CREATION_DISABLED';

class CreateOrganizationError extends Error {
  constructor(readonly code: CreateOrganizationErrorCode | null) {
    super(code ?? 'CREATE_ORGANIZATION_FAILED');
  }
}

export function slugifyOrganizationName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function CreateOrganizationDialog({ trigger }: CreateOrganizationDialogProps) {
  const [open, setOpen] = useState(false);
  const setCurrentOrganization = useOrganization((s) => s.setCurrentOrganization);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const router = useRouter();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const t = useTranslations('projectsPages');

  const handleNameChange = (value: string) => {
    setName(value);
    setSlug(slugifyOrganizationName(value));
  };

  const createOrgMutation = useMutation({
    mutationFn: async (data: { name: string; slug: string }) => {
      const response = await fetch('/api/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      if (!response.ok) {
        const error = (await response.json().catch(() => ({}))) as { code?: string };
        const code =
          error.code === 'SLUG_TAKEN' ||
          error.code === 'ORG_LIMIT_REACHED' ||
          error.code === 'ORG_CREATION_DISABLED'
            ? error.code
            : null;
        throw new CreateOrganizationError(code);
      }

      return (await response.json()) as { id: string; name: string };
    },
    onSuccess: (data) => {
      toast({
        title: t('org_created_title'),
        description: t('org_created_description', { name: data.name }),
      });
      // Switch into the new organization so the owner lands in it right away.
      setCurrentOrganization(data.id);
      queryClient.invalidateQueries();
      setOpen(false);
      setName('');
      setSlug('');
      router.push('/dashboard');
      router.refresh();
    },
    onError: (error) => {
      const code = error instanceof CreateOrganizationError ? error.code : null;
      const description =
        code === 'SLUG_TAKEN'
          ? t('org_slug_taken')
          : code === 'ORG_LIMIT_REACHED'
            ? t('org_create_limit')
            : code === 'ORG_CREATION_DISABLED'
              ? t('org_create_disabled')
              : t('org_create_error_description');
      toast({
        title: t('org_create_error_title'),
        description,
        variant: 'destructive',
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !slug) return;
    createOrgMutation.mutate({ name, slug });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" className="gap-2">
            <Plus className="h-4 w-4" />
            {t('org_new_button')}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="bg-primary/10 flex h-9 w-9 items-center justify-center rounded-md">
              <Building2 className="text-primary h-4 w-4" />
            </div>
            <div>
              <DialogTitle>{t('org_create_title')}</DialogTitle>
              <DialogDescription>{t('org_create_subtitle')}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-2">
            <Label htmlFor="org-name">{t('org_name_label')}</Label>
            <Input
              id="org-name"
              placeholder={t('org_name_placeholder')}
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="org-slug">{t('org_slug_label')}</Label>
            <Input
              id="org-slug"
              placeholder={t('org_slug_placeholder')}
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              pattern="[a-z0-9-]+"
              maxLength={100}
              required
            />
            <p className="text-muted-foreground text-xs">{t('org_slug_helper')}</p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOpen(false)}
              disabled={createOrgMutation.isPending}
            >
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!name || !slug || createOrgMutation.isPending}
            >
              {createOrgMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('create')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
