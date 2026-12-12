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

const mockWorkspace = {
  _id: '507f1f77bcf86cd799439011',
  name: 'Platform Engineering',
  description: 'Core infrastructure',
  role: 'owner',
};

const mockMembers = [
  {
    _id: 'member-1',
    workspaceId: mockWorkspace._id,
    userId: 'user-1',
    user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
    role: 'owner',
    status: 'active',
    joinedAt: '2026-10-01T10:00:00.000Z',
  },
  {
    _id: 'member-2',
    workspaceId: mockWorkspace._id,
    userId: 'user-2',
    user: { _id: 'user-2', name: 'Alex Taylor', email: 'alex@example.com' },
    role: 'member',
    status: 'active',
    joinedAt: '2026-10-02T10:00:00.000Z',
  },
];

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

function installApi(members = mockMembers, workspace = mockWorkspace) {
  fetch.mockImplementation((url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.endsWith('/auth/refresh')) {
      return Promise.resolve(success({
        accessToken: 'memory-access-token',
        user: { id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
      }));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`) && options.method === 'POST') {
      const body = JSON.parse(options.body);
      return Promise.resolve(success({
        member: {
          _id: 'member-new',
          workspaceId: workspace._id,
          userId: 'user-3',
          user: { _id: 'user-3', name: 'New Colleague', email: body.email },
          role: body.role || 'member',
          status: 'active',
          joinedAt: new Date().toISOString(),
        },
      }, 201));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}/members/member-2`) && options.method === 'PATCH') {
      const body = JSON.parse(options.body);
      return Promise.resolve(success({
        member: {
          ...members[1],
          role: body.role,
        },
      }));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}/members/member-2`) && options.method === 'DELETE') {
      return Promise.resolve(success({ message: 'Member removed successfully' }));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
      return Promise.resolve(success({ members }));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}`) && options.method === 'PATCH') {
      const body = JSON.parse(options.body);
      return Promise.resolve(success({
        workspace: { ...workspace, ...body },
      }));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}`) && options.method === 'DELETE') {
      return Promise.resolve(success({ message: 'Workspace deleted' }));
    }
    if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
      return Promise.resolve(success({ workspace }));
    }
    if (requestUrl.endsWith('/workspaces')) {
      return Promise.resolve(success({ workspaces: [workspace] }));
    }
    return Promise.resolve(failure(404, 'NOT_FOUND', 'Not found'));
  });
}

function renderApp(path = `/workspaces/${mockWorkspace._id}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Workspace management & member UI flow', () => {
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

  it('renders workspace detail with tabs and members count', async () => {
    installApi();
    renderApp();

    expect(await screen.findByRole('heading', { name: 'Platform Engineering' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Members/ })).toHaveTextContent('Members (2)');
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeInTheDocument();

    // Default tab is Overview with feature placeholders
    for (const section of ['Chat', 'Notes', 'Tasks', 'Files', 'Whiteboard']) {
      expect(screen.getByRole('heading', { name: section })).toBeInTheDocument();
    }
  });

  it('navigates to members tab and displays member cards with role badges', async () => {
    installApi();
    renderApp();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Platform Engineering' });
    await user.click(screen.getByRole('tab', { name: /Members/ }));

    expect(await screen.findByRole('heading', { name: 'Team members' })).toBeInTheDocument();
    expect(screen.getByText('Alex Taylor')).toBeInTheDocument();
    expect(screen.getByText('alex@example.com')).toBeInTheDocument();
    expect(screen.getByText('owner')).toBeInTheDocument();
    expect(screen.getByText('member')).toBeInTheDocument();
  });

  it('owner can add a new member by email', async () => {
    installApi();
    renderApp();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Platform Engineering' });
    await user.click(screen.getByRole('tab', { name: /Members/ }));

    const addBtn = await screen.findByRole('button', { name: 'Add member' });
    await user.click(addBtn);

    expect(screen.getByRole('heading', { name: 'Add a team member' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Email address'), 'colleague@syncora.test');
    await user.selectOptions(screen.getByLabelText('Role'), 'admin');
    await user.click(screen.getByRole('button', { name: 'Add member' }));

    await waitFor(() => {
      expect(screen.getByText('New Colleague')).toBeInTheDocument();
    });
  });

  it('owner can update a member role and remove a member with confirmation', async () => {
    installApi();
    renderApp();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Platform Engineering' });
    await user.click(screen.getByRole('tab', { name: /Members/ }));

    // Change role selector
    const roleSelect = await screen.findByLabelText('Change role for Alex Taylor');
    await user.selectOptions(roleSelect, 'admin');

    await waitFor(() => {
      const patchCall = fetch.mock.calls.find(([url, opt]) => (
        String(url).includes('/members/member-2') && opt?.method === 'PATCH'
      ));
      expect(patchCall).toBeDefined();
    });

    // Remove member
    const removeBtn = screen.getByRole('button', { name: 'Remove' });
    await user.click(removeBtn);

    expect(screen.getByText('Remove this member?')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: 'Confirm' });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.queryByText('Alex Taylor')).not.toBeInTheDocument();
    });
  });

  it('owner can update workspace settings', async () => {
    installApi();
    renderApp();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Platform Engineering' });
    await user.click(screen.getByRole('tab', { name: 'Settings' }));

    expect(await screen.findByRole('heading', { name: 'Workspace settings' })).toBeInTheDocument();
    const nameInput = screen.getByLabelText('Name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Platform Engineering Pro');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Workspace settings updated successfully.')).toBeInTheDocument();
  });

  it('owner can delete workspace with confirmation dialog', async () => {
    installApi();
    renderApp();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Platform Engineering' });
    await user.click(screen.getByRole('tab', { name: 'Settings' }));

    const deleteBtn = await screen.findByRole('button', { name: 'Delete this workspace' });
    await user.click(deleteBtn);

    expect(screen.getByText('Are you sure you want to delete this workspace?')).toBeInTheDocument();
    const confirmDeleteBtn = screen.getByRole('button', { name: 'Yes, delete workspace' });
    await user.click(confirmDeleteBtn);

    await waitFor(() => {
      const deleteCall = fetch.mock.calls.find(([url, opt]) => (
        String(url).endsWith(`/workspaces/${mockWorkspace._id}`) && opt?.method === 'DELETE'
      ));
      expect(deleteCall).toBeDefined();
    });
  });
});
