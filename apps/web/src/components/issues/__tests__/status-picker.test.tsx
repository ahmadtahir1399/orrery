import type { ReactElement } from 'react';
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusPicker } from '../status-picker';

function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeAll(() => {
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (window as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
});

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const statuses = [
  { id: 'status-1', name: 'Todo', category: 'todo', color: '#64748b' },
  { id: 'status-2', name: 'In Progress', category: 'in_progress', color: '#3b82f6' },
  { id: 'status-3', name: 'Done', category: 'done', color: '#10b981' },
];

function mockFetchOk(allowedTransitions?: Array<{ fromStatusId: string; toStatusId: string }>) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/workflow-transitions')) {
      return {
        ok: true,
        json: async () => ({
          statuses,
          transitions: [],
          allowedTransitions: allowedTransitions?.map((edge, index) => ({
            id: `t-${index}`,
            ...edge,
          })),
        }),
      } as Response;
    }
    return { ok: true, json: async () => ({ statuses }) } as Response;
  });
}

describe('StatusPicker', () => {
  it('shows a placeholder while no value is selected', async () => {
    mockFetchOk();
    render(<StatusPicker projectId="project-1" value="" onChange={jest.fn()} />);

    // Wait for fetch to complete so the button is enabled
    await waitFor(() => {
      expect(screen.getByRole('combobox')).not.toBeDisabled();
    });

    expect(screen.getByRole('combobox')).toHaveTextContent('Select status...');
  });

  it('renders the selected status name once loaded', async () => {
    mockFetchOk();
    render(
      <StatusPicker projectId="project-1" value="status-2" onChange={jest.fn()} ariaLabel="State" />
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'State In Progress' })).toHaveTextContent(
        'In Progress'
      );
    });
  });

  it('emits the selected status id when an option is chosen', async () => {
    mockFetchOk();
    const onChange = jest.fn();
    const user = userEvent.setup();

    render(<StatusPicker projectId="project-1" value="status-1" onChange={onChange} />);

    await waitFor(() => {
      expect(screen.getByRole('combobox')).not.toBeDisabled();
    });

    await user.click(screen.getByRole('combobox'));

    const option = await screen.findByRole('option', { name: /done/i });
    await user.click(option);

    expect(onChange).toHaveBeenCalledWith('status-3');
  });

  it('disables targets the workflow does not allow from the current status', async () => {
    mockFetchOk([{ fromStatusId: 'status-1', toStatusId: 'status-2' }]);
    const onChange = jest.fn();
    const user = userEvent.setup();

    render(<StatusPicker projectId="project-1" value="status-1" onChange={onChange} />);

    await waitFor(() => {
      expect(screen.getByRole('combobox')).not.toBeDisabled();
    });
    await user.click(screen.getByRole('combobox'));

    const done = await screen.findByRole('option', { name: /done/i });
    await waitFor(() => expect(done).toHaveAttribute('aria-disabled', 'true'));
    expect(done).toHaveTextContent('Not allowed');
    expect(screen.getByRole('option', { name: /in progress/i })).toHaveAttribute(
      'aria-disabled',
      'false'
    );

    await user.click(screen.getByRole('option', { name: /in progress/i }));
    expect(onChange).toHaveBeenCalledWith('status-2');
  });

  it('stays disabled while loading', () => {
    // fetch never resolves in this test
    fetchMock.mockImplementation(() => new Promise(() => {}));
    render(<StatusPicker projectId="project-1" value="" onChange={jest.fn()} />);

    expect(screen.getByRole('combobox')).toBeDisabled();
  });
});
