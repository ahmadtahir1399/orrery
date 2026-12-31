/**
 * Orrery tool executor.
 *
 * SECURITY-CRITICAL: this is the only place that turns a tool call into a
 * real request. It never writes to the database directly and never
 * re-implements authorization — every call is an in-process `fetch()` back
 * into this same server's REST routes (`/api/issues`, `/api/projects`, ...),
 * forwarding the caller's own session cookie. So:
 *
 *   - Orrery cannot act as anyone other than the user who is chatting, and
 *     cannot exceed that user's project role: a member without edit rights
 *     gets the same 403 here that the board UI would give them.
 *   - Tenant scoping, validation and audit logging run inside the target
 *     route exactly as for any other caller.
 *   - Write tools never run from a model's tool call. The orchestrator turns
 *     them into proposals the user must confirm; only the confirm endpoint
 *     calls `executeOrreryTool` for a write. Because a person approves each
 *     exact change, these requests are the user's own actions and carry no
 *     `agentPolicy` marker.
 *
 * The target path is always a fixed literal chosen by the tool name, never a
 * path derived from model output, so the model can supply arguments but
 * never a URL or route.
 */

import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { resolveProjectCapabilityAccess } from '@/lib/auth/project-access';
import { orreryToolSchemas, ORRERY_WRITE_TOOLS, type OrreryToolName } from './tools';

export type OrreryToolResult =
  | { outcome: 'ok'; status: number; data: unknown }
  | { outcome: 'denied'; status: number; message: string }
  | {
      outcome: 'approval_required';
      status: number;
      approvalRequestId: string | null;
      message: string;
    }
  | { outcome: 'error'; status: number; message: string };

const MAX_LISTED_ISSUES = 150;
const ISSUE_KEY_PATTERN = /^([A-Za-z][A-Za-z0-9]{0,19})-(\d+)$/;

interface ProjectRow {
  id: string;
  key: string;
  name: string;
}

/**
 * Per-request executor state. Caches the project list so resolving several
 * project references in one turn costs one request.
 */
export class OrreryExecutionContext {
  private projectsPromise: Promise<ProjectRow[]> | null = null;

  constructor(
    readonly request: NextRequest,
    readonly userId: string
  ) {}

  projects(): Promise<ProjectRow[]> {
    if (!this.projectsPromise) {
      this.projectsPromise = callInternalRoute(this.request, 'GET', '/api/projects', {
        query: { includeArchived: false, limit: 100 },
      }).then((result) =>
        result.outcome === 'ok' && Array.isArray(result.data)
          ? (result.data as Array<Record<string, unknown>>).map((p) => ({
              id: String(p.id ?? ''),
              key: String(p.key ?? ''),
              name: String(p.name ?? ''),
            }))
          : []
      );
    }
    return this.projectsPromise;
  }

  /** Resolve a project id, key or exact name to a readable project. */
  async resolveProject(ref: string): Promise<ProjectRow | null> {
    const needle = ref.trim().toLowerCase();
    const projects = await this.projects();
    return (
      projects.find((p) => p.id === ref) ??
      projects.find((p) => p.key.toLowerCase() === needle) ??
      projects.find((p) => p.name.toLowerCase() === needle) ??
      null
    );
  }

  /** Resolve an issue id or key ("TN-12") to the issue the user can read. */
  async resolveIssue(ref: string): Promise<Record<string, unknown> | null> {
    const keyMatch = ISSUE_KEY_PATTERN.exec(ref.trim());
    let issueId = ref.trim();
    if (keyMatch) {
      const project = await this.resolveProject(keyMatch[1]!);
      if (!project) return null;
      const listed = await callInternalRoute(this.request, 'GET', '/api/issues', {
        query: { projectId: project.id },
      });
      const issues = issuesFrom(listed);
      const match = issues.find(
        (i) => String(i.key ?? '').toUpperCase() === ref.trim().toUpperCase()
      );
      if (!match) return null;
      issueId = String(match.id);
    }
    const result = await callInternalRoute(
      this.request,
      'GET',
      `/api/issues/${encodeURIComponent(issueId)}`,
      {}
    );
    if (result.outcome !== 'ok' || !result.data || typeof result.data !== 'object') return null;
    const data = result.data as Record<string, unknown>;
    return (data.issue as Record<string, unknown> | undefined) ?? data;
  }
}

async function callInternalRoute(
  request: NextRequest,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  init: { query?: Record<string, unknown>; body?: Record<string, unknown> }
): Promise<OrreryToolResult> {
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
      // Loopback call: never follow a redirect, so the forwarded cookie can
      // only ever reach this same origin.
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
  const body = (payload as Record<string, unknown> | null) ?? {};

  if (response.status === 202) {
    return {
      outcome: 'approval_required',
      status: 202,
      approvalRequestId: typeof body.approvalRequestId === 'string' ? body.approvalRequestId : null,
      message: 'This action needs approval from a workspace admin before it takes effect.',
    };
  }
  if (response.status === 403) {
    const message =
      typeof body.error === 'string'
        ? body.error
        : "You don't have permission to do that in this project.";
    return { outcome: 'denied', status: 403, message };
  }
  if (!response.ok) {
    const message =
      typeof body.error === 'string' ? body.error : `Request failed (${response.status})`;
    return { outcome: 'error', status: response.status, message };
  }

  return { outcome: 'ok', status: response.status, data: payload };
}

function issuesFrom(result: OrreryToolResult): Array<Record<string, unknown>> {
  if (result.outcome !== 'ok' || !result.data || typeof result.data !== 'object') return [];
  const list = (result.data as { issues?: unknown }).issues;
  return Array.isArray(list) ? (list as Array<Record<string, unknown>>) : [];
}

/** Compact issue rows plus the counts an overview needs. */
function summarizeIssues(issues: Array<Record<string, unknown>>, projects: ProjectRow[]) {
  const projectKey = new Map(projects.map((p) => [p.id, p.key]));
  const byStatus: Record<string, number> = {};
  const byAssignee: Record<string, number> = {};
  let unassigned = 0;
  for (const issue of issues) {
    const status = String(issue.status ?? 'unknown');
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    const assignee = issue.assignee as { name?: string | null } | null | undefined;
    if (issue.assigneeId && assignee) {
      const name = assignee.name || String(issue.assigneeId);
      byAssignee[name] = (byAssignee[name] ?? 0) + 1;
    } else {
      unassigned += 1;
    }
  }
  return {
    total: issues.length,
    countsByStatus: byStatus,
    assigned: issues.length - unassigned,
    unassigned,
    countsByAssignee: byAssignee,
    issues: issues.slice(0, MAX_LISTED_ISSUES).map((issue) => {
      const assignee = issue.assignee as { id?: string; name?: string | null } | null | undefined;
      return {
        id: issue.id,
        key: issue.key,
        title: issue.title,
        project: projectKey.get(String(issue.projectId)) ?? issue.projectId,
        status: issue.status,
        statusName: issue.statusName,
        priority: issue.priority,
        type: issue.type,
        assignee: issue.assigneeId && assignee ? { id: assignee.id, name: assignee.name } : null,
        dueDate: issue.dueDate ?? null,
      };
    }),
    truncated: issues.length > MAX_LISTED_ISSUES,
  };
}

/**
 * Validate `rawArgs` against the named tool's schema and perform the call.
 * Throws `z.ZodError` on invalid arguments — callers feed that back to the
 * model as a tool error instead of letting it become a 500.
 */
export async function executeOrreryTool(
  ctx: OrreryExecutionContext,
  name: OrreryToolName,
  rawArgs: unknown
): Promise<OrreryToolResult> {
  const args = orreryToolSchemas[name].parse(rawArgs) as Record<string, unknown>;
  const { request } = ctx;

  const projectIdFor = async (ref: unknown): Promise<string | null> => {
    if (typeof ref !== 'string' || !ref) return null;
    return (await ctx.resolveProject(ref))?.id ?? null;
  };
  const issueIdFor = async (ref: unknown): Promise<string | null> => {
    if (typeof ref !== 'string' || !ref) return null;
    const issue = await ctx.resolveIssue(ref);
    return issue ? String(issue.id) : null;
  };
  const notFound = (what: string): OrreryToolResult => ({
    outcome: 'error',
    status: 404,
    message: `${what} not found, or you can't see it.`,
  });

  switch (name) {
    case 'list_projects': {
      const projects = await ctx.projects();
      return { outcome: 'ok', status: 200, data: projects };
    }

    case 'list_issues': {
      let projectId: string | undefined;
      if (args.projectId) {
        const resolved = await projectIdFor(args.projectId);
        if (!resolved) return notFound('Project');
        projectId = resolved;
      }
      const result = await callInternalRoute(request, 'GET', '/api/issues', {
        query: { projectId, status: args.status, assigneeId: args.assigneeId },
      });
      if (result.outcome !== 'ok') return result;
      return {
        outcome: 'ok',
        status: 200,
        data: summarizeIssues(issuesFrom(result), await ctx.projects()),
      };
    }

    case 'list_project_members': {
      const projectId = await projectIdFor(args.projectId);
      if (!projectId) return notFound('Project');
      const result = await callInternalRoute(
        request,
        'GET',
        `/api/projects/${encodeURIComponent(projectId)}/members`,
        {}
      );
      if (result.outcome !== 'ok' || !Array.isArray(result.data)) return result;
      return {
        outcome: 'ok',
        status: 200,
        data: (result.data as Array<Record<string, unknown>>).map((m) => {
          const user = (m.user as { id?: string; name?: string | null } | undefined) ?? {};
          return { userId: user.id ?? m.userId, name: user.name ?? null, role: m.role };
        }),
      };
    }

    case 'list_project_statuses': {
      const projectId = await projectIdFor(args.projectId);
      if (!projectId) return notFound('Project');
      const result = await callInternalRoute(
        request,
        'GET',
        `/api/projects/${encodeURIComponent(projectId)}/workflow-statuses`,
        {}
      );
      if (result.outcome !== 'ok') return result;
      const statuses = ((result.data as { statuses?: unknown })?.statuses ?? []) as Array<
        Record<string, unknown>
      >;
      return {
        outcome: 'ok',
        status: 200,
        data: statuses.map((s) => ({ id: s.id, name: s.name, category: s.category })),
      };
    }

    case 'search_issues':
      return callInternalRoute(request, 'GET', '/api/search', {
        query: {
          q: args.query,
          type: 'issue',
          projectId: args.projectId
            ? ((await projectIdFor(args.projectId)) ?? args.projectId)
            : undefined,
          limit: args.limit,
          offset: args.offset,
        },
      });

    case 'get_issue': {
      const issueId = await issueIdFor(args.issueId);
      if (!issueId) return notFound('Issue');
      return callInternalRoute(request, 'GET', `/api/issues/${encodeURIComponent(issueId)}`, {});
    }

    case 'list_my_assigned':
      return callInternalRoute(request, 'GET', '/api/issues/my-issues', {
        query: { status: args.status, limit: args.limit },
      });

    case 'get_my_workload':
      return callInternalRoute(request, 'GET', '/api/metrics/my-workload', {
        query: { window: args.window },
      });

    case 'create_issue': {
      const { projectId: projectRef, ...rest } = args;
      const projectId = await projectIdFor(projectRef);
      if (!projectId) return notFound('Project');
      return callInternalRoute(request, 'POST', '/api/issues', { body: { projectId, ...rest } });
    }

    case 'update_issue': {
      const { issueId: issueRef, ...patch } = args;
      const issueId = await issueIdFor(issueRef);
      if (!issueId) return notFound('Issue');
      return callInternalRoute(request, 'PATCH', `/api/issues/${encodeURIComponent(issueId)}`, {
        body: patch,
      });
    }

    case 'assign_issue': {
      const issueId = await issueIdFor(args.issueId);
      if (!issueId) return notFound('Issue');
      return callInternalRoute(request, 'PATCH', `/api/issues/${encodeURIComponent(issueId)}`, {
        body: { assigneeId: args.assigneeId ?? null },
      });
    }

    case 'transition_status': {
      const issueId = await issueIdFor(args.issueId);
      if (!issueId) return notFound('Issue');
      return callInternalRoute(request, 'PATCH', `/api/issues/${encodeURIComponent(issueId)}`, {
        body: { statusId: args.statusId },
      });
    }

    case 'add_comment': {
      const issueId = await issueIdFor(args.issueId);
      if (!issueId) return notFound('Issue');
      return callInternalRoute(
        request,
        'POST',
        `/api/issues/${encodeURIComponent(issueId)}/comments`,
        {
          body: { content: args.body },
        }
      );
    }

    default: {
      const _never: never = name;
      throw new Error(`No executor wired for Orrery tool "${_never as string}"`);
    }
  }
}

export interface OrreryProjectAbilities {
  canCreate: boolean;
  canEditAny: boolean;
  canEditOwn: boolean;
  canAssign: boolean;
  canTransition: boolean;
  canComment: boolean;
}

/** The user's issue abilities in one project, from their project role. */
export async function getProjectAbilities(
  userId: string,
  projectId: string
): Promise<OrreryProjectAbilities> {
  const access = await resolveProjectCapabilityAccess(userId, projectId);
  if (!access.project || !access.canRead) {
    return {
      canCreate: false,
      canEditAny: false,
      canEditOwn: false,
      canAssign: false,
      canTransition: false,
      canComment: false,
    };
  }
  if (access.canManage) {
    return {
      canCreate: true,
      canEditAny: true,
      canEditOwn: true,
      canAssign: true,
      canTransition: true,
      canComment: true,
    };
  }
  const p = access.permissions;
  return {
    canCreate: Boolean(p.canCreateIssues),
    canEditAny: Boolean(p.canEditIssues),
    canEditOwn: Boolean(p.canEditIssues || p.canEditOwnIssues),
    canAssign: Boolean(p.canAssignIssues),
    canTransition: Boolean(p.canTransitionIssues),
    canComment: Boolean(p.canAddComments),
  };
}

export interface OrreryWriteTarget {
  projectKey: string | null;
  issueKey: string | null;
  issueTitle: string | null;
  /** Display name for an assigneeId in the args, when there is one. */
  assigneeName?: string | null;
  /** Display name for a statusId in the args, when there is one. */
  statusName?: string | null;
}

export type OrreryWriteCheck =
  | { ok: true; args: Record<string, unknown>; target: OrreryWriteTarget }
  | { ok: false; reason: 'invalid' | 'not_found' | 'forbidden'; message: string };

async function memberName(
  ctx: OrreryExecutionContext,
  projectId: string,
  userId: string
): Promise<string | null> {
  const result = await executeOrreryTool(ctx, 'list_project_members', { projectId });
  if (result.outcome !== 'ok' || !Array.isArray(result.data)) return null;
  const member = (result.data as Array<{ userId?: string; name?: string | null }>).find(
    (m) => m.userId === userId
  );
  return member ? (member.name ?? null) : null;
}

async function statusName(
  ctx: OrreryExecutionContext,
  projectId: string,
  statusId: string
): Promise<string | null> {
  const result = await executeOrreryTool(ctx, 'list_project_statuses', { projectId });
  if (result.outcome !== 'ok' || !Array.isArray(result.data)) return null;
  const status = (result.data as Array<{ id?: string; name?: string }>).find(
    (st) => st.id === statusId
  );
  return status?.name ?? null;
}

/**
 * Check a proposed write before showing it to the user for confirmation:
 * validates the arguments, resolves the project or issue, and applies the
 * same role rules the issue routes enforce. The routes check again when the
 * confirmed action runs; this only avoids offering a button that would fail.
 */
export async function checkOrreryWrite(
  ctx: OrreryExecutionContext,
  name: OrreryToolName,
  rawArgs: unknown
): Promise<OrreryWriteCheck> {
  if (!ORRERY_WRITE_TOOLS.has(name)) {
    return { ok: false, reason: 'invalid', message: `${name} is not a write tool.` };
  }
  const parsed = orreryToolSchemas[name].safeParse(rawArgs);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid',
      message: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    };
  }
  const args = parsed.data as Record<string, unknown>;

  if (name === 'create_issue') {
    const project = await ctx.resolveProject(String(args.projectId));
    if (!project)
      return {
        ok: false,
        reason: 'not_found',
        message: 'Project not found, or you cannot see it.',
      };
    const abilities = await getProjectAbilities(ctx.userId, project.id);
    if (!abilities.canCreate) {
      return {
        ok: false,
        reason: 'forbidden',
        message: `Your role in ${project.key} does not allow creating issues.`,
      };
    }
    let assigneeName: string | null = null;
    if (typeof args.assigneeId === 'string') {
      assigneeName = await memberName(ctx, project.id, args.assigneeId);
      if (!assigneeName) {
        return {
          ok: false,
          reason: 'invalid',
          message: 'That assignee is not a member of this project. Use list_project_members.',
        };
      }
    }
    return {
      ok: true,
      args: { ...args, projectId: project.id },
      target: { projectKey: project.key, issueKey: null, issueTitle: null, assigneeName },
    };
  }

  const issue = await ctx.resolveIssue(String(args.issueId));
  if (!issue)
    return { ok: false, reason: 'not_found', message: 'Issue not found, or you cannot see it.' };
  const projectId = String(issue.projectId ?? '');
  const abilities = await getProjectAbilities(ctx.userId, projectId);
  const isOwn = issue.reporterId === ctx.userId;
  const allowed =
    name === 'update_issue'
      ? abilities.canEditAny || (isOwn && abilities.canEditOwn)
      : name === 'assign_issue'
        ? abilities.canAssign
        : name === 'transition_status'
          ? abilities.canTransition
          : abilities.canComment;
  const issueKey = typeof issue.key === 'string' ? issue.key : null;
  if (!allowed) {
    return {
      ok: false,
      reason: 'forbidden',
      message: `Your role does not allow that change on ${issueKey ?? 'this issue'}.`,
    };
  }
  const target: OrreryWriteTarget = {
    projectKey: null,
    issueKey,
    issueTitle: typeof issue.title === 'string' ? issue.title : null,
  };
  if (name === 'assign_issue' && typeof args.assigneeId === 'string') {
    target.assigneeName = await memberName(ctx, projectId, args.assigneeId);
    if (!target.assigneeName) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'That assignee is not a member of this project. Use list_project_members.',
      };
    }
  }
  if (name === 'transition_status') {
    target.statusName = await statusName(ctx, projectId, String(args.statusId));
    if (!target.statusName) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'Unknown status for this project. Use list_project_statuses.',
      };
    }
  }
  return { ok: true, args: { ...args, issueId: String(issue.id) }, target };
}

export function isZodValidationError(err: unknown): err is z.ZodError {
  return err instanceof z.ZodError;
}
