const DEFAULT_APP_BASE_URL = 'http://localhost:3000';

function normalizeBaseUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    return url.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getAppBaseUrl(origin?: string): string {
  const candidates = [
    process.env.APP_URL,
    process.env.AUTH_URL,
    process.env.NEXTAUTH_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    origin,
    DEFAULT_APP_BASE_URL,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeBaseUrl(candidate);
    if (normalized) return normalized;
  }

  return DEFAULT_APP_BASE_URL;
}

function isLoopback(baseUrl: string): boolean {
  const { hostname } = new URL(baseUrl);
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/**
 * Base for canonical links and social preview images. Prefers a public address:
 * on Vercel, the project's production domain replaces a missing or localhost
 * app URL, which would otherwise break every shared link preview.
 */
export function getMetadataBaseUrl(): URL {
  const vercelDomain = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    vercelDomain ? `https://${vercelDomain}` : undefined,
  ]
    .map(normalizeBaseUrl)
    .filter((value): value is string => value !== null);

  return new URL(
    candidates.find((value) => !isLoopback(value)) ?? candidates[0] ?? DEFAULT_APP_BASE_URL
  );
}

export function buildAppUrl(path: string, origin?: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${getAppBaseUrl(origin)}${normalizedPath}`;
}
