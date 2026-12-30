import { render, screen, waitFor } from '@testing-library/react';
import { IntegrationsGrid, VISIBLE_INTEGRATION_IDS } from '../integrations-grid';

jest.mock('@/lib/hooks/use-organization', () => ({
  useOrganization: (selector?: (state: { currentOrganizationId: string }) => unknown) => {
    const state = { currentOrganizationId: 'org-1' };
    return selector ? selector(state) : state;
  },
}));

describe('IntegrationsGrid', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ connected: false, configured: true }),
    }) as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('offers only GitHub and Jira', async () => {
    render(<IntegrationsGrid />);

    expect(VISIBLE_INTEGRATION_IDS).toEqual(['github', 'jira']);
    await waitFor(() => expect(screen.getByText('GitHub')).toBeInTheDocument());
    expect(screen.getByText('Jira')).toBeInTheDocument();
    for (const hidden of ['GitLab', 'Slack', 'Sentry', 'Claude', 'VS Code', 'Raycast', 'Draw.io']) {
      expect(screen.queryByText(hidden)).not.toBeInTheDocument();
    }
  });
});
