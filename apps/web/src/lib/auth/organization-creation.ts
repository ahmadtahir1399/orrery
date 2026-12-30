import { db, organizationMembers, users } from '@orrery/db';
import { and, count, eq } from 'drizzle-orm';
import { getRegistrationPolicy } from '@/lib/auth/registration-policy';

/**
 * Self-serve organization creation (the "sign up, create an org, invite your
 * team" model).
 *
 * - Super admins can always create organizations.
 * - Any other active user can create one while registration is open
 *   (`allow_registration`, the default). Invite-only and admin-created-only
 *   installations keep organization creation with platform administrators.
 * - Non-admins may own at most {@link MAX_OWNED_ORGANIZATIONS} organizations so
 *   an open installation cannot be flooded with workspaces.
 */
export const MAX_OWNED_ORGANIZATIONS = 5;

export type OrganizationCreationDecision =
  | { allowed: true }
  | { allowed: false; reason: 'inactive' | 'policy' | 'limit' };

export async function getOrganizationCreationDecision(
  userId: string
): Promise<OrganizationCreationDecision> {
  const [actor] = await db
    .select({ isSuperAdmin: users.isSuperAdmin, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!actor || actor.status !== 'active') return { allowed: false, reason: 'inactive' };
  if (actor.isSuperAdmin) return { allowed: true };

  const policy = await getRegistrationPolicy();
  if (policy.mode !== 'allow_registration') return { allowed: false, reason: 'policy' };

  const [owned] = await db
    .select({ value: count() })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.userId, userId), eq(organizationMembers.role, 'owner')));

  if (Number(owned?.value ?? 0) >= MAX_OWNED_ORGANIZATIONS) {
    return { allowed: false, reason: 'limit' };
  }

  return { allowed: true };
}

export async function canUserCreateOrganization(userId: string): Promise<boolean> {
  return (await getOrganizationCreationDecision(userId)).allowed;
}
