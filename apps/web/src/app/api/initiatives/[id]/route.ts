import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { db, initiatives, initiativeProjects, projects } from '@orrery/db';
import { eq, and, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { resolveInitiativeAccess } from '@/lib/initiatives/access';
import {
  buildInitiativeIndex,
  validateInitiativeMove,
  wouldCreateInitiativeCycle,
} from '@/lib/initiatives/depth';

async function loadAndAuthorize(initiativeId: string, userId: string) {
  const { initiative, canRead } = await resolveInitiativeAccess(userId, initiativeId);
  if (!initiative) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  if (!canRead) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return { initiative };
}

// GET /api/initiatives/[id] — single initiative + linked projects + direct children + parent.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const result = await loadAndAuthorize(id, session.user.id);
  if ('error' in result) return result.error;
  const { initiative } = result;

  const links = await db
    .select({
      projectId: initiativeProjects.projectId,
      projectName: projects.name,
      projectKey: projects.key,
      projectStatus: projects.status,
    })
    .from(initiativeProjects)
    .leftJoin(projects, eq(projects.id, initiativeProjects.projectId))
    .where(eq(initiativeProjects.initiativeId, id));

  const children = await db
    .select()
    .from(initiatives)
    .where(eq(initiatives.parentInitiativeId, id));

  // Parent summary so the detail page can link back up the tree. The parent
  // always lives in the same workspace (enforced on create/update).
  let parent: { id: string; name: string } | null = null;
  if (initiative.parentInitiativeId) {
    const [row] = await db
      .select({ id: initiatives.id, name: initiatives.name })
      .from(initiatives)
      .where(
        and(
          eq(initiatives.id, initiative.parentInitiativeId),
          eq(initiatives.workspaceId, initiative.workspaceId)
        )
      )
      .limit(1);
    parent = row ?? null;
  }

  return NextResponse.json({ initiative, projects: links, children, parent });
}

const INITIATIVE_STATUSES = ['planned', 'active', 'paused', 'complete', 'cancelled'] as const;

const patchInitiativeSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/i)
    .optional(),
  description: z.string().max(5000).nullable().optional(),
  status: z.enum(INITIATIVE_STATUSES).optional(),
  ownerUserId: z.string().min(1).nullable().optional(),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  color: z.string().max(32).nullable().optional(),
  sortOrder: z.number().int().optional(),
  parentInitiativeId: z.string().min(1).nullable().optional(),
  projectIds: z.array(z.string().min(1)).max(500).optional(),
});

// PATCH /api/initiatives/[id]
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const result = await loadAndAuthorize(id, session.user.id);
  if ('error' in result) return result.error;
  const { initiative } = result;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const parsed = patchInitiativeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid body', code: 'VALIDATION_FAILED', issues: parsed.error.issues },
      { status: 400 }
    );
  }
  const patch = parsed.data;

  // Re-parenting: the parent must live in this workspace, must not be a
  // descendant (cycle), and the moved subtree must stay within
  // MAX_INITIATIVE_DEPTH.
  if (patch.parentInitiativeId !== undefined) {
    const nextParent = patch.parentInitiativeId;
    if (nextParent === id) {
      return NextResponse.json({ error: 'Cannot parent an initiative to itself' }, { status: 400 });
    }
    if (nextParent) {
      const rows = await db
        .select({
          id: initiatives.id,
          parentInitiativeId: initiatives.parentInitiativeId,
        })
        .from(initiatives)
        .where(eq(initiatives.workspaceId, initiative.workspaceId));
      if (!rows.some((row) => row.id === nextParent)) {
        return NextResponse.json(
          { error: 'parentInitiativeId does not belong to this workspace' },
          { status: 400 }
        );
      }
      const index = buildInitiativeIndex(rows);
      // Reject indirect cycles: setting `parentInitiativeId = descendant`
      // forms a loop that the depth-walk alone can't detect (the new edge
      // isn't in the index yet).
      if (wouldCreateInitiativeCycle(id, nextParent, index)) {
        return NextResponse.json(
          { error: 'Cannot parent an initiative to one of its descendants', code: 'CYCLE' },
          { status: 400 }
        );
      }
      const verdict = validateInitiativeMove(id, nextParent, index);
      if (!verdict.allowed) {
        return NextResponse.json(
          {
            error: `Initiative depth ${verdict.depth} exceeds max ${verdict.max}`,
            code: 'DEPTH_EXCEEDED',
          },
          { status: 400 }
        );
      }
    }
  }

  // Validate every requested project belongs to this initiative's workspace
  // *before* writing anything, so a foreign id can't leave a half-applied
  // update behind.
  const requestedProjectIds = patch.projectIds ? Array.from(new Set(patch.projectIds)) : null;
  if (requestedProjectIds && requestedProjectIds.length > 0) {
    const owned = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.organizationId, initiative.workspaceId),
          inArray(projects.id, requestedProjectIds)
        )
      );
    const ownedIds = new Set(owned.map((row) => row.id));
    const stranger = requestedProjectIds.find((projectId) => !ownedIds.has(projectId));
    if (stranger) {
      return NextResponse.json(
        { error: `Project ${stranger} does not belong to this workspace` },
        { status: 400 }
      );
    }
  }

  const updates: Partial<typeof initiatives.$inferInsert> = {
    updatedAt: new Date(),
    updatedBy: session.user.id,
  };
  if (patch.name !== undefined) updates.name = patch.name;
  if (patch.slug !== undefined) updates.slug = patch.slug.toLowerCase();
  if (patch.description !== undefined) updates.description = patch.description || null;
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.ownerUserId !== undefined) updates.ownerUserId = patch.ownerUserId;
  if (patch.targetDate !== undefined) updates.targetDate = patch.targetDate;
  if (patch.color !== undefined) updates.color = patch.color;
  if (patch.sortOrder !== undefined) updates.sortOrder = patch.sortOrder;
  if (patch.parentInitiativeId !== undefined) {
    updates.parentInitiativeId = patch.parentInitiativeId;
  }

  let updated;
  try {
    updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(initiatives)
        .set(updates)
        .where(eq(initiatives.id, id))
        .returning();

      // Replace project links when a `projectIds` array is provided.
      if (requestedProjectIds) {
        await tx.delete(initiativeProjects).where(eq(initiativeProjects.initiativeId, id));
        if (requestedProjectIds.length > 0) {
          await tx
            .insert(initiativeProjects)
            .values(requestedProjectIds.map((projectId) => ({ initiativeId: id, projectId })));
        }
      }
      return row;
    });
  } catch (err: unknown) {
    // Same `23505` unique-violation translation as POST — a workspace-wide
    // duplicate slug would otherwise surface as a 500.
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505') {
      const slugValue = typeof updates.slug === 'string' ? updates.slug : (initiative.slug ?? '');
      return NextResponse.json(
        {
          error: `Slug "${slugValue}" is already in use in this workspace.`,
          code: 'SLUG_TAKEN',
        },
        { status: 409 }
      );
    }
    throw err;
  }

  return NextResponse.json({ initiative: updated });
}

// DELETE /api/initiatives/[id] — refuses when sub-initiatives still exist.
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const result = await loadAndAuthorize(id, session.user.id);
  if ('error' in result) return result.error;

  // Refuse if sub-initiatives still exist — caller must move or delete them
  // first. This is intentionally stricter than the ON DELETE CASCADE
  // configured on the table so an accidental click can't wipe a tree.
  const [childCheck] = await db
    .select()
    .from(initiatives)
    .where(eq(initiatives.parentInitiativeId, id))
    .limit(1);

  if (childCheck) {
    return NextResponse.json(
      {
        error: 'Delete or re-parent sub-initiatives first',
        code: 'has_children',
      },
      { status: 409 }
    );
  }

  await db.delete(initiatives).where(eq(initiatives.id, id));
  return NextResponse.json({ ok: true });
}
