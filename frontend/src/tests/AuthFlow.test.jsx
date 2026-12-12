import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import {
  apiRequest,
  setAccessToken,
  setAuthCallbacks,
} from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';

vi.mock('../api/socket.js', () => ({
  createAuthenticatedSocket: () => ({
    on: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  }),
}));

const user = { id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' };
const initialToken = 'access-token-for-tests';

function response(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

function success(data) {
  return response({ success: true, data });
}

function failure(status, code, message, details = []) {
  return response({
    success: false,
    error: { code, message, details },
  }, status);
}

function session(accessToken = initialToken) {
  return { user, accessToken };
}

function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

function installUnauthenticatedApi() {
  fetch.mockImplementation((url) => {
    if (String(url).endsWith('/auth/refresh')) {
      return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'A valid refresh session is required'));
    }
    if (String(url).endsWith('/health')) {
      return Promise.resolve(success({ status: 'ok', database: 'connected' }));
    }
    return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Authentication is required'));
  });
}

describe('Syncora frontend authentication', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setAccessToken(null);
    setAuthCallbacks({});
  });

  afterEach(() => {
    cleanup();
    setAccessToken(null);
    setAuthCallbacks({});
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows a loading state and does not expose dashboard content before session restoration resolves', async () => {
    let resolveRefresh;
    fetch.mockImplementation((url) => {
      if (String(url).endsWith('/auth/refresh')) {
        return new Promise((resolve) => { resolveRefresh = resolve; });
      }
      return Promise.resolve(success({ status: 'ok', database: 'connected' }));
    });

    renderApp('/dashboard');

    expect(screen.getByRole('status')).toHaveTextContent(/restoring your syncora session/i);
    expect(screen.queryByRole('heading', { name: /make space/i })).not.toBeInTheDocument();
    resolveRefresh(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'));

    await waitFor(() => expect(screen.getByRole('heading', { name: /good to see you/i })).toBeInTheDocument());
  });

  it('restores the authenticated user from the HttpOnly-cookie refresh endpoint', async () => {
    fetch.mockImplementation((url) => (
      String(url).endsWith('/auth/refresh')
        ? Promise.resolve(success(session()))
        : Promise.resolve(success({ status: 'ok', database: 'connected' }))
    ));

    renderApp('/dashboard');

    expect(await screen.findByRole('heading', { name: /make space/i })).toBeInTheDocument();
    expect(screen.getByText('Morgan Lee')).toBeInTheDocument();
    const refreshCall = fetch.mock.calls.find(([url]) => String(url).endsWith('/auth/refresh'));
    expect(refreshCall[1].credentials).toBe('include');
    expect(refreshCall[1].headers.Authorization).toBeUndefined();
  });

  it('redirects unauthenticated dashboard visitors to login', async () => {
    installUnauthenticatedApi();
    renderApp('/dashboard');

    expect(await screen.findByRole('heading', { name: /good to see you/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /make space/i })).not.toBeInTheDocument();
  });

  it('redirects authenticated visitors away from login to the dashboard', async () => {
    fetch.mockImplementation((url) => (
      String(url).endsWith('/auth/refresh')
        ? Promise.resolve(success(session()))
        : Promise.resolve(success({ status: 'ok', database: 'connected' }))
    ));
    renderApp('/login');

    expect(await screen.findByRole('heading', { name: /make space/i })).toBeInTheDocument();
  });

  it('renders login, validates input, signs in, and displays credential errors', async () => {
    installUnauthenticatedApi();
    const userActions = userEvent.setup();
    renderApp('/login');

    expect(await screen.findByRole('heading', { name: /good to see you/i })).toBeInTheDocument();
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid email/i);

    fetch.mockImplementation((url) => {
      if (String(url).endsWith('/auth/login')) {
        return Promise.resolve(failure(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect'));
      }
      if (String(url).endsWith('/auth/refresh')) {
        return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'));
      }
      return Promise.resolve(success({ status: 'ok', database: 'connected' }));
    });

    await userActions.type(screen.getByLabelText('Email'), 'morgan@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'incorrect password');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/email or password is incorrect/i);
    expect(screen.getByLabelText('Password')).toHaveValue('incorrect password');
  });

  it('registers and authenticates a user, then redirects to the dashboard', async () => {
    installUnauthenticatedApi();
    fetch.mockImplementation((url) => {
      if (String(url).endsWith('/auth/register')) return Promise.resolve(success(session()));
      if (String(url).endsWith('/auth/refresh')) {
        return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'));
      }
      return Promise.resolve(success({ status: 'ok', database: 'connected' }));
    });
    const userActions = userEvent.setup();
    renderApp('/register');

    expect(await screen.findByRole('heading', { name: /make room for good work/i })).toBeInTheDocument();
    await userActions.type(screen.getByLabelText('Name'), 'Morgan Lee');
    await userActions.type(screen.getByLabelText('Email'), 'morgan@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'a-strong-password');
    await userActions.type(screen.getByLabelText('Confirm password'), 'another-password');
    await userActions.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/passwords do not match/i);

    await userActions.clear(screen.getByLabelText('Confirm password'));
    await userActions.type(screen.getByLabelText('Confirm password'), 'a-strong-password');
    await userActions.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: /make space/i })).toBeInTheDocument();
    expect(screen.getByText('Morgan Lee')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/auth/register'))).toBe(true);
  });

  it('shows backend registration validation errors without exposing server details', async () => {
    installUnauthenticatedApi();
    fetch.mockImplementation((url) => (
      String(url).endsWith('/auth/register')
        ? Promise.resolve(failure(400, 'VALIDATION_ERROR', 'Request validation failed'))
        : String(url).endsWith('/auth/refresh')
          ? Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'))
          : Promise.resolve(success({ status: 'ok', database: 'connected' }))
    ));
    const userActions = userEvent.setup();
    renderApp('/register');

    await screen.findByRole('heading', { name: /make room for good work/i });
    await userActions.type(screen.getByLabelText('Name'), 'Morgan Lee');
    await userActions.type(screen.getByLabelText('Email'), 'morgan@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'a-strong-password');
    await userActions.type(screen.getByLabelText('Confirm password'), 'a-strong-password');
    await userActions.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/check your details/i);
    expect(screen.queryByText(/request validation failed/i)).not.toBeInTheDocument();
  });

  it('logs out locally even when the backend logout request fails', async () => {
    fetch.mockImplementation((url) => {
      const path = String(url);
      if (path.endsWith('/auth/refresh')) return Promise.resolve(success(session()));
      if (path.endsWith('/auth/logout')) return Promise.resolve(failure(500, 'INTERNAL_SERVER_ERROR', 'Failure'));
      return Promise.resolve(success({ status: 'ok', database: 'connected' }));
    });
    const userActions = userEvent.setup();
    renderApp('/dashboard');

    await screen.findByRole('heading', { name: /make space/i });
    await userActions.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: /good to see you/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/server could not be reached to revoke/i);
    expect(setAccessToken).toBeDefined();
  });

  it('refreshes once after an authenticated request returns 401 and retries with the new token', async () => {
    const expiredToken = 'expired-token';
    const refreshedToken = 'rotated-access-token';
    const seenAuthorization = [];
    let resourceCall = 0;
    setAccessToken(expiredToken);
    fetch.mockImplementation((url, options) => {
      const path = String(url);
      if (path.endsWith('/auth/refresh')) return Promise.resolve(success(session(refreshedToken)));
      if (path.endsWith('/resource')) {
        seenAuthorization.push(options.headers.Authorization);
        resourceCall += 1;
        return Promise.resolve(resourceCall === 1
          ? failure(401, 'AUTH_REQUIRED', 'Expired')
          : success({ ok: true }));
      }
      return Promise.resolve(success({}));
    });

    await expect(apiRequest('/resource')).resolves.toEqual({ ok: true });
    expect(seenAuthorization).toEqual([`Bearer ${expiredToken}`, `Bearer ${refreshedToken}`]);
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('does not persist access or refresh tokens in browser storage', async () => {
    installUnauthenticatedApi();
    fetch.mockImplementation((url) => (
      String(url).endsWith('/auth/login')
        ? Promise.resolve(success(session()))
        : String(url).endsWith('/auth/refresh')
          ? Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'))
          : Promise.resolve(success({ status: 'ok', database: 'connected' }))
    ));
    const localStorageSpy = vi.spyOn(Storage.prototype, 'setItem');
    const userActions = userEvent.setup();
    renderApp('/login');

    await screen.findByRole('heading', { name: /good to see you/i });
    await userActions.type(screen.getByLabelText('Email'), 'morgan@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'a-strong-password');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: /make space/i });

    expect(localStorageSpy).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  describe('Authentication UX and validation enhancements', () => {
    it('toggles password visibility between password and text on Sign In', async () => {
      installUnauthenticatedApi();
      const userActions = userEvent.setup();
      renderApp('/login');

      await screen.findByRole('heading', { name: /good to see you/i });
      const passwordInput = screen.getByLabelText('Password');
      expect(passwordInput).toHaveAttribute('type', 'password');

      const toggleBtn = screen.getByRole('button', { name: 'Show password' });
      await userActions.click(toggleBtn);
      expect(passwordInput).toHaveAttribute('type', 'text');
      expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument();

      await userActions.click(screen.getByRole('button', { name: 'Hide password' }));
      expect(passwordInput).toHaveAttribute('type', 'password');
      expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument();
    });

    it('toggles Password and Confirm Password independently on Sign Up', async () => {
      installUnauthenticatedApi();
      const userActions = userEvent.setup();
      renderApp('/register');

      await screen.findByRole('heading', { name: /make room for good work/i });
      const passwordInput = screen.getByLabelText('Password');
      const confirmInput = screen.getByLabelText('Confirm password');

      expect(passwordInput).toHaveAttribute('type', 'password');
      expect(confirmInput).toHaveAttribute('type', 'password');

      // Toggle Password only
      const togglePasswordBtn = screen.getByRole('button', { name: 'Show password' });
      await userActions.click(togglePasswordBtn);

      expect(passwordInput).toHaveAttribute('type', 'text');
      expect(confirmInput).toHaveAttribute('type', 'password');

      // Toggle Confirm Password
      const toggleConfirmBtn = screen.getByRole('button', { name: 'Show confirm password' });
      await userActions.click(toggleConfirmBtn);

      expect(passwordInput).toHaveAttribute('type', 'text');
      expect(confirmInput).toHaveAttribute('type', 'text');

      // Toggle Password back
      await userActions.click(screen.getByRole('button', { name: 'Hide password' }));
      expect(passwordInput).toHaveAttribute('type', 'password');
      expect(confirmInput).toHaveAttribute('type', 'text');
    });

    it('preserves password value across visibility toggles', async () => {
      installUnauthenticatedApi();
      const userActions = userEvent.setup();
      renderApp('/login');

      await screen.findByRole('heading', { name: /good to see you/i });
      const passwordInput = screen.getByLabelText('Password');
      await userActions.type(passwordInput, 'MySecretP@ssword123!');
      expect(passwordInput).toHaveValue('MySecretP@ssword123!');

      await userActions.click(screen.getByRole('button', { name: 'Show password' }));
      expect(passwordInput).toHaveValue('MySecretP@ssword123!');

      await userActions.click(screen.getByRole('button', { name: 'Hide password' }));
      expect(passwordInput).toHaveValue('MySecretP@ssword123!');
    });

    it('prevents submission when passwords do not match and displays clear error message', async () => {
      installUnauthenticatedApi();
      const userActions = userEvent.setup();
      renderApp('/register');

      await screen.findByRole('heading', { name: /make room for good work/i });
      await userActions.type(screen.getByLabelText('Name'), 'Alex Morgan');
      await userActions.type(screen.getByLabelText('Email'), 'alex@example.com');
      await userActions.type(screen.getByLabelText('Password'), 'StrongPassword123!');
      await userActions.type(screen.getByLabelText('Confirm password'), 'DifferentPassword456!');

      await userActions.click(screen.getByRole('button', { name: 'Create account' }));

      expect(screen.getByRole('alert')).toHaveTextContent(/passwords do not match/i);
      expect(screen.getByTestId('field-error-confirm-password')).toHaveTextContent('Passwords do not match.');
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/auth/register'))).toBe(false);
    });

    it('prevents submission when email is invalid and displays clear error message', async () => {
      installUnauthenticatedApi();
      const userActions = userEvent.setup();
      renderApp('/register');

      await screen.findByRole('heading', { name: /make room for good work/i });
      await userActions.type(screen.getByLabelText('Name'), 'Alex Morgan');
      await userActions.type(screen.getByLabelText('Email'), 'invalid-email-address');
      await userActions.type(screen.getByLabelText('Password'), 'StrongPassword123!');
      await userActions.type(screen.getByLabelText('Confirm password'), 'StrongPassword123!');

      await userActions.click(screen.getByRole('button', { name: 'Create account' }));

      expect(screen.getByRole('alert')).toHaveTextContent(/please enter a valid email address/i);
      expect(screen.getByTestId('field-error-email')).toHaveTextContent('Please enter a valid email address.');
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/auth/register'))).toBe(false);
    });

    it('handles duplicate email (409) with sign-in link and appropriate message', async () => {
      installUnauthenticatedApi();
      fetch.mockImplementation((url) => {
        if (String(url).endsWith('/auth/register')) {
          return Promise.resolve(failure(409, 'EMAIL_IN_USE', 'An account with this email address already exists.'));
        }
        if (String(url).endsWith('/auth/refresh')) {
          return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'));
        }
        return Promise.resolve(success({ status: 'ok', database: 'connected' }));
      });
      const userActions = userEvent.setup();
      renderApp('/register');

      await screen.findByRole('heading', { name: /make room for good work/i });
      await userActions.type(screen.getByLabelText('Name'), 'Alex Morgan');
      await userActions.type(screen.getByLabelText('Email'), 'existing@example.com');
      await userActions.type(screen.getByLabelText('Password'), 'StrongPassword123!');
      await userActions.type(screen.getByLabelText('Confirm password'), 'StrongPassword123!');

      await userActions.click(screen.getByRole('button', { name: 'Create account' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /an account with this email already exists\. please sign in instead\./i,
      );
      expect(screen.getByTestId('field-error-email')).toHaveTextContent(
        'An account with this email already exists. Please sign in instead.',
      );
      const signInLink = screen.getByTestId('error-signin-link');
      expect(signInLink).toBeInTheDocument();
      expect(signInLink).toHaveAttribute('href', '/login');
    });

    it('handles network failure with helpful connection error message', async () => {
      installUnauthenticatedApi();
      fetch.mockImplementation((url) => {
        if (String(url).endsWith('/auth/register')) {
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        if (String(url).endsWith('/auth/refresh')) {
          return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'));
        }
        return Promise.resolve(success({ status: 'ok', database: 'connected' }));
      });
      const userActions = userEvent.setup();
      renderApp('/register');

      await screen.findByRole('heading', { name: /make room for good work/i });
      await userActions.type(screen.getByLabelText('Name'), 'Alex Morgan');
      await userActions.type(screen.getByLabelText('Email'), 'alex@example.com');
      await userActions.type(screen.getByLabelText('Password'), 'StrongPassword123!');
      await userActions.type(screen.getByLabelText('Confirm password'), 'StrongPassword123!');

      await userActions.click(screen.getByRole('button', { name: 'Create account' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /unable to connect to syncora\. please check your internet connection and try again\./i,
      );
    });

    it('maps backend validation errors to field-level error messages', async () => {
      installUnauthenticatedApi();
      fetch.mockImplementation((url) => {
        if (String(url).endsWith('/auth/register')) {
          return Promise.resolve(failure(400, 'VALIDATION_ERROR', 'Request validation failed', [
            { path: ['body', 'password'], message: 'Password must not exceed 72 UTF-8 bytes.' },
          ]));
        }
        if (String(url).endsWith('/auth/refresh')) {
          return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'));
        }
        return Promise.resolve(success({ status: 'ok', database: 'connected' }));
      });
      const userActions = userEvent.setup();
      renderApp('/register');

      await screen.findByRole('heading', { name: /make room for good work/i });
      await userActions.type(screen.getByLabelText('Name'), 'Alex Morgan');
      await userActions.type(screen.getByLabelText('Email'), 'alex@example.com');
      await userActions.type(screen.getByLabelText('Password'), 'StrongPassword123!');
      await userActions.type(screen.getByLabelText('Confirm password'), 'StrongPassword123!');

      await userActions.click(screen.getByRole('button', { name: 'Create account' }));

      expect(await screen.findByTestId('field-error-password')).toHaveTextContent(
        'Password must not exceed 72 UTF-8 bytes.',
      );
    });

    it('shows loading state, disables submit button, and prevents duplicate submissions', async () => {
      installUnauthenticatedApi();
      let resolveRegister;
      fetch.mockImplementation((url) => {
        if (String(url).endsWith('/auth/register')) {
          return new Promise((resolve) => { resolveRegister = resolve; });
        }
        if (String(url).endsWith('/auth/refresh')) {
          return Promise.resolve(failure(401, 'AUTH_REQUIRED', 'Unauthenticated'));
        }
        return Promise.resolve(success({ status: 'ok', database: 'connected' }));
      });
      const userActions = userEvent.setup();
      renderApp('/register');

      await screen.findByRole('heading', { name: /make room for good work/i });
      await userActions.type(screen.getByLabelText('Name'), 'Alex Morgan');
      await userActions.type(screen.getByLabelText('Email'), 'alex@example.com');
      await userActions.type(screen.getByLabelText('Password'), 'StrongPassword123!');
      await userActions.type(screen.getByLabelText('Confirm password'), 'StrongPassword123!');

      const submitButton = screen.getByRole('button', { name: 'Create account' });
      await userActions.click(submitButton);

      expect(submitButton).toBeDisabled();
      expect(submitButton).toHaveTextContent('Creating account…');

      // Attempt second click while in-flight
      await userActions.click(submitButton);

      const registerCalls = fetch.mock.calls.filter(([url]) => String(url).endsWith('/auth/register'));
      expect(registerCalls).toHaveLength(1);

      resolveRegister(success(session()));
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /make space/i })).toBeInTheDocument();
      });
    });
  });
});
