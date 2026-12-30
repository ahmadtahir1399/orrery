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
  ORREY_PROVIDERS,
  ORREY_PROVIDER_INFO,
  isOrreyProvider,
  type OrreyProvider,
} from '@/lib/ai/orrey/catalog';
import {
  invalidateOrreySettings,
  removeOrreyKey,
  saveOrreySettings,
  type OrreySettingsResponse,
} from './use-orrey';

export function OrreySettingsDialog({
  open,
  onOpenChange,
  organizationId,
  settings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string | null;
  settings: OrreySettingsResponse | undefined;
}) {
  const t = useTranslations('orrey');
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const modelListId = useId();
  const personal = settings?.personal ?? null;

  const [provider, setProvider] = useState<OrreyProvider>('gemini');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  // Start from the saved choice each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    const initial = personal?.provider ?? 'gemini';
    setProvider(initial);
    setModel(personal?.model ?? ORREY_PROVIDER_INFO[initial].defaultModel);
    setApiKey('');
  }, [open, personal?.provider, personal?.model]);

  const info = ORREY_PROVIDER_INFO[provider];
  const keepsSavedKey = Boolean(personal && personal.provider === provider);

  const onProviderChange = (value: string) => {
    if (!isOrreyProvider(value)) return;
    setProvider(value);
    setModel(
      personal?.provider === value ? personal.model : ORREY_PROVIDER_INFO[value].defaultModel
    );
  };

  const save = async () => {
    if (!apiKey.trim() && !keepsSavedKey) {
      toast({ title: t('keyRequired'), variant: 'destructive' });
      return;
    }
    setSaving(true);
    const result = await saveOrreySettings({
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
    await invalidateOrreySettings(queryClient, organizationId);
    toast({ title: t('saved') });
    onOpenChange(false);
  };

  const remove = async () => {
    setRemoving(true);
    const ok = await removeOrreyKey();
    setRemoving(false);
    if (!ok) {
      toast({ title: t('saveFailed'), variant: 'destructive' });
      return;
    }
    await invalidateOrreySettings(queryClient, organizationId);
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
            <Label htmlFor="orrey-provider">{t('provider')}</Label>
            <Select value={provider} onValueChange={onProviderChange}>
              <SelectTrigger id="orrey-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ORREY_PROVIDERS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {ORREY_PROVIDER_INFO[p].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="orrey-model">{t('model')}</Label>
            <Input
              id="orrey-model"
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
              <Label htmlFor="orrey-key">{t('apiKey')}</Label>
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
              id="orrey-key"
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
