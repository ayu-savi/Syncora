import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { setAccessToken, setAuthCallbacks } from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';

const socketEventHandlers = {};
const mockSocket = {
  connected: true,
  on: vi.fn((event, handler) => {
    socketEventHandlers[event] = handler;
  }),
  off: vi.fn((event) => {
    delete socketEventHandlers[event];
  }),
  emit: vi.fn((event, data, callback) => {
    if (event === 'workspace:join' && typeof callback === 'function') {
      callback({
        success: true,
        workspaceId: data.workspaceId,
        members: [
          {
            userId: 'user-1',
            _id: 'user-1',
            name: 'Morgan Lee',
            email: 'morgan@example.com',
            color: '#16a34a',
          },
        ],
      });
    }
    if (event === 'workspace:leave' && typeof callback === 'function') {
      callback({ success: true });
    }
  }),
  connect: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('../api/socket.js', () => ({
  createAuthenticatedSocket: () => mockSocket,
}));

const workspace = {
  _id: '507f1f77bcf86cd799439011',
  name: 'Presence Space',
  description: 'Real-time collaboration workspace',
  role: 'owner',
};

const initialMembers = [
  {
    _id: 'member-1',
    workspaceId: workspace._id,
    userId: 'user-1',
    role: 'owner',
    user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
  },
];

function success(data, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: () => Promise.resolve({ success: true, data }),
  });
}

describe('Workspace Presence Flow', () => {
  let originalFetch;

  beforeEach(() => {
    mockSocket.connected = true;
    setAccessToken('valid-access-token');
    setAuthCallbacks({});
    Object.keys(socketEventHandlers).forEach((key) => delete socketEventHandlers[key]);
    mockSocket.emit.mockClear();
    mockSocket.on.mockClear();
    mockSocket.off.mockClear();

    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn((url, options = {}) => {
      const urlStr = String(url);

      if (urlStr.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-access-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }

      if (urlStr.endsWith('/api/auth/me')) {
        return success({
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }

      if (urlStr.includes(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }

      if (urlStr.includes(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }

      if (urlStr.endsWith('/api/workspaces')) {
        return success({ workspaces: [workspace] });
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({ success: true, data: {} }),
      });
    });
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    setAccessToken(null);
    setAuthCallbacks({});
  });

  function renderWorkspaceApp(route = `/workspaces/${workspace._id}`) {
    return render(
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  it('renders workspace presence bar and joins workspace presence room', async () => {
    renderWorkspaceApp();

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Presence Space' })).toBeInTheDocument();
    });

    // Check socket emit workspace:join
    await waitFor(() => {
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'workspace:join',
        { workspaceId: workspace._id },
        expect.any(Function),
      );
    });

    // Presence bar is visible in header
    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-bar')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-presence-status')).toHaveTextContent('1 online');
    });

    // Self avatar is rendered with self indicator
    const avatar = screen.getByTestId('presence-avatar-user-1');
    expect(avatar).toBeInTheDocument();
    expect(avatar).toHaveClass('workspace-presence-avatar--self');
  });

  it('displays active members section in overview tab with correct member info', async () => {
    renderWorkspaceApp();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-overview')).toBeInTheDocument();
      expect(screen.getByTestId('overview-presence-status-text')).toHaveTextContent('1 online');
      expect(screen.getByTestId('overview-presence-member-user-1')).toHaveTextContent('Morgan Lee (You)');
    });
  });

  it('receives workspace:presence event and updates presence bar and overview list in real time', async () => {
    renderWorkspaceApp();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-bar')).toBeInTheDocument();
    });

    expect(socketEventHandlers['workspace:presence']).toBeDefined();

    // Simulate incoming presence event: second member (Taylor Swift) joins
    socketEventHandlers['workspace:presence']({
      workspaceId: workspace._id,
      members: [
        {
          userId: 'user-1',
          _id: 'user-1',
          name: 'Morgan Lee',
          email: 'morgan@example.com',
          color: '#16a34a',
        },
        {
          userId: 'user-2',
          _id: 'user-2',
          name: 'Taylor Swift',
          email: 'taylor@example.com',
          color: '#7c3aed',
        },
      ],
    });

    // Presence count updates to 2 online
    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-status')).toHaveTextContent('2 online');
      expect(screen.getByTestId('presence-avatar-user-2')).toBeInTheDocument();
      expect(screen.getByTestId('overview-presence-member-user-2')).toHaveTextContent('Taylor Swift');
    });
  });

  it('handles member departure in real time when presence update arrives', async () => {
    renderWorkspaceApp();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-bar')).toBeInTheDocument();
    });

    // Two members are online initially
    socketEventHandlers['workspace:presence']({
      workspaceId: workspace._id,
      members: [
        {
          userId: 'user-1',
          _id: 'user-1',
          name: 'Morgan Lee',
          email: 'morgan@example.com',
          color: '#16a34a',
        },
        {
          userId: 'user-2',
          _id: 'user-2',
          name: 'Taylor Swift',
          email: 'taylor@example.com',
          color: '#7c3aed',
        },
      ],
    });

    await waitFor(() => {
      expect(screen.getByTestId('presence-avatar-user-2')).toBeInTheDocument();
    });

    // Taylor leaves
    socketEventHandlers['workspace:presence']({
      workspaceId: workspace._id,
      members: [
        {
          userId: 'user-1',
          _id: 'user-1',
          name: 'Morgan Lee',
          email: 'morgan@example.com',
          color: '#16a34a',
        },
      ],
    });

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-status')).toHaveTextContent('1 online');
      expect(screen.queryByTestId('presence-avatar-user-2')).not.toBeInTheDocument();
      expect(screen.queryByTestId('overview-presence-member-user-2')).not.toBeInTheDocument();
    });
  });

  it('reflects disconnected state when socket disconnects, and restores on reconnect', async () => {
    renderWorkspaceApp();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-bar')).toBeInTheDocument();
    });

    // Simulate socket disconnect
    expect(socketEventHandlers['disconnect']).toBeDefined();
    socketEventHandlers['disconnect']();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-status')).toHaveTextContent('Connecting…');
      expect(screen.getByTestId('workspace-presence-dot')).toHaveClass('workspace-presence-dot--connecting');
    });

    // Simulate socket reconnect
    expect(socketEventHandlers['connect']).toBeDefined();
    socketEventHandlers['connect']();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-status')).toHaveTextContent('1 online');
      expect(screen.getByTestId('workspace-presence-dot')).toHaveClass('workspace-presence-dot--active');
    });
  });

  it('cleans up socket listeners and emits workspace:leave on unmount', async () => {
    const { unmount } = renderWorkspaceApp();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-presence-bar')).toBeInTheDocument();
    });

    unmount();

    // Check workspace:leave was emitted
    expect(mockSocket.emit).toHaveBeenCalledWith('workspace:leave', { workspaceId: workspace._id });

    // Check listener cleanup
    expect(mockSocket.off).toHaveBeenCalledWith('connect', expect.any(Function));
    expect(mockSocket.off).toHaveBeenCalledWith('disconnect', expect.any(Function));
    expect(mockSocket.off).toHaveBeenCalledWith('workspace:presence', expect.any(Function));
  });
});
