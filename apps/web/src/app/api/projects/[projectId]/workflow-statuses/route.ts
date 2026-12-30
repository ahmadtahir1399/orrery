import { NextRequest, NextResponse } from 'next/server';
import {
  db,
  workflows,
  workflowStatusCategoryEnum,
  workflowStatuses,
  workflowTransitions,
} from '@orrery/db';
import { z } from 'zod';
import { auth } from '@/auth';
import { eq, and, asc, desc } from 'drizzle-orm';
import { createId } from '@paralleldrive/cuid2';
import { resolveProjectByIdOrKey } from '@/lib/projects/server';
import { canManageProject, canReadProject } from '@/lib/auth/access-control';
import { buildOpenWorkflowTransitions } from '@/lib/workflows/default-transitions';

// GET /api/projects/[projectId]/workflow-statuses - Get workflow statuses for a project
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { projectId } = await params;
    const project = await resolveProjectByIdOrKey(projectId, session.user.id);

    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    // 404 (not 403) so cross-org probing cannot confirm the project exists
    const canRead = await canReadProject(session.user.id, project);
    if (!canRead) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    // Get workflow for project
    let workflowId = project.defaultWorkflowId;

    if (!workflowId) {
      // Get organization's default workflow
      const defaultWorkflows = await db
        .select()
        .from(workflows)
        .where(
          and(eq(workflows.organizationId, project.organizationId), eq(workflows.isDefault, true))
        )
        .limit(1);

      const defaultWorkflow = defaultWorkflows[0];

      if (!defaultWorkflow) {
        return NextResponse.json({ error: 'No workflow found' }, { status: 500 });
      }

      workflowId = defaultWorkflow.id;
    }

    // Get workflow statuses
    const statuses = await db
      .select()
      .from(workflowStatuses)
      .where(eq(workflowStatuses.workflowId, workflowId))
      .orderBy(asc(workflowStatuses.position));

    return NextResponse.json({
      statuses,
      total: statuses.length,
    });
  } catch (error) {
    console.error('Error fetching workflow statuses:', error);
    return NextResponse.json({ error: 'Failed to fetch workflow statuses' }, { status: 500 });
  }
}

const createStatusSchema = z.object({
  name: z.string().trim().min(1).max(100),
  category: z.enum(workflowStatusCategoryEnum.enumValues),
  color: z.string().trim().min(1).max(20),
});

// POST /api/projects/[projectId]/workflow-statuses - Create a new workflow status
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { projectId } = await params;
    const parsed = createStatusSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    const { name, category, color } = parsed.data;

    const project = await resolveProjectByIdOrKey(projectId, session.user.id);

    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    // 404 (not 403) so cross-org probing cannot confirm the project exists
    const canRead = await canReadProject(session.user.id, project);
    if (!canRead) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    const canManage = await canManageProject(session.user.id, project);
    if (!canManage) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
    }

    // Get workflow for project
    let workflowId = project.defaultWorkflowId;

    if (!workflowId) {
      // Get organization's default workflow
      const defaultWorkflows = await db
        .select()
        .from(workflows)
        .where(
          and(eq(workflows.organizationId, project.organizationId), eq(workflows.isDefault, true))
        )
        .limit(1);

      const defaultWorkflow = defaultWorkflows[0];

      if (!defaultWorkflow) {
        return NextResponse.json({ error: 'No workflow found' }, { status: 500 });
      }

      workflowId = defaultWorkflow.id;
    }

    // Insert the status and connect it both ways to every existing status:
    // the transition policy only allows explicit edges, so a column added from
    // the board without them could never receive or release an issue.
    const resolvedWorkflowId = workflowId;
    const newStatus = await db.transaction(async (tx) => {
      const existingStatuses = await tx
        .select({
          id: workflowStatuses.id,
          name: workflowStatuses.name,
          position: workflowStatuses.position,
        })
        .from(workflowStatuses)
        .where(eq(workflowStatuses.workflowId, resolvedWorkflowId))
        .orderBy(desc(workflowStatuses.position));

      const position = (existingStatuses[0]?.position ?? -1) + 1;

      const inserted = await tx
        .insert(workflowStatuses)
        .values({
          id: createId(),
          workflowId: resolvedWorkflowId,
          name,
          category,
          color,
          position,
        })
        .returning();

      const created = inserted[0];
      if (created && existingStatuses.length > 0) {
        const edges = buildOpenWorkflowTransitions(resolvedWorkflowId, [
          ...existingStatuses,
          { id: created.id, name: created.name },
        ]).filter((edge) => edge.fromStatusId === created.id || edge.toStatusId === created.id);
        await tx.insert(workflowTransitions).values(edges);
      }
      return inserted;
    });

    return NextResponse.json({ status: newStatus[0] });
  } catch (error) {
    console.error('Error creating workflow status:', error);
    return NextResponse.json({ error: 'Failed to create workflow status' }, { status: 500 });
  }
}
