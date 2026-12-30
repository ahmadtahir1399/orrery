import crypto from 'node:crypto';
import { createId } from '@paralleldrive/cuid2';
import {
  db,
  organizations,
  organizationMembers,
  workflows,
  workflowStatuses,
  workflowTransitions,
} from '@orrery/db';
import { buildOpenWorkflowTransitions } from '@/lib/workflows/default-transitions';

/** A Drizzle transaction handle (or the root client) that can run inserts. */
export type OrganizationWriter = Parameters<Parameters<typeof db.transaction>[0]>[0];

const DEFAULT_STATUSES = [
  { name: 'Backlog', category: 'backlog', position: 0, color: '#94a3b8' },
  { name: 'To Do', category: 'backlog', position: 1, color: '#64748b' },
  { name: 'In Progress', category: 'in_progress', position: 2, color: '#3b82f6' },
  { name: 'In Review', category: 'in_review', position: 3, color: '#8b5cf6' },
  { name: 'Done', category: 'done', position: 4, color: '#10b981' },
  { name: 'Blocked', category: 'blocked', position: 5, color: '#ef4444' },
] as const;

/** Lowercase, hyphenated slug safe for the organizations.slug column. */
export function slugifyOrganizationName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * Slug for an automatically created organization. A random suffix keeps it
 * unique without a lookup, so concurrent sign-ups never collide.
 */
export function generatedOrganizationSlug(name: string): string {
  const base = slugifyOrganizationName(name) || 'org';
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

/** Display name for the organization created for a direct sign-up. */
export function personalOrganizationName(userName: string | null | undefined, email: string) {
  const display = (userName ?? '').trim() || email.split('@')[0] || 'My';
  return `${display.slice(0, 200)}'s Organization`;
}

/**
 * Create an organization, make `ownerId` its active owner, and seed the
 * default workflow. Run it inside a transaction so a failure never leaves an
 * ownerless organization behind.
 */
export async function createOrganizationWithOwner(
  writer: OrganizationWriter,
  input: { name: string; slug: string; ownerId: string }
) {
  const [org] = await writer
    .insert(organizations)
    .values({
      id: createId(),
      name: input.name,
      slug: input.slug,
      plan: 'free',
      status: 'trial',
      settings: {},
    })
    .returning();

  if (!org) {
    throw new Error('Failed to create organization');
  }

  await writer.insert(organizationMembers).values({
    id: createId(),
    organizationId: org.id,
    userId: input.ownerId,
    role: 'owner',
    status: 'active',
  });

  const [defaultWorkflow] = await writer
    .insert(workflows)
    .values({
      id: createId(),
      organizationId: org.id,
      name: 'Default Workflow',
      description: 'Default workflow for new projects',
      isDefault: true,
      createdBy: input.ownerId,
      updatedBy: input.ownerId,
    })
    .returning();

  if (!defaultWorkflow) {
    throw new Error('Failed to create default workflow');
  }

  const statusRows = DEFAULT_STATUSES.map((status) => ({
    id: createId(),
    workflowId: defaultWorkflow.id,
    name: status.name,
    category: status.category,
    position: status.position,
    color: status.color,
  }));
  await writer.insert(workflowStatuses).values(statusRows);

  // Without explicit edges the transition policy rejects every status change.
  await writer
    .insert(workflowTransitions)
    .values(buildOpenWorkflowTransitions(defaultWorkflow.id, statusRows));

  return org;
}
