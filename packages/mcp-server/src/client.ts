/**
 * Thin REST client around the Orrery HTTP API.
 *
 * Every tool delegates to this client so we keep auth, headers, and
 * error normalization in one place. The client is intentionally minimal —
 * we want the MCP server to be a *transport*, not a re-implementation of
 * domain logic that already lives in the Next.js API routes.
 */

export interface OrreryClientOptions {
  /** Base URL of the Orrery REST API, e.g. `https://app.example.com`. */
  apiUrl: string;
  /** API key issued from the Orrery UI (Settings → API keys). */
  apiKey?: string;
  /**
   * Optional OAuth access token (used by the HTTP/Streamable transport once
   * we wire up the OAuth 2.1 + PKCE flow — see `src/auth.ts`). If both are
   * supplied, `accessToken` wins.
   */
  accessToken?: string;
  /** Per-request timeout in ms. Defaults to 30s. */
  timeoutMs?: number;
  /** Optional fetch implementation override (used by tests). */
  fetchImpl?: typeof fetch;
}

export class OrreryApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly body: unknown,
    message?: string
  ) {
    super(message ?? `Orrery API error ${status} ${statusText}`);
    this.name = 'OrreryApiError';
  }
}

export interface ToolErrorPayload {
  error: string;
  /** HTTP status of the Orrery API response, when the error came from one. */
  status?: number;
  /** Machine-readable API error code, e.g. `workflow_transition_not_allowed`. */
  code?: string;
}

/**
 * Shape a tool failure for MCP clients. API errors keep their HTTP status and
 * typed `code` so an agent can tell a workflow rejection (and which rule)
 * from an outage instead of seeing only "Orrery API error 409".
 */
export function toolErrorPayload(err: unknown): ToolErrorPayload {
  if (err instanceof OrreryApiError) {
    const body =
      err.body && typeof err.body === 'object' ? (err.body as Record<string, unknown>) : {};
    const code = typeof body.code === 'string' ? body.code : undefined;
    const apiMessage = typeof body.error === 'string' ? body.error : undefined;
    return {
      error: apiMessage ?? err.message,
      status: err.status,
      ...(code ? { code } : {}),
    };
  }
  return { error: err instanceof Error ? err.message : String(err) };
}

export class OrreryClient {
  private readonly apiUrl: string;
  private readonly apiKey?: string;
  private readonly accessToken?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: OrreryClientOptions) {
    if (!opts.apiUrl) {
      throw new Error('ORRERY_API_URL is required');
    }
    this.apiUrl = opts.apiUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.accessToken = opts.accessToken;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': '@orrery/mcp-server',
    };
    if (this.accessToken) {
      h.Authorization = `Bearer ${this.accessToken}`;
    } else if (this.apiKey) {
      // The REST actor resolver accepts long-lived Orrery keys through
      // either header. Send both for compatibility; they must contain the
      // same key or the server fails closed.
      h['X-API-Key'] = this.apiKey;
      h.Authorization = `Bearer ${this.apiKey}`;
    }
    return h;
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | number | boolean | undefined | null>
  ): Promise<T> {
    const url = new URL(path.startsWith('/') ? path : `/${path}`, this.apiUrl + '/');
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, String(v));
        }
      }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url.toString(), {
        method,
        headers: this.headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      let parsed: unknown;
      if (text.length === 0) {
        parsed = null;
      } else {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
      if (!res.ok) {
        throw new OrreryApiError(res.status, res.statusText, parsed);
      }
      return parsed as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  get<T = unknown>(
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>
  ) {
    return this.request<T>('GET', path, undefined, query);
  }
  post<T = unknown>(path: string, body?: unknown) {
    return this.request<T>('POST', path, body);
  }
  patch<T = unknown>(path: string, body?: unknown) {
    return this.request<T>('PATCH', path, body);
  }
  put<T = unknown>(path: string, body?: unknown) {
    return this.request<T>('PUT', path, body);
  }
  delete<T = unknown>(path: string) {
    return this.request<T>('DELETE', path);
  }
}

/** Build a client from environment variables (used by the stdio transport). */
export function clientFromEnv(env: NodeJS.ProcessEnv = process.env): OrreryClient {
  const apiUrl = env.ORRERY_API_URL ?? 'http://localhost:3000';
  const apiKey = env.ORRERY_API_KEY;
  return new OrreryClient({ apiUrl, apiKey });
}
