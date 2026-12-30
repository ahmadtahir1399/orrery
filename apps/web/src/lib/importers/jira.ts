/**
 * Jira importer adapter.
 *
 * Reads issues through `POST /rest/api/3/search/jql` (the current Jira Cloud
 * enhanced search) with either the organization's connected Atlassian OAuth
 * site (routes resolve `connection` server-side, see
 * `lib/integrations/jira-connection.ts`) or a one-shot site + email + API
 * token (HTTP Basic).
 *
 * Imported per issue: summary, description, issue type, status, priority,
 * labels, assignee (email, account id and display name), parent, created
 * date, every comment, the current sprint, and attachments (downloaded at run
 * time through `downloadAttachment`). Custom fields and the link graph are not
 * imported yet.
 *
 *   https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/#api-rest-api-3-search-jql-post
 */

import { fetchWithBackoff } from './fetch-with-backoff';
import { ImportSourceError, jiraHttpError } from './errors';
import {
  Importer,
  ImportMapping,
  NormalizedAttachment,
  NormalizedComment,
  NormalizedRecord,
  NormalizedSprint,
  OrreryIssue,
  normalizePriority,
  normalizeType,
  safeParseDate,
} from './types';

export type JiraInput = {
  /** e.g. 'acme.atlassian.net' — no scheme. Not needed with `connection`. */
  site?: string;
  /** Atlassian account email — used for HTTP Basic auth. */
  email?: string;
  /** Personal API token. */
  apiToken?: string;
  /**
   * Server-resolved OAuth connection (see lib/integrations/jira-connection).
   * Routes must set this themselves and never accept it from a request body.
   */
  connection?: { apiBaseUrl: string; authorization: string };
  /** Optional JQL. Defaults to a permissive recently-updated query. */
  jql?: string;
  /** Page size (Jira's default cap is 100). */
  maxResults?: number;
};

type JiraUserRaw = {
  accountId?: string | null;
  emailAddress?: string | null;
  displayName?: string | null;
};

type JiraCommentRaw = {
  author?: JiraUserRaw | null;
  body?: unknown;
  created?: string | null;
};

type JiraCommentPage = {
  comments?: JiraCommentRaw[];
  total?: number;
  startAt?: number;
  maxResults?: number;
};

type JiraSprintRaw = {
  id?: number | string;
  name?: string | null;
  state?: string | null;
  goal?: string | null;
  startDate?: string | null;
  endDate?: string | null;
};

type JiraAttachmentRaw = {
  id?: string | number;
  filename?: string | null;
  mimeType?: string | null;
  size?: number | null;
  created?: string | null;
};

type JiraIssueRaw = {
  id: string;
  key: string;
  fields?: {
    summary?: string | null;
    description?: unknown;
    issuetype?: { name?: string | null; subtask?: boolean | null } | null;
    status?: { name?: string | null } | null;
    priority?: { name?: string | null } | null;
    labels?: string[] | null;
    assignee?: JiraUserRaw | null;
    parent?: { key?: string | null } | null;
    created?: string | null;
    comment?: JiraCommentPage | null;
    attachment?: JiraAttachmentRaw[] | null;
    [field: string]: unknown;
  };
};

type JiraSearchResponse = {
  issues?: JiraIssueRaw[];
  isLast?: boolean;
  nextPageToken?: string | null;
};

type JiraFieldRaw = { id?: string; schema?: { custom?: string | null } | null };

/** Jira Software's sprint custom field type. Its id differs per site. */
const JIRA_SPRINT_FIELD_TYPE = 'com.pyxis.greenhopper.jira:gh-sprint';
const MAX_COMMENTS_PER_ISSUE = 1000;
const USER_BULK_BATCH = 50;

type JiraRequestContext = { baseUrl: string; authorization: string };

function resolveRequestContext(input: JiraInput): JiraRequestContext {
  if (input.connection) {
    return {
      baseUrl: input.connection.apiBaseUrl.replace(/\/$/, ''),
      authorization: input.connection.authorization,
    };
  }
  if (!input.site || !input.email || !input.apiToken) {
    throw new ImportSourceError(
      'jira_credentials_missing',
      'Connect Jira in Settings → Integrations, or provide site, email, and apiToken.'
    );
  }
  const site = input.site
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  return {
    baseUrl: `https://${site}`,
    authorization: `Basic ${Buffer.from(`${input.email}:${input.apiToken}`).toString('base64')}`,
  };
}

async function jiraFetch(
  context: JiraRequestContext,
  path: string,
  init: { method?: 'GET' | 'POST'; body?: unknown; accept?: string } = {}
): Promise<Response> {
  const response = await fetchWithBackoff(new URL(`${context.baseUrl}${path}`), {
    method: init.method ?? 'GET',
    headers: {
      Authorization: context.authorization,
      Accept: init.accept ?? 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!response.ok) {
    // Drain the body so the connection can be reused; never echo it back.
    await response.text().catch(() => '');
    throw jiraHttpError(response.status);
  }
  return response;
}

/**
 * Jira REST returns rich text as Atlassian Document Format (ADF). Imports
 * collapse it to plain text: text leaves are joined, block nodes become line
 * breaks, and mentions keep their visible name.
 */
export function adfToText(adf: unknown): string | null {
  if (!adf) return null;
  if (typeof adf === 'string') return adf.trim() || null;
  const blocks = new Set([
    'paragraph',
    'heading',
    'blockquote',
    'codeBlock',
    'listItem',
    'rule',
    'tableRow',
    'panel',
  ]);
  let out = '';
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as {
      type?: string;
      text?: string;
      attrs?: { text?: string };
      content?: unknown[];
    };
    if (typeof n.text === 'string') out += n.text;
    else if (n.type === 'mention' && typeof n.attrs?.text === 'string') out += n.attrs.text;
    else if (n.type === 'hardBreak') out += '\n';
    if (Array.isArray(n.content)) n.content.forEach(walk);
    if (n.type && blocks.has(n.type) && !out.endsWith('\n')) out += '\n';
  };
  walk(adf);
  const text = out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || null;
}

/** Discover this site's sprint field id; sprints are skipped when unavailable. */
async function findSprintFieldId(context: JiraRequestContext): Promise<string | null> {
  try {
    const response = await jiraFetch(context, '/rest/api/3/field');
    const fields = (await response.json()) as JiraFieldRaw[];
    const sprintField = fields.find((field) => field.schema?.custom === JIRA_SPRINT_FIELD_TYPE);
    return sprintField?.id ?? null;
  } catch {
    return null;
  }
}

function normalizeSprint(value: unknown): NormalizedSprint | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const sprints = value.filter(
    (entry): entry is JiraSprintRaw => Boolean(entry) && typeof entry === 'object'
  );
  // An issue carried over several sprints lists all of them; the open one (or
  // else the most recent) is where it currently lives.
  const current =
    sprints.find((sprint) => sprint.state === 'active') ??
    sprints.find((sprint) => sprint.state === 'future') ??
    sprints[sprints.length - 1];
  if (!current || current.id === undefined || current.id === null || !current.name) return null;
  const state =
    current.state === 'active' || current.state === 'future' || current.state === 'closed'
      ? current.state
      : 'closed';
  return {
    sourceId: String(current.id),
    name: current.name,
    state,
    goal: current.goal?.trim() || null,
    startDate: current.startDate ?? null,
    endDate: current.endDate ?? null,
  };
}

function normalizeComment(comment: JiraCommentRaw): NormalizedComment | null {
  const body = adfToText(comment.body);
  if (!body) return null;
  return {
    authorEmail: comment.author?.emailAddress ?? null,
    authorAccountId: comment.author?.accountId ?? null,
    authorName: comment.author?.displayName ?? null,
    body,
    createdAt: comment.created ?? null,
  };
}

/** The search response embeds the first page of comments; fetch the rest. */
async function loadAllComments(
  context: JiraRequestContext,
  issue: JiraIssueRaw
): Promise<JiraCommentRaw[]> {
  const page = issue.fields?.comment;
  const comments = [...(page?.comments ?? [])];
  const total = Math.min(page?.total ?? comments.length, MAX_COMMENTS_PER_ISSUE);
  while (comments.length < total) {
    const response = await jiraFetch(
      context,
      `/rest/api/3/issue/${encodeURIComponent(issue.key)}/comment?startAt=${comments.length}&maxResults=100&orderBy=created`
    );
    const next = (await response.json()) as JiraCommentPage;
    const batch = next.comments ?? [];
    if (batch.length === 0) break;
    comments.push(...batch);
  }
  return comments.slice(0, MAX_COMMENTS_PER_ISSUE);
}

/**
 * Jira Cloud hides most email addresses. Ask the bulk user API for the
 * account ids we could not match by email; it returns addresses the user's
 * profile visibility allows. Best effort: failures leave records unchanged.
 */
async function resolveAccountEmails(
  context: JiraRequestContext,
  accountIds: string[]
): Promise<Map<string, string>> {
  const emails = new Map<string, string>();
  for (let index = 0; index < accountIds.length; index += USER_BULK_BATCH) {
    const batch = accountIds.slice(index, index + USER_BULK_BATCH);
    const params = new URLSearchParams({ maxResults: String(USER_BULK_BATCH) });
    for (const accountId of batch) params.append('accountId', accountId);
    try {
      const response = await jiraFetch(context, `/rest/api/3/user/bulk?${params.toString()}`);
      const payload = (await response.json()) as { values?: JiraUserRaw[] };
      for (const user of payload.values ?? []) {
        if (user.accountId && user.emailAddress) emails.set(user.accountId, user.emailAddress);
      }
    } catch {
      // Lacking the scope or permission only loses the email bridge.
    }
  }
  return emails;
}

function normalizeAttachment(raw: JiraAttachmentRaw): NormalizedAttachment | null {
  if (raw.id === undefined || raw.id === null || !raw.filename) return null;
  return {
    sourceId: String(raw.id),
    filename: raw.filename,
    mimeType: raw.mimeType || 'application/octet-stream',
    size: typeof raw.size === 'number' ? raw.size : 0,
    createdAt: raw.created ?? null,
  };
}

export const jiraImporter: Importer<JiraInput> = {
  name: 'jira',
  label: 'Jira',
  description:
    'Uses the connected Jira site, or an Atlassian email + API token. Imports issues with type, comments, current sprint, and attachments. Custom fields are not yet supported.',

  async parseSource(input) {
    const context = resolveRequestContext(input);
    const pageSize = Math.max(1, Math.min(input.maxResults ?? 50, 100));
    const sprintFieldId = await findSprintFieldId(context);
    const fields = [
      'summary',
      'description',
      'issuetype',
      'status',
      'priority',
      'labels',
      'assignee',
      'parent',
      'created',
      'comment',
      'attachment',
      ...(sprintFieldId ? [sprintFieldId] : []),
    ];

    const issues: JiraIssueRaw[] = [];
    let nextPageToken: string | undefined;
    let pages = 0;
    do {
      const response = await jiraFetch(context, '/rest/api/3/search/jql', {
        method: 'POST',
        body: {
          fields,
          jql: input.jql ?? 'updated >= -90d ORDER BY updated DESC',
          maxResults: pageSize,
          nextPageToken,
        },
      });

      const payload = (await response.json()) as JiraSearchResponse;
      issues.push(...(payload.issues ?? []));
      nextPageToken = payload.nextPageToken ?? undefined;
      pages += 1;
      if (payload.isLast !== false || !nextPageToken) break;
      // Defensive cap: pageSize 100 × 200 pages = 20k issues.
    } while (pages < 200);

    if (pages >= 200 && nextPageToken) {
      throw new ImportSourceError(
        'jira_too_many_issues',
        'Jira import exceeded the 20,000 issue safety limit. Narrow the JQL query.'
      );
    }

    const records: NormalizedRecord[] = [];
    for (const issue of issues) {
      const f = issue.fields ?? {};
      const comments = (await loadAllComments(context, issue))
        .map(normalizeComment)
        .filter((comment): comment is NormalizedComment => comment !== null);
      const issueType = f.issuetype?.subtask ? 'subtask' : (f.issuetype?.name ?? null);
      records.push({
        key: issue.key,
        title: f.summary ?? '',
        description: adfToText(f.description),
        status: f.status?.name ?? null,
        priority: f.priority?.name ?? null,
        labels: f.labels ?? [],
        assigneeEmail: f.assignee?.emailAddress ?? null,
        assigneeAccountId: f.assignee?.accountId ?? null,
        assigneeName: f.assignee?.displayName ?? null,
        parentKey: f.parent?.key ?? null,
        createdAt: f.created ?? null,
        issueType,
        comments,
        sprint: sprintFieldId ? normalizeSprint(f[sprintFieldId]) : null,
        attachments: (f.attachment ?? [])
          .map(normalizeAttachment)
          .filter((attachment): attachment is NormalizedAttachment => attachment !== null),
      });
    }

    const missingEmails = new Set<string>();
    for (const record of records) {
      if (record.assigneeAccountId && !record.assigneeEmail) {
        missingEmails.add(record.assigneeAccountId);
      }
      for (const comment of record.comments) {
        if (comment.authorAccountId && !comment.authorEmail) {
          missingEmails.add(comment.authorAccountId);
        }
      }
    }
    if (missingEmails.size > 0) {
      const emails = await resolveAccountEmails(context, [...missingEmails]);
      for (const record of records) {
        if (record.assigneeAccountId && !record.assigneeEmail) {
          record.assigneeEmail = emails.get(record.assigneeAccountId) ?? null;
        }
        for (const comment of record.comments) {
          if (comment.authorAccountId && !comment.authorEmail) {
            comment.authorEmail = emails.get(comment.authorAccountId) ?? null;
          }
        }
      }
    }

    return records;
  },

  mapRecord(rec, mapping: ImportMapping): OrreryIssue {
    return {
      sourceKey: rec.key,
      title: rec.title || '(untitled)',
      description: rec.description,
      type: normalizeType(rec.issueType ?? null, mapping.defaultType ?? 'task'),
      status: rec.status,
      priority: normalizePriority(rec.priority),
      labels: rec.labels,
      assigneeEmail: rec.assigneeEmail,
      assigneeAccountId: rec.assigneeAccountId ?? null,
      assigneeName: rec.assigneeName ?? null,
      parentSourceKey: rec.parentKey,
      createdAt: safeParseDate(rec.createdAt),
      comments: rec.comments.map((comment) => ({
        authorEmail: comment.authorEmail,
        authorAccountId: comment.authorAccountId ?? null,
        authorName: comment.authorName ?? null,
        body: comment.body,
        createdAt: safeParseDate(comment.createdAt),
      })),
      sprint: rec.sprint ?? null,
      attachments: rec.attachments ?? [],
    };
  },

  async downloadAttachment(input, attachment, maxBytes) {
    if (attachment.size > maxBytes) {
      throw new Error(`Attachment ${attachment.filename} exceeds the size limit.`);
    }
    const context = resolveRequestContext(input);
    const response = await jiraFetch(
      context,
      `/rest/api/3/attachment/content/${encodeURIComponent(attachment.sourceId)}`,
      { accept: '*/*' }
    );
    const body = Buffer.from(await response.arrayBuffer());
    if (body.byteLength > maxBytes) {
      throw new Error(`Attachment ${attachment.filename} exceeds the size limit.`);
    }
    return {
      body,
      contentType: response.headers.get('content-type') || attachment.mimeType,
    };
  },
};
