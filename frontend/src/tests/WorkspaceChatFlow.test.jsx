import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { setAccessToken, setAuthCallbacks } from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';

const socketListeners = {};
const mockSocket = {
  connected: true,
  on: vi.fn((event, cb) => {
    socketListeners[event] = cb;
  }),
  off: vi.fn((event) => {
    delete socketListeners[event];
  }),
  emit: vi.fn((event, data, cb) => {
    if (event === 'workspace:join' && typeof cb === 'function') {
      cb({ success: true, workspaceId: data.workspaceId });
    }
    if (event === 'workspace:leave' && typeof cb === 'function') {
      cb({ success: true });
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
  name: 'Chat Workspace',
  description: 'Team chat workspace',
  role: 'owner',
};

const initialMessages = [
  {
    _id: 'msg-1',
    workspaceId: '507f1f77bcf86cd799439011',
    channel: 'workspace',
    senderId: 'user-2',
    sender: {
      _id: 'user-2',
      name: 'Alex Rivera',
      email: 'alex@example.com',
    },
    content: 'Welcome to the team chat!',
    createdAt: new Date('2026-10-15T10:00:00.000Z').toISOString(),
  },
];

function success(data, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ success: true, data }),
  });
}

function failure(status, code, message) {
  return Promise.resolve({
    ok: false,
    status,
    json: async () => ({ success: false, error: { code, message, details: [] } }),
  });
}

function installApi(messages = initialMessages) {
  const currentMessages = [...messages];

  fetch.mockImplementation((url, options = {}) => {
    const requestUrl = String(url);

    if (requestUrl.endsWith('/auth/refresh')) {
      return success({
        accessToken: 'valid-chat-token',
        user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
      });
    }

    if (requestUrl.endsWith('/health')) {
      return success({ status: 'ok', service: 'syncora-api', database: 'connected' });
    }

    if (requestUrl.endsWith('/workspaces')) {
      return success({ workspaces: [workspace] });
    }

    if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
      return success({ workspace });
    }

    if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
      return success({ members: [] });
    }

    if (requestUrl.includes(`/workspaces/${workspace._id}/messages`)) {
      if (options.method === 'POST') {
        const body = JSON.parse(options.body);
        const newMsg = {
          _id: `msg-${Date.now()}`,
          workspaceId: workspace._id,
          channel: 'workspace',
          senderId: 'user-1',
          sender: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
          content: body.content,
          createdAt: new Date().toISOString(),
        };
        currentMessages.push(newMsg);
        return success({ message: newMsg }, 201);
      }
      return success({ messages: currentMessages });
    }

    return failure(404, 'NOT_FOUND', 'Not found');
  });
}

describe('Workspace Chat flow', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setAccessToken(null);
    setAuthCallbacks({});
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
    Object.keys(socketListeners).forEach((k) => delete socketListeners[k]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders Chat tab and opens chat when clicking Chat card on overview', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    // Workspace overview loads
    await waitFor(() => {
      expect(screen.getByText('Chat Workspace')).toBeInTheDocument();
    });

    // Chat card is an active entry point
    const chatCard = screen.getByRole('button', { name: /open workspace chat/i });
    expect(chatCard).toBeInTheDocument();
    expect(screen.getByText('Real-time team messaging and discussions.')).toBeInTheDocument();

    // Notes, Tasks, Files, Whiteboard cards still remain
    expect(screen.getByRole('heading', { name: 'Notes' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tasks' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Files' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Whiteboard' })).toBeInTheDocument();

    // Click on Chat card
    await user.click(chatCard);

    // Chat view is displayed
    await waitFor(() => {
      expect(screen.getByTestId('workspace-chat')).toBeInTheDocument();
      expect(screen.getByText('Welcome to the team chat!')).toBeInTheDocument();
      expect(screen.getByText('Alex Rivera')).toBeInTheDocument();
    });
  });

  it('sends a new message and appends it to the conversation log', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Chat Workspace')).toBeInTheDocument();
    });

    // Switch to Chat tab
    const chatTab = screen.getByRole('tab', { name: /^chat$/i });
    await user.click(chatTab);

    await waitFor(() => {
      expect(screen.getByText('Welcome to the team chat!')).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/message content/i);
    const sendButton = screen.getByRole('button', { name: /send/i });

    // Send a message
    await user.type(input, 'Hello from frontend test!');
    await user.click(sendButton);

    await waitFor(() => {
      expect(screen.getByText('Hello from frontend test!')).toBeInTheDocument();
    });

    expect(input).toHaveValue('');
  });

  it('receives real-time Socket.IO messages and renders them dynamically', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Chat Workspace')).toBeInTheDocument();
    });

    const chatTab = screen.getByRole('tab', { name: /^chat$/i });
    await user.click(chatTab);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-chat')).toBeInTheDocument();
    });

    // Simulate incoming socket message
    expect(socketListeners['workspace:message']).toBeDefined();

    const incomingSocketMsg = {
      _id: 'socket-msg-99',
      workspaceId: workspace._id,
      channel: 'workspace',
      senderId: 'user-3',
      sender: { _id: 'user-3', name: 'Jordan Taylor', email: 'jordan@example.com' },
      content: 'Live message from another collaborator!',
      createdAt: new Date().toISOString(),
    };

    socketListeners['workspace:message'](incomingSocketMsg);

    await waitFor(() => {
      expect(screen.getByText('Live message from another collaborator!')).toBeInTheDocument();
      expect(screen.getByText(/Jordan Taylor/)).toBeInTheDocument();
    });
  });

  it('clicking sidebar Chat icon when in a workspace navigates to that workspace chat', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Chat Workspace')).toBeInTheDocument();
    });

    // In Overview tab initially
    expect(screen.getByRole('tab', { name: /^overview$/i })).toHaveClass('workspace-tab--active');

    // Click sidebar Chat link
    const sidebarChatLink = screen.getByRole('link', { name: /workspace chat/i });
    expect(sidebarChatLink).toBeInTheDocument();
    await user.click(sidebarChatLink);

    // Chat view is displayed and Chat tab is active
    await waitFor(() => {
      expect(screen.getByTestId('workspace-chat')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^chat$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('clicking sidebar Chat icon when no workspace is selected guides user through workspace selection flow', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /make space/i })).toBeInTheDocument();
    });

    // Click sidebar Chat link while on Dashboard with no workspace selected
    const sidebarChatLink = screen.getByRole('link', { name: /workspace chat/i });
    await user.click(sidebarChatLink);

    // Navigates to workspace list with chat selection notice
    await waitFor(() => {
      expect(screen.getByText('Select a workspace to open its chat.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Chat Workspace' })).toBeInTheDocument();
    });

    // Clicking the workspace card opens its Chat
    const workspaceCard = screen.getByRole('heading', { name: 'Chat Workspace' }).closest('a');
    await user.click(workspaceCard);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-chat')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^chat$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('preserves existing dashboard and workspace list navigation', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /make space/i })).toBeInTheDocument();
    });

    // Click Workspaces in sidebar
    const workspacesLink = screen.getByRole('link', { name: /^workspaces$/i });
    await user.click(workspacesLink);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Workspaces' })).toBeInTheDocument();
    });

    // Click Overview (Dashboard) in sidebar
    const overviewLink = screen.getByRole('link', { name: /^overview$/i });
    await user.click(overviewLink);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /make space/i })).toBeInTheDocument();
    });
  });

  it('marks messages from the current user as self when auth user only provides id (without _id)', async () => {
    fetch.mockImplementation((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-chat-token',
          user: { id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({
          members: [
            {
              _id: 'member-1',
              workspaceId: workspace._id,
              userId: 'user-1',
              role: 'owner',
              status: 'active',
              user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
            },
          ],
        });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/messages`)) {
        return success({
          messages: [
            {
              _id: 'msg-self-1',
              workspaceId: workspace._id,
              channel: 'workspace',
              senderId: 'user-1',
              sender: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
              content: 'Self-authored message using user.id',
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }
      return Promise.resolve({ ok: false, status: 404, json: async () => ({ success: false }) });
    });

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/chat`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    const msgText = await screen.findByText('Self-authored message using user.id');
    expect(msgText.closest('.workspace-chat__message')).toHaveClass('workspace-chat__message--self');
  });
});

