import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { setAccessToken, setAuthCallbacks } from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';

vi.mock('../api/socket.js', () => ({
  createAuthenticatedSocket: () => ({
    on: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  }),
}));

const workspace = {
  _id: '507f1f77bcf86cd799439011',
  name: 'Product team',
  description: 'Planning and collaboration',
};

function response(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

function success(data, status) {
  return response({ success: true, data }, status);
}

function failure(status, code, message) {
  return response({ success: false, error: { code, message, details: [] } }, status);
}

function installAuthenticatedApi(list = []) {
  fetch.mockImplementation((url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.endsWith('/auth/refresh')) {
      return Promise.resolve(success({
        accessToken: 'memory-access-token',
        user: { id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
      }));
    }
    if (requestUrl.endsWith('/workspaces') && options.method === 'POST') {
      return Promise.resolve(success({ workspace }, 201));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
      return Promise.resolve(success({ workspace }));
    }
    if (requestUrl.endsWith('/workspaces')) {
      return Promise.resolve(success({ workspaces: list }));
    }
    return Promise.resolve(failure(404, 'NOT_FOUND', 'Not found'));
  });
}

function renderApp(path = '/workspaces') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Syncora workspace frontend', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setAccessToken(null);
    setAuthCallbacks({});
  });

  afterEach(() => {
    cleanup();
    setAccessToken(null);
    setAuthCallbacks({});
    vi.unstubAllGlobals();
  });

  it('loads the authenticated user workspace list through the API client', async () => {
    installAuthenticatedApi([workspace]);
    renderApp();

    expect(await screen.findByRole('heading', { name: 'Product team' }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText('Planning and collaboration')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/workspaces$/),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Bearer /) }) }),
    );
  });

  it('renders a clear empty state when the user has no workspaces', async () => {
    installAuthenticatedApi();
    renderApp();

    expect(await screen.findByRole('heading', { name: 'Your first workspace starts here' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Create workspace' })).toHaveLength(1);
  });

  it('submits the workspace form and navigates to the new workspace detail', async () => {
    installAuthenticatedApi();
    renderApp();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Your first workspace starts here' });
    await user.click(await screen.findByRole('button', { name: 'Create workspace' }));
    await user.type(screen.getByLabelText('Name'), ' Product team ');
    await user.type(screen.getByLabelText('Description (optional)'), ' Planning and collaboration ');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => {
      const createCall = fetch.mock.calls.find(([url, options]) => (
        String(url).endsWith('/workspaces') && options?.method === 'POST'
      ));
      expect(createCall).toBeDefined();
      expect(JSON.parse(createCall[1].body)).toEqual({
        name: 'Product team',
        description: 'Planning and collaboration',
      });
    });
    expect(await screen.findByRole('heading', { name: 'Product team' }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText('Planning and collaboration')).toBeInTheDocument();
  });

  it('shows workspace list API errors safely', async () => {
    fetch.mockImplementation((url) => {
      if (String(url).endsWith('/auth/refresh')) {
        return Promise.resolve(success({
          accessToken: 'memory-access-token',
          user: { id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        }));
      }
      return Promise.resolve(failure(500, 'INTERNAL_ERROR', 'Workspace service unavailable'));
    });
    renderApp();

    expect(await screen.findByRole('alert')).toHaveTextContent('Workspace service unavailable');
  });

  it('loads workspace detail from the backend endpoint and shows future feature placeholders', async () => {
    installAuthenticatedApi();
    renderApp(`/workspaces/${workspace._id}`);

    expect(await screen.findByRole('heading', { name: 'Product team' }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText('Planning and collaboration')).toBeInTheDocument();
    for (const section of ['Chat', 'Notes', 'Tasks', 'Files', 'Whiteboard']) {
      expect(screen.getByRole('heading', { name: section })).toBeInTheDocument();
    }
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`/workspaces/${workspace._id}$`)),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Bearer /) }) }),
    );
  });

  it('keeps workspace routes protected for unauthenticated users', async () => {
    fetch.mockResolvedValue(failure(401, 'AUTH_REQUIRED', 'A valid refresh session is required'));
    renderApp(`/workspaces/${workspace._id}`);

    expect(await screen.findByRole('heading', { name: 'Good to see you.' })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith(expect.stringMatching(/\/workspaces/), expect.anything());
  });
});
