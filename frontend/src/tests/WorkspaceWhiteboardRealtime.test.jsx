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
    if (event === 'whiteboard:join' && typeof callback === 'function') {
      callback({
        success: true,
        workspaceId: data.workspaceId,
        collaborators: [
          {
            socketId: 'peer-socket-1',
            userId: 'user-peer-1',
            name: 'Sarah Connor',
            email: 'sarah@example.com',
            color: '#7c3aed',
          },
        ],
      });
    }
    if (typeof callback === 'function' && event !== 'whiteboard:join') {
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
  name: 'Realtime Board Space',
  description: 'Team collaborative space',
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

const initialWhiteboard = {
  _id: 'wb-collab-1',
  workspaceId: workspace._id,
  title: 'Realtime Whiteboard',
  version: 1,
  state: {
    elements: [
      {
        id: 'rect-1',
        type: 'rectangle',
        color: '#2563eb',
        strokeWidth: 4,
        x: 50,
        y: 60,
        width: 150,
        height: 100,
      },
    ],
    appState: {},
  },
  createdBy: 'user-1',
  updatedBy: 'user-1',
};

function renderWhiteboardAtRoute(route = `/workspaces/${workspace._id}/whiteboard`) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Workspace Whiteboard Realtime Collaboration Flow', () => {
  beforeEach(() => {
    setAccessToken('valid-access-token');
    setAuthCallbacks({});
    Object.keys(socketEventHandlers).forEach((key) => delete socketEventHandlers[key]);
    mockSocket.emit.mockClear();
    mockSocket.on.mockClear();

    global.fetch = vi.fn((url, options = {}) => {
      const urlStr = String(url);
      const method = (options.method || 'GET').toUpperCase();

      if (urlStr.endsWith('/auth/refresh')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({
            success: true,
            data: {
              accessToken: 'valid-access-token',
              user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
            },
          }),
        });
      }

      if (urlStr.endsWith('/api/auth/me')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({
            success: true,
            data: { user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' } },
          }),
        });
      }

      if (urlStr.endsWith('/health')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ success: true, data: { status: 'ok' } }),
        });
      }

      if (urlStr.endsWith('/workspaces')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ success: true, data: { workspaces: [workspace] } }),
        });
      }

      if (urlStr.endsWith(`/api/workspaces/${workspace._id}`) || urlStr.endsWith(`/workspaces/${workspace._id}`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ success: true, data: { workspace } }),
        });
      }

      if (urlStr.includes(`/workspaces/${workspace._id}/members`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ success: true, data: { members: initialMembers } }),
        });
      }

      if (urlStr.includes(`/workspaces/${workspace._id}/whiteboard`) || urlStr.includes(`/workspaces/${workspace._id}/whiteboards`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({
            success: true,
            data: { whiteboard: initialWhiteboard, whiteboards: [initialWhiteboard] },
          }),
        });
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ success: true, data: {} }),
      });
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('joins whiteboard room on mount and displays Live status and active collaborators', async () => {
    renderWhiteboardAtRoute();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-whiteboard')).toBeInTheDocument();
    });

    // Check socket emit whiteboard:join
    expect(mockSocket.emit).toHaveBeenCalledWith(
      'whiteboard:join',
      expect.objectContaining({ workspaceId: workspace._id }),
      expect.any(Function),
    );

    // Verify Live presence indicator
    await waitFor(() => {
      expect(screen.getByTestId('whiteboard-socket-status')).toBeInTheDocument();
      expect(screen.getByText('Live')).toBeInTheDocument();
    });

    // Verify Sarah Connor avatar badge in collaborator bar
    await waitFor(() => {
      const avatar = screen.getByTestId('collaborator-avatar-user-peer-1');
      expect(avatar).toBeInTheDocument();
      expect(avatar).toHaveTextContent('SC');
    });
  });

  it('adds and removes collaborator avatars in response to socket user-joined and user-left events', async () => {
    renderWhiteboardAtRoute();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-whiteboard')).toBeInTheDocument();
    });

    // Simulate another user joining
    expect(socketEventHandlers['whiteboard:user-joined']).toBeDefined();
    socketEventHandlers['whiteboard:user-joined']({
      socketId: 'peer-socket-2',
      userId: 'user-peer-2',
      name: 'John Doe',
      email: 'john@example.com',
      color: '#16a34a',
    });

    await waitFor(() => {
      const johnAvatar = screen.getByTestId('collaborator-avatar-user-peer-2');
      expect(johnAvatar).toBeInTheDocument();
      expect(johnAvatar).toHaveTextContent('JD');
    });

    // Simulate John Doe leaving
    expect(socketEventHandlers['whiteboard:user-left']).toBeDefined();
    socketEventHandlers['whiteboard:user-left']({
      socketId: 'peer-socket-2',
      userId: 'user-peer-2',
    });

    await waitFor(() => {
      expect(screen.queryByTestId('collaborator-avatar-user-peer-2')).not.toBeInTheDocument();
    });
  });

  it('updates whiteboard state when remote collaborator broadcasts element-update', async () => {
    renderWhiteboardAtRoute();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-whiteboard')).toBeInTheDocument();
    });

    expect(socketEventHandlers['whiteboard:element-update']).toBeDefined();
    socketEventHandlers['whiteboard:element-update']({
      socketId: 'peer-socket-1',
      userId: 'user-peer-1',
      action: 'add',
      element: {
        id: 'circle-remote-1',
        type: 'circle',
        color: '#dc2626',
        strokeWidth: 4,
        x: 200,
        y: 200,
        width: 80,
        height: 80,
      },
      version: 2,
    });

    await waitFor(() => {
      expect(screen.getByText('v2')).toBeInTheDocument();
    });
  });

  it('resets elements when remote collaborator triggers whiteboard:clear', async () => {
    renderWhiteboardAtRoute();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-whiteboard')).toBeInTheDocument();
    });

    expect(socketEventHandlers['whiteboard:clear']).toBeDefined();
    socketEventHandlers['whiteboard:clear']({
      socketId: 'peer-socket-1',
      userId: 'user-peer-1',
    });

    await waitFor(() => {
      expect(screen.getByTestId('whiteboard-save-status')).toHaveTextContent('Saved');
    });
  });
});
