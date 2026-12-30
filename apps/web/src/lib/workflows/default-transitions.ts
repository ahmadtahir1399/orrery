import { createId } from '@paralleldrive/cuid2';

export type DefaultTransitionStatus = { id: string; name: string };

export type DefaultTransitionRow = {
  id: string;
  workflowId: string;
  name: string;
  fromStatusId: string;
  toStatusId: string;
};

/**
 * Build the transitions for a newly seeded workflow: every status can move to
 * every other status. The transition policy only allows explicit edges, so a
 * workflow seeded without them (or with a strict linear chain) blocks ordinary
 * board moves such as "In Progress → Done". Admins can still narrow the
 * workflow afterwards in the workflow builder.
 */
export function buildOpenWorkflowTransitions(
  workflowId: string,
  statuses: readonly DefaultTransitionStatus[]
): DefaultTransitionRow[] {
  const rows: DefaultTransitionRow[] = [];
  for (const from of statuses) {
    for (const to of statuses) {
      if (from.id === to.id) continue;
      rows.push({
        id: createId(),
        workflowId,
        name: `${from.name} → ${to.name}`,
        fromStatusId: from.id,
        toStatusId: to.id,
      });
    }
  }
  return rows;
}
