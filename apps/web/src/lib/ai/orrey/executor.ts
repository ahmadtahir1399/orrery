/**
 * Orrey tool executor.
 *
 * SECURITY-CRITICAL: this is the only place that turns a model-proposed
 * tool call into a real HTTP request. It never talks to the database
 * directly and never re-implements permission logic — every call is an
 * in-process `fetch()` back into this *same* Next.js server's own REST
 * routes (`/api/issues`, `/api/projects`, `/api/search`, ...), forwarding
 * the caller's own session cookie. That means:
 *
 *   - Auth is `resolveApiActor`/`auth()` exactly as for a normal browser
 *     request — Orrey cannot act as anyone other than the user who is
 *     chatting, and cannot escalate beyond what that user's role already
 *     permits (a member without edit rights gets the same 403 here that
 *     they would get from the UI).
 *   - Tenant scoping, Zod validation, and audit logging all run inside the
 *     target route exactly as they do for every other caller.
 *   - Every mutating call is tagged with an `agentPolicy` marker so it
 *     flows through the existing `guardAgentAction` allow/deny/
 *     require_approval pipeline — Orrey gets zero special treatment.
 *
 * The target path is always a fixed, hardcoded literal built from the
 * tool's own name — never a path derived from model output — so there is
 * no SSRF surface: the model can supply *arguments*, never a URL or route.
 */

import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { orreyToolSchemas, type OrreyToolName } from './tools';

const ORREY_AGENT_ACTOR = 'orrey-chat';
const ORREY_AGENT_SOURCE = 'orrey-chat';

export type OrreyToolResult =
  | { outcome: 'ok'; status: number; data: unknown }
  | { outcome: 'denied'; status: number; message: string }
  | { outcome: 'approval_required'; status: number; approvalRequestId: string | null; message: string }
  | { outcome: 'error'; status: number; message: string };

function withAgentPolicy(body: Record<string, unknown>): Record<string, unknown> {
  return {
    ...body,
    agentPolicy: {
      actor: ORREY_AGENT_ACTOR,
      source: ORREY_AGENT_SOURCE,
    },
  };
}

async function callInternalRoute(
  request: NextRequest,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  init: { query?: Record<string, unknown>; body?: Record<string, unknown> }
): Promise<OrreyToolResult> {
  const url = new URL(path, request.nextUrl.origin);
  if (init.query) {
    for (const [key, value] of Object.entries(init.query)) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }
  }

  const cookie = request.headers.get('cookie');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cookie) headers.cookie = cookie;
  if (method !== 'GET') headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(init.body ?? {}),
      // Internal loopback call — never follow a redirect to an
      // attacker-controlled host, and never forward this call's own
      // cookie anywhere but back to this same origin.
      redirect: 'error',
      cache: 'no-store',
    });
  } catch (err) {
    return {
      outcome: 'error',
      status: 502,
      message: err instanceof Error ? err.message : 'Internal request failed',
    };
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (response.status === 202) {
    const body = (payload as Record<string, unknown>) ?? {};
    return {
      outcome: 'approval_required',
      status: 202,
      approvalRequestId:
        typeof body.approvalRequestId === 'string' ? body.approvalRequestId : null,
      message: 'This action needs approval from a workspace admin before it takes effect.',
    };
  }
  if (response.status === 403) {
    const body = (payload as Record<string, unknown>) ?? {};
    const message =
      typeof body.error === 'string'
        ? body.error
        : "You don't have permission to do that in this project.";
    return { outcome: 'denied', status: 403, message };
  }
  if (!response.ok) {
    const body = (payload as Record<string, unknown>) ?? {};
    const message = typeof body.error === 'string' ? body.error : `Request failed (${response.status})`;
    return { outcome: 'error', status: response.status, message };
  }

  return { outcome: 'ok', status: response.status, data: payload };
}

/**
 * Validate `rawArgs` against the named tool's schema and perform the call.
 * Throws `z.ZodError` on invalid arguments — callers should catch that and
 * feed it back to the model as a tool error rather than letting it bubble
 * into an unhandled 500.
 */
export async function executeOrreyTool(
  request: NextRequest,
  name: OrreyToolName,
  rawArgs: unknown
): Promise<OrreyToolResult> {
  const schema = orreyToolSchemas[name];
  const args = schema.parse(rawArgs) as Record<string, unknown>;

  switch (name) {
    case 'list_projects':
      return callInternalRoute(request, 'GET', '/api/projects', {
        query: { includeArchived: args.includeArchived, limit: args.limit },
      });

    case 'search_issues':
      return callInternalRoute(request, 'GET', '/api/search', {
        query: {
          q: args.query,
          type: 'issue',
          projectId: args.projectId,
          limit: args.limit,
          offset: args.offset,
        },
      });

    case 'get_issue':
      return callInternalRoute(
        request,
        'GET',
        `/api/issues/${encodeURIComponent(String(args.issueId))}`,
        {}
      );

    case 'list_my_assigned':
      return callInternalRoute(request, 'GET', '/api/issues/my-issues', {
        query: { status: args.status, limit: args.limit },
      });

    case 'get_my_workload':
      return callInternalRoute(request, 'GET', '/api/metrics/my-workload', {
        query: { window: args.window },
      });

    case 'create_issue': {
      const { projectId, ...rest } = args;
      return callInternalRoute(request, 'POST', '/api/issues', {
        body: withAgentPolicy({ projectId, ...rest }),
      });
    }

    case 'update_issue': {
      const { issueId, ...patch } = args;
      return callInternalRoute(
        request,
        'PATCH',
        `/api/issues/${encodeURIComponent(String(issueId))}`,
        { body: withAgentPolicy(patch) }
      );
    }

    case 'assign_issue': {
      const { issueId, assigneeId } = args;
      return callInternalRoute(
        request,
        'PATCH',
        `/api/issues/${encodeURIComponent(String(issueId))}`,
        { body: withAgentPolicy({ assigneeId }) }
      );
    }

    case 'transition_status': {
      const { issueId, statusId } = args;
      return callInternalRoute(
        request,
        'PATCH',
        `/api/issues/${encodeURIComponent(String(issueId))}`,
        { body: withAgentPolicy({ statusId }) }
      );
    }

    case 'add_comment': {
      const { issueId, body } = args;
      return callInternalRoute(
        request,
        'POST',
        `/api/issues/${encodeURIComponent(String(issueId))}/comments`,
        { body: withAgentPolicy({ content: body }) }
      );
    }

    default: {
      // Exhaustiveness guard — new tool added to `tools.ts` without a
      // matching case here fails loudly instead of silently no-op'ing.
      const _never: never = name;
      throw new Error(`No executor wired for Orrey tool "${_never as string}"`);
    }
  }
}

export function isZodValidationError(err: unknown): err is z.ZodError {
  return err instanceof z.ZodError;
}
