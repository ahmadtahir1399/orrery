import { createContext, useContext, type ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BulkOperationsDialog } from '../bulk-operations-dialog';

const mockToast = jest.fn();
const fetchMock = jest.fn();

jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

jest.mock('@/lib/hooks/use-workflow-statuses', () => ({
  useWorkflowStatuses: () => ({
    data: [
      { id: 'status-todo', name: 'To Do' },
      { id: 'status-done', name: 'Done' },
    ],
  }),
}));

// Radix Select relies on pointer APIs jsdom lacks; a click-to-choose stand-in
// keeps the dialog's own state and submit logic under test.
jest.mock('@/components/ui/select', () => {
  const SelectContext = createContext<(value: string) => void>(() => undefined);
  return {
    Select: ({
      onValueChange,
      children,
    }: {
      onValueChange: (value: string) => void;
      children: ReactNode;
    }) => <SelectContext.Provider value={onValueChange}>{children}</SelectContext.Provider>,
    SelectTrigger: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: ReactNode }) => {
      const choose = useContext(SelectContext);
      return (
        <button type="button" onClick={() => choose(value)}>
          {children}
        </button>
      );
    },
  };
});

function renderDialog() {
  const onSuccess = jest.fn();
  render(
    <BulkOperationsDialog
      selectedIssueIds={['issue-1', 'issue-2']}
      projectId="project-1"
      open
      onOpenChange={jest.fn()}
      onSuccess={onSuccess}
    />
  );
  return { onSuccess };
}

async function submitStatusChange() {
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  fireEvent.click(screen.getByRole('button', { name: 'Update issues' }));
  await waitFor(() => expect(mockToast).toHaveBeenCalled());
}

beforeEach(() => {
  mockToast.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

it('explains a workflow rejection of the whole batch with the translated message', async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({
      error: 'workflow_transition_not_allowed',
      code: 'workflow_transition_not_allowed',
    }),
  });
  const { onSuccess } = renderDialog();

  await submitStatusChange();

  expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual({
    action: 'update',
    issueIds: ['issue-1', 'issue-2'],
    updates: { statusId: 'status-done' },
  });
  expect(mockToast).toHaveBeenCalledWith({
    title: 'Error',
    description: 'This status change isn’t allowed by the project’s workflow',
    variant: 'destructive',
  });
  expect(onSuccess).not.toHaveBeenCalled();
});

it('keeps the generic failure text for other errors', async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    status: 500,
    json: async () => ({ error: 'Failed to perform bulk operation' }),
  });
  renderDialog();

  await submitStatusChange();

  expect(mockToast).toHaveBeenCalledWith(
    expect.objectContaining({ description: 'Failed to perform bulk operation' })
  );
});
