import { render } from '@testing-library/react';
import { LinkIssueDialog } from '../link-issue-dialog';

const mockUseIssues = jest.fn();

jest.mock('@/lib/hooks/use-issues', () => ({
  useIssues: (...args: unknown[]) => mockUseIssues(...args),
}));

jest.mock('@/lib/hooks/use-issue-links', () => ({
  useCreateIssueLink: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

beforeEach(() => {
  mockUseIssues.mockReset();
  mockUseIssues.mockReturnValue({ data: [] });
});

function renderDialog(open: boolean) {
  return render(
    <LinkIssueDialog issueId="issue-1" projectId="project-1" open={open} onOpenChange={jest.fn()} />
  );
}

it('does not list the project issues while the dialog is closed', () => {
  renderDialog(false);

  expect(mockUseIssues).toHaveBeenCalledWith({ projectId: 'project-1' }, { enabled: false });
  expect(mockUseIssues).not.toHaveBeenCalledWith(expect.anything(), { enabled: true });
});

it('loads the project issues once the dialog opens', () => {
  const { rerender } = renderDialog(false);

  rerender(
    <LinkIssueDialog issueId="issue-1" projectId="project-1" open onOpenChange={jest.fn()} />
  );

  expect(mockUseIssues).toHaveBeenLastCalledWith({ projectId: 'project-1' }, { enabled: true });
});
