import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { setAccessToken, setAuthCallbacks } from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';

const mockSocket = {
  connected: true,
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('../api/socket.js', () => ({
  createAuthenticatedSocket: () => mockSocket,
}));

const workspace = {
  _id: '507f1f77bcf86cd799439011',
  name: 'Whiteboard Workspace',
  description: 'Team whiteboard workspace',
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
  _id: 'wb-1',
  workspaceId: workspace._id,
  title: 'Workspace Whiteboard',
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
  createdAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
  updatedAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
};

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

function installApi(initialBoard = initialWhiteboard) {
  let currentBoard = { ...initialBoard };

  fetch.mockImplementation((url, options = {}) => {
    const requestUrl = String(url);
    const method = options.method ? options.method.toUpperCase() : 'GET';

    if (requestUrl.endsWith('/auth/refresh')) {
      return success({
        accessToken: 'valid-whiteboard-token',
        user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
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
      return success({ members: initialMembers });
    }

    // Whiteboard retrieval
    if (
      (requestUrl.endsWith(`/workspaces/${workspace._id}/whiteboard`) ||
        requestUrl.endsWith(`/workspaces/${workspace._id}/whiteboards`)) &&
      method === 'GET'
    ) {
      return success({ whiteboard: currentBoard, whiteboards: [currentBoard] });
    }

    // Whiteboard state save
    if (
      requestUrl.includes(`/workspaces/${workspace._id}/whiteboards/${currentBoard._id}/state`) &&
      method === 'PUT'
    ) {
      const body = JSON.parse(options.body || '{}');
      currentBoard = {
        ...currentBoard,
        version: (currentBoard.version || 1) + 1,
        state: body.state || { elements: [] },
        updatedAt: new Date().toISOString(),
      };
      return success({ whiteboard: currentBoard });
    }

    // Whiteboard clear
    if (
      requestUrl.includes(`/workspaces/${workspace._id}/whiteboards/${currentBoard._id}/clear`) &&
      method === 'POST'
    ) {
      currentBoard = {
        ...currentBoard,
        version: (currentBoard.version || 1) + 1,
        state: { elements: [] },
        updatedAt: new Date().toISOString(),
      };
      return success({ whiteboard: currentBoard });
    }

    return failure(404, 'NOT_FOUND', 'Not found');
  });
}

function renderApp(initialPath = `/workspaces/${workspace._id}`) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Workspace Whiteboard Frontend Integration Flow', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setAccessToken('valid-whiteboard-token');
    setAuthCallbacks({ onUnauthenticated: vi.fn() });

    // Mock Canvas 2D context
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      strokeRect: vi.fn(),
      ellipse: vi.fn(),
      fillText: vi.fn(),
      fillRect: vi.fn(),
      arc: vi.fn(),
    }));

    // Mock ResizeObserver
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders Whiteboard tab and opens Whiteboard when clicking Whiteboard card on overview', async () => {
    installApi();
    const user = userEvent.setup();
    renderApp();

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();

    // Whiteboard card is present as an active entry point
    const whiteboardCard = screen.getByRole('button', { name: /open workspace whiteboard/i });
    expect(whiteboardCard).toBeInTheDocument();
    expect(
      screen.getByText('Collaborative drawing, diagrams, and visual brainstorming.'),
    ).toBeInTheDocument();

    // Click Whiteboard card
    await user.click(whiteboardCard);

    // Canvas container and toolbar are displayed
    await waitFor(() => {
      expect(screen.getByTestId('workspace-whiteboard')).toBeInTheDocument();
      expect(screen.getByTestId('whiteboard-canvas')).toBeInTheDocument();
      expect(screen.getByTestId('whiteboard-toolbar')).toBeInTheDocument();
      expect(screen.getByTestId('whiteboard-save-status')).toHaveTextContent(/saved/i);
    });
  });

  it('renders tool buttons, color swatches, and stroke width selectors', async () => {
    installApi();
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}/whiteboard`);

    expect(await screen.findByTestId('workspace-whiteboard')).toBeInTheDocument();

    // Tool buttons exist
    expect(screen.getByRole('button', { name: /pen tool/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /eraser tool/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /line tool/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /arrow tool/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /rectangle tool/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /circle tool/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /text tool/i })).toBeInTheDocument();

    // Select Rectangle tool
    const rectBtn = screen.getByRole('button', { name: /rectangle tool/i });
    await user.click(rectBtn);
    expect(rectBtn).toHaveClass('active');

    // Select a color swatch
    const blueSwatch = screen.getByRole('button', { name: /select blue color/i });
    await user.click(blueSwatch);
    expect(blueSwatch).toHaveClass('active');

    // Select a stroke width
    const thickBtn = screen.getByRole('button', { name: /thick stroke width/i });
    await user.click(thickBtn);
    expect(thickBtn).toHaveClass('active');
  });

  it('supports undo and redo actions', async () => {
    installApi();
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}/whiteboard`);

    expect(await screen.findByTestId('workspace-whiteboard')).toBeInTheDocument();

    const undoBtn = screen.getByTestId('whiteboard-undo-btn');
    const redoBtn = screen.getByTestId('whiteboard-redo-btn');

    // Initially undo and redo stacks are empty
    expect(undoBtn).toBeDisabled();
    expect(redoBtn).toBeDisabled();

    // Add text element via Text tool
    const textToolBtn = screen.getByRole('button', { name: /text tool/i });
    await user.click(textToolBtn);

    const canvas = screen.getByTestId('whiteboard-canvas');
    await user.pointer({ keys: '[MouseLeft]', target: canvas, coords: { clientX: 100, clientY: 100 } });

    const textInput = await screen.findByPlaceholderText(/type text and press enter/i);
    await user.type(textInput, 'System Diagram{enter}');

    // After adding element, Undo should be enabled
    await waitFor(() => {
      expect(undoBtn).toBeEnabled();
    });

    // Click Undo
    await user.click(undoBtn);

    // After Undo, Redo should be enabled
    await waitFor(() => {
      expect(redoBtn).toBeEnabled();
    });

    // Click Redo
    await user.click(redoBtn);

    await waitFor(() => {
      expect(undoBtn).toBeEnabled();
    });
  });

  it('allows clearing the board with confirmation modal', async () => {
    installApi();
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}/whiteboard`);

    expect(await screen.findByTestId('workspace-whiteboard')).toBeInTheDocument();

    const clearBtn = screen.getByTestId('whiteboard-clear-btn');
    await user.click(clearBtn);

    // Confirmation dialog is displayed
    const confirmModal = screen.getByTestId('whiteboard-clear-confirm');
    expect(confirmModal).toBeInTheDocument();
    expect(screen.getByText('Clear whiteboard?')).toBeInTheDocument();

    // Click cancel first
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(screen.queryByTestId('whiteboard-clear-confirm')).not.toBeInTheDocument();

    // Open confirm dialog again and confirm
    await user.click(clearBtn);
    const confirmBtn = screen.getByTestId('whiteboard-confirm-clear');
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('whiteboard-clear-confirm')).not.toBeInTheDocument();
      expect(screen.getByTestId('whiteboard-save-status')).toHaveTextContent(/saved/i);
    });
  });

  it('triggers manual save and displays saved confirmation', async () => {
    installApi();
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}/whiteboard`);

    expect(await screen.findByTestId('workspace-whiteboard')).toBeInTheDocument();

    const saveBtn = screen.getByTestId('whiteboard-save-btn');
    expect(saveBtn).toBeInTheDocument();

    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByTestId('whiteboard-save-status')).toHaveTextContent(/saved/i);
    });
  });

  it('displays error state when saving fails', async () => {
    installApi();
    // Force save failure
    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method ? options.method.toUpperCase() : 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-whiteboard-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/whiteboard`) && method === 'GET') {
        return success({ whiteboard: initialWhiteboard });
      }
      if (requestUrl.includes('/state') && method === 'PUT') {
        return failure(500, 'SERVER_ERROR', 'Database write failed');
      }
      return failure(404, 'NOT_FOUND', 'Not found');
    });

    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}/whiteboard`);

    expect(await screen.findByTestId('workspace-whiteboard')).toBeInTheDocument();

    const saveBtn = screen.getByTestId('whiteboard-save-btn');
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByTestId('whiteboard-save-status')).toHaveTextContent(/save failed/i);
      expect(screen.getByRole('alert')).toHaveTextContent(/database write failed/i);
    });
  });

  it('sidebar Whiteboard icon navigates to workspace whiteboard when in workspace', async () => {
    installApi();
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}`);

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();

    const sidebarWhiteboardLink = screen.getByRole('link', { name: 'Workspace Whiteboard' });
    expect(sidebarWhiteboardLink).toBeInTheDocument();

    await user.click(sidebarWhiteboardLink);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-whiteboard')).toBeInTheDocument();
    });
  });

  it('sidebar Whiteboard icon guides user to select workspace when on dashboard', async () => {
    installApi();
    const user = userEvent.setup();
    renderApp('/dashboard');

    expect(await screen.findByRole('heading', { name: /make space/i })).toBeInTheDocument();

    const sidebarWhiteboardLink = screen.getByRole('link', { name: 'Workspace Whiteboard' });
    await user.click(sidebarWhiteboardLink);

    // Navigates to /workspaces?select=whiteboard and displays guidance notice
    await waitFor(() => {
      expect(screen.getByText('Select a workspace to open its whiteboard.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Whiteboard Workspace' })).toBeInTheDocument();
    });

    const workspaceCard = screen.getByRole('heading', { name: 'Whiteboard Workspace' }).closest('a');
    await user.click(workspaceCard);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-whiteboard')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^whiteboard$/i })).toHaveClass('workspace-tab--active');
    });
  });
});

