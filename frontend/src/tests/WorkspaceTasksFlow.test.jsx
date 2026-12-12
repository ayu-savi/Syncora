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
  name: 'Tasks Workspace',
  description: 'Team tasks workspace',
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
  {
    _id: 'member-2',
    workspaceId: workspace._id,
    userId: 'user-2',
    role: 'member',
    user: { _id: 'user-2', name: 'Alex Rivera', email: 'alex@example.com' },
  },
];

const initialTasks = [
  {
    _id: 'task-1',
    workspaceId: workspace._id,
    title: 'Implement Task API',
    description: 'Build backend routes and services for tasks.',
    status: 'todo',
    priority: 'high',
    assigneeId: {
      _id: 'user-2',
      name: 'Alex Rivera',
      email: 'alex@example.com',
    },
    dueDate: '2026-10-25T00:00:00.000Z',
    createdBy: {
      _id: 'user-1',
      name: 'Morgan Lee',
      email: 'morgan@example.com',
    },
    updatedBy: {
      _id: 'user-1',
      name: 'Morgan Lee',
      email: 'morgan@example.com',
    },
    createdAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
    updatedAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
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

function installApi(tasks = initialTasks) {
  let currentTasks = [...tasks];

  fetch.mockImplementation((url, options = {}) => {
    const requestUrl = String(url);
    const method = options.method ? options.method.toUpperCase() : 'GET';

    if (requestUrl.endsWith('/auth/refresh')) {
      return success({
        accessToken: 'valid-tasks-token',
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

    // Task listing
    if (requestUrl.includes(`/workspaces/${workspace._id}/tasks`) && method === 'GET' && !requestUrl.match(/\/tasks\/[^?]+/)) {
      return success({ tasks: currentTasks });
    }

    // Task creation
    if (requestUrl.endsWith(`/workspaces/${workspace._id}/tasks`) && method === 'POST') {
      const payload = JSON.parse(options.body);
      const assigneeUser = initialMembers.find((m) => m.userId === payload.assigneeId || m.user?._id === payload.assigneeId)?.user || null;
      const newTask = {
        _id: `task-${Date.now()}`,
        workspaceId: workspace._id,
        title: payload.title,
        description: payload.description || '',
        status: payload.status || 'todo',
        priority: payload.priority || 'medium',
        assigneeId: assigneeUser,
        dueDate: payload.dueDate || null,
        createdBy: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        updatedBy: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      currentTasks = [newTask, ...currentTasks];
      return success({ task: newTask }, 201);
    }

    // Single Task GET
    const taskMatch = requestUrl.match(/\/tasks\/([a-zA-Z\d-]+)$/);
    if (taskMatch && method === 'GET') {
      const found = currentTasks.find((t) => t._id === taskMatch[1]);
      if (!found) return failure(404, 'NOT_FOUND', 'Task was not found');
      return success({ task: found });
    }

    // Task update PATCH
    if (taskMatch && method === 'PATCH') {
      const payload = JSON.parse(options.body);
      const foundIndex = currentTasks.findIndex((t) => t._id === taskMatch[1]);
      if (foundIndex === -1) return failure(404, 'NOT_FOUND', 'Task was not found');
      let updatedAssignee = currentTasks[foundIndex].assigneeId;
      if (payload.assigneeId !== undefined) {
        if (!payload.assigneeId) {
          updatedAssignee = null;
        } else {
          updatedAssignee = initialMembers.find((m) => m.userId === payload.assigneeId || m.user?._id === payload.assigneeId)?.user || null;
        }
      }
      const updated = {
        ...currentTasks[foundIndex],
        ...payload,
        assigneeId: updatedAssignee,
        updatedAt: new Date().toISOString(),
      };
      currentTasks[foundIndex] = updated;
      return success({ task: updated });
    }

    // Task delete DELETE
    if (taskMatch && method === 'DELETE') {
      currentTasks = currentTasks.filter((t) => t._id !== taskMatch[1]);
      return success({ message: 'Task deleted successfully' });
    }

    // Notes and Messages fallback
    if (requestUrl.includes(`/workspaces/${workspace._id}/notes`)) {
      return success({ notes: [] });
    }
    if (requestUrl.includes(`/workspaces/${workspace._id}/messages`)) {
      return success({ messages: [] });
    }

    return failure(404, 'NOT_FOUND', `Unhandled test URL: ${requestUrl}`);
  });
}

describe('Workspace Tasks flow', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setAccessToken(null);
    setAuthCallbacks({});
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders Tasks tab and opens Tasks when clicking Tasks card on overview', async () => {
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
      expect(screen.getByText('Tasks Workspace')).toBeInTheDocument();
    });

    const tasksTab = screen.getByRole('tab', { name: /^tasks$/i });
    expect(tasksTab).toBeInTheDocument();

    const tasksCard = screen.getByRole('button', { name: /open workspace tasks/i });
    expect(tasksCard).toBeInTheDocument();
    await user.click(tasksCard);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-tasks')).toBeInTheDocument();
      expect(tasksTab).toHaveClass('workspace-tab--active');
      expect(screen.getByRole('heading', { level: 3, name: 'Implement Task API' })).toBeInTheDocument();
      expect(screen.getByText('Build backend routes and services for tasks.')).toBeInTheDocument();
    });
  });

  it('displays empty state when workspace has no tasks, and allows creating a first task', async () => {
    installApi([]);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('workspace-tasks-empty')).toBeInTheDocument();
      expect(screen.getByText('No tasks yet')).toBeInTheDocument();
    });

    const createBtn = screen.getByRole('button', { name: /create your first task/i });
    await user.click(createBtn);

    expect(screen.getByRole('heading', { name: /create a new task/i })).toBeInTheDocument();
    const titleInput = screen.getByLabelText(/title/i);
    const descInput = screen.getByLabelText(/description/i);
    const prioritySelect = screen.getByLabelText(/priority/i);
    const assigneeSelect = screen.getByLabelText(/assignee/i);

    await user.type(titleInput, 'Design Database Schema');
    await user.type(descInput, 'Define collections and validation schemas.');
    await user.selectOptions(prioritySelect, 'high');
    await user.selectOptions(assigneeSelect, 'user-2');

    const submitBtn = screen.getByRole('button', { name: /create task/i });
    await user.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Design Database Schema' })).toBeInTheDocument();
      expect(screen.getByText('Define collections and validation schemas.')).toBeInTheDocument();
      expect(screen.getByText(/task created successfully/i)).toBeInTheDocument();
      expect(screen.getAllByText('Alex Rivera').length).toBeGreaterThan(0);
    });
  });

  it('allows editing an existing task', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Implement Task API' })).toBeInTheDocument();
    });

    const editBtn = screen.getByRole('button', { name: /^edit$/i });
    await user.click(editBtn);

    expect(screen.getByRole('heading', { name: /edit task/i })).toBeInTheDocument();
    const titleInput = screen.getByLabelText(/title/i);
    expect(titleInput).toHaveValue('Implement Task API');

    await user.clear(titleInput);
    await user.type(titleInput, 'Implement Task API & Tests');

    const saveBtn = screen.getByRole('button', { name: /save changes/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Implement Task API & Tests' })).toBeInTheDocument();
      expect(screen.getByText(/task updated successfully/i)).toBeInTheDocument();
    });
  });

  it('allows quick status change from the card select dropdown', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Implement Task API' })).toBeInTheDocument();
    });

    const quickSelect = screen.getByLabelText(/update status for implement task api/i);
    expect(quickSelect).toHaveValue('todo');

    await user.selectOptions(quickSelect, 'in_progress');

    await waitFor(() => {
      expect(screen.getByText(/task status updated/i)).toBeInTheDocument();
      expect(quickSelect).toHaveValue('in_progress');
    });
  });

  it('allows deleting a task with confirmation', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Implement Task API' })).toBeInTheDocument();
    });

    const deleteBtn = screen.getByRole('button', { name: /^delete$/i });
    await user.click(deleteBtn);

    expect(screen.getByText('Delete this task?')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: /confirm/i });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-tasks-empty')).toBeInTheDocument();
      expect(screen.getByText(/task deleted/i)).toBeInTheDocument();
    });
  });

  it('validates required title and blocks saving empty title', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Implement Task API' })).toBeInTheDocument();
    });

    const newBtn = screen.getByRole('button', { name: /\+ new task/i });
    await user.click(newBtn);

    const submitBtn = screen.getByRole('button', { name: /create task/i });
    await user.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/task title is required/i);
    });
  });

  it('filters tasks by status and search query', async () => {
    const tasks = [
      {
        _id: 'task-1',
        workspaceId: workspace._id,
        title: 'Alpha Feature',
        description: 'First feature',
        status: 'todo',
        priority: 'low',
        assigneeId: null,
        createdBy: { _id: 'user-1', name: 'Morgan Lee' },
      },
      {
        _id: 'task-2',
        workspaceId: workspace._id,
        title: 'Beta Testing',
        description: 'Second feature',
        status: 'done',
        priority: 'high',
        assigneeId: { _id: 'user-2', name: 'Alex Rivera' },
        createdBy: { _id: 'user-1', name: 'Morgan Lee' },
      },
    ];

    installApi(tasks);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Alpha Feature' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 3, name: 'Beta Testing' })).toBeInTheDocument();
    });

    // Filter by status 'done'
    const statusFilter = screen.getByLabelText(/filter by status/i);
    await user.selectOptions(statusFilter, 'done');

    expect(screen.queryByRole('heading', { level: 3, name: 'Alpha Feature' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Beta Testing' })).toBeInTheDocument();

    // Reset status filter
    await user.selectOptions(statusFilter, 'all');
    expect(screen.getByRole('heading', { level: 3, name: 'Alpha Feature' })).toBeInTheDocument();

    // Search query
    const searchInput = screen.getByLabelText(/search tasks/i);
    await user.type(searchInput, 'Alpha');
    expect(screen.getByRole('heading', { level: 3, name: 'Alpha Feature' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'Beta Testing' })).not.toBeInTheDocument();
  });

  it('sidebar Tasks icon navigates to workspace tasks when inside a workspace', async () => {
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
      expect(screen.getByText('Tasks Workspace')).toBeInTheDocument();
    });

    expect(screen.getByRole('tab', { name: /^overview$/i })).toHaveClass('workspace-tab--active');

    const sidebarTasksLink = screen.getByRole('link', { name: /workspace tasks/i });
    expect(sidebarTasksLink).toBeInTheDocument();
    await user.click(sidebarTasksLink);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-tasks')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^tasks$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('sidebar Tasks icon guides user to select workspace when none is active', async () => {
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

    const sidebarTasksLink = screen.getByRole('link', { name: /workspace tasks/i });
    await user.click(sidebarTasksLink);

    await waitFor(() => {
      expect(screen.getByText('Select a workspace to open its tasks.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Tasks Workspace' })).toBeInTheDocument();
    });

    const workspaceCard = screen.getByRole('heading', { name: 'Tasks Workspace' }).closest('a');
    await user.click(workspaceCard);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-tasks')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^tasks$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('displays API error message when tasks endpoint fails', async () => {
    fetch.mockImplementation((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-tasks-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/tasks`)) {
        return failure(500, 'SERVER_ERROR', 'Failed to load tasks');
      }
      return failure(404, 'NOT_FOUND', 'Not found');
    });

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to load tasks');
    });
  });
});
