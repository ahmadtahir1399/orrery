'use client';

import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  ORRERY_PROVIDERS,
  ORRERY_PROVIDER_INFO,
  isOrreryProvider,
  type OrreryProvider,
} from '@/lib/ai/orrery/catalog';
import {
  invalidateOrrerySettings,
  removeOrreryKey,
  saveOrrerySettings,
  type OrrerySettingsResponse,
} from './use-orrery';

export function OrrerySettingsDialog({
  open,
  onOpenChange,
  organizationId,
  settings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string | null;
  settings: OrrerySettingsResponse | undefined;
}) {
  const t = useTranslations('orrery');
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const modelListId = useId();
  const personal = settings?.personal ?? null;

  const [provider, setProvider] = useState<OrreryProvider>('gemini');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  // Start from the saved choice each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    const initial = personal?.provider ?? 'gemini';
    setProvider(initial);
    setModel(personal?.model ?? ORRERY_PROVIDER_INFO[initial].defaultModel);
    setApiKey('');
  }, [open, personal?.provider, personal?.model]);

  const info = ORRERY_PROVIDER_INFO[provider];
  const keepsSavedKey = Boolean(personal && personal.provider === provider);

  const onProviderChange = (value: string) => {
    if (!isOrreryProvider(value)) return;
    setProvider(value);
    setModel(
      personal?.provider === value ? personal.model : ORRERY_PROVIDER_INFO[value].defaultModel
    );
  };

  const save = async () => {
    if (!apiKey.trim() && !keepsSavedKey) {
      toast({ title: t('keyRequired'), variant: 'destructive' });
      return;
    }
    setSaving(true);
    const result = await saveOrrerySettings({
      provider,
      model: model.trim(),
      apiKey: apiKey.trim() || null,
    });
    setSaving(false);
    if (!result.ok) {
      toast({
        title: result.code === 'key_required' ? t('keyRequired') : t('saveFailed'),
        variant: 'destructive',
      });
      return;
    }
    await invalidateOrrerySettings(queryClient, organizationId);
    toast({ title: t('saved') });
    onOpenChange(false);
  };

  const remove = async () => {
    setRemoving(true);
    const ok = await removeOrreryKey();
    setRemoving(false);
    if (!ok) {
      toast({ title: t('saveFailed'), variant: 'destructive' });
      return;
    }
    await invalidateOrrerySettings(queryClient, organizationId);
    toast({ title: t('removed') });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('settingsTitle')}</DialogTitle>
          <DialogDescription>{t('settingsDescription')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="orrery-provider">{t('provider')}</Label>
            <Select value={provider} onValueChange={onProviderChange}>
              <SelectTrigger id="orrery-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ORRERY_PROVIDERS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {ORRERY_PROVIDER_INFO[p].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="orrery-model">{t('model')}</Label>
            <Input
              id="orrery-model"
              list={modelListId}
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={info.defaultModel}
              autoComplete="off"
              spellCheck={false}
            />
            <datalist id={modelListId}>
              {info.suggestedModels.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <p className="text-muted-foreground text-xs">{t('modelHint')}</p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="orrery-key">{t('apiKey')}</Label>
              <a
                href={info.keyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary inline-flex items-center gap-1 text-xs hover:underline"
              >
                {t('getKey')}
                <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            </div>
            <Input
              id="orrery-key"
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={info.keyPlaceholder}
              autoComplete="off"
              spellCheck={false}
            />
            {keepsSavedKey && personal ? (
              <p className="text-muted-foreground text-xs">
                {t('apiKeyKeepHint', { preview: personal.keyPreview })}
              </p>
            ) : null}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {personal ? (
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={() => void remove()}
              disabled={removing || saving}
            >
              {removing ? <Loader2 className="me-1 h-4 w-4 animate-spin" aria-hidden /> : null}
              {t('removeKey')}
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={() => void save()} disabled={saving || removing}>
            {saving ? <Loader2 className="me-1 h-4 w-4 animate-spin" aria-hidden /> : null}
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
