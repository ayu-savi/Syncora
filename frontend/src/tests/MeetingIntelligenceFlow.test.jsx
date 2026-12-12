import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
  _id: '507f1f77bcf86cd799439021',
  name: 'Intelligence Workspace',
  description: 'Workspace for AI meeting intelligence tests',
  role: 'owner',
};

const meeting = {
  _id: '507f1f77bcf86cd799439088',
  workspaceId: workspace._id,
  title: 'Architecture Alignment',
  description: 'Quarterly technical alignment',
  status: 'live',
  transcriptEnabled: true,
  summaryStatus: 'pending',
  createdBy: 'user-1',
  createdAt: '2026-10-21T10:00:00.000Z',
  startedAt: '2026-10-21T10:00:00.000Z',
  participants: [
    { userId: 'user-1', name: 'Morgan Lee', role: 'host', joinedAt: '2026-10-21T10:00:00.000Z' },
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

describe('AI Meeting Intelligence Flows', () => {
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

  it('opens AI Intelligence modal from WorkspaceMeetings, adds transcript lines, and renders generated summary/insights', async () => {
    const segmentsDb = [
      {
        _id: 'seg-1',
        speakerName: 'Morgan Lee',
        text: 'We agreed to use provider-abstracted AI summaries.',
        timestampMs: 0,
        sequence: 1,
        source: 'manual',
      },
    ];
    let intelligenceDb = {
      meetingId: meeting._id,
      workspaceId: workspace._id,
      status: 'idle',
      summary: '',
      keyPoints: [],
      decisions: [],
      actionItems: [],
      provider: '',
      model: '',
      errorMessage: '',
    };

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'intel-token',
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
      if (requestUrl.includes(`/meetings/${meeting._id}/transcript/segments`) && method === 'GET') {
        return success({
          transcriptEnabled: true,
          segments: [...segmentsDb],
          pagination: { page: 1, limit: 25, total: segmentsDb.length, totalPages: 1 },
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/transcript/segments`) && method === 'POST') {
        const body = JSON.parse(options.body);
        const created = {
          _id: `seg-${segmentsDb.length + 1}`,
          speakerName: body.speakerName || 'Morgan Lee',
          text: body.text,
          timestampMs: body.timestampMs || 5000,
          sequence: segmentsDb.length + 1,
          source: body.source || 'manual',
        };
        segmentsDb.push(created);
        return success({ segments: [created] }, 201);
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/intelligence`) && method === 'GET') {
        return success({
          transcriptEnabled: true,
          summaryStatus: intelligenceDb.status === 'ready' ? 'completed' : 'pending',
          intelligence: intelligenceDb,
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/intelligence/generate`) && method === 'POST') {
        intelligenceDb = {
          meetingId: meeting._id,
          workspaceId: workspace._id,
          status: 'ready',
          summary: 'Architecture Alignment finalized AI provider interfaces and review tasks.',
          keyPoints: ['Provider abstraction decouples vendors cleanly.'],
          decisions: ['Adopted deterministic mock provider for offline dev and CI.'],
          actionItems: [
            {
              itemId: 'ai-1',
              title: 'Publish API schema docs',
              description: 'Document transcript segment and intelligence endpoints',
              suggestedAssigneeName: 'Morgan Lee',
              suggestedDueDate: '2026-12-20',
              priority: 'high',
              status: 'pending',
            },
          ],
          provider: 'mock',
          model: 'mock-meeting-analyzer-v1',
          errorMessage: '',
        };
        return success({
          transcriptEnabled: true,
          summaryStatus: 'completed',
          intelligence: intelligenceDb,
        });
      }
      return failure(404, 'NOT_FOUND', `Unhandled request: ${requestUrl}`);
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/meetings`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    const openBtn = await screen.findByTestId(`intelligence-meeting-btn-${meeting._id}`);
    await user.click(openBtn);

    const modal = await screen.findByTestId('intelligence-modal');
    expect(within(modal).getByText(/provider-abstracted ai summaries/i)).toBeInTheDocument();

    // Add a transcript segment
    await user.type(within(modal).getByTestId('transcript-text-input'), 'Action: publish API schema docs.');
    await user.click(within(modal).getByTestId('transcript-submit-btn'));

    expect(await within(modal).findByText('Action: publish API schema docs.')).toBeInTheDocument();

    // Generate AI summary -> switches to insights view and shows structured cards
    await user.click(within(modal).getByTestId('generate-intelligence-btn'));

    expect(await within(modal).findByTestId('intelligence-summary-card')).toHaveTextContent(
      'Architecture Alignment finalized AI provider interfaces',
    );
    expect(within(modal).getByTestId('intelligence-keypoints-card')).toHaveTextContent(
      'Provider abstraction decouples vendors cleanly.',
    );
    expect(within(modal).getByTestId('intelligence-decisions-card')).toHaveTextContent(
      'Adopted deterministic mock provider',
    );
    const actionsCard = within(modal).getByTestId('intelligence-actions-card');
    expect(actionsCard).toHaveTextContent('Publish API schema docs');
    expect(actionsCard).toHaveTextContent('Suggested Assignee: Morgan Lee');
    expect(actionsCard).toHaveTextContent('Suggested Due: 2026-12-20');
  });

  it('supports enabling transcription, paginating older segments, and uploading audio inside WorkspaceMeetings modal', async () => {
    let transcriptEnabled = false;
    const segmentsPage1 = [
      { _id: 'seg-p1', speakerName: 'Morgan Lee', text: 'Opening agenda overview.', timestampMs: 0, sequence: 1, source: 'live' },
    ];
    const segmentsPage2 = [
      { _id: 'seg-p2', speakerName: 'Alex Rivera', text: 'Backend latency results look strong.', timestampMs: 5000, sequence: 2, source: 'live' },
    ];

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'intel-token-2',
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
          meetings: [{ ...meeting, transcriptEnabled }],
          pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}`) && method === 'PATCH') {
        const body = JSON.parse(options.body);
        transcriptEnabled = Boolean(body.transcriptEnabled);
        return success({ meeting: { ...meeting, transcriptEnabled } });
      }
      if (requestUrl.includes(`/meetings/${meeting._id}/transcript/segments`) && method === 'GET') {
        const isPage2 = requestUrl.includes('page=2');
        return success({
          transcriptEnabled,
          segments: isPage2 ? segmentsPage2 : segmentsPage1,
          pagination: { page: isPage2 ? 2 : 1, limit: 25, total: 2, totalPages: 2 },
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/transcript/segments`) && method === 'POST') {
        expect(options.body).toBeInstanceOf(FormData);
        return success({
          segments: [
            {
              _id: 'seg-audio-1',
              speakerName: 'Morgan Lee',
              text: 'Transcribed audio note from uploaded recording.',
              timestampMs: 10000,
              sequence: 3,
              source: 'audio-upload',
            },
          ],
        }, 201);
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/intelligence`)) {
        return success({
          transcriptEnabled,
          summaryStatus: 'pending',
          intelligence: { status: 'idle', summary: '', keyPoints: [], decisions: [], actionItems: [] },
        });
      }
      return failure(404, 'NOT_FOUND', `Unhandled request: ${requestUrl}`);
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/meetings`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await user.click(await screen.findByTestId(`intelligence-meeting-btn-${meeting._id}`));
    const modal = await screen.findByTestId('intelligence-modal');

    expect(within(modal).getByTestId('transcript-disabled-banner')).toBeInTheDocument();
    await user.click(within(modal).getByTestId('enable-transcript-btn'));

    await waitFor(() => {
      expect(within(modal).queryByTestId('transcript-disabled-banner')).not.toBeInTheDocument();
    });

    // Load page 2 of transcript
    await user.click(within(modal).getByTestId('transcript-load-more-btn'));
    expect(await within(modal).findByText('Backend latency results look strong.')).toBeInTheDocument();

    // Upload audio file
    const audioFile = new File(['mock-audio'], 'standup.webm', { type: 'audio/webm' });
    await user.upload(within(modal).getByTestId('transcript-audio-input'), audioFile);
    expect(
      await within(modal).findByText('Transcribed audio note from uploaded recording.'),
    ).toBeInTheDocument();
  });

  it('opens AI Intelligence drawer in MeetingRoomPage and recovers from provider failure on Retry', async () => {
    const fakeTrack = { kind: 'audio', enabled: true, readyState: 'live', stop: vi.fn() };
    const fakeStream = {
      getTracks: () => [fakeTrack],
      getAudioTracks: () => [fakeTrack],
      getVideoTracks: () => [],
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(fakeStream) },
    });

    let attempt = 0;
    let currentIntel = {
      status: 'idle',
      summary: '',
      keyPoints: [],
      decisions: [],
      actionItems: [],
      errorMessage: '',
    };

    fetch.mockImplementation((url, options = {}) => {
      const requestUrl = String(url);
      const method = options.method || 'GET';

      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'room-intel-token',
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
      if (requestUrl.includes(`/meetings/${meeting._id}/transcript/segments`) && method === 'GET') {
        return success({
          transcriptEnabled: true,
          segments: [
            {
              _id: 'live-seg-1',
              speakerName: 'Morgan Lee',
              text: 'Finalized sprint scope and launch readiness.',
              timestampMs: 0,
              sequence: 1,
              source: 'live',
            },
          ],
          pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/intelligence`) && method === 'GET') {
        return success({
          transcriptEnabled: true,
          summaryStatus: currentIntel.status === 'failed' ? 'failed' : currentIntel.status === 'ready' ? 'completed' : 'pending',
          intelligence: currentIntel,
        });
      }
      if (requestUrl.endsWith(`/meetings/${meeting._id}/intelligence/generate`) && method === 'POST') {
        attempt += 1;
        if (attempt === 1) {
          currentIntel = {
            status: 'failed',
            summary: '',
            keyPoints: [],
            decisions: [],
            actionItems: [],
            errorMessage: 'Upstream AI rate limit reached',
          };
          return failure(502, 'AI_PROVIDER_ERROR', 'Upstream AI rate limit reached');
        }
        currentIntel = {
          status: 'ready',
          summary: 'Launch readiness alignment completed cleanly.',
          keyPoints: ['Sprint scope confirmed.'],
          decisions: ['Launch scope locked.'],
          actionItems: [],
          provider: 'mock',
          model: 'mock-meeting-analyzer-v1',
          errorMessage: '',
        };
        return success({
          transcriptEnabled: true,
          summaryStatus: 'completed',
          intelligence: currentIntel,
        });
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

    const toggleBtn = await screen.findByTestId('toggle-meeting-intelligence-btn');
    await user.click(toggleBtn);

    const drawer = await screen.findByTestId('meeting-room-intelligence-drawer');
    expect(within(drawer).getByText('Finalized sprint scope and launch readiness.')).toBeInTheDocument();

    // First generation fails -> error banner shown with Retry button
    await user.click(within(drawer).getByTestId('generate-intelligence-btn'));
    const errorBanner = await within(drawer).findByTestId('intelligence-error-banner');
    expect(errorBanner).toHaveTextContent('Upstream AI rate limit reached');

    // Retry succeeds and renders summary without disrupting live call
    await user.click(within(errorBanner).getByRole('button', { name: /retry/i }));
    expect(await within(drawer).findByTestId('intelligence-summary-card')).toHaveTextContent(
      'Launch readiness alignment completed cleanly.',
    );
    expect(screen.getByTestId('meeting-room-live-pill')).toBeInTheDocument();
  });
});
