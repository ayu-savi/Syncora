import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import Sidebar from '../components/Sidebar.jsx';
import {
  createMeeting,
  deleteMeeting,
  getMeeting,
  getMeetingParticipants,
  listMeetings,
  setAccessToken,
  setAuthCallbacks,
  updateMeeting,
} from '../api/client.js';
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
  name: 'Meetings Workspace',
  description: 'Workspace for meeting client and navigation testing',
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
    ok: true,
    status,
    json: async () => ({ success: true, data }),
  });
}

function failure(status, code, message) {
  return Promise.resolve({
    ok: false,
    status,
    json: async () => ({
      success: false,
      error: { code, message },
    }),
  });
}

function installApi() {
  vi.stubGlobal('fetch', vi.fn((url, options = {}) => {
    const requestUrl = String(url);

    if (requestUrl.endsWith('/auth/refresh')) {
      return success({
        user: { id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        accessToken: 'valid-token',
      });
    }

    if (requestUrl.endsWith('/api/health')) {
      return success({ status: 'ok', service: 'syncora-api', database: 'connected' });
    }

    if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
      return success({ workspace });
    }

    if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
      return success({ members: initialMembers });
    }

    if (requestUrl.includes(`/workspaces/${workspace._id}/meetings`)) {
      return success({ meetings: [], pagination: { total: 0, page: 1, limit: 20, totalPages: 1 } });
    }

    return failure(404, 'NOT_FOUND', `Unhandled test route: ${requestUrl}`);
  }));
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

describe('Meeting API Client', () => {
  beforeEach(() => {
    setAccessToken('test-access-token');
    setAuthCallbacks({ onExpired: vi.fn(), onRefreshed: vi.fn() });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    setAccessToken(null);
  });

  it('createMeeting: calls POST /api/workspaces/:workspaceId/meetings and returns meeting', async () => {
    const payload = {
      title: 'Weekly Standup',
      description: 'Engineering sync',
      scheduledStartAt: '2026-11-01T10:00:00Z',
      scheduledEndAt: '2026-11-01T10:30:00Z',
    };
    const createdMeeting = {
      _id: 'meeting-123',
      workspaceId: workspace._id,
      ...payload,
      status: 'scheduled',
      createdBy: 'user-1',
    };

    const fetchMock = vi.fn().mockImplementation((url, opts) => {
      expect(url).toContain(`/workspaces/${workspace._id}/meetings`);
      expect(opts.method).toBe('POST');
      expect(opts.headers['Content-Type']).toBe('application/json');
      expect(opts.headers['Authorization']).toBe('Bearer test-access-token');
      expect(JSON.parse(opts.body)).toEqual(payload);
      return success({ meeting: createdMeeting }, 201);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await createMeeting(workspace._id, payload);
    expect(result).toEqual(createdMeeting);
  });

  it('listMeetings: sends query params and returns meetings with pagination', async () => {
    const mockResult = {
      meetings: [
        { _id: 'meeting-1', title: 'Sprint Planning', status: 'scheduled' },
        { _id: 'meeting-2', title: 'Design Review', status: 'live' },
      ],
      pagination: { total: 2, page: 1, limit: 10, totalPages: 1 },
    };

    const fetchMock = vi.fn().mockImplementation((url) => {
      const parsedUrl = new URL(url);
      expect(parsedUrl.pathname).toContain(`/workspaces/${workspace._id}/meetings`);
      expect(parsedUrl.searchParams.get('page')).toBe('1');
      expect(parsedUrl.searchParams.get('limit')).toBe('10');
      expect(parsedUrl.searchParams.get('status')).toBe('scheduled');
      expect(parsedUrl.searchParams.get('from')).toBe('2026-11-01T00:00:00Z');
      expect(parsedUrl.searchParams.get('to')).toBe('2026-11-07T23:59:59Z');
      return success(mockResult);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await listMeetings(workspace._id, {
      page: 1,
      limit: 10,
      status: 'scheduled',
      from: '2026-11-01T00:00:00Z',
      to: '2026-11-07T23:59:59Z',
    });
    expect(result).toEqual(mockResult);
  });

  it('listMeetings: works without query parameters', async () => {
    const fetchMock = vi.fn().mockImplementation((url) => {
      expect(url).toBe(`http://localhost:5000/api/workspaces/${workspace._id}/meetings`);
      return success({ meetings: [], pagination: { total: 0, page: 1, limit: 20, totalPages: 1 } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await listMeetings(workspace._id);
    expect(result.meetings).toEqual([]);
    expect(result.pagination.total).toBe(0);
  });

  it('getMeeting: calls GET /api/meetings/:meetingId and returns meeting', async () => {
    const mockMeeting = {
      _id: 'meeting-456',
      title: 'Roadmap Discussion',
      status: 'live',
    };

    const fetchMock = vi.fn().mockImplementation((url, opts) => {
      expect(url).toContain('/meetings/meeting-456');
      expect(opts.method === 'GET' || !opts.method).toBe(true);
      return success({ meeting: mockMeeting });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await getMeeting('meeting-456');
    expect(result).toEqual(mockMeeting);
  });

  it('updateMeeting: calls PATCH /api/meetings/:meetingId and returns updated meeting', async () => {
    const updates = { title: 'Updated Title', description: 'Updated desc' };
    const updatedMeeting = { _id: 'meeting-456', ...updates, status: 'scheduled' };

    const fetchMock = vi.fn().mockImplementation((url, opts) => {
      expect(url).toContain('/meetings/meeting-456');
      expect(opts.method).toBe('PATCH');
      expect(JSON.parse(opts.body)).toEqual(updates);
      return success({ meeting: updatedMeeting });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await updateMeeting('meeting-456', updates);
    expect(result).toEqual(updatedMeeting);
  });

  it('deleteMeeting: calls DELETE /api/meetings/:meetingId and returns confirmation message', async () => {
    const fetchMock = vi.fn().mockImplementation((url, opts) => {
      expect(url).toContain('/meetings/meeting-456');
      expect(opts.method).toBe('DELETE');
      return success({ message: 'Meeting deleted successfully' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await deleteMeeting('meeting-456');
    expect(result).toEqual({ message: 'Meeting deleted successfully' });
  });

  it('getMeetingParticipants: calls GET /api/meetings/:meetingId/participants and returns participant list', async () => {
    const mockParticipants = [
      { _id: 'p-1', meetingId: 'meeting-456', role: 'host', joinedAt: '2026-10-23T01:00:00Z' },
    ];

    const fetchMock = vi.fn().mockImplementation((url) => {
      expect(url).toContain('/meetings/meeting-456/participants');
      return success({ participants: mockParticipants });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await getMeetingParticipants('meeting-456');
    expect(result).toEqual(mockParticipants);
  });

  it('propagates API error with status, message, and error code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => {
      return failure(404, 'MEETING_NOT_FOUND', 'The requested meeting does not exist');
    }));

    await expect(getMeeting('nonexistent')).rejects.toMatchObject({
      status: 404,
      code: 'MEETING_NOT_FOUND',
      message: 'The requested meeting does not exist',
    });
  });
});

describe('Workspace Meetings Navigation & Scaffold', () => {
  beforeEach(() => {
    installApi();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders Meetings tab button and opens Meetings scaffold when clicked', async () => {
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}`);

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();

    const meetingsTab = screen.getByRole('tab', { name: /^meetings$/i });
    expect(meetingsTab).toBeInTheDocument();
    expect(meetingsTab).not.toHaveClass('workspace-tab--active');

    await user.click(meetingsTab);

    expect(meetingsTab).toHaveClass('workspace-tab--active');
    expect(await screen.findByTestId('workspace-meetings')).toBeInTheDocument();
    expect(screen.getByTestId('start-instant-meeting-btn')).toBeInTheDocument();
  });

  it('opens Meetings view directly when clicking the Overview card', async () => {
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}`);

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();

    const meetingsCard = screen.getByRole('button', { name: /open workspace meetings/i });
    expect(meetingsCard).toBeInTheDocument();

    await user.click(meetingsCard);

    expect(screen.getByRole('tab', { name: /^meetings$/i })).toHaveClass('workspace-tab--active');
    expect(await screen.findByTestId('workspace-meetings')).toBeInTheDocument();
    expect(screen.getByTestId('start-instant-meeting-btn')).toBeInTheDocument();
  });

  it('loads Meetings view directly via the dedicated /workspaces/:workspaceId/meetings route', async () => {
    renderApp(`/workspaces/${workspace._id}/meetings`);

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^meetings$/i })).toHaveClass('workspace-tab--active');
    expect(screen.getByTestId('workspace-meetings')).toBeInTheDocument();
    expect(screen.getByTestId('start-instant-meeting-btn')).toBeInTheDocument();
  });

  it('loads Meetings view when query param ?tab=meetings is supplied', async () => {
    renderApp(`/workspaces/${workspace._id}?tab=meetings`);

    expect(await screen.findByRole('heading', { name: workspace.name })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^meetings$/i })).toHaveClass('workspace-tab--active');
    expect(screen.getByTestId('workspace-meetings')).toBeInTheDocument();
  });

  it('renders active sidebar Meetings link that targets workspace meetings route', async () => {
    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/meetings`]}>
        <AuthProvider>
          <Sidebar />
        </AuthProvider>
      </MemoryRouter>,
    );

    const meetingsLink = screen.getByRole('link', { name: /workspace meetings/i });
    expect(meetingsLink).toBeInTheDocument();
    expect(meetingsLink).toHaveAttribute('href', `/workspaces/${workspace._id}/meetings`);
    expect(meetingsLink).toHaveClass('nav-item--active');
  });

  it('allows switching from Meetings tab back to Overview and another tab', async () => {
    const user = userEvent.setup();
    renderApp(`/workspaces/${workspace._id}/meetings`);

    expect(await screen.findByTestId('workspace-meetings')).toBeInTheDocument();

    const overviewTab = screen.getByRole('tab', { name: /^overview$/i });
    await user.click(overviewTab);
    expect(overviewTab).toHaveClass('workspace-tab--active');
    expect(screen.queryByTestId('workspace-meetings')).not.toBeInTheDocument();

    const meetingsTab = screen.getByRole('tab', { name: /^meetings$/i });
    await user.click(meetingsTab);
    expect(meetingsTab).toHaveClass('workspace-tab--active');
    expect(screen.getByTestId('workspace-meetings')).toBeInTheDocument();
  });

  it('renders sidebar Meetings link targeting /workspaces?select=meetings when outside a workspace', async () => {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem('syncora_active_workspace_id');
    }
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <Sidebar />
        </AuthProvider>
      </MemoryRouter>,
    );

    const meetingsLink = screen.getByRole('link', { name: /workspace meetings/i });
    expect(meetingsLink).toBeInTheDocument();
    expect(meetingsLink).toHaveAttribute('href', '/workspaces?select=meetings');
    expect(meetingsLink).not.toHaveClass('nav-item--active');
  });

  it('shows meetings selection banner on /workspaces?select=meetings and opens selected workspace meetings', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          user: { id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
          accessToken: 'valid-token',
        });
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
      if (requestUrl.includes(`/workspaces/${workspace._id}/meetings`)) {
        return success({ meetings: [], pagination: { total: 0, page: 1, limit: 20, totalPages: 1 } });
      }
      return failure(404, 'NOT_FOUND', 'Not found');
    }));

    renderApp('/workspaces?select=meetings');

    expect(await screen.findByText('Select a workspace to open its meetings.')).toBeInTheDocument();
    const workspaceCard = screen.getByRole('heading', { name: workspace.name }).closest('a');
    expect(workspaceCard).toHaveAttribute('href', `/workspaces/${workspace._id}/meetings`);

    await user.click(workspaceCard);
    expect(await screen.findByTestId('workspace-meetings')).toBeInTheDocument();
  });
});
