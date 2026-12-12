import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider } from '../state/AuthContext.jsx';
import MeetingRoomPage from '../pages/meetings/MeetingRoomPage.jsx';
import { getMeetingParticipants, setAccessToken, setAuthCallbacks } from '../api/client.js';

const mockCreatedSockets = [];
let socketHandlers = {};

const { createAuthenticatedSocketMock } = vi.hoisted(() => ({
  createAuthenticatedSocketMock: vi.fn((token) => {
    const sock = {
      id: `sock-${mockCreatedSockets.length + 1}`,
      auth: { accessToken: token },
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
    mockCreatedSockets.push(sock);
    return sock;
  }),
}));

vi.mock('../api/socket.js', () => ({
  createAuthenticatedSocket: createAuthenticatedSocketMock,
}));

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

function createFakeStream() {
  const audioTrack = {
    kind: 'audio',
    enabled: true,
    readyState: 'live',
    stop: vi.fn(),
    onended: null,
  };
  const videoTrack = {
    kind: 'video',
    enabled: true,
    readyState: 'live',
    stop: vi.fn(),
    onended: null,
  };
  const tracks = [audioTrack, videoTrack];
  return {
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    getTracks: () => [...tracks],
    addTrack: vi.fn((track) => tracks.push(track)),
    removeTrack: vi.fn((track) => {
      const idx = tracks.indexOf(track);
      if (idx >= 0) tracks.splice(idx, 1);
    }),
    _audioTrack: audioTrack,
    _videoTrack: videoTrack,
  };
}

class FakeRTCPeerConnection {
  static instances = [];

  constructor() {
    this.localDescription = null;
    this.remoteDescription = null;
    this.iceConnectionState = 'connected';
    this.connectionState = 'connected';
    this.signalingState = 'stable';
    this.onicecandidate = null;
    this.oniceconnectionstatechange = null;
    this.onconnectionstatechange = null;
    this.onsignalingstatechange = null;
    this.ontrack = null;
    this.addTrack = vi.fn();
    this.getSenders = vi.fn().mockReturnValue([]);
    this.addIceCandidate = vi.fn().mockResolvedValue(undefined);
    this.createOffer = vi.fn().mockResolvedValue({ type: 'offer', sdp: 'fake-offer' });
    this.createAnswer = vi.fn().mockResolvedValue({ type: 'answer', sdp: 'fake-answer' });
    this.setLocalDescription = vi.fn(async (desc) => {
      this.localDescription = desc;
    });
    this.setRemoteDescription = vi.fn(async (desc) => {
      this.remoteDescription = desc;
    });
    this.restartIce = vi.fn();
    this.close = vi.fn();
    FakeRTCPeerConnection.instances.push(this);
  }
}

function MeetingRouteSwitcher({ nextMeetingId }) {
  const navigate = useNavigate();
  return (
    <div>
      <button
        type="button"
        data-testid="switch-meeting-btn"
        onClick={() => navigate(`/meetings/${nextMeetingId}`)}
      >
        Switch Meeting
      </button>
      <MeetingRoomPage />
    </div>
  );
}

describe('Meeting reliability regression tests (Fixes A, B, C)', () => {
  const originalFetch = globalThis.fetch;
  const originalRTC = globalThis.RTCPeerConnection;
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    vi.clearAllMocks();
    mockCreatedSockets.length = 0;
    socketHandlers = {};
    FakeRTCPeerConnection.instances = [];
    setAccessToken(null);
    setAuthCallbacks({});

    globalThis.RTCPeerConnection = FakeRTCPeerConnection;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(createFakeStream()),
      },
    });
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    globalThis.RTCPeerConnection = originalRTC;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    setAccessToken(null);
    setAuthCallbacks({});
  });

  it('Fix A: keeps socket and active meeting alive when access token refreshes', async () => {
    let refreshCount = 0;
    let shouldFailNextParticipantsWith401 = false;
    const leaveApiCalls = [];

    globalThis.fetch = vi.fn((url, options = {}) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        refreshCount += 1;
        return jsonResponse({
          success: true,
          data: {
            accessToken: refreshCount === 1 ? 'token-1' : 'token-2',
            user: { id: 'user-1', name: 'Host User', email: 'host@example.com' },
          },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-1')) {
        return jsonResponse({
          success: true,
          data: {
            meeting: {
              _id: 'meeting-rel-1',
              workspaceId: 'ws-1',
              title: 'Reliability Sync',
              status: 'live',
              createdBy: 'user-1',
            },
          },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-1/join') && options.method === 'POST') {
        return jsonResponse({
          success: true,
          data: {
            participant: { userId: 'user-1', name: 'Host User', role: 'host' },
          },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-1/participants')) {
        if (shouldFailNextParticipantsWith401) {
          shouldFailNextParticipantsWith401 = false;
          return jsonResponse(
            { success: false, error: { code: 'UNAUTHORIZED', message: 'Token expired' } },
            401,
          );
        }
        return jsonResponse({
          success: true,
          data: {
            participants: [{ userId: 'user-1', name: 'Host User', role: 'host' }],
          },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-1/leave') && options.method === 'POST') {
        leaveApiCalls.push(requestUrl);
        return jsonResponse({ success: true, data: {} });
      }
      return jsonResponse({ success: false, error: { message: 'Not found' } }, 404);
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/meetings/meeting-rel-1']}>
        <AuthProvider>
          <Routes>
            <Route path="/meetings/:meetingId" element={<MeetingRoomPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Reliability Sync' })).toBeInTheDocument();
    expect(createAuthenticatedSocketMock).toHaveBeenCalledTimes(1);
    const sock = mockCreatedSockets[0];
    await waitFor(() => {
      expect(sock.emit).toHaveBeenCalledWith(
        'meeting:join',
        { meetingId: 'meeting-rel-1' },
        expect.any(Function),
      );
    });

    // Simulate a 401 triggering transparent token refresh while in active meeting
    shouldFailNextParticipantsWith401 = true;
    await getMeetingParticipants('meeting-rel-1');

    await waitFor(() => {
      expect(refreshCount).toBe(2);
      expect(sock.auth.accessToken).toBe('token-2');
    });

    // Socket was NOT recreated or disconnected, and meeting was NOT left
    expect(createAuthenticatedSocketMock).toHaveBeenCalledTimes(1);
    expect(sock.disconnect).not.toHaveBeenCalled();
    expect(leaveApiCalls).toHaveLength(0);
    const leaveEmitsBeforeUnmount = sock.emit.mock.calls.filter(([evt]) => evt === 'meeting:leave');
    expect(leaveEmitsBeforeUnmount).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Reliability Sync' })).toBeInTheDocument();

    // Cleanup triggers on actual unmount
    unmount();
    expect(leaveApiCalls).toHaveLength(1);
    expect(sock.emit).toHaveBeenCalledWith('meeting:leave', { meetingId: 'meeting-rel-1' });
  });

  it('Fix B: never emits spurious 127.0.0.1:50000 ICE fallback on webrtc:answer and ignores departed peers', async () => {
    globalThis.fetch = vi.fn((url, options = {}) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return jsonResponse({
          success: true,
          data: {
            accessToken: 'token-1',
            user: { id: 'user-1', name: 'Host User', email: 'host@example.com' },
          },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-2')) {
        return jsonResponse({
          success: true,
          data: {
            meeting: {
              _id: 'meeting-rel-2',
              workspaceId: 'ws-1',
              title: 'Signaling Guard Room',
              status: 'live',
              createdBy: 'user-1',
            },
          },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-2/join') && options.method === 'POST') {
        return jsonResponse({
          success: true,
          data: { participant: { userId: 'user-1', name: 'Host User', role: 'host' } },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-2/participants')) {
        return jsonResponse({
          success: true,
          data: {
            participants: [
              { userId: 'user-1', name: 'Host User', role: 'host' },
              { userId: 'peer-2', name: 'Peer Two', role: 'participant' },
            ],
          },
        });
      }
      if (requestUrl.endsWith('/meetings/meeting-rel-2/leave')) {
        return jsonResponse({ success: true, data: {} });
      }
      return jsonResponse({ success: false }, 404);
    });

    render(
      <MemoryRouter initialEntries={['/meetings/meeting-rel-2']}>
        <AuthProvider>
          <Routes>
            <Route path="/meetings/:meetingId" element={<MeetingRoomPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Signaling Guard Room' })).toBeInTheDocument();
    const sock = mockCreatedSockets[0];
    await waitFor(() => {
      expect(socketHandlers['webrtc:peer-joined']).toBeDefined();
      expect(socketHandlers['webrtc:answer']).toBeDefined();
      expect(socketHandlers['webrtc:peer-left']).toBeDefined();
    });

    // Establish peer-2 connection and deliver answer
    await socketHandlers['webrtc:peer-joined']({
      meetingId: 'meeting-rel-2',
      userId: 'peer-2',
    });

    const pc = FakeRTCPeerConnection.instances[0];
    expect(pc).toBeDefined();

    await socketHandlers['webrtc:answer']({
      meetingId: 'meeting-rel-2',
      senderUserId: 'peer-2',
      answer: { type: 'answer', sdp: 'valid-remote-answer' },
    });

    const iceCalls = sock.emit.mock.calls.filter(([evt]) => evt === 'webrtc:ice-candidate');
    const bogusCalls = iceCalls.filter(([, payload]) =>
      String(payload?.candidate?.candidate || '').includes('127.0.0.1') ||
      String(payload?.candidate?.candidate || '').includes('50000'),
    );
    expect(bogusCalls).toHaveLength(0);

    // Peer-2 leaves, then a late webrtc:answer arrives -> must be ignored
    const setRemoteCallsBeforeLeave = pc.setRemoteDescription.mock.calls.length;
    const pcCountBeforeLeave = FakeRTCPeerConnection.instances.length;

    socketHandlers['webrtc:peer-left']({
      meetingId: 'meeting-rel-2',
      userId: 'peer-2',
    });

    await socketHandlers['webrtc:answer']({
      meetingId: 'meeting-rel-2',
      senderUserId: 'peer-2',
      answer: { type: 'answer', sdp: 'late-stale-answer' },
    });

    expect(FakeRTCPeerConnection.instances.length).toBe(pcCountBeforeLeave);
    expect(pc.setRemoteDescription.mock.calls.length).toBe(setRemoteCallsBeforeLeave);
  });

  it('Fix C: retryVideo and retryAudio target the current meetingId after route switch', async () => {
    const user = userEvent.setup();
    let failGetUserMedia = true;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => {
          if (failGetUserMedia) {
            const err = new Error('Camera/Mic busy');
            err.name = 'NotReadableError';
            throw err;
          }
          return createFakeStream();
        }),
      },
    });

    globalThis.fetch = vi.fn((url, options = {}) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return jsonResponse({
          success: true,
          data: {
            accessToken: 'token-1',
            user: { id: 'user-1', name: 'Host User', email: 'host@example.com' },
          },
        });
      }
      const match = requestUrl.match(/\/meetings\/(meeting-a|meeting-b)(\/.*)?$/);
      if (match) {
        const mId = match[1];
        const suffix = match[2] || '';
        if (!suffix) {
          return jsonResponse({
            success: true,
            data: {
              meeting: {
                _id: mId,
                workspaceId: 'ws-1',
                title: mId === 'meeting-a' ? 'Meeting A' : 'Meeting B',
                status: 'live',
                createdBy: 'user-1',
              },
            },
          });
        }
        if (suffix === '/join' && options.method === 'POST') {
          return jsonResponse({
            success: true,
            data: { participant: { userId: 'user-1', name: 'Host User', role: 'host' } },
          });
        }
        if (suffix === '/participants') {
          return jsonResponse({
            success: true,
            data: { participants: [{ userId: 'user-1', name: 'Host User', role: 'host' }] },
          });
        }
        if (suffix === '/leave') {
          return jsonResponse({ success: true, data: {} });
        }
      }
      return jsonResponse({ success: false }, 404);
    });

    render(
      <MemoryRouter initialEntries={['/meetings/meeting-a']}>
        <AuthProvider>
          <Routes>
            <Route
              path="/meetings/:meetingId"
              element={<MeetingRouteSwitcher nextMeetingId="meeting-b" />}
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Meeting A' })).toBeInTheDocument();
    await screen.findByTestId('media-permission-alert');
    const sock = mockCreatedSockets[0];

    await user.click(screen.getByTestId('switch-meeting-btn'));
    expect(await screen.findByRole('heading', { name: 'Meeting B' })).toBeInTheDocument();
    await screen.findByTestId('media-permission-alert');

    // Join a peer in meeting-b after meeting-b room join has settled
    await waitFor(() => {
      expect(sock.emit).toHaveBeenCalledWith(
        'meeting:join',
        { meetingId: 'meeting-b' },
        expect.any(Function),
      );
      expect(socketHandlers['webrtc:peer-joined']).toBeDefined();
    });

    const pcCountBeforePeerJoin = FakeRTCPeerConnection.instances.length;
    await socketHandlers['webrtc:peer-joined']({
      meetingId: 'meeting-b',
      userId: 'peer-2',
    });
    expect(FakeRTCPeerConnection.instances.length).toBeGreaterThan(pcCountBeforePeerJoin);

    failGetUserMedia = false;
    sock.emit.mockClear();

    await user.click(screen.getByTestId('toggle-mic-btn'));

    await waitFor(() => {
      expect(sock.emit).toHaveBeenCalledWith(
        'webrtc:offer',
        expect.objectContaining({
          meetingId: 'meeting-b',
          targetUserId: 'peer-2',
        }),
      );
    });

    sock.emit.mockClear();
    await user.click(screen.getByTestId('toggle-camera-btn'));

    await waitFor(() => {
      expect(sock.emit).toHaveBeenCalledWith(
        'webrtc:offer',
        expect.objectContaining({
          meetingId: 'meeting-b',
          targetUserId: 'peer-2',
        }),
      );
    });
  });
});
