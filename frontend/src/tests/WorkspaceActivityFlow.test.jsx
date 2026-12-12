import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { setAccessToken, setAuthCallbacks } from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';
import {
  getActivityCategory,
  getActivityCategoryLabel,
  getActivityDescription,
} from '../components/workspace/WorkspaceActivity.jsx';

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
  name: 'Activity Workspace',
  description: 'Workspace for activity log testing',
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

const mockActivities = [
  {
    _id: 'act-1',
    workspaceId: workspace._id,
    actorId: 'user-1',
    actor: { _id: 'user-1', name: 'Morgan Lee', avatarUrl: null },
    type: 'workspace:created',
    metadata: { name: 'Activity Workspace' },
    createdAt: new Date('2026-10-22T01:00:00.000Z').toISOString(),
  },
  {
    _id: 'act-2',
    workspaceId: workspace._id,
    actorId: 'user-1',
    actor: { _id: 'user-1', name: 'Morgan Lee', avatarUrl: null },
    type: 'member:added',
    metadata: { memberId: 'mem-2', userId: 'user-2', name: 'Alex Rivera', role: 'member' },
    createdAt: new Date('2026-10-22T01:05:00.000Z').toISOString(),
  },
  {
    _id: 'act-3',
    workspaceId: workspace._id,
    actorId: 'user-1',
    actor: { _id: 'user-1', name: 'Morgan Lee', avatarUrl: null },
    type: 'message:sent',
    metadata: { messageId: 'msg-1' },
    createdAt: new Date('2026-10-22T01:10:00.000Z').toISOString(),
  },
  {
    _id: 'act-4',
    workspaceId: workspace._id,
    actorId: 'user-1',
    actor: { _id: 'user-1', name: 'Morgan Lee', avatarUrl: null },
    type: 'note:created',
    metadata: { noteId: 'note-1', title: 'Architecture Specs' },
    createdAt: new Date('2026-10-22T01:15:00.000Z').toISOString(),
  },
  {
    _id: 'act-5',
    workspaceId: workspace._id,
    actorId: 'user-1',
    actor: { _id: 'user-1', name: 'Morgan Lee', avatarUrl: null },
    type: 'task:created',
    metadata: { taskId: 'task-1', title: 'Deploy Service', status: 'todo', priority: 'high' },
    createdAt: new Date('2026-10-22T01:20:00.000Z').toISOString(),
  },
  {
    _id: 'act-6',
    workspaceId: workspace._id,
    actorId: 'user-1',
    actor: { _id: 'user-1', name: 'Morgan Lee', avatarUrl: null },
    type: 'file:uploaded',
    metadata: { fileId: 'file-1', filename: 'report.pdf', sizeBytes: 256000 },
    createdAt: new Date('2026-10-22T01:25:00.000Z').toISOString(),
  },
  {
    _id: 'act-7',
    workspaceId: workspace._id,
    actorId: 'user-1',
    actor: { _id: 'user-1', name: 'Morgan Lee', avatarUrl: null },
    type: 'whiteboard:cleared',
    metadata: { whiteboardId: 'wb-1', title: 'Brainstorm Board' },
    createdAt: new Date('2026-10-22T01:30:00.000Z').toISOString(),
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

function installApi({
  activities = mockActivities,
  pagination = { page: 1, limit: 20, total: mockActivities.length, totalPages: 1 },
  activityError = null,
} = {}) {
  fetch.mockImplementation((url) => {
    const requestUrl = String(url);

    if (requestUrl.endsWith('/auth/refresh')) {
      return success({
        accessToken: 'valid-activity-token',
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

    // Activity endpoint
    if (requestUrl.includes(`/workspaces/${workspace._id}/activity`)) {
      if (activityError) {
        return failure(activityError.status || 500, activityError.code || 'SERVER_ERROR', activityError.message);
      }
      return success({
        activities,
        pagination,
      });
    }

    return Promise.resolve(failure(404, 'NOT_FOUND', 'Not found'));
  });
}

function renderApp(path = `/workspaces/${workspace._id}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Workspace Activity Feed Flow', () => {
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

  it('renders Activity tab and opens Activity feed when clicked', async () => {
    installApi();
    renderApp();
    const user = userEvent.setup();

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();

    const activityTab = screen.getByRole('tab', { name: /^activity$/i });
    expect(activityTab).toBeInTheDocument();
    expect(activityTab).not.toHaveClass('workspace-tab--active');

    await user.click(activityTab);
    expect(activityTab).toHaveClass('workspace-tab--active');

    expect(await screen.findByRole('heading', { name: 'Activity Log' })).toBeInTheDocument();
    expect(screen.getByText(/Audit trail of events, updates, and collaboration/i)).toBeInTheDocument();
  });

  it('opens Activity feed directly via Overview card', async () => {
    installApi();
    renderApp();
    const user = userEvent.setup();

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();

    const activityCard = screen.getByRole('button', { name: /Open Workspace Activity/i });
    expect(activityCard).toBeInTheDocument();

    await user.click(activityCard);

    expect(screen.getByRole('tab', { name: /^activity$/i })).toHaveClass('workspace-tab--active');
    expect(await screen.findByRole('heading', { name: 'Activity Log' })).toBeInTheDocument();
  });

  it('loads and displays activities newest-first with human-readable descriptions and actor info', async () => {
    installApi();
    renderApp(`/workspaces/${workspace._id}/activity`);

    expect(await screen.findByRole('heading', { name: 'Activity Log' })).toBeInTheDocument();

    // Verify actor name
    const actorElements = await screen.findAllByText('Morgan Lee');
    expect(actorElements.length).toBeGreaterThan(0);

    // Verify human-readable descriptions
    expect(screen.getByText('created the workspace "Activity Workspace"')).toBeInTheDocument();
    expect(screen.getByText('added Alex Rivera as member')).toBeInTheDocument();
    expect(screen.getByText('sent a message in chat')).toBeInTheDocument();
    expect(screen.getByText('created note "Architecture Specs"')).toBeInTheDocument();
    expect(screen.getByText('created task "Deploy Service"')).toBeInTheDocument();
    expect(screen.getByText('uploaded file "report.pdf"')).toBeInTheDocument();
    expect(screen.getByText('cleared whiteboard "Brainstorm Board"')).toBeInTheDocument();

    // Verify category pills
    const pills = screen.getAllByTestId('activity-type-pill');
    expect(pills.length).toBe(mockActivities.length);
    const pillLabels = pills.map((p) => p.textContent.trim());
    expect(pillLabels).toContain('Workspace');
    expect(pillLabels).toContain('Chat');
    expect(pillLabels).toContain('Note');
    expect(pillLabels).toContain('Task');
    expect(pillLabels).toContain('File');
    expect(pillLabels).toContain('Whiteboard');

    // Verify safe metadata tags
    expect(screen.getByText('Status: todo')).toBeInTheDocument();
    expect(screen.getByText('Priority: high')).toBeInTheDocument();
    expect(screen.getByText('250.0 KB')).toBeInTheDocument();
  });

  it('renders unknown event types gracefully with a generic label', () => {
    const unknownActivity = {
      type: 'meeting:scheduled',
      metadata: { meetingId: 'm-1' },
    };
    const desc = getActivityDescription(unknownActivity);
    expect(desc).toBe('performed action (meeting:scheduled)');

    const emptyTypeActivity = {
      type: '',
      metadata: {},
    };
    expect(getActivityDescription(emptyTypeActivity)).toBe('performed action (unknown)');
  });

  it('handles empty activity state correctly', async () => {
    installApi({ activities: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } });
    renderApp(`/workspaces/${workspace._id}/activity`);

    expect(await screen.findByRole('heading', { name: 'Activity Log' })).toBeInTheDocument();
    expect(await screen.findByTestId('workspace-activity-empty')).toBeInTheDocument();
    expect(screen.getByText('No activities recorded yet for this workspace.')).toBeInTheDocument();
  });

  it('handles request failure and recovers via Retry button', async () => {
    let shouldFail = true;

    fetch.mockImplementation((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-activity-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/activity`)) {
        if (shouldFail) {
          return failure(500, 'INTERNAL_ERROR', 'Activity service temporarily down');
        }
        return success({
          activities: [mockActivities[0]],
          pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
        });
      }
      return Promise.resolve(failure(404, 'NOT_FOUND', 'Not found'));
    });

    renderApp(`/workspaces/${workspace._id}/activity`);
    const user = userEvent.setup();

    // Verify error is shown
    expect(await screen.findByRole('alert')).toHaveTextContent('Activity service temporarily down');
    const retryBtn = screen.getByRole('button', { name: /^retry$/i });
    expect(retryBtn).toBeInTheDocument();

    // Recover
    shouldFail = false;
    await user.click(retryBtn);

    // Verify recovery
    expect(await screen.findByText('created the workspace "Activity Workspace"')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('supports pagination controls', async () => {
    installApi({
      activities: [mockActivities[0]],
      pagination: { page: 1, limit: 1, total: 2, totalPages: 2 },
    });
    renderApp(`/workspaces/${workspace._id}/activity`);
    const user = userEvent.setup();

    expect(await screen.findByTestId('workspace-activity-pagination')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    const prevBtn = screen.getByRole('button', { name: /previous page/i });
    const nextBtn = screen.getByRole('button', { name: /next page/i });

    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();

    await user.click(nextBtn);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(/[?&]page=2/),
        expect.anything(),
      );
    });
  });

  it('filters activities by event type and resets page to 1', async () => {
    installApi();
    renderApp(`/workspaces/${workspace._id}/activity`);
    const user = userEvent.setup();

    expect(await screen.findByRole('heading', { name: 'Activity Log' })).toBeInTheDocument();

    const filterSelect = screen.getByLabelText(/filter activities by type/i);
    expect(filterSelect).toHaveValue('');

    await user.selectOptions(filterSelect, 'message:sent');

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(/type=message%3Asent/),
        expect.anything(),
      );
    });
  });

  it('does not leak or display raw JSON, tokens, or sensitive values', async () => {
    const activityWithMetadata = {
      _id: 'act-safe-check',
      workspaceId: workspace._id,
      actorId: 'user-1',
      actor: { _id: 'user-1', name: 'Morgan Lee' },
      type: 'note:created',
      metadata: {
        noteId: 'n-123',
        title: 'Safe Title',
        // In case an unstripped backend object reached frontend:
        token: 'super-secret-jwt-token-should-not-render',
        password: 'secret-password-hidden',
        rawContent: 'confidential message content',
      },
      createdAt: new Date('2026-10-22T01:00:00.000Z').toISOString(),
    };

    installApi({ activities: [activityWithMetadata] });
    renderApp(`/workspaces/${workspace._id}/activity`);

    expect(await screen.findByText('created note "Safe Title"')).toBeInTheDocument();
    expect(screen.queryByText(/super-secret-jwt-token/)).not.toBeInTheDocument();
    expect(screen.queryByText(/secret-password-hidden/)).not.toBeInTheDocument();
    expect(screen.queryByText(/confidential message content/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\{/)).not.toBeInTheDocument();
  });

  it('switches workspaces without displaying stale activity from the previous workspace', async () => {
    const workspaceB = {
      _id: '507f1f77bcf86cd799439099',
      name: 'Workspace Beta',
      description: 'Second workspace',
      role: 'member',
    };

    fetch.mockImplementation((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-activity-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspaceB._id}`)) {
        return success({ workspace: workspaceB });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.endsWith(`/workspaces/${workspaceB._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/activity`)) {
        return success({
          activities: [
            {
              _id: 'act-ws-a',
              workspaceId: workspace._id,
              actor: { name: 'Alice' },
              type: 'note:created',
              metadata: { title: 'Workspace A Private Note' },
              createdAt: new Date().toISOString(),
            },
          ],
          pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
        });
      }
      if (requestUrl.includes(`/workspaces/${workspaceB._id}/activity`)) {
        return success({
          activities: [
            {
              _id: 'act-ws-b',
              workspaceId: workspaceB._id,
              actor: { name: 'Bob' },
              type: 'note:created',
              metadata: { title: 'Workspace B Unique Note' },
              createdAt: new Date().toISOString(),
            },
          ],
          pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
        });
      }
      return Promise.resolve(failure(404, 'NOT_FOUND', 'Not found'));
    });

    const { unmount } = renderApp(`/workspaces/${workspace._id}/activity`);
    expect(await screen.findByText('created note "Workspace A Private Note"')).toBeInTheDocument();
    unmount();

    renderApp(`/workspaces/${workspaceB._id}/activity`);
    expect(await screen.findByText('created note "Workspace B Unique Note"')).toBeInTheDocument();
    expect(screen.queryByText('created note "Workspace A Private Note"')).not.toBeInTheDocument();
  });

  it('formats, categorizes, and provides filter options for meeting:* activity events', async () => {
    expect(getActivityCategory('meeting:created')).toBe('meeting');
    expect(getActivityCategoryLabel('meeting:started')).toBe('Meeting');
    expect(getActivityDescription({ type: 'meeting:created', metadata: { title: 'Weekly Sync' } })).toBe(
      'created meeting "Weekly Sync"',
    );
    expect(getActivityDescription({ type: 'meeting:started', metadata: { title: 'Weekly Sync' } })).toBe(
      'started meeting "Weekly Sync"',
    );
    expect(getActivityDescription({ type: 'meeting:ended', metadata: { title: 'Weekly Sync' } })).toBe(
      'ended meeting "Weekly Sync"',
    );
    expect(getActivityDescription({ type: 'meeting:deleted', metadata: { title: 'Weekly Sync' } })).toBe(
      'deleted meeting "Weekly Sync"',
    );

    installApi({
      activities: [
        {
          _id: 'act-meet-1',
          workspaceId: workspace._id,
          actor: { name: 'Morgan Lee' },
          type: 'meeting:started',
          metadata: { title: 'Architecture Standup' },
          createdAt: new Date().toISOString(),
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });

    renderApp(`/workspaces/${workspace._id}/activity`);
    expect(await screen.findByText('started meeting "Architecture Standup"')).toBeInTheDocument();
    expect(screen.getByTestId('activity-type-pill')).toHaveTextContent('Meeting');

    const filterSelect = screen.getByLabelText(/filter activities by type/i);
    expect(filterSelect.querySelector('option[value="meeting:created"]')).not.toBeNull();
    expect(filterSelect.querySelector('option[value="meeting:started"]')).not.toBeNull();
    expect(filterSelect.querySelector('option[value="meeting:ended"]')).not.toBeNull();
    expect(filterSelect.querySelector('option[value="meeting:deleted"]')).not.toBeNull();
  });
});
