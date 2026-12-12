import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import {
  formatDuration,
  isoToLocalDateTimeString,
  localDateTimeToIsoString,
} from '../components/workspace/WorkspaceMeetings.jsx';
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
  name: 'Meetings Flow Workspace',
  description: 'Workspace for meetings flow testing',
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

const mockMeetings = [
  {
    _id: 'm-scheduled-1',
    workspaceId: workspace._id,
    title: 'Sprint Planning',
    description: 'Bi-weekly sprint planning and backlog refinement.',
    status: 'scheduled',
    scheduledStartAt: '2026-11-01T10:00:00.000Z',
    scheduledEndAt: '2026-11-01T11:00:00.000Z',
    startedAt: null,
    endedAt: null,
    creator: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
    createdAt: '2026-10-22T01:00:00.000Z',
  },
  {
    _id: 'm-live-1',
    workspaceId: workspace._id,
    title: 'Ad-hoc Sync',
    description: 'Quick sync on blockers.',
    status: 'live',
    scheduledStartAt: null,
    scheduledEndAt: null,
    startedAt: '2026-10-23T01:30:00.000Z',
    endedAt: null,
    creator: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
    createdAt: '2026-10-23T01:30:00.000Z',
  },
  {
    _id: 'm-ended-1',
    workspaceId: workspace._id,
    title: 'Architecture Review',
    description: 'Review system components and storage strategy.',
    status: 'ended',
    scheduledStartAt: '2026-10-20T14:00:00.000Z',
    scheduledEndAt: '2026-10-20T15:00:00.000Z',
    startedAt: '2026-10-20T14:02:00.000Z',
    endedAt: '2026-10-20T14:55:00.000Z',
    creator: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
    createdAt: '2026-10-19T10:00:00.000Z',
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

function renderMeetingsPage() {
  return render(
    <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/meetings`]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Workspace Meetings Flow', () => {
  let meetingsData;
  let meetingsError;
  let postMeetingHandler;
  let patchMeetingHandler;
  let deleteMeetingHandler;
  let participantsHandler;
  let participantsData;

  beforeEach(() => {
    meetingsData = [...mockMeetings];
    meetingsError = null;
    postMeetingHandler = null;
    patchMeetingHandler = null;
    deleteMeetingHandler = null;
    participantsHandler = null;
    participantsData = [
      {
        _id: 'p-1',
        meetingId: 'm-scheduled-1',
        userId: 'user-1',
        displayName: 'Morgan Lee',
        role: 'host',
        joinedAt: '2026-11-01T10:00:00.000Z',
        leftAt: '2026-11-01T10:45:00.000Z',
        user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
      },
      {
        _id: 'p-2',
        meetingId: 'm-scheduled-1',
        userId: 'user-2',
        displayName: 'Alex Rivers',
        role: 'attendee',
        joinedAt: '2026-11-01T10:05:00.000Z',
        leftAt: null,
        user: { _id: 'user-2', name: 'Alex Rivers', email: 'alex@example.com' },
      },
    ];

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
        if (options.method === 'POST') {
          if (postMeetingHandler) {
            return postMeetingHandler(options);
          }
          const body = JSON.parse(options.body || '{}');
          const isInstant = !body.scheduledStartAt;
          const created = {
            _id: `m-new-${Date.now()}`,
            workspaceId: workspace._id,
            title: body.title || 'Instant Meeting',
            description: body.description || '',
            status: isInstant ? 'live' : 'scheduled',
            scheduledStartAt: body.scheduledStartAt || null,
            scheduledEndAt: body.scheduledEndAt || null,
            startedAt: isInstant ? new Date().toISOString() : null,
            endedAt: null,
            creator: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
            createdAt: new Date().toISOString(),
          };
          meetingsData.push(created);
          return success({ meeting: created }, 201);
        }

        if (meetingsError) {
          return failure(meetingsError.status || 500, meetingsError.code || 'SERVER_ERROR', meetingsError.message);
        }

        const parsedUrl = new URL(requestUrl);
        const statusFilter = parsedUrl.searchParams.get('status');
        const page = parseInt(parsedUrl.searchParams.get('page') || '1', 10);
        const limit = parseInt(parsedUrl.searchParams.get('limit') || '20', 10);

        let filtered = [...meetingsData];
        if (statusFilter) {
          filtered = filtered.filter((m) => m.status === statusFilter);
        }

        const total = filtered.length;
        const totalPages = Math.ceil(total / limit) || 1;
        const skip = (page - 1) * limit;
        const items = filtered.slice(skip, skip + limit);

        return success({
          meetings: items,
          pagination: { total, page, limit, totalPages },
        });
      }

      if (requestUrl.includes('/meetings/')) {
        const parts = requestUrl.split('/meetings/')[1].split('?')[0].split('/');
        const meetingId = parts[0];
        const isParticipants = parts[1] === 'participants';

        if (isParticipants) {
          if (participantsHandler) return participantsHandler(meetingId, options);
          return success({ participants: participantsData || [] });
        }

        if (options.method === 'PATCH') {
          if (patchMeetingHandler) return patchMeetingHandler(meetingId, options);
          const body = JSON.parse(options.body || '{}');
          const index = meetingsData.findIndex((m) => m._id === meetingId);
          if (index === -1) return failure(404, 'NOT_FOUND', 'Meeting not found');
          const updated = { ...meetingsData[index], ...body, updatedAt: new Date().toISOString() };
          if (body.status === 'ended') {
            updated.endedAt = new Date().toISOString();
          }
          meetingsData[index] = updated;
          return success({ meeting: updated });
        }

        if (options.method === 'DELETE') {
          if (deleteMeetingHandler) return deleteMeetingHandler(meetingId, options);
          const index = meetingsData.findIndex((m) => m._id === meetingId);
          if (index === -1) return failure(404, 'NOT_FOUND', 'Meeting not found');
          meetingsData.splice(index, 1);
          return success({ message: 'Meeting deleted successfully' });
        }

        if (options.method === 'GET') {
          const meeting = meetingsData.find((m) => m._id === meetingId);
          if (!meeting) return failure(404, 'NOT_FOUND', 'Meeting not found');
          return success({ meeting });
        }
      }

      return failure(404, 'NOT_FOUND', `Unhandled route: ${requestUrl}`);
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders meeting list with scheduled meetings by default in Upcoming filter', async () => {
    renderMeetingsPage();

    expect(await screen.findByRole('heading', { name: 'Sprint Planning' })).toBeInTheDocument();
    expect(screen.getByText('Bi-weekly sprint planning and backlog refinement.')).toBeInTheDocument();
    expect(screen.getByTestId('meeting-status-m-scheduled-1')).toHaveTextContent('scheduled');
    expect(screen.getByTestId('meeting-host')).toHaveTextContent('Host: Morgan Lee');
    expect(screen.getByTestId('filter-upcoming')).toHaveClass('workspace-tab--active');
  });

  it('handles empty meeting state gracefully', async () => {
    meetingsData = [];
    renderMeetingsPage();

    expect(await screen.findByTestId('workspace-meetings-empty')).toBeInTheDocument();
    expect(screen.getByText(/no upcoming meetings/i)).toBeInTheDocument();
  });

  it('displays loading state and handles error with retry', async () => {
    meetingsError = { status: 500, code: 'DB_ERROR', message: 'Database temporarily unavailable' };
    renderMeetingsPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Database temporarily unavailable');
    const retryBtn = screen.getByTestId('retry-btn');
    expect(retryBtn).toBeInTheDocument();

    // Clear error and retry
    meetingsError = null;
    const user = userEvent.setup();
    await user.click(retryBtn);

    expect(await screen.findByRole('heading', { name: 'Sprint Planning' })).toBeInTheDocument();
  });

  it('switches between Upcoming, Live, Past, and All filters', async () => {
    const user = userEvent.setup();
    renderMeetingsPage();

    // Default Upcoming: has Sprint Planning
    expect(await screen.findByRole('heading', { name: 'Sprint Planning' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ad-hoc Sync' })).not.toBeInTheDocument();

    // Switch to Live: has Ad-hoc Sync
    await user.click(screen.getByTestId('filter-live'));
    expect(await screen.findByRole('heading', { name: 'Ad-hoc Sync' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sprint Planning' })).not.toBeInTheDocument();
    expect(screen.getByTestId('meeting-status-m-live-1')).toHaveTextContent('live');

    // Switch to Past: has Architecture Review
    await user.click(screen.getByTestId('filter-past'));
    expect(await screen.findByRole('heading', { name: 'Architecture Review' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ad-hoc Sync' })).not.toBeInTheDocument();

    // Switch to All: has all meetings
    await user.click(screen.getByTestId('filter-all'));
    expect(await screen.findByRole('heading', { name: 'Sprint Planning' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ad-hoc Sync' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Architecture Review' })).toBeInTheDocument();
  });

  it('renders pagination controls and navigates between pages', async () => {
    // Generate 25 scheduled meetings
    meetingsData = Array.from({ length: 25 }, (_, i) => ({
      _id: `m-page-${i + 1}`,
      workspaceId: workspace._id,
      title: `Scheduled Meeting #${i + 1}`,
      status: 'scheduled',
      scheduledStartAt: '2026-11-01T10:00:00.000Z',
      creator: { _id: 'user-1', name: 'Morgan Lee' },
      createdAt: '2026-10-22T01:00:00.000Z',
    }));

    const user = userEvent.setup();
    renderMeetingsPage();

    expect(await screen.findByTestId('workspace-meetings-pagination')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /previous page/i })).toBeDisabled();

    const nextBtn = screen.getByRole('button', { name: /next page/i });
    expect(nextBtn).toBeEnabled();

    await user.click(nextBtn);

    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /next page/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /previous page/i })).toBeEnabled();
  });

  it('opens scheduling modal, validates inputs, and rejects invalid dates', async () => {
    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    const scheduleBtn = screen.getByTestId('schedule-meeting-btn');
    await user.click(scheduleBtn);

    expect(screen.getByTestId('schedule-meeting-modal')).toBeInTheDocument();

    const submitBtn = screen.getByTestId('submit-schedule-btn');

    // Missing title
    await user.click(submitBtn);
    expect(screen.getByTestId('schedule-form-error')).toHaveTextContent('Title is required.');

    // Enter title
    const titleInput = screen.getByLabelText(/meeting title \*/i);
    await user.type(titleInput, 'Design Sync');

    // Missing start time
    await user.click(submitBtn);
    expect(screen.getByTestId('schedule-form-error')).toHaveTextContent('Start date and time are required.');

    // Enter start time: 2026-11-05T14:00
    const startInput = screen.getByLabelText(/start date & time \*/i);
    await user.type(startInput, '2026-11-05T14:00');

    // Enter end time before start time: 2026-11-05T13:00
    const endInput = screen.getByLabelText(/end date & time \(optional\)/i);
    await user.type(endInput, '2026-11-05T13:00');

    await user.click(submitBtn);
    expect(screen.getByTestId('schedule-form-error')).toHaveTextContent('End time must be after start time.');

    // Description maxLength is constrained to 1000 characters
    expect(screen.getByLabelText(/description/i)).toHaveAttribute('maxLength', '1000');
  });

  it('schedules a meeting successfully, sends ISO-8601 with timezone, and refreshes list', async () => {
    let capturedPayload = null;
    postMeetingHandler = (opts) => {
      capturedPayload = JSON.parse(opts.body);
      const meeting = {
        _id: 'm-created-new',
        workspaceId: workspace._id,
        ...capturedPayload,
        status: 'scheduled',
        creator: { _id: 'user-1', name: 'Morgan Lee' },
        createdAt: new Date().toISOString(),
      };
      meetingsData.push(meeting);
      return success({ meeting }, 201);
    };

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    await user.click(screen.getByTestId('schedule-meeting-btn'));

    await user.type(screen.getByLabelText(/meeting title \*/i), 'Client Presentation');
    await user.type(screen.getByLabelText(/description/i), 'Presenting Q4 roadmap.');
    await user.type(screen.getByLabelText(/start date & time \*/i), '2026-11-10T09:00');
    await user.type(screen.getByLabelText(/end date & time \(optional\)/i), '2026-11-10T10:00');

    await user.click(screen.getByTestId('submit-schedule-btn'));

    expect(await screen.findByTestId('meetings-success-message')).toHaveTextContent('Meeting "Client Presentation" scheduled successfully.');
    expect(screen.queryByTestId('schedule-meeting-modal')).not.toBeInTheDocument();

    // Verify ISO timestamps have explicit timezone representation ('Z')
    expect(capturedPayload).not.toBeNull();
    expect(capturedPayload.title).toBe('Client Presentation');
    expect(capturedPayload.description).toBe('Presenting Q4 roadmap.');
    expect(capturedPayload.scheduledStartAt).toMatch(/T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    expect(capturedPayload.scheduledEndAt).toMatch(/T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);

    // List updated
    expect(await screen.findByRole('heading', { name: 'Client Presentation' })).toBeInTheDocument();
  });

  it('displays server-side error when scheduling fails', async () => {
    postMeetingHandler = () => failure(400, 'VALIDATION_ERROR', 'Start date must be in the future');

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });
    await user.click(screen.getByTestId('schedule-meeting-btn'));

    await user.type(screen.getByLabelText(/meeting title \*/i), 'Past Meeting');
    await user.type(screen.getByLabelText(/start date & time \*/i), '2026-11-10T09:00');

    await user.click(screen.getByTestId('submit-schedule-btn'));

    expect(await screen.findByTestId('schedule-form-error')).toHaveTextContent('Start date must be in the future');
    expect(screen.getByTestId('schedule-meeting-modal')).toBeInTheDocument();
  });

  it('starts instant meeting, omits scheduledStartAt, prevents duplicate submissions, and switches to live', async () => {
    let capturedPayload = null;
    let postCallCount = 0;

    postMeetingHandler = async (opts) => {
      postCallCount += 1;
      capturedPayload = JSON.parse(opts.body);
      // Brief delay to test duplicate submission prevention
      await new Promise((r) => setTimeout(r, 60));
      const meeting = {
        _id: 'm-instant-100',
        workspaceId: workspace._id,
        title: capturedPayload.title,
        status: 'live',
        startedAt: new Date().toISOString(),
        creator: { _id: 'user-1', name: 'Morgan Lee' },
        createdAt: new Date().toISOString(),
      };
      meetingsData.push(meeting);
      return success({ meeting }, 201);
    };

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    const instantBtn = screen.getByTestId('start-instant-meeting-btn');

    // Click instant meeting button
    await user.click(instantBtn);

    // Attempt second click while in flight
    expect(instantBtn).toBeDisabled();

    // Wait for resolution
    expect(await screen.findByTestId('meetings-success-message')).toHaveTextContent('Instant meeting "Instant Meeting" is now live.');
    expect(screen.getByTestId('filter-live')).toHaveClass('workspace-tab--active');

    // Verify only 1 POST call was made
    expect(postCallCount).toBe(1);

    // Verify payload strictly omitted scheduledStartAt
    expect(capturedPayload).toEqual({ title: 'Instant Meeting' });
    expect(capturedPayload.scheduledStartAt).toBeUndefined();

    // Verify live meeting is visible in the refreshed list
    expect(await screen.findByRole('heading', { name: 'Instant Meeting' })).toBeInTheDocument();
  });

  it('localDateTimeToIsoString helper reliably converts local time to UTC with Z offset', () => {
    const iso = localDateTimeToIsoString('2026-11-01T15:45');
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/);

    // Handles null / empty
    expect(localDateTimeToIsoString('')).toBeNull();
    expect(localDateTimeToIsoString(null)).toBeNull();
    expect(localDateTimeToIsoString('invalid')).toBeNull();
  });

  it('isoToLocalDateTimeString and formatDuration helper functions work correctly', () => {
    // Valid ISO conversion
    const localStr = isoToLocalDateTimeString('2026-11-01T10:00:00.000Z');
    expect(localStr).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

    expect(isoToLocalDateTimeString('')).toBe('');
    expect(isoToLocalDateTimeString(null)).toBe('');
    expect(isoToLocalDateTimeString('invalid')).toBe('');

    // Duration formatting
    const start = '2026-11-01T10:00:00.000Z';
    const thirtySec = '2026-11-01T10:00:30.000Z';
    const twentyMin = '2026-11-01T10:20:00.000Z';
    const seventyFiveMin = '2026-11-01T11:15:00.000Z';

    expect(formatDuration(start, thirtySec)).toBe('< 1 min');
    expect(formatDuration(start, twentyMin)).toBe('20 mins');
    expect(formatDuration(start, seventyFiveMin)).toBe('1 hr 15 mins');
    expect(formatDuration(null, twentyMin)).toBe('');
  });

  it('edits meeting metadata, pre-fills form, validates timezone-aware ISO dates, and refreshes list', async () => {
    let capturedPayload = null;
    patchMeetingHandler = (meetingId, opts) => {
      capturedPayload = JSON.parse(opts.body);
      const index = meetingsData.findIndex((m) => m._id === meetingId);
      const updated = {
        ...meetingsData[index],
        ...capturedPayload,
      };
      meetingsData[index] = updated;
      return success({ meeting: updated });
    };

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    // Open Edit modal
    const editBtn = screen.getByTestId('edit-meeting-btn-m-scheduled-1');
    await user.click(editBtn);

    expect(screen.getByTestId('edit-meeting-modal')).toBeInTheDocument();
    expect(screen.getByLabelText(/meeting title \*/i)).toHaveValue('Sprint Planning');

    // Edit fields
    await user.clear(screen.getByLabelText(/meeting title \*/i));
    await user.type(screen.getByLabelText(/meeting title \*/i), 'Sprint Planning - Q4 Final');
    await user.clear(screen.getByLabelText(/description/i));
    await user.type(screen.getByLabelText(/description/i), 'Refined agenda for Q4 sprint.');

    // Save changes
    await user.click(screen.getByTestId('submit-edit-btn'));

    expect(await screen.findByTestId('meetings-success-message')).toHaveTextContent(
      'Meeting "Sprint Planning - Q4 Final" updated successfully.',
    );
    expect(screen.queryByTestId('edit-meeting-modal')).not.toBeInTheDocument();

    // Verify ISO timestamps have explicit timezone representation ('Z')
    expect(capturedPayload).not.toBeNull();
    expect(capturedPayload.title).toBe('Sprint Planning - Q4 Final');
    expect(capturedPayload.description).toBe('Refined agenda for Q4 sprint.');
    expect(capturedPayload.scheduledStartAt).toMatch(/T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);

    // List shows updated title
    expect(await screen.findByRole('heading', { name: 'Sprint Planning - Q4 Final' })).toBeInTheDocument();
  });

  it('validates edit modal fields and displays error on invalid inputs or server failure', async () => {
    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });
    await user.click(screen.getByTestId('edit-meeting-btn-m-scheduled-1'));

    expect(screen.getByTestId('edit-meeting-modal')).toBeInTheDocument();

    // Clear title
    await user.clear(screen.getByLabelText(/meeting title \*/i));
    await user.click(screen.getByTestId('submit-edit-btn'));

    expect(screen.getByTestId('edit-meeting-error')).toHaveTextContent('Title is required.');

    // Enter title, but end time before start time
    await user.type(screen.getByLabelText(/meeting title \*/i), 'Sprint Planning');
    const startInput = screen.getByLabelText(/start date & time \*/i);
    const endInput = screen.getByLabelText(/end date & time \(optional\)/i);
    await user.clear(startInput);
    await user.type(startInput, '2026-11-05T14:00');
    await user.clear(endInput);
    await user.type(endInput, '2026-11-05T12:00');

    await user.click(screen.getByTestId('submit-edit-btn'));
    expect(screen.getByTestId('edit-meeting-error')).toHaveTextContent('End time must be after start time.');

    // Description maxLength is constrained to 1000 characters
    expect(screen.getByLabelText(/description/i)).toHaveAttribute('maxLength', '1000');

    // Cancel edit modal closes it
    await user.click(screen.getByTestId('cancel-edit-btn'));
    expect(screen.queryByTestId('edit-meeting-modal')).not.toBeInTheDocument();
  });

  it('cancels a scheduled meeting with confirmation dialog and refreshes meeting list', async () => {
    let capturedPayload = null;
    patchMeetingHandler = (meetingId, opts) => {
      capturedPayload = JSON.parse(opts.body);
      const index = meetingsData.findIndex((m) => m._id === meetingId);
      const updated = {
        ...meetingsData[index],
        status: 'ended',
        endedAt: new Date().toISOString(),
      };
      meetingsData[index] = updated;
      return success({ meeting: updated });
    };

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    // Click Cancel button on card
    await user.click(screen.getByTestId('cancel-meeting-btn-m-scheduled-1'));

    // Confirmation modal is visible
    expect(screen.getByTestId('cancel-confirmation-modal')).toBeInTheDocument();
    expect(screen.getByText(/are you sure you want to cancel the scheduled meeting "sprint planning"\?/i)).toBeInTheDocument();

    // Abort cancel
    await user.click(screen.getByTestId('abort-cancel-btn'));
    expect(screen.queryByTestId('cancel-confirmation-modal')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sprint Planning' })).toBeInTheDocument();

    // Reopen and confirm cancel
    await user.click(screen.getByTestId('cancel-meeting-btn-m-scheduled-1'));
    await user.click(screen.getByTestId('confirm-cancel-btn'));

    expect(await screen.findByTestId('meetings-success-message')).toHaveTextContent(
      'Meeting "Sprint Planning" has been cancelled.',
    );
    expect(capturedPayload).toEqual({ status: 'ended' });

    // Since it transitioned to ended, it is no longer in the Upcoming list
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Sprint Planning' })).not.toBeInTheDocument();
    });
  });

  it('ends a live meeting with confirmation and refreshes meeting list', async () => {
    let capturedPayload = null;
    patchMeetingHandler = (meetingId, opts) => {
      capturedPayload = JSON.parse(opts.body);
      const index = meetingsData.findIndex((m) => m._id === meetingId);
      const updated = {
        ...meetingsData[index],
        status: 'ended',
        endedAt: new Date().toISOString(),
      };
      meetingsData[index] = updated;
      return success({ meeting: updated });
    };

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    // Switch to Live filter
    await user.click(screen.getByTestId('filter-live'));
    expect(await screen.findByRole('heading', { name: 'Ad-hoc Sync' })).toBeInTheDocument();

    // Click End Meeting button
    await user.click(screen.getByTestId('end-meeting-btn-m-live-1'));

    expect(screen.getByTestId('end-confirmation-modal')).toBeInTheDocument();
    expect(screen.getByText(/are you sure you want to end "ad-hoc sync"\?/i)).toBeInTheDocument();

    // Abort
    await user.click(screen.getByTestId('abort-end-btn'));
    expect(screen.queryByTestId('end-confirmation-modal')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ad-hoc Sync' })).toBeInTheDocument();

    // Reopen and confirm end
    await user.click(screen.getByTestId('end-meeting-btn-m-live-1'));
    await user.click(screen.getByTestId('confirm-end-btn'));

    expect(await screen.findByTestId('meetings-success-message')).toHaveTextContent('Meeting "Ad-hoc Sync" has ended.');
    expect(capturedPayload).toEqual({ status: 'ended' });

    // Meeting is now ended, no longer in Live
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Ad-hoc Sync' })).not.toBeInTheDocument();
    });
  });

  it('soft-deletes a meeting with confirmation modal and refreshes list', async () => {
    let deletedId = null;
    deleteMeetingHandler = (meetingId) => {
      deletedId = meetingId;
      const index = meetingsData.findIndex((m) => m._id === meetingId);
      meetingsData.splice(index, 1);
      return success({ message: 'Meeting deleted successfully' });
    };

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    // Open Delete confirmation
    await user.click(screen.getByTestId('delete-meeting-btn-m-scheduled-1'));

    expect(screen.getByTestId('delete-confirmation-modal')).toBeInTheDocument();
    expect(screen.getByText(/are you sure you want to delete "sprint planning"\? this action cannot be undone\./i)).toBeInTheDocument();

    // Abort
    await user.click(screen.getByTestId('cancel-delete-btn'));
    expect(screen.queryByTestId('delete-confirmation-modal')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sprint Planning' })).toBeInTheDocument();

    // Reopen and confirm delete
    await user.click(screen.getByTestId('delete-meeting-btn-m-scheduled-1'));
    await user.click(screen.getByTestId('confirm-delete-btn'));

    expect(await screen.findByTestId('meetings-success-message')).toHaveTextContent(
      'Meeting "Sprint Planning" deleted successfully.',
    );
    expect(deletedId).toBe('m-scheduled-1');

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Sprint Planning' })).not.toBeInTheDocument();
    });
  });

  it('displays participant attendance history modal with host and attendee details', async () => {
    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    // Open attendance modal
    await user.click(screen.getByTestId('attendance-meeting-btn-m-scheduled-1'));

    const modal = await screen.findByTestId('attendance-modal');
    expect(within(modal).getByRole('heading', { name: /attendance — sprint planning/i })).toBeInTheDocument();

    // Host participant
    expect(within(modal).getByText('Morgan Lee')).toBeInTheDocument();
    expect(within(modal).getByText('Host')).toBeInTheDocument();
    expect(within(modal).getByText(/45 mins/i)).toBeInTheDocument();

    // Active attendee participant
    expect(within(modal).getByText('Alex Rivers')).toBeInTheDocument();
    expect(within(modal).getByText('Attendee')).toBeInTheDocument();
    expect(within(modal).getByText(/active now/i)).toBeInTheDocument();

    // Close modal
    await user.click(within(modal).getByTestId('close-attendance-btn'));
    expect(screen.queryByTestId('attendance-modal')).not.toBeInTheDocument();
  });

  it('handles empty and error states in attendance modal with retry', async () => {
    // 1. Error state
    participantsHandler = () => failure(500, 'SERVER_ERROR', 'Database attendance connection failure');

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });
    await user.click(screen.getByTestId('attendance-meeting-btn-m-scheduled-1'));

    expect(await screen.findByTestId('attendance-error')).toHaveTextContent('Database attendance connection failure');
    const retryBtn = screen.getByTestId('attendance-retry-btn');
    expect(retryBtn).toBeInTheDocument();

    // 2. Retry with empty attendance
    participantsHandler = null;
    participantsData = [];
    await user.click(retryBtn);

    expect(await screen.findByTestId('attendance-empty')).toHaveTextContent('No attendance records found for this meeting.');

    await user.click(screen.getByTestId('close-attendance-btn'));
  });

  it('gracefully handles 403 Forbidden on unauthorized actions and allows dismissing error', async () => {
    patchMeetingHandler = () =>
      failure(403, 'FORBIDDEN', 'Only workspace owners, admins, or the meeting host can modify this meeting');

    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    await user.click(screen.getByTestId('cancel-meeting-btn-m-scheduled-1'));
    await user.click(screen.getByTestId('confirm-cancel-btn'));

    expect(await screen.findByTestId('meeting-action-error')).toHaveTextContent(
      'Only workspace owners, admins, or the meeting host can modify this meeting',
    );

    // Dismiss error
    await user.click(screen.getByTestId('dismiss-action-error-btn'));
    expect(screen.queryByTestId('meeting-action-error')).not.toBeInTheDocument();
  });

  it('enforces terminal state: past (ended) meetings do not render Edit or Cancel/End buttons', async () => {
    const user = userEvent.setup();
    renderMeetingsPage();

    await screen.findByRole('heading', { name: 'Sprint Planning' });

    // Switch to Past tab
    await user.click(screen.getByTestId('filter-past'));
    expect(await screen.findByRole('heading', { name: 'Architecture Review' })).toBeInTheDocument();

    // Terminal state verification: no edit, no cancel, no end buttons
    expect(screen.queryByTestId('edit-meeting-btn-m-ended-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cancel-meeting-btn-m-ended-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('end-meeting-btn-m-ended-1')).not.toBeInTheDocument();

    // Allowed actions are available
    expect(screen.getByTestId('attendance-meeting-btn-m-ended-1')).toBeInTheDocument();
    expect(screen.getByTestId('delete-meeting-btn-m-ended-1')).toBeInTheDocument();
  });

  it('shows Start Meeting action on scheduled meetings for hosts/managers and gates management actions for regular non-host members', async () => {
    const user = userEvent.setup();
    renderMeetingsPage();

    // Owner/manager view sees Start Meeting link on scheduled meeting
    await screen.findByRole('heading', { name: 'Sprint Planning' });
    const startLink = screen.getByTestId('start-meeting-btn-m-scheduled-1');
    expect(startLink).toHaveAttribute('href', '/meetings/m-scheduled-1');
    expect(startLink).toHaveTextContent('Start Meeting');
    cleanup();

    // Non-host regular member view
    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          user: { id: 'member-user-99', name: 'Regular Member', email: 'member@example.com' },
          accessToken: 'valid-token',
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace: { ...workspace, role: 'member' } });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({
          members: [
            {
              _id: 'member-rec-99',
              workspaceId: workspace._id,
              userId: 'member-user-99',
              role: 'member',
              status: 'active',
              user: { _id: 'member-user-99', name: 'Regular Member', email: 'member@example.com' },
            },
          ],
        });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/meetings`)) {
        return success({
          meetings: [
            {
              ...mockMeetings[0],
              createdBy: 'other-host-1',
            },
            {
              ...mockMeetings[1],
              createdBy: 'other-host-1',
            },
          ],
          pagination: { total: 2, page: 1, limit: 20, totalPages: 1 },
        });
      }
      return failure(404, 'NOT_FOUND', `Unhandled request: ${requestUrl} (${options.method || 'GET'})`);
    });

    renderMeetingsPage();
    await screen.findByRole('heading', { name: 'Sprint Planning' });

    // Non-host member sees Open Room link on scheduled meeting, not Start Meeting or Edit/Cancel/Delete
    expect(screen.getByTestId('open-meeting-btn-m-scheduled-1')).toHaveAttribute('href', '/meetings/m-scheduled-1');
    expect(screen.queryByTestId('start-meeting-btn-m-scheduled-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('edit-meeting-btn-m-scheduled-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cancel-meeting-btn-m-scheduled-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('delete-meeting-btn-m-scheduled-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('attendance-meeting-btn-m-scheduled-1')).toBeInTheDocument();

    // Switch to Live tab -> Join Meeting is shown, End Meeting & Delete are hidden
    await user.click(screen.getByTestId('filter-live'));
    expect(await screen.findByRole('heading', { name: 'Ad-hoc Sync' })).toBeInTheDocument();
    expect(screen.getByTestId('join-meeting-btn-m-live-1')).toBeInTheDocument();
    expect(screen.queryByTestId('end-meeting-btn-m-live-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('delete-meeting-btn-m-live-1')).not.toBeInTheDocument();
  });
});
