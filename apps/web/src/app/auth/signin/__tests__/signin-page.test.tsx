import { render, screen } from '@testing-library/react';
import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import SignInPage from '../page';

jest.mock('@/auth', () => ({
  auth: jest.fn(),
}));

const getAuthEntryStateMock = jest.fn();
jest.mock('@/lib/auth/auth-entry-state', () => ({
  getAuthEntryState: () => getAuthEntryStateMock(),
}));

jest.mock('@/components/auth/signin-form', () => ({
  SignInForm: ({
    initialOAuthProviders,
  }: {
    initialOAuthProviders?: { github: boolean; google: boolean };
  }) => <div data-testid="signin-form">{JSON.stringify(initialOAuthProviders)}</div>,
}));

jest.mock('@/components/auth/auth-shell', () => ({
  AuthShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const authMock = auth as jest.MockedFunction<typeof auth>;
const redirectMock = redirect as unknown as jest.MockedFunction<(url: string) => never>;

describe('SignInPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getAuthEntryStateMock.mockResolvedValue({
      setupRequired: false,
      oauthProviders: { github: true, google: false },
    });
  });

  it('renders sign in when durable authentication rejects a stale JWT', async () => {
    authMock.mockResolvedValue(null);

    render(await SignInPage());

    // Providers are resolved on the server so the form renders without a spinner.
    expect(screen.getByTestId('signin-form')).toHaveTextContent('"github":true');
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it('sends a fresh installation to setup before showing sign in', async () => {
    authMock.mockResolvedValue(null);
    getAuthEntryStateMock.mockResolvedValue({
      setupRequired: true,
      oauthProviders: { github: false, google: false },
    });

    await expect(SignInPage()).rejects.toThrow('NEXT_REDIRECT:/setup');
    expect(redirectMock).toHaveBeenCalledWith('/setup');
  });

  it('redirects a durably active session to the dashboard', async () => {
    authMock.mockResolvedValue({
      user: { id: 'active-user' },
      expires: '2099-01-01T00:00:00.000Z',
    });

    await expect(SignInPage()).rejects.toThrow('NEXT_REDIRECT:/dashboard');
    expect(redirectMock).toHaveBeenCalledWith('/dashboard');
  });
});
