import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  name: 'Product Launch',
  description: 'Workspace for integrated meetings and Kanban',
  role: 'owner',
};

const meeting = {
  _id: '507f1f77bcf86cd799439099',
  workspaceId: workspace._id,
  title: 'Launch Readiness Sync',
  description: 'Review launch blockers',
  status: 'live',
  mode: 'instant',
  createdBy: 'user-1',
  createdAt: '2026-10-20T10:00:00.000Z',
  startedAt: '2026-10-20T10:00:00.000Z',
  participants: [
    { userId: 'user-1', name: 'Morgan Lee', role: 'host', joinedAt: '2026-10-20T10:00:00.000Z' },
  ],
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

describe('Kanban Board, Origin Badges & Meeting Artifacts Flows', () => {
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    setAccessToken(null);
    setAuthCallbacks({});
    vi.stubGlobal('fetch', vi.fn());
    mockSocket.on.mockClear();
    mockSocket.off.mockClear();
    mockSocket.emit.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
  });

  it('switches to Kanban Board, displays meeting/AI badges, preserves filters, and updates status via select and drag-drop', async () => {
    let tasksDb = [
      {
        _id: 'task-1',
        workspaceId: workspace._id,
        title: 'Prepare launch checklist',
        description: 'Follow up from sync',
        status: 'todo',
        priority: 'high',
        source: 'meeting-linked',
        sourceMeetingId: meeting._id,
        createdAt: '2026-10-20T10:05:00.000Z',
      },
      {
        _id: 'task-2',
        workspaceId: workspace._id,
        title: 'Summarize customer feedback',
        description: 'Generated recommendation',
        status: 'in_progress',
        priority: 'medium',
        source: 'ai-generated',
        sourceMeetingId: null,
        createdAt: '2026-10-20T10:06:00.000Z',
      },
      {
        _id: 'task-3',
        workspaceId: workspace._id,
        title: 'Verify production DNS',
        description: 'Blocked by vendor ticket',
        status: 'blocked',
        priority: 'urgent',
        source: 'manual',
        sourceMeetingId: null,
        createdAt: '2026-10-20T10:07:00.000Z',
      },
    ];

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'kanban-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/tasks`) && method === 'GET') {
        return success({ tasks: tasksDb });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/tasks/`) && method === 'PATCH') {
        const taskId = requestUrl.split('/').pop();
        const body = JSON.parse(options.body);
        tasksDb = tasksDb.map((t) => (t._id === taskId ? { ...t, ...body } : t));
        return success({ task: tasksDb.find((t) => t._id === taskId) });
      }
      return failure(404, 'NOT_FOUND', `Unhandled request: ${requestUrl}`);
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/tasks`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Prepare launch checklist')).toBeInTheDocument();
    expect(screen.getByText('From Meeting')).toBeInTheDocument();
    expect(screen.getByText('AI Generated')).toBeInTheDocument();

    // Switch to Kanban Board
    await user.click(screen.getByTestId('tasks-view-kanban-btn'));
    const board = await screen.findByTestId('tasks-kanban-board');
    expect(board).toBeInTheDocument();

    expect(within(screen.getByTestId('kanban-column-todo')).getByText('Prepare launch checklist')).toBeInTheDocument();
    expect(within(screen.getByTestId('kanban-column-in_progress')).getByText('Summarize customer feedback')).toBeInTheDocument();
    expect(within(screen.getByTestId('kanban-column-blocked')).getByText('Verify production DNS')).toBeInTheDocument();

    // Move task-1 from todo -> in_progress using accessible status selector
    const statusSelect = screen.getByTestId('kanban-move-select-task-1');
    await user.selectOptions(statusSelect, 'in_progress');

    await waitFor(() => {
      expect(
        within(screen.getByTestId('kanban-column-in_progress')).getByText('Prepare launch checklist'),
      ).toBeInTheDocument();
    });

    // Move task-1 from in_progress -> done using drag and drop
    const card = screen.getByTestId('kanban-card-task-1');
    const doneColumn = screen.getByTestId('kanban-column-done');
    const dataTransfer = {
      setData: vi.fn(),
      getData: vi.fn(() => 'task-1'),
      effectAllowed: 'move',
      dropEffect: 'move',
    };
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(doneColumn, { dataTransfer });
    fireEvent.drop(doneColumn, { dataTransfer });

    await waitFor(() => {
      expect(
        within(screen.getByTestId('kanban-column-done')).getByText('Prepare launch checklist'),
      ).toBeInTheDocument();
    });

    // Existing search filter remains active inside Kanban view
    await user.type(screen.getByLabelText(/search tasks/i), 'Vendor');
    expect(screen.getByText('Verify production DNS')).toBeInTheDocument();
    expect(screen.queryByText('Prepare launch checklist')).not.toBeInTheDocument();
  });

  it('displays From Meeting origin badges in WorkspaceNotes and WorkspaceFiles', async () => {
    fetch.mockImplementation((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'notes-files-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/notes`)) {
        return success({
          notes: [
            {
              _id: 'note-meeting-1',
              title: 'Launch Decisions',
              content: 'Ship timeline signed off.',
              tags: ['launch'],
              sourceMeetingId: meeting._id,
              updatedAt: '2026-10-20T10:10:00.000Z',
            },
          ],
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/files`)) {
        return success({
          files: [
            {
              _id: 'file-meeting-1',
              filename: 'launch-deck.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 2048,
              sourceMeetingId: meeting._id,
              uploader: { _id: 'user-1', name: 'Morgan Lee' },
              createdAt: '2026-10-20T10:12:00.000Z',
            },
          ],
        });
      }
      return failure(404, 'NOT_FOUND', 'Not found');
    });

    const notesView = render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/notes`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    expect((await screen.findAllByText('Launch Decisions')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('From Meeting').length).toBeGreaterThanOrEqual(1);
    notesView.unmount();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/files`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('launch-deck.pdf')).toBeInTheDocument();
    expect(screen.getByText('From Meeting')).toBeInTheDocument();
  });

  it('opens meeting Artifacts modal from WorkspaceMeetings and creates meeting-linked tasks and notes', async () => {
    const artifactsDb = {
      meeting,
      tasks: [
        {
          _id: 'art-task-1',
          title: 'Initial meeting action',
          status: 'todo',
          priority: 'medium',
          sourceMeetingId: meeting._id,
        },
      ],
      notes: [],
      files: [
        {
          _id: 'art-file-1',
          filename: 'agenda.txt',
          sizeBytes: 512,
          sourceMeetingId: meeting._id,
        },
      ],
    };

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'meetings-artifacts-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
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
      if (requestUrl.endsWith(`/meetings/${meeting._id}/artifacts`)) {
        return success({
          meeting: artifactsDb.meeting,
          tasks: [...artifactsDb.tasks],
          notes: [...artifactsDb.notes],
          files: [...artifactsDb.files],
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/tasks`) && method === 'POST') {
        const body = JSON.parse(options.body);
        expect(body.sourceMeetingId).toBe(meeting._id);
        const created = {
          _id: 'art-task-2',
          ...body,
          status: 'todo',
          source: 'meeting-linked',
        };
        artifactsDb.tasks = [created, ...artifactsDb.tasks];
        return success({ task: created }, 201);
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/notes`) && method === 'POST') {
        const body = JSON.parse(options.body);
        expect(body.sourceMeetingId).toBe(meeting._id);
        const created = {
          _id: 'art-note-1',
          ...body,
          author: { _id: 'user-1', name: 'Morgan Lee' },
        };
        artifactsDb.notes = [created, ...artifactsDb.notes];
        return success({ note: created }, 201);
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

    const artifactsBtn = await screen.findByTestId(`artifacts-meeting-btn-${meeting._id}`);
    await user.click(artifactsBtn);

    const modal = await screen.findByTestId('artifacts-modal');
    expect(within(modal).getByText('Initial meeting action')).toBeInTheDocument();
    expect(within(modal).getByText('agenda.txt')).toBeInTheDocument();

    await user.click(within(modal).getByTestId('meeting-artifact-new-task-btn'));
    await user.type(within(modal).getByTestId('meeting-artifact-task-title-input'), 'Send launch memo');
    await user.click(within(modal).getByTestId('meeting-artifact-task-submit-btn'));

    expect(await within(modal).findByText('Send launch memo')).toBeInTheDocument();

    await user.click(within(modal).getByTestId('meeting-artifact-new-note-btn'));
    await user.type(within(modal).getByTestId('meeting-artifact-note-title-input'), 'Release Signoff');
    await user.type(within(modal).getByTestId('meeting-artifact-note-content-input'), 'All checks green.');
    await user.click(within(modal).getByTestId('meeting-artifact-note-submit-btn'));

    expect(await within(modal).findByText('Release Signoff')).toBeInTheDocument();
  });

  it('toggles Notes & Tasks drawer inside MeetingRoomPage and creates a meeting-linked note cleanly', async () => {
    const fakeTrack = {
      kind: 'audio',
      enabled: true,
      readyState: 'live',
      stop: vi.fn(),
    };
    const fakeStream = {
      getTracks: () => [fakeTrack],
      getAudioTracks: () => [fakeTrack],
      getVideoTracks: () => [],
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    const notesList = [];
    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'room-artifacts-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}`)) {
        return success({ meeting });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/join`) && method === 'POST') {
        return success({
          meeting,
          participant: { userId: 'user-1', name: 'Morgan Lee', role: 'host' },
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/participants`)) {
        return success({
          participants: [{ userId: 'user-1', name: 'Morgan Lee', role: 'host' }],
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/artifacts`)) {
        return success({ meeting, tasks: [], notes: [...notesList], files: [] });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/notes`) && method === 'POST') {
        const body = JSON.parse(options.body);
        expect(body.sourceMeetingId).toBe(meeting._id);
        const created = {
          _id: 'room-note-1',
          ...body,
          author: { _id: 'user-1', name: 'Morgan Lee' },
        };
        notesList.push(created);
        return success({ note: created }, 201);
      }
      return failure(404, 'NOT_FOUND', `Unhandled: ${requestUrl}`);
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/meetings/${meeting._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    const toggleBtn = await screen.findByTestId('toggle-meeting-artifacts-btn');
    await user.click(toggleBtn);

    const drawer = await screen.findByTestId('meeting-room-artifacts-drawer');
    expect(drawer).toBeInTheDocument();

    await user.click(within(drawer).getByTestId('meeting-artifact-new-note-btn'));
    await user.type(within(drawer).getByTestId('meeting-artifact-note-title-input'), 'Live Action Note');
    await user.click(within(drawer).getByTestId('meeting-artifact-note-submit-btn'));

    expect(await within(drawer).findByText('Live Action Note')).toBeInTheDocument();
    expect(screen.getByTestId('meeting-room-live-pill')).toBeInTheDocument();
  });
});
