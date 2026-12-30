/**
 * Org-scoped lookups and side records for the import runner: matching source
 * people to workspace members, creating sprints once per import, and storing
 * downloaded attachments.
 *
 * Tenancy: every user match joins active membership of the importing
 * organization. A source email that belongs to a user of another
 * organization must never become an assignee or comment author here.
 */

import { createId } from '@paralleldrive/cuid2';
import {
  accounts,
  and,
  attachments,
  db,
  eq,
  organizationMembers,
  sprints,
  sql,
  users,
} from '@orrery/db';
import { resolveStorageConfig, STORAGE_CONFIG_ADVISORY_LOCK } from '@/lib/admin/system-settings';
import { createStoredFilename, deleteStoredFile, writeStoredFile } from '@/lib/storage/blob-store';
import type { NormalizedAttachment, NormalizedSprint } from './types';

/** Atlassian account ids are stored under these Auth.js provider ids. */
const ATLASSIAN_PROVIDERS = ['atlassian', 'jira'] as const;

export type SourcePerson = {
  email?: string | null;
  accountId?: string | null;
  name?: string | null;
};

export type ImportUserResolver = (person: SourcePerson) => Promise<string | null>;

/**
 * Match a source person to an active member of `organizationId`, in order:
 * email (case-insensitive), a linked Atlassian account id, then a display
 * name that matches exactly one member. Results are cached for the job.
 */
export function createImportUserResolver(organizationId: string): ImportUserResolver {
  const cache = new Map<string, Promise<string | null>>();
  const memberJoin = and(
    eq(organizationMembers.userId, users.id),
    eq(organizationMembers.organizationId, organizationId),
    eq(organizationMembers.status, 'active')
  );

  const byEmail = async (email: string): Promise<string | null> => {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .innerJoin(organizationMembers, memberJoin)
      .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
      .limit(1);
    return row?.id ?? null;
  };

  const byAccountId = async (accountId: string): Promise<string | null> => {
    const [row] = await db
      .select({ id: users.id })
      .from(accounts)
      .innerJoin(users, eq(users.id, accounts.userId))
      .innerJoin(organizationMembers, memberJoin)
      .where(
        and(
          eq(accounts.providerAccountId, accountId),
          sql`${accounts.provider} in (${sql.join(
            ATLASSIAN_PROVIDERS.map((provider) => sql`${provider}`),
            sql`, `
          )})`
        )
      )
      .limit(1);
    return row?.id ?? null;
  };

  const byName = async (name: string): Promise<string | null> => {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .innerJoin(organizationMembers, memberJoin)
      .where(sql`lower(${users.name}) = ${name.trim().toLowerCase()}`)
      .limit(2);
    // Two members with the same name: ambiguous, leave unassigned.
    return rows.length === 1 ? (rows[0]?.id ?? null) : null;
  };

  const cached = (key: string, lookup: () => Promise<string | null>) => {
    let result = cache.get(key);
    if (!result) {
      result = lookup();
      cache.set(key, result);
    }
    return result;
  };

  return async (person) => {
    const email = person.email?.trim();
    if (email) {
      const id = await cached(`email:${email.toLowerCase()}`, () => byEmail(email));
      if (id) return id;
    }
    const accountId = person.accountId?.trim();
    if (accountId) {
      const id = await cached(`account:${accountId}`, () => byAccountId(accountId));
      if (id) return id;
    }
    const name = person.name?.trim();
    if (name) {
      return cached(`name:${name.toLowerCase()}`, () => byName(name));
    }
    return null;
  };
}

export type ImportSprintResolver = (sprint: NormalizedSprint) => Promise<string>;

const DEFAULT_SPRINT_DAYS = 14;

/**
 * Create (or reuse, by name within the project) the sprint a source issue
 * belongs to. A source "active" sprint only becomes active when the project
 * has no active sprint yet; otherwise it is imported as planned.
 */
export function createImportSprintResolver(input: {
  projectId: string;
  actorUserId: string;
}): ImportSprintResolver {
  const cache = new Map<string, Promise<string>>();

  const resolve = async (sprint: NormalizedSprint): Promise<string> => {
    const [existing] = await db
      .select({ id: sprints.id })
      .from(sprints)
      .where(and(eq(sprints.projectId, input.projectId), eq(sprints.name, sprint.name)))
      .limit(1);
    if (existing) return existing.id;

    let status: 'planned' | 'active' | 'completed' =
      sprint.state === 'closed' ? 'completed' : sprint.state === 'active' ? 'active' : 'planned';
    if (status === 'active') {
      const [active] = await db
        .select({ id: sprints.id })
        .from(sprints)
        .where(and(eq(sprints.projectId, input.projectId), eq(sprints.status, 'active')))
        .limit(1);
      if (active) status = 'planned';
    }

    const start = sprint.startDate ? new Date(sprint.startDate) : new Date();
    const startDate = Number.isNaN(start.getTime()) ? new Date() : start;
    const end = sprint.endDate ? new Date(sprint.endDate) : null;
    const endDate =
      end && !Number.isNaN(end.getTime()) && end > startDate
        ? end
        : new Date(startDate.getTime() + DEFAULT_SPRINT_DAYS * 24 * 60 * 60 * 1000);

    const [created] = await db
      .insert(sprints)
      .values({
        projectId: input.projectId,
        name: sprint.name.slice(0, 255),
        goal: sprint.goal,
        startDate,
        endDate,
        status,
        createdBy: input.actorUserId,
        updatedBy: input.actorUserId,
      })
      .returning({ id: sprints.id });
    if (!created) throw new Error(`Could not create sprint ${sprint.name}.`);
    return created.id;
  };

  return (sprint) => {
    let result = cache.get(sprint.sourceId);
    if (!result) {
      result = resolve(sprint);
      // A failed create may succeed for the next issue; don't cache errors.
      result.catch(() => cache.delete(sprint.sourceId));
      cache.set(sprint.sourceId, result);
    }
    return result;
  };
}

/** Same cap as interactive uploads (`/api/issues/[issueId]/attachments`). */
export const IMPORT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/** Store downloaded attachment bytes and record them on the issue. */
export async function storeImportedAttachment(input: {
  issueId: string;
  uploadedById: string;
  attachment: NormalizedAttachment;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  const fileId = createId();
  const fileName = createStoredFilename(fileId, input.attachment.filename);
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${STORAGE_CONFIG_ADVISORY_LOCK}))`
    );
    const storageConfig = await resolveStorageConfig();
    await writeStoredFile(fileName, input.body, input.contentType, storageConfig);
    try {
      await tx.insert(attachments).values({
        id: fileId,
        issueId: input.issueId,
        fileName: input.attachment.filename,
        fileSize: input.body.byteLength,
        mimeType: input.contentType,
        filePath: `/uploads/${fileName}`,
        uploadedById: input.uploadedById,
      });
    } catch (error) {
      await deleteStoredFile(fileName, storageConfig).catch(() => undefined);
      throw error;
    }
  });
}
