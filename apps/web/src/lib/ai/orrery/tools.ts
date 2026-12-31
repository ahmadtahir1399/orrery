/**
 * Orrery's tool palette.
 *
 * Deliberately mirrors `packages/mcp-server/src/tools/*` field-for-field —
 * same endpoints, same input shapes — because that surface is already
 * Zod-validated, permission-checked, org-scoped, and agent-policy-gated by
 * the REST routes it calls. Orrery is a second *transport* onto the exact
 * same actions an MCP tool-calling agent already has, not a new write path.
 *
 * Every tool here only describes *what* to call; `executor.ts` is the only
 * place that actually performs the HTTP call, and it is the only place
 * that attaches the `agentPolicy` marker or inspects the response.
 */

import { z } from 'zod';

export const ISSUE_PRIORITIES = ['critical', 'high', 'medium', 'low', 'none'] as const;
export const ISSUE_TYPES = ['task', 'bug', 'story', 'epic'] as const;

export const orreryToolSchemas = {
  list_projects: z.object({
    includeArchived: z.boolean().default(false),
    limit: z.number().int().min(1).max(100).default(50),
  }),

  list_issues: z.object({
    projectId: z
      .string()
      .optional()
      .describe('Project id or key. Omit to list across every project the user can read.'),
    status: z
      .enum(['backlog', 'in_progress', 'in_review', 'done', 'blocked'])
      .optional()
      .describe('Workflow status category to filter by.'),
    assigneeId: z.string().optional().describe('Only issues assigned to this user id.'),
  }),

  list_project_members: z.object({
    projectId: z.string().min(1).describe('Project id or key.'),
  }),

  list_project_statuses: z.object({
    projectId: z.string().min(1).describe('Project id or key.'),
  }),

  search_issues: z.object({
    query: z
      .string()
      .min(1)
      .describe('Free-text query — matches title, description, and key (e.g. "TN-123").'),
    projectId: z.string().optional().describe('Restrict results to a single project.'),
    limit: z.number().int().min(1).max(100).default(25),
    offset: z.number().int().min(0).default(0),
  }),

  get_issue: z.object({
    issueId: z.string().min(1).describe('Issue id, or key like "TN-123".'),
  }),

  list_my_assigned: z.object({
    status: z.enum(['open', 'in_progress', 'blocked', 'done', 'all']).default('open'),
    limit: z.number().int().min(1).max(100).default(25),
  }),

  get_my_workload: z.object({
    window: z.enum(['today', 'this_week', 'this_sprint', 'overdue']).default('this_week'),
  }),

  create_issue: z.object({
    projectId: z
      .string()
      .min(1)
      .describe('Project id. Resolve a human project name to an id via list_projects first.'),
    title: z.string().min(1).max(500),
    description: z.string().max(10_000).optional(),
    type: z.enum(ISSUE_TYPES).default('task'),
    priority: z.enum(ISSUE_PRIORITIES).default('medium'),
    assigneeId: z
      .string()
      .optional()
      .describe('User id. Only set this if the user named a specific assignee.'),
    labels: z.array(z.string()).optional(),
    dueDate: z.string().datetime().optional(),
  }),

  update_issue: z.object({
    issueId: z.string().min(1).describe('Issue id or key.'),
    title: z.string().min(1).max(500).optional(),
    description: z.string().max(10_000).optional(),
    priority: z.enum(ISSUE_PRIORITIES).optional(),
    labels: z.array(z.string()).optional(),
    dueDate: z.string().datetime().nullable().optional(),
  }),

  assign_issue: z.object({
    issueId: z.string().min(1).describe('Issue id or key.'),
    assigneeId: z
      .string()
      .min(1)
      .optional()
      .describe('User id from list_project_members. Omit to unassign the issue.'),
  }),

  transition_status: z.object({
    issueId: z.string().min(1).describe('Issue id or key.'),
    statusId: z.string().min(1).describe('Target workflow status id from list_project_statuses.'),
  }),

  add_comment: z.object({
    issueId: z.string().min(1).describe('Issue id or key.'),
    body: z.string().min(1).describe('Markdown-formatted comment body.'),
  }),
} as const;

export type OrreryToolName = keyof typeof orreryToolSchemas;

export const ORRERY_READ_TOOLS: ReadonlySet<OrreryToolName> = new Set([
  'list_projects',
  'list_issues',
  'list_project_members',
  'list_project_statuses',
  'search_issues',
  'get_issue',
  'list_my_assigned',
  'get_my_workload',
]);

export const ORRERY_WRITE_TOOLS: ReadonlySet<OrreryToolName> = new Set([
  'create_issue',
  'update_issue',
  'assign_issue',
  'transition_status',
  'add_comment',
]);

export const ORRERY_TOOL_DESCRIPTIONS: Record<OrreryToolName, string> = {
  list_projects: 'List projects accessible to the current user in this workspace.',
  list_issues:
    'List issues with their status, priority and assignee, plus counts by status and assigned/unassigned. Use this for overviews, progress and "who is working on what".',
  list_project_members: 'List the people in a project with their user ids and project roles.',
  list_project_statuses: 'List the workflow statuses of a project with their ids and categories.',
  search_issues:
    'Full-text search across issues in this workspace, optionally restricted to one project. Always use this to resolve a human reference ("the buttons issue", "issue 7", "TN-142") to a real issue id before calling a tool that mutates an issue — never guess an id.',
  get_issue: 'Fetch a single issue with its status, assignee, priority, and comments.',
  list_my_assigned: 'List issues assigned to the current user.',
  get_my_workload:
    'Aggregated workload snapshot for the current user: counts by status/priority and issues due in a time window.',
  create_issue: 'Create a new issue in a project. The user confirms before it runs.',
  update_issue:
    'Change fields on an existing issue (title, description, priority, labels, due date). The user confirms before it runs.',
  assign_issue: 'Assign an issue to a person, or unassign it. The user confirms before it runs.',
  transition_status:
    'Move an issue to another workflow status, e.g. mark it done. The user confirms before it runs.',
  add_comment: 'Add a comment to an issue. The user confirms before it runs.',
};

/** Required-argument field names per tool, used for slot-filling prompts. */
export const ORRERY_TOOL_REQUIRED_FIELDS: Record<OrreryToolName, string[]> = {
  list_projects: [],
  list_issues: [],
  list_project_members: ['projectId'],
  list_project_statuses: ['projectId'],
  search_issues: ['query'],
  get_issue: ['issueId'],
  list_my_assigned: [],
  get_my_workload: [],
  create_issue: ['projectId', 'title'],
  update_issue: ['issueId'],
  assign_issue: ['issueId'],
  transition_status: ['issueId', 'statusId'],
  add_comment: ['issueId', 'body'],
};

function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  // Minimal, purpose-built Zod -> JSON-Schema translator covering only the
  // shapes used by `orreryToolSchemas` above (object/string/number/boolean/
  // enum/array/optional/nullable/default). Not a general-purpose converter —
  // intentionally small so it can't silently mis-describe a schema we add
  // later without a human noticing the new case is unhandled.
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as Record<string, z.ZodTypeAny>;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(shape)) {
      properties[key] = zodToJsonSchema(value);
      if (!isOptionalLike(value)) required.push(key);
    }
    return { type: 'object', properties, required, additionalProperties: false };
  }
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return zodToJsonSchema(schema.unwrap());
  }
  if (schema instanceof z.ZodDefault) {
    return zodToJsonSchema(schema.removeDefault());
  }
  if (schema instanceof z.ZodEnum) {
    return { type: 'string', enum: schema.options };
  }
  if (schema instanceof z.ZodArray) {
    return { type: 'array', items: zodToJsonSchema(schema.element) };
  }
  if (schema instanceof z.ZodNumber) {
    return { type: 'number' };
  }
  if (schema instanceof z.ZodBoolean) {
    return { type: 'boolean' };
  }
  if (schema instanceof z.ZodString) {
    return { type: 'string' };
  }
  return { type: 'string' };
}

function isOptionalLike(schema: z.ZodTypeAny): boolean {
  return (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodDefault ||
    (schema instanceof z.ZodNullable && isOptionalLike(schema.unwrap()))
  );
}

export interface OrreryToolSpec {
  name: OrreryToolName;
  description: string;
  parameters: Record<string, unknown>;
}

/** Tool specs for the model, limited to `allowed` when given. */
export function buildOrreryToolSpecs(allowed?: ReadonlySet<OrreryToolName>): OrreryToolSpec[] {
  const names = (Object.keys(orreryToolSchemas) as OrreryToolName[]).filter(
    (name) => !allowed || allowed.has(name)
  );
  return names.map((name) => ({
    name,
    description: ORRERY_TOOL_DESCRIPTIONS[name],
    parameters: zodToJsonSchema(orreryToolSchemas[name]),
  }));
}
