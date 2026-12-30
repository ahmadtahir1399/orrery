import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db, organizations, organizationMembers } from '@orrery/db';
import { auth } from '@/auth';
import { getOrganizationCreationDecision } from '@/lib/auth/organization-creation';
import { createOrganizationWithOwner } from '@/lib/organizations/create-organization';
import { and, eq, ne } from 'drizzle-orm';

// GET /api/organizations - Get user's organizations
export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const creation = await getOrganizationCreationDecision(session.user.id);

    // Get organizations where user is an active member.
    const userOrgs = await db
      .select({
        organization: organizations,
        role: organizationMembers.role,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMembers.userId, session.user.id),
          eq(organizationMembers.status, 'active'),
          ne(organizations.status, 'suspended')
        )
      );

    return NextResponse.json({
      canCreateOrganizations: creation.allowed,
      organizations: userOrgs.map((org) => ({
        ...org.organization,
        role: org.role,
      })),
    });
  } catch (error) {
    console.error('Error fetching organizations:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/organizations - Create new organization
const createOrgSchema = z.object({
  name: z.string().min(1).max(255),
  slug: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain only lowercase letters, numbers, and hyphens'),
});

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = session.user.id;

    const decision = await getOrganizationCreationDecision(userId);
    if (!decision.allowed) {
      if (decision.reason === 'limit') {
        return NextResponse.json(
          {
            error: 'You have reached the maximum number of organizations you can own.',
            code: 'ORG_LIMIT_REACHED',
          },
          { status: 403 }
        );
      }
      return NextResponse.json(
        {
          error:
            'Organization creation is restricted on this installation. Ask a platform administrator for an invite.',
          code: 'ORG_CREATION_DISABLED',
        },
        { status: 403 }
      );
    }

    const body = await request.json();
    const data = createOrgSchema.parse(body);

    const [existingOrg] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, data.slug))
      .limit(1);

    if (existingOrg) {
      return NextResponse.json(
        { error: 'Organization slug already exists', code: 'SLUG_TAKEN' },
        { status: 409 }
      );
    }

    // Organization, owner membership and default workflow are created together
    // so a failure never leaves an ownerless organization behind.
    const newOrg = await db.transaction((tx) =>
      createOrganizationWithOwner(tx, { name: data.name, slug: data.slug, ownerId: userId })
    );

    return NextResponse.json(newOrg, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation failed', details: error.errors },
        { status: 400 }
      );
    }

    // A concurrent request may have claimed the slug between check and insert.
    if ((error as { code?: string })?.code === '23505') {
      return NextResponse.json(
        { error: 'Organization slug already exists', code: 'SLUG_TAKEN' },
        { status: 409 }
      );
    }

    console.error('Failed to create organization:', error);
    return NextResponse.json({ error: 'Failed to create organization' }, { status: 500 });
  }
}
