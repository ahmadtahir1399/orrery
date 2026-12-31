/**
 * Providers a user can connect to Orrery with their own key. Safe to import
 * from client components: no secrets, no server-only modules.
 *
 * Model ids are suggestions only. Users can type any model their key can
 * reach, because providers rename and retire models often.
 */

export const ORRERY_PROVIDERS = ['gemini', 'anthropic', 'openai', 'xai', 'openrouter'] as const;

export type OrreryProvider = (typeof ORRERY_PROVIDERS)[number];

export interface OrreryProviderInfo {
  /** Brand name, shown as-is in every locale. */
  label: string;
  defaultModel: string;
  suggestedModels: string[];
  /** Typical key prefix, shown as an input placeholder. */
  keyPlaceholder: string;
  /** Where the user creates a key. */
  keyUrl: string;
}

export const ORRERY_PROVIDER_INFO: Record<OrreryProvider, OrreryProviderInfo> = {
  gemini: {
    label: 'Google Gemini',
    defaultModel: 'gemini-flash-lite-latest',
    suggestedModels: ['gemini-flash-lite-latest', 'gemini-flash-latest'],
    keyPlaceholder: 'AIza…',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  anthropic: {
    label: 'Anthropic Claude',
    defaultModel: 'claude-opus-5-5',
    suggestedModels: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
    keyPlaceholder: 'sk-ant-…',
    keyUrl: 'https://platform.claude.com/settings/keys',
  },
  openai: {
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-5-mini'],
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  xai: {
    label: 'xAI Grok',
    defaultModel: 'grok-4',
    suggestedModels: ['grok-4', 'grok-3-mini'],
    keyPlaceholder: 'xai-…',
    keyUrl: 'https://console.x.ai',
  },
  openrouter: {
    label: 'OpenRouter',
    defaultModel: 'openrouter/auto',
    suggestedModels: [
      'openrouter/auto',
      'meta-llama/llama-3.3-70b-instruct',
      'deepseek/deepseek-chat',
    ],
    keyPlaceholder: 'sk-or-…',
    keyUrl: 'https://openrouter.ai/keys',
  },
};

export function isOrreryProvider(value: unknown): value is OrreryProvider {
  return typeof value === 'string' && (ORRERY_PROVIDERS as readonly string[]).includes(value);
}
