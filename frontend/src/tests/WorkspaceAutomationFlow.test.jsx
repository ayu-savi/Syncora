import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { setAccessToken, setAuthCallbacks } from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';

let socketHandlers = {};
const mockSocket = {
  connected: true,
  on: vi.fn((event, handler) => {
    socketHandlers[event] = handler;
  }),
  off: vi.fn((event) => {
    delete socketHandlers[event];
  }),
  emit: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('../api/socket.js', () => ({
  createAuthenticatedSocket: () => mockSocket,
}));

const workspace = {
  _id: '507f1f77bcf86cd799439031',
  name: 'Automation Workspace',
  description: 'Workspace for insights, search, notifications, and AI tasks',
  role: 'owner',
};

const meeting = {
  _id: '507f1f77bcf86cd799439077',
  workspaceId: workspace._id,
  title: 'Sprint Review',
  description: 'Review sprint action items',
  status: 'ended',
  transcriptEnabled: true,
  summaryStatus: 'completed',
  createdBy: 'user-1',
  createdAt: '2026-10-21T10:00:00.000Z',
  endedAt: '2026-10-21T10:45:00.000Z',
};

const initialMembers = [
  {
    _id: 'member-1',
    workspaceId: workspace._id,
    userId: 'user-1',
    role: 'owner',
    status: 'active',
    user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
  },
  {
    _id: 'member-2',
    workspaceId: workspace._id,
    userId: 'user-2',
    role: 'member',
    status: 'active',
    user: { _id: 'user-2', name: 'Alex Rivera', email: 'alex@example.com' },
  },
];

function createResponse(ok, status, payload) {
  return Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(payload),
  });
}

function success(data, status = 200) {
  return createResponse(true, status, { success: true, data });
}

function failure(status, code, message) {
  return createResponse(false, status, { success: false, error: { code, message } });
}

describe('AI Action-Item Review, Project Insights, Search, Profile, Invitations & Notifications', () => {
  beforeEach(() => {
    setAccessToken(null);
    setAuthCallbacks({});
    socketHandlers = {};
    vi.stubGlobal('fetch', vi.fn());
    mockSocket.on.mockClear();
    mockSocket.off.mockClear();
    mockSocket.emit.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('supports reviewing, editing, approving, and dismissing AI action items inside MeetingIntelligencePanel', async () => {
    let currentIntel = {
      meetingId: meeting._id,
      workspaceId: workspace._id,
      status: 'ready',
      summary: 'Sprint Review finalized release checklist.',
      keyPoints: ['Reviewed release blockers.'],
      decisions: ['Approved staged rollout.'],
      actionItems: [
        {
          itemId: 'item-1',
          title: 'Finalize metrics alert',
          description: 'Set latency thresholds',
          suggestedAssigneeName: 'Alex Rivera',
          suggestedAssigneeId: 'user-2',
          suggestedDueDate: '2026-12-25',
          priority: 'medium',
          status: 'pending',
          linkedTaskId: null,
        },
        {
          itemId: 'item-2',
          title: 'Optional cleanup task',
          description: 'Remove unused flag',
          suggestedAssigneeName: null,
          suggestedAssigneeId: null,
          suggestedDueDate: null,
          priority: 'low',
          status: 'pending',
          linkedTaskId: null,
        },
      ],
      provider: 'mock',
      model: 'mock-meeting-analyzer-v1',
    };

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'phase4-token-1',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith('/notifications')) {
        return success({ notifications: [], unreadCount: 0 });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/meetings`)) {
        return success({
          meetings: [meeting],
          pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
        });
      }
      if (requestUrl.includes(`/meetings/${meeting._id}/transcript/segments`)) {
        return success({
          transcriptEnabled: true,
          segments: [
            { _id: 'seg-1', speakerName: 'Morgan Lee', text: 'Action item line.', timestampMs: 0, sequence: 1, source: 'manual' },
          ],
          pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/intelligence`)) {
        return success({
          transcriptEnabled: true,
          summaryStatus: 'completed',
          intelligence: currentIntel,
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/action-items/item-2/dismiss`) && method === 'POST') {
        currentIntel = {
          ...currentIntel,
          actionItems: currentIntel.actionItems.map((it) =>
            it.itemId === 'item-2' ? { ...it, status: 'dismissed' } : it,
          ),
        };
        return success({ intelligence: currentIntel });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/action-items/approve`) && method === 'POST') {
        const body = JSON.parse(options.body);
        expect(body.items).toHaveLength(1);
        expect(body.items[0].itemId).toBe('item-1');
        expect(body.items[0].title).toBe('Finalize metrics alert (Urgent)');
        expect(body.items[0].priority).toBe('urgent');
        expect(body.items[0].assigneeId).toBe('user-2');

        currentIntel = {
          ...currentIntel,
          actionItems: currentIntel.actionItems.map((it) =>
            it.itemId === 'item-1'
              ? { ...it, title: body.items[0].title, priority: 'urgent', status: 'approved', linkedTaskId: 'task-ai-1' }
              : it,
          ),
        };
        return success({
          tasks: [{ _id: 'task-ai-1', title: body.items[0].title, source: 'ai-generated' }],
          intelligence: currentIntel,
        }, 201);
      }
      return failure(404, 'NOT_FOUND', `Unhandled: ${requestUrl}`);
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/meetings`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await user.click(await screen.findByTestId('filter-past'));
    await user.click(await screen.findByTestId(`intelligence-meeting-btn-${meeting._id}`));

    const modal = await screen.findByTestId('intelligence-modal');
    await user.click(within(modal).getByTestId('intelligence-tab-insights'));

    // Wait for member dropdown options to load
    await waitFor(() => {
      expect(within(modal).getByTestId('action-item-assignee-item-1')).toHaveValue('user-2');
    });

    // Dismiss item-2 first
    await user.click(within(modal).getByTestId('dismiss-action-item-item-2'));
    expect(await within(modal).findByTestId('dismissed-badge-item-2')).toHaveTextContent('Dismissed');

    // Edit item-1 title and priority, then approve
    const titleInput = within(modal).getByTestId('action-item-title-item-1');
    await user.clear(titleInput);
    await user.type(titleInput, 'Finalize metrics alert (Urgent)');
    await user.selectOptions(within(modal).getByTestId('action-item-priority-item-1'), 'urgent');

    await user.click(within(modal).getByTestId('approve-action-items-btn'));

    expect(await within(modal).findByTestId('linked-task-badge-item-1')).toHaveTextContent('Linked to Task');
    expect(within(modal).getByTestId('approve-success-banner')).toHaveTextContent('Created 1 workspace task');
  });

  it('displays Project Insights on workspace overview and supports global workspace search & member invitations', async () => {
    let insightsFetchCount = 0;

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'phase4-token-2',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.includes('/notifications')) {
        return success({ notifications: [], unreadCount: 0 });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/insights`)) {
        insightsFetchCount += 1;
        return success({
          workspaceId: workspace._id,
          metrics: {
            taskStats: { total: 5, todo: 2, inProgress: 1, done: 1, blocked: 1, overdue: 1 },
            meetingCount: 2,
            decisionCount: 3,
          },
          insights: {
            overview: `Snapshot #${insightsFetchCount}: tracking 5 workspace tasks across 2 meetings.`,
            highlights: ['3 recent architectural decisions documented.'],
            risks: ['1 blocked task needs attention.'],
            recommendedNextSteps: [
              { title: 'Unblock payment webhook', rationale: 'Blocked for 2 days', priority: 'high' },
            ],
          },
        });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/search?q=Webhook`)) {
        return success({
          query: 'Webhook',
          totalCount: 2,
          results: {
            tasks: [{ _id: 't-search-1', title: 'Fix Webhook Retries', status: 'blocked' }],
            notes: [{ _id: 'n-search-1', title: 'Webhook Security Notes' }],
            files: [],
            messages: [],
            meetings: [],
          },
        });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/tasks`)) {
        return success({ tasks: [] });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/invitations`) && method === 'POST') {
        const body = JSON.parse(options.body);
        return success({
          invitation: {
            _id: 'inv-1',
            workspaceId: workspace._id,
            role: body.role,
            status: 'invited',
          },
        }, 201);
      }
      return failure(404, 'NOT_FOUND', `Unhandled: ${requestUrl}`);
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    const insightsCard = await screen.findByTestId('workspace-project-insights');
    expect(await within(insightsCard).findByTestId('insights-overview-text')).toHaveTextContent('Snapshot #1');
    expect(within(insightsCard).getByText('Unblock payment webhook')).toBeInTheDocument();

    await user.click(within(insightsCard).getByTestId('refresh-insights-btn'));
    expect(await within(insightsCard).findByTestId('insights-overview-text')).toHaveTextContent('Snapshot #2');

    // Run global search
    await user.type(screen.getByTestId('workspace-global-search-input'), 'Webhook');
    await user.click(screen.getByTestId('workspace-global-search-btn'));

    const searchResults = await screen.findByTestId('workspace-search-results');
    expect(within(searchResults).getByText(/Fix Webhook Retries/i)).toBeInTheDocument();
    expect(within(searchResults).getByText(/Webhook Security Notes/i)).toBeInTheDocument();

    // Clicking result opens Tasks tab
    await user.click(within(searchResults).getByText(/Fix Webhook Retries/i));
    expect(await screen.findByTestId('workspace-tasks')).toBeInTheDocument();

    // Members tab -> Invite by email
    await user.click(screen.getByRole('tab', { name: /members/i }));
    await user.click(screen.getByTestId('open-invite-member-btn'));
    await user.type(screen.getByTestId('invite-member-email-input'), 'priya@example.com');
    await user.click(screen.getByTestId('submit-invite-member-btn'));
    expect(await screen.findByTestId('invite-member-success')).toHaveTextContent('priya@example.com');
  });

  it('supports User Profile updates, real-time Notification bell, and accepting Pending Invitations', async () => {
    let myUser = {
      _id: 'user-3',
      id: 'user-3',
      name: 'Priya Nair',
      email: 'priya@example.com',
      title: 'Backend Engineer',
      bio: 'Distributed systems',
    };
    let myNotifications = [
      {
        _id: 'notif-1',
        type: 'workspace:invitation',
        title: 'Invitation to join "Automation Workspace"',
        body: 'Click to review invitations.',
        link: '/workspaces',
        readAt: null,
        createdAt: '2026-10-21T10:00:00.000Z',
      },
    ];
    let myWorkspaces = [];
    let myInvitations = [
      {
        _id: 'inv-rec-1',
        workspaceId: workspace._id,
        role: 'admin',
        status: 'invited',
        workspace: { _id: workspace._id, name: workspace.name, description: workspace.description },
        inviter: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
      },
    ];

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({ accessToken: 'phase4-token-3', user: myUser });
      }
      if (requestUrl.endsWith('/users/me') && method === 'GET') {
        return success({ user: myUser });
      }
      if (requestUrl.endsWith('/users/me/profile') && method === 'PATCH') {
        const body = JSON.parse(options.body);
        myUser = { ...myUser, ...body };
        return success({ user: myUser });
      }
      if (requestUrl.includes('/notifications?')) {
        return success({
          notifications: [...myNotifications],
          unreadCount: myNotifications.filter((n) => !n.readAt).length,
        });
      }
      if (requestUrl.endsWith('/notifications/read-all') && method === 'PATCH') {
        myNotifications = myNotifications.map((n) => ({ ...n, readAt: '2026-10-21T10:05:00.000Z' }));
        return success({ updatedCount: 1 });
      }
      if (requestUrl.endsWith('/workspaces/invitations') && method === 'GET') {
        return success({ invitations: [...myInvitations] });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/invitations/respond`) && method === 'POST') {
        myInvitations = [];
        myWorkspaces = [{ ...workspace, role: 'admin' }];
        return success({ status: 'active', workspace: myWorkspaces[0] });
      }
      if (requestUrl.endsWith('/workspaces') && method === 'GET') {
        return success({ workspaces: [...myWorkspaces] });
      }
      return failure(404, 'NOT_FOUND', `Unhandled: ${requestUrl}`);
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/workspaces']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    // Pending invitation appears and Accept adds workspace
    const inviteSection = await screen.findByTestId('pending-invitations-section');
    expect(within(inviteSection).getByText(workspace.name)).toBeInTheDocument();
    await user.click(screen.getByTestId(`accept-invite-${workspace._id}`));

    expect(await screen.findByTestId('invitation-feedback')).toHaveTextContent(`Joined "${workspace.name}"`);
    expect(screen.getByRole('heading', { name: workspace.name })).toBeInTheDocument();

    // Receive live Socket.IO notification -> unread count increments from 1 to 2
    expect(screen.getByTestId('notifications-unread-badge')).toHaveTextContent('1');
    await waitFor(() => expect(socketHandlers['notification:new']).toBeDefined());
    socketHandlers['notification:new']({
      notification: {
        _id: 'notif-live-2',
        type: 'task:assigned',
        title: 'Assigned task: Prepare kickoff doc',
        body: 'Priority: high',
        link: `/workspaces/${workspace._id}/tasks`,
        readAt: null,
        createdAt: '2026-10-21T10:02:00.000Z',
      },
    });
    expect(await screen.findByTestId('notifications-unread-badge')).toHaveTextContent('2');

    await user.click(screen.getByTestId('notifications-bell-btn'));
    const popover = await screen.findByTestId('notifications-popover');
    expect(within(popover).getByText('Assigned task: Prepare kickoff doc')).toBeInTheDocument();

    await user.click(within(popover).getByTestId('notifications-mark-all-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('notifications-unread-badge')).not.toBeInTheDocument();
    });

    // Edit user profile modal
    await user.click(screen.getByTestId('profile-trigger-btn'));
    const profileModal = await screen.findByTestId('user-profile-modal');
    const titleField = within(profileModal).getByTestId('profile-title-input');
    await user.clear(titleField);
    await user.type(titleField, 'Principal Engineer');
    await user.click(within(profileModal).getByTestId('profile-save-btn'));

    expect(await within(profileModal).findByTestId('profile-saved-msg')).toHaveTextContent('Profile updated.');
  });
});
