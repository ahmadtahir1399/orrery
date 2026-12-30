import { buildOpenWorkflowTransitions } from '../default-transitions';

describe('buildOpenWorkflowTransitions', () => {
  const statuses = [
    { id: 'todo', name: 'To Do' },
    { id: 'doing', name: 'In Progress' },
    { id: 'done', name: 'Done' },
  ];

  it('allows every status to move to every other status', () => {
    const rows = buildOpenWorkflowTransitions('wf-1', statuses);
    const edges = rows.map((row) => `${row.fromStatusId}>${row.toStatusId}`).sort();

    expect(edges).toEqual(
      ['doing>done', 'doing>todo', 'done>doing', 'done>todo', 'todo>doing', 'todo>done'].sort()
    );
    expect(rows.every((row) => row.workflowId === 'wf-1')).toBe(true);
  });

  it('never creates self transitions and gives every edge a unique id and name', () => {
    const rows = buildOpenWorkflowTransitions('wf-1', statuses);

    expect(rows.some((row) => row.fromStatusId === row.toStatusId)).toBe(false);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(
      rows.find((row) => row.fromStatusId === 'doing' && row.toStatusId === 'done')?.name
    ).toBe('In Progress → Done');
  });

  it('returns nothing for a single-status workflow', () => {
    expect(buildOpenWorkflowTransitions('wf-1', [{ id: 'only', name: 'Only' }])).toEqual([]);
  });
});
