import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import {
  db,
  workflows,
  workflowStatusCategoryEnum,
  workflowStatuses,
  workflowTransitions,
} from '@orrery/db';
import { eq, desc, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { validationErrorResponse } from '@/lib/api-validation';
import { buildOpenWorkflowTransitions } from '@/lib/workflows/default-transitions';
import { isActiveOrganizationMember } from '@/lib/auth/access-control';
import { hasPermission } from '@/lib/auth/permissions';

// GET /api/workflows - List all workflows for an organization
export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const organizationId = searchParams.get('organizationId');

    if (!organizationId) {
      return NextResponse.json({ error: 'Organization ID is required' }, { status: 400 });
    }

    const isMember = await isActiveOrganizationMember(session.user.id, organizationId);
    if (!isMember) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
    }

    const workflowList = await db
      .select({
        id: workflows.id,
        name: workflows.name,
        description: workflows.description,
        isDefault: workflows.isDefault,
        createdAt: workflows.createdAt,
        updatedAt: workflows.updatedAt,
      })
      .from(workflows)
      .where(eq(workflows.organizationId, organizationId))
      .orderBy(desc(workflows.isDefault), workflows.name);

    // Batch fetch statuses for all workflows in a single query
    type WorkflowStatusRow = typeof workflowStatuses.$inferSelect;
    const workflowIds = workflowList.map((w) => w.id);
    const statusesByWorkflow = new Map<string, WorkflowStatusRow[]>();

    if (workflowIds.length > 0) {
      const allStatuses = await db
        .select()
        .from(workflowStatuses)
        .where(inArray(workflowStatuses.workflowId, workflowIds))
        .orderBy(workflowStatuses.position);

      for (const status of allStatuses) {
        const list = statusesByWorkflow.get(status.workflowId) || [];
        list.push(status);
        statusesByWorkflow.set(status.workflowId, list);
      }
    }

    const workflowsWithStatuses = workflowList.map((workflow) => ({
      ...workflow,
      statuses: statusesByWorkflow.get(workflow.id) || [],
    }));

    return NextResponse.json(workflowsWithStatuses);
  } catch (error) {
    console.error('Error fetching workflows:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

const createWorkflowSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(255),
  description: z.string().trim().max(10_000).nullish(),
  isDefault: z.boolean().optional(),
  statuses: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        category: z.enum(workflowStatusCategoryEnum.enumValues),
        color: z.string().trim().min(1).max(20).optional(),
      })
    )
    .max(50)
    .optional(),
});

// POST /api/workflows - Create a new workflow
// Initial statuses get open transitions (any status to any other): the
// transition policy only allows explicit edges, so a workflow created without
// them would block every status change. Admins narrow it in the builder.
export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = session.user.id;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Request body is not valid JSON' }, { status: 400 });
    }
    const parsed = createWorkflowSchema.safeParse(rawBody);
    if (!parsed.success) {
      return validationErrorResponse(parsed.error.issues);
    }
    const { organizationId, name, description, isDefault, statuses: initialStatuses } = parsed.data;

    const canManage = await hasPermission(organizationId, 'org:settings');
    if (!canManage) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
    }

    const workflow = await db.transaction(async (tx) => {
      // If this is set as default, unset other defaults
      if (isDefault) {
        await tx
          .update(workflows)
          .set({ isDefault: false, updatedAt: new Date(), updatedBy: userId })
          .where(eq(workflows.organizationId, organizationId));
      }

      const [created] = await tx
        .insert(workflows)
        .values({
          organizationId,
          name,
          description: description || null,
          isDefault: isDefault ?? false,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();
      if (!created) {
        throw new Error('workflow insert returned no row');
      }

      if (initialStatuses && initialStatuses.length > 0) {
        const insertedStatuses = await tx
          .insert(workflowStatuses)
          .values(
            initialStatuses.map((status, index) => ({
              workflowId: created.id,
              name: status.name,
              category: status.category,
              color: status.color || '#6b7280',
              position: index,
            }))
          )
          .returning({ id: workflowStatuses.id, name: workflowStatuses.name });

        const transitions = buildOpenWorkflowTransitions(created.id, insertedStatuses);
        if (transitions.length > 0) {
          await tx.insert(workflowTransitions).values(transitions);
        }
      }

      return created;
    });

    return NextResponse.json(workflow, { status: 201 });
  } catch (error) {
    console.error('Error creating workflow:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
