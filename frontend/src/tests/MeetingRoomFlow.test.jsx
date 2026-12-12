import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MeetingRoomPage from '../pages/meetings/MeetingRoomPage.jsx';
import * as client from '../api/client.js';
import * as AuthContextModule from '../state/AuthContext.jsx';

vi.mock('../api/client.js');

const mockUser = {
  id: 'user-host-123',
  name: 'Alex Host',
  email: 'alex@example.com',
};

const mockAttendee = {
  id: 'user-attendee-456',
  name: 'Sam Attendee',
  email: 'sam@example.com',
};

let socketHandlers = {};

const mockSocket = {
  connected: true,
  emit: vi.fn(),
  on: vi.fn((event, handler) => {
    socketHandlers[event] = handler;
  }),
  off: vi.fn((event) => {
    delete socketHandlers[event];
  }),
};

function renderMeetingRoom(meetingId = 'meeting-123', currentUser = mockUser) {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
    user: currentUser,
    socket: mockSocket,
    isAuthenticated: true,
  });

  return render(
    <MemoryRouter initialEntries={[`/meetings/${meetingId}`]}>
      <Routes>
        <Route path="/meetings/:meetingId" element={<MeetingRoomPage />} />
        <Route path="/workspaces/:workspaceId/meetings" element={<div>Workspace Meetings Page</div>} />
        <Route path="/workspaces" element={<div>Workspaces List Page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('MeetingRoomFlow (Phase 5.2A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.leaveMeeting.mockResolvedValue({ message: 'Left meeting' });
    client.joinMeeting.mockResolvedValue({});
    client.getMeetingParticipants.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders loading state while meeting data is being retrieved', async () => {
    client.getMeeting.mockReturnValue(new Promise(() => {})); // Never resolves

    renderMeetingRoom();

    expect(screen.getByTestId('meeting-room-loading')).toBeInTheDocument();
    expect(screen.getByText(/joining meeting…/i)).toBeInTheDocument();
  });

  it('renders access denied message when meeting is 404 or unauthorized', async () => {
    const error404 = new Error('Meeting not found');
    error404.status = 404;
    error404.code = 'NOT_FOUND';
    client.getMeeting.mockRejectedValue(error404);

    renderMeetingRoom();

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-error')).toBeInTheDocument();
    });

    expect(
      screen.getByText(/this meeting could not be found or you do not have access to it/i)
    ).toBeInTheDocument();
    expect(screen.getByTestId('back-to-workspaces-btn')).toBeInTheDocument();
  });

  it('renders scheduled meeting state and allows host to start the meeting', async () => {
    const futureDate = new Date(Date.now() + 3600 * 1000).toISOString();
    const scheduledMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Sprint Retrospective',
      status: 'scheduled',
      scheduledStartAt: futureDate,
      createdBy: 'user-host-123',
      creator: { name: 'Alex Host' },
    };

    client.getMeeting.mockResolvedValue(scheduledMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.updateMeeting.mockResolvedValue({ ...scheduledMeeting, status: 'live' });
    client.joinMeeting.mockResolvedValue({
      meeting: { ...scheduledMeeting, status: 'live' },
      participant: { role: 'host' },
    });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-scheduled')).toBeInTheDocument();
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Sprint Retrospective' })).toBeInTheDocument();
    const startBtn = screen.getByTestId('start-meeting-now-btn');
    expect(startBtn).toBeInTheDocument();

    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(client.updateMeeting).toHaveBeenCalledWith('meeting-123', { status: 'live' });
      expect(client.joinMeeting).toHaveBeenCalledWith('meeting-123');
    });
  });

  it('renders waiting state for regular attendee when meeting is scheduled', async () => {
    const futureDate = new Date(Date.now() + 3600 * 1000).toISOString();
    const scheduledMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Sprint Retrospective',
      status: 'scheduled',
      scheduledStartAt: futureDate,
      createdBy: 'user-host-123',
      creator: { name: 'Alex Host' },
    };

    client.getMeeting.mockResolvedValue(scheduledMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);

    renderMeetingRoom('meeting-123', mockAttendee);

    await waitFor(() => {
      expect(screen.getByTestId('waiting-for-host-notice')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('start-meeting-now-btn')).not.toBeInTheDocument();
  });

  it('renders live meeting room with active participant tile, title, and live pill', async () => {
    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Design Critique',
      status: 'live',
      createdBy: 'user-host-123',
      creator: { name: 'Alex Host' },
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({
      meeting: liveMeeting,
      participant: { role: 'host', userId: 'user-host-123' },
    });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
    });

    expect(screen.getByTestId('meeting-room-title')).toHaveTextContent('Design Critique');
    expect(screen.getByTestId('meeting-room-live-pill')).toBeInTheDocument();
    expect(screen.getByTestId('participant-grid')).toBeInTheDocument();
    expect(screen.getByTestId('meeting-sidebar')).toBeInTheDocument();
  });

  it('allows host to end the live meeting through confirmation modal', async () => {
    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Executive Sync',
      status: 'live',
      createdBy: 'user-host-123',
      creator: { name: 'Alex Host' },
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });
    client.updateMeeting.mockResolvedValue({ ...liveMeeting, status: 'ended' });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('end-meeting-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('end-meeting-btn'));
    expect(screen.getByTestId('end-meeting-modal')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('confirm-end-meeting-btn'));

    await waitFor(() => {
      expect(client.updateMeeting).toHaveBeenCalledWith('meeting-123', { status: 'ended' });
    });
  });

  it('renders ended state when meeting is concluded and provides return button', async () => {
    const endedMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Completed Standup',
      status: 'ended',
      endedAt: new Date().toISOString(),
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(endedMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);

    renderMeetingRoom('meeting-123', mockAttendee);

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-ended')).toBeInTheDocument();
    });

    expect(screen.getByText(/this meeting has ended/i)).toBeInTheDocument();
    expect(screen.getByTestId('return-to-workspace-btn')).toBeInTheDocument();
  });

  it('leaving meeting calls leaveMeeting API and redirects to workspace', async () => {
    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Coffee Chat',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });
    client.leaveMeeting.mockResolvedValue({ message: 'Left successfully' });

    renderMeetingRoom('meeting-123', mockAttendee);

    await waitFor(() => {
      expect(screen.getByTestId('leave-meeting-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('leave-meeting-btn'));

    await waitFor(() => {
      expect(client.leaveMeeting).toHaveBeenCalledWith('meeting-123');
      expect(screen.getByText('Workspace Meetings Page')).toBeInTheDocument();
    });
  });

  it('handles webrtc:peer-joined event by emitting an offer to the joining peer', async () => {
    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'WebRTC Signaling Sync',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
      expect(socketHandlers['webrtc:peer-joined']).toBeDefined();
    });

    // Simulate peer joined event
    socketHandlers['webrtc:peer-joined']({
      meetingId: 'meeting-123',
      userId: 'user-attendee-456',
      displayName: 'Sam Attendee',
      role: 'attendee',
    });

    await waitFor(() => {
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'webrtc:offer',
        expect.objectContaining({
          meetingId: 'meeting-123',
          targetUserId: 'user-attendee-456',
          offer: expect.objectContaining({ type: 'offer' }),
        }),
        expect.any(Function)
      );
    });
  });

  it('handles incoming webrtc:offer by replying with an answer and ice candidate', async () => {
    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Signaling Response Test',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

    renderMeetingRoom('meeting-123', mockAttendee);

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
      expect(socketHandlers['webrtc:offer']).toBeDefined();
    });

    // Simulate incoming offer from host
    socketHandlers['webrtc:offer']({
      meetingId: 'meeting-123',
      senderUserId: 'user-host-123',
      offer: { type: 'offer', sdp: 'v=0\r\ntest' },
    });

    await waitFor(() => {
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'webrtc:answer',
        expect.objectContaining({
          meetingId: 'meeting-123',
          targetUserId: 'user-host-123',
          answer: expect.objectContaining({ type: 'answer' }),
        }),
        expect.any(Function)
      );
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'webrtc:ice-candidate',
        expect.objectContaining({
          meetingId: 'meeting-123',
          targetUserId: 'user-host-123',
        })
      );
    });
  });

  it('handles webrtc:peer-left by cleaning up the peer signaling state', async () => {
    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Peer Disconnect Cleanup',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
      expect(socketHandlers['webrtc:peer-left']).toBeDefined();
    });

    // Trigger peer left event
    socketHandlers['webrtc:peer-left']({
      meetingId: 'meeting-123',
      userId: 'user-attendee-456',
    });

    // Ensure no unhandled exception occurred and component remains stable
    expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
  });

  it('toggles audio mute and camera video states via media control buttons', async () => {
    const audioTrack = { kind: 'audio', enabled: true, stop: vi.fn() };
    const videoTrack = { kind: 'video', enabled: true, stop: vi.fn() };
    const mockMediaStream = {
      getTracks: () => [audioTrack, videoTrack],
      getAudioTracks: () => [audioTrack],
      getVideoTracks: () => [videoTrack],
    };

    navigator.mediaDevices = {
      getUserMedia: vi.fn().mockResolvedValue(mockMediaStream),
    };

    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Media Controls Test',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('toggle-mic-btn')).toBeInTheDocument();
      expect(screen.getByTestId('toggle-camera-btn')).toBeInTheDocument();
      expect(screen.getByTestId('local-video-preview')).toBeInTheDocument();
    });

    // Initial state: Mic on, Camera on
    expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
    expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);

    // Click mute mic
    fireEvent.click(screen.getByTestId('toggle-mic-btn'));
    expect(audioTrack.enabled).toBe(false);
    expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: muted/i);

    // Click turn off camera
    fireEvent.click(screen.getByTestId('toggle-camera-btn'));
    expect(videoTrack.enabled).toBe(false);
    expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: off/i);
  });

  it('displays media permission alert when device access is rejected', async () => {
    const permissionError = new Error('Permission denied');
    permissionError.name = 'NotAllowedError';
    navigator.mediaDevices = {
      getUserMedia: vi.fn().mockRejectedValue(permissionError),
    };

    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Denied Permission Test',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('media-permission-alert')).toBeInTheDocument();
      expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/denied/i);
    });
  });

  it('stops all media tracks when participant leaves the meeting', async () => {
    const audioTrack = { kind: 'audio', enabled: true, stop: vi.fn() };
    const videoTrack = { kind: 'video', enabled: true, stop: vi.fn() };
    const mockMediaStream = {
      getTracks: () => [audioTrack, videoTrack],
      getAudioTracks: () => [audioTrack],
      getVideoTracks: () => [videoTrack],
    };

    navigator.mediaDevices = {
      getUserMedia: vi.fn().mockResolvedValue(mockMediaStream),
    };

    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Cleanup Tracks Test',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });
    client.leaveMeeting.mockResolvedValue({ message: 'Left' });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('leave-meeting-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('leave-meeting-btn'));

    await waitFor(() => {
      expect(audioTrack.stop).toHaveBeenCalled();
      expect(videoTrack.stop).toHaveBeenCalled();
    });
  });

  it('falls back to audio-only mode when camera is unavailable or denied', async () => {
    const audioTrack = { kind: 'audio', enabled: true, stop: vi.fn() };
    const audioOnlyStream = {
      getTracks: () => [audioTrack],
      getAudioTracks: () => [audioTrack],
      getVideoTracks: () => [],
    };

    navigator.mediaDevices = {
      getUserMedia: vi.fn()
        .mockRejectedValueOnce(new Error('Video device unavailable'))
        .mockRejectedValueOnce(new Error('Video device unavailable'))
        .mockResolvedValueOnce(audioOnlyStream),
    };

    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Audio Fallback Test',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

    renderMeetingRoom('meeting-123', mockUser);

    await waitFor(() => {
      expect(screen.getByTestId('media-permission-alert')).toBeInTheDocument();
    });

    expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(
      /camera unavailable or permission denied\. running in audio-only mode/i
    );
    expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
    expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: off/i);
    expect(screen.queryByTestId('local-video-preview')).not.toBeInTheDocument();
  });

  it('handles meeting:ended socket event by transitioning to ended state and stopping tracks', async () => {
    const audioTrack = { kind: 'audio', enabled: true, stop: vi.fn() };
    const mockStream = {
      getTracks: () => [audioTrack],
      getAudioTracks: () => [audioTrack],
      getVideoTracks: () => [],
    };

    navigator.mediaDevices = {
      getUserMedia: vi.fn().mockResolvedValue(mockStream),
    };

    const liveMeeting = {
      _id: 'meeting-123',
      workspaceId: 'ws-1',
      title: 'Remote Ended Test',
      status: 'live',
      createdBy: 'user-host-123',
    };

    client.getMeeting.mockResolvedValue(liveMeeting);
    client.getMeetingParticipants.mockResolvedValue([]);
    client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

    renderMeetingRoom('meeting-123', mockAttendee);

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
      expect(socketHandlers['meeting:ended']).toBeDefined();
    });

    // Host concludes meeting remotely
    socketHandlers['meeting:ended']({
      meetingId: 'meeting-123',
    });

    await waitFor(() => {
      expect(screen.getByTestId('meeting-room-ended')).toBeInTheDocument();
      expect(screen.getByText(/this meeting has ended/i)).toBeInTheDocument();
    });

    expect(audioTrack.stop).toHaveBeenCalled();
  });

  it('buffers ICE candidate arriving before remote description and applies it when offer arrives', async () => {
    const addedIceCandidates = [];
    const mockPeerConnection = {
      signalingState: 'have-remote-offer',
      remoteDescription: null,
      addTrack: vi.fn(),
      setRemoteDescription: vi.fn().mockImplementation(async function(desc) {
        this.remoteDescription = desc;
      }),
      setLocalDescription: vi.fn().mockResolvedValue(undefined),
      createAnswer: vi.fn().mockResolvedValue({ type: 'answer', sdp: 'v=0\r\nanswer' }),
      createOffer: vi.fn().mockResolvedValue({ type: 'offer', sdp: 'v=0\r\noffer' }),
      addIceCandidate: vi.fn().mockImplementation(async (c) => {
        addedIceCandidates.push(c);
      }),
      close: vi.fn(),
    };

    class MockRTCPeerConnection {
      constructor() {
        Object.assign(this, mockPeerConnection);
      }
    }
    class MockRTCSessionDescription {
      constructor(desc) {
        Object.assign(this, desc);
      }
    }
    class MockRTCIceCandidate {
      constructor(cand) {
        Object.assign(this, cand);
      }
    }

    const OriginalRTCPeerConnection = globalThis.RTCPeerConnection;
    const OriginalRTCSessionDescription = globalThis.RTCSessionDescription;
    const OriginalRTCIceCandidate = globalThis.RTCIceCandidate;

    globalThis.RTCPeerConnection = MockRTCPeerConnection;
    globalThis.RTCSessionDescription = MockRTCSessionDescription;
    globalThis.RTCIceCandidate = MockRTCIceCandidate;

    try {
      const liveMeeting = {
        _id: 'meeting-123',
        workspaceId: 'ws-1',
        title: 'ICE Candidate Buffer Test',
        status: 'live',
        createdBy: 'user-host-123',
      };

      client.getMeeting.mockResolvedValue(liveMeeting);
      client.getMeetingParticipants.mockResolvedValue([]);
      client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

      renderMeetingRoom('meeting-123', mockAttendee);

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
        expect(socketHandlers['webrtc:ice-candidate']).toBeDefined();
        expect(socketHandlers['webrtc:offer']).toBeDefined();
      });

      // 1. Peer candidate arrives BEFORE offer
      socketHandlers['webrtc:ice-candidate']({
        meetingId: 'meeting-123',
        senderUserId: 'user-host-123',
        candidate: { candidate: 'candidate:early-candidate 1 udp', sdpMid: '0', sdpMLineIndex: 0 },
      });

      expect(addedIceCandidates.length).toBe(0);

      // 2. Offer arrives subsequently
      await socketHandlers['webrtc:offer']({
        meetingId: 'meeting-123',
        senderUserId: 'user-host-123',
        offer: { type: 'offer', sdp: 'v=0\r\noffer' },
      });

      await waitFor(() => {
        expect(mockPeerConnection.setRemoteDescription).toHaveBeenCalled();
        expect(mockPeerConnection.addIceCandidate).toHaveBeenCalledWith(
          expect.objectContaining({ candidate: 'candidate:early-candidate 1 udp' })
        );
      });
    } finally {
      globalThis.RTCPeerConnection = OriginalRTCPeerConnection;
      globalThis.RTCSessionDescription = OriginalRTCSessionDescription;
      globalThis.RTCIceCandidate = OriginalRTCIceCandidate;
    }
  });

  describe('Milestone 5.3.1: Connection Recovery, Transitions, and Stale State Guardrails', () => {
    let OriginalRTCPeerConnection;
    let OriginalRTCSessionDescription;
    let OriginalRTCIceCandidate;

    class TestRTCPeerConnection {
      static instances = [];
      static lastInstance = null;

      constructor(config) {
        this.config = config;
        this.connectionState = 'new';
        this.iceConnectionState = 'new';
        this.signalingState = 'stable';
        this.remoteDescription = null;
        this.localDescription = null;
        this.restartIceCalled = false;
        this.closeCalled = false;
        this.offersCreated = [];
        this.candidatesAdded = [];

        this.addTrack = vi.fn();
        this.restartIce = vi.fn().mockImplementation(() => {
          this.restartIceCalled = true;
        });
        this.createOffer = vi.fn().mockImplementation(async (options) => {
          this.offersCreated.push(options);
          return {
            type: 'offer',
            sdp: `v=0\r\noffer-${options?.iceRestart ? 'ice-restart' : 'normal'}`,
          };
        });
        this.setLocalDescription = vi.fn().mockImplementation(async (desc) => {
          this.localDescription = desc;
          this.signalingState = desc?.type === 'offer' ? 'have-local-offer' : 'stable';
        });
        this.setRemoteDescription = vi.fn().mockImplementation(async (desc) => {
          this.remoteDescription = desc;
          this.signalingState = desc?.type === 'answer' ? 'stable' : 'have-remote-offer';
        });
        this.createAnswer = vi.fn().mockResolvedValue({ type: 'answer', sdp: 'v=0\r\nanswer' });
        this.addIceCandidate = vi.fn().mockImplementation(async (c) => {
          this.candidatesAdded.push(c);
        });
        this.close = vi.fn().mockImplementation(() => {
          this.closeCalled = true;
          this.connectionState = 'closed';
          this.iceConnectionState = 'closed';
        });

        TestRTCPeerConnection.lastInstance = this;
        TestRTCPeerConnection.instances.push(this);
      }
    }

    class MockRTCSessionDescription {
      constructor(desc) {
        Object.assign(this, desc);
      }
    }

    class MockRTCIceCandidate {
      constructor(cand) {
        Object.assign(this, cand);
      }
    }

    beforeEach(() => {
      TestRTCPeerConnection.instances = [];
      TestRTCPeerConnection.lastInstance = null;
      OriginalRTCPeerConnection = globalThis.RTCPeerConnection;
      OriginalRTCSessionDescription = globalThis.RTCSessionDescription;
      OriginalRTCIceCandidate = globalThis.RTCIceCandidate;

      globalThis.RTCPeerConnection = TestRTCPeerConnection;
      globalThis.RTCSessionDescription = MockRTCSessionDescription;
      globalThis.RTCIceCandidate = MockRTCIceCandidate;
    });

    afterEach(() => {
      globalThis.RTCPeerConnection = OriginalRTCPeerConnection;
      globalThis.RTCSessionDescription = OriginalRTCSessionDescription;
      globalThis.RTCIceCandidate = OriginalRTCIceCandidate;
    });

    const setupLiveRoomWithPeer = async () => {
      const liveMeeting = {
        _id: 'meeting-123',
        workspaceId: 'ws-1',
        title: 'Recovery Test Meeting',
        status: 'live',
        createdBy: mockUser.id,
      };

      const initialParticipants = [
        {
          userId: mockUser.id,
          name: mockUser.name,
          role: 'host',
        },
        {
          userId: mockAttendee.id,
          name: mockAttendee.name,
          role: 'participant',
        },
      ];

      client.getMeeting.mockResolvedValue(liveMeeting);
      client.getMeetingParticipants.mockResolvedValue(initialParticipants);
      client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

      renderMeetingRoom('meeting-123', mockUser);

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
        expect(socketHandlers['meeting:presence']).toBeDefined();
        expect(socketHandlers['webrtc:peer-joined']).toBeDefined();
      });

      // Peer presence and join
      socketHandlers['meeting:presence']({
        meetingId: 'meeting-123',
        participants: initialParticipants,
      });

      await socketHandlers['webrtc:peer-joined']({
        meetingId: 'meeting-123',
        userId: mockAttendee.id,
      });

      await waitFor(() => {
        expect(screen.getByTestId(`webrtc-status-${mockAttendee.id}`)).toBeInTheDocument();
      });

      const pc = TestRTCPeerConnection.lastInstance;
      expect(pc).toBeDefined();
      return { pc };
    };

    it('distinguishes connecting, connected, disconnected, and failed states in UI', async () => {
      const { pc } = await setupLiveRoomWithPeer();
      const statusBadge = screen.getByTestId(`webrtc-status-${mockAttendee.id}`);

      // 1. Initial state: connecting
      expect(statusBadge).toHaveAttribute('data-connection-state', 'connecting');
      expect(statusBadge).toHaveTextContent(/connecting/i);

      // 2. Transitions to connected
      pc.connectionState = 'connected';
      pc.onconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'connected');
        expect(statusBadge).toHaveTextContent(/connected/i);
      });

      // 3. Transitions to disconnected
      pc.connectionState = 'disconnected';
      pc.onconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'disconnected');
        expect(statusBadge).toHaveTextContent(/disconnected/i);
      });

      // 4. Transitions to failed after recovery attempts exhausted
      pc.connectionState = 'failed';
      pc.onconnectionstatechange();
      await socketHandlers['webrtc:answer']({
        meetingId: 'meeting-123',
        senderUserId: mockAttendee.id,
        answer: { type: 'answer', sdp: 'v=0\r\nanswer' },
      });

      pc.connectionState = 'failed';
      pc.onconnectionstatechange();
      await socketHandlers['webrtc:answer']({
        meetingId: 'meeting-123',
        senderUserId: mockAttendee.id,
        answer: { type: 'answer', sdp: 'v=0\r\nanswer' },
      });

      pc.connectionState = 'failed';
      pc.onconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'failed');
        expect(statusBadge).toHaveTextContent(/failed/i);
      });
    });

    it('allows transient disconnection to auto-recover without triggering ICE restart', async () => {
      const { pc } = await setupLiveRoomWithPeer();
      const statusBadge = screen.getByTestId(`webrtc-status-${mockAttendee.id}`);

      // Start connected
      pc.connectionState = 'connected';
      pc.onconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'connected');
      });

      // Transient drop
      pc.iceConnectionState = 'disconnected';
      pc.oniceconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'disconnected');
      });

      // Recovers to connected within grace period
      pc.iceConnectionState = 'connected';
      pc.oniceconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'connected');
      });

      // Verify createOffer was NOT called with iceRestart
      expect(pc.offersCreated.filter((o) => o?.iceRestart).length).toBe(0);
    });

    it('attempts bounded ICE restart on failure and sets terminal failed state when exhausted', async () => {
      const { pc } = await setupLiveRoomWithPeer();
      const statusBadge = screen.getByTestId(`webrtc-status-${mockAttendee.id}`);

      // Transition to connected first
      pc.connectionState = 'connected';
      pc.onconnectionstatechange();

      // First failure -> triggers attempt 1
      pc.connectionState = 'failed';
      pc.onconnectionstatechange();

      await waitFor(() => {
        expect(pc.offersCreated.some((o) => o?.iceRestart === true)).toBe(true);
        expect(mockSocket.emit).toHaveBeenCalledWith(
          'webrtc:offer',
          expect.objectContaining({
            meetingId: 'meeting-123',
            targetUserId: mockAttendee.id,
            offer: expect.objectContaining({ type: 'offer' }),
          }),
          expect.any(Function)
        );
      });

      // Remote answers attempt 1
      await socketHandlers['webrtc:answer']({
        meetingId: 'meeting-123',
        senderUserId: mockAttendee.id,
        answer: { type: 'answer', sdp: 'v=0\r\nanswer' },
      });

      // Second failure -> triggers attempt 2
      pc.connectionState = 'failed';
      pc.onconnectionstatechange();

      await waitFor(() => {
        expect(pc.offersCreated.filter((o) => o?.iceRestart === true).length).toBe(2);
      });

      // Remote answers attempt 2
      await socketHandlers['webrtc:answer']({
        meetingId: 'meeting-123',
        senderUserId: mockAttendee.id,
        answer: { type: 'answer', sdp: 'v=0\r\nanswer' },
      });

      // Third failure -> exceeds MAX_RECOVERY_ATTEMPTS (2) -> stops and displays terminal failed
      pc.connectionState = 'failed';
      pc.onconnectionstatechange();

      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'failed');
        expect(statusBadge).toHaveTextContent(/failed/i);
      });

      // No 3rd offer created
      expect(pc.offersCreated.filter((o) => o?.iceRestart === true).length).toBe(2);
    });

    it('prevents concurrent recovery attempts when multiple failure events fire simultaneously', async () => {
      const { pc } = await setupLiveRoomWithPeer();

      pc.connectionState = 'connected';
      pc.onconnectionstatechange();

      // Fire both connectionState and iceConnectionState failures simultaneously
      pc.connectionState = 'failed';
      pc.iceConnectionState = 'failed';
      pc.onconnectionstatechange();
      pc.oniceconnectionstatechange();

      await waitFor(() => {
        // Only 1 offer created despite 2 simultaneous failure events
        expect(pc.offersCreated.filter((o) => o?.iceRestart === true).length).toBe(1);
      });
    });

    it('cancels recovery and cleans up peer connection when peer leaves during recovery', async () => {
      const { pc } = await setupLiveRoomWithPeer();

      // Start recovery
      pc.connectionState = 'failed';
      pc.onconnectionstatechange();

      await waitFor(() => {
        expect(pc.offersCreated.some((o) => o?.iceRestart === true)).toBe(true);
      });

      // Peer leaves
      socketHandlers['meeting:presence']({
        meetingId: 'meeting-123',
        participants: [{ userId: mockUser.id, name: mockUser.name, role: 'host' }],
      });
      socketHandlers['webrtc:peer-left']({
        meetingId: 'meeting-123',
        userId: mockAttendee.id,
      });

      await waitFor(() => {
        expect(pc.close).toHaveBeenCalled();
        expect(screen.queryByTestId(`webrtc-status-${mockAttendee.id}`)).toBeNull();
      });

      // Stale answer from departed peer does not throw or recreate connection
      expect(async () => {
        await socketHandlers['webrtc:answer']?.({
          meetingId: 'meeting-123',
          senderUserId: mockAttendee.id,
          answer: { type: 'answer', sdp: 'v=0\r\nstale-answer' },
        });
      }).not.toThrow();
    });

    it('safely cancels active recovery timers and closes peer connections on meeting end', async () => {
      const { pc } = await setupLiveRoomWithPeer();

      // Start recovery
      pc.connectionState = 'failed';
      pc.onconnectionstatechange();

      await waitFor(() => {
        expect(pc.offersCreated.some((o) => o?.iceRestart === true)).toBe(true);
      });

      // Host ends meeting
      socketHandlers['meeting:ended']({
        meetingId: 'meeting-123',
      });

      await waitFor(() => {
        expect(pc.close).toHaveBeenCalled();
        expect(screen.getByTestId('meeting-room-ended')).toBeInTheDocument();
      });
    });

    it('discards stale callbacks from replaced or closed RTCPeerConnection instances', async () => {
      const { pc: firstPc } = await setupLiveRoomWithPeer();
      const statusBadge = screen.getByTestId(`webrtc-status-${mockAttendee.id}`);

      firstPc.connectionState = 'connected';
      firstPc.onconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'connected');
      });

      // Capture callback before cleanup nullifies it
      const staleCallback = firstPc.onconnectionstatechange;
      expect(typeof staleCallback).toBe('function');

      // Re-initialize peer (simulating reconnect / rejoin)
      await socketHandlers['webrtc:peer-joined']({
        meetingId: 'meeting-123',
        userId: mockAttendee.id,
      });

      const secondPc = TestRTCPeerConnection.lastInstance;
      expect(secondPc).not.toBe(firstPc);

      secondPc.connectionState = 'connected';
      secondPc.onconnectionstatechange();
      await waitFor(() => {
        expect(statusBadge).toHaveAttribute('data-connection-state', 'connected');
      });

      // Stale callback from firstPc fires with 'failed'
      firstPc.connectionState = 'failed';
      staleCallback();

      // Active status should remain connected, unaffected by firstPc
      expect(statusBadge).toHaveAttribute('data-connection-state', 'connected');
    });

    it('Socket.IO reconnection rejoins meeting room without tearing down active media connections', async () => {
      const { pc } = await setupLiveRoomWithPeer();

      pc.connectionState = 'connected';
      pc.onconnectionstatechange();

      // Simulate Socket.IO reconnect
      socketHandlers['connect']();

      // Verified: meeting:join was called to restore signaling presence
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'meeting:join',
        { meetingId: 'meeting-123' },
        expect.any(Function)
      );

      // Verified: active media connection was NOT closed
      expect(pc.close).not.toHaveBeenCalled();
    });
  });

  describe('Milestone 5.3.2: Media Reliability, Device Failures, and Track Lifecycles', () => {
    let originalMediaDevices;
    let OriginalRTCPeerConnection;
    let OriginalRTCSessionDescription;
    let OriginalRTCIceCandidate;

    const createMockTrack = (kind = 'audio', enabled = true) => {
      const listeners = {};
      const track = {
        kind,
        enabled,
        readyState: 'live',
        stop: vi.fn(() => {
          track.readyState = 'ended';
        }),
        addEventListener: vi.fn((event, handler) => {
          listeners[event] = handler;
        }),
        removeEventListener: vi.fn((event) => {
          delete listeners[event];
        }),
        _triggerEnded: () => {
          track.readyState = 'ended';
          if (track.onended) track.onended();
          if (listeners['ended']) listeners['ended']();
        },
      };
      return track;
    };

    const createMockStream = (audio = true, video = true) => {
      const audioTrack = audio ? createMockTrack('audio') : null;
      const videoTrack = video ? createMockTrack('video') : null;
      const tracks = [audioTrack, videoTrack].filter(Boolean);
      return {
        _audioTrack: audioTrack,
        _videoTrack: videoTrack,
        getTracks: () => [...tracks],
        getAudioTracks: () => (audioTrack ? [audioTrack] : []),
        getVideoTracks: () => (videoTrack ? [videoTrack] : []),
        addTrack: vi.fn((track) => {
          tracks.push(track);
        }),
        removeTrack: vi.fn((track) => {
          const idx = tracks.indexOf(track);
          if (idx !== -1) tracks.splice(idx, 1);
        }),
      };
    };

    class MockRTCRtpSender {
      constructor(track, kind = track?.kind || 'audio') {
        this.track = track;
        this.kind = kind;
        this.replaceTrack = vi.fn().mockImplementation(async (newTrack) => {
          this.track = newTrack;
        });
      }
    }

    class MediaTestRTCPeerConnection {
      static lastInstance = null;
      static instances = [];

      constructor() {
        this.senders = [];
        this.connectionState = 'connected';
        this.iceConnectionState = 'connected';
        this.signalingState = 'stable';
        this.addTrack = vi.fn().mockImplementation((track) => {
          const sender = new MockRTCRtpSender(track, track.kind);
          this.senders.push(sender);
          return sender;
        });
        this.getSenders = vi.fn().mockImplementation(() => this.senders);
        this.createOffer = vi.fn().mockResolvedValue({ type: 'offer', sdp: 'v=0\r\noffer' });
        this.createAnswer = vi.fn().mockResolvedValue({ type: 'answer', sdp: 'v=0\r\nanswer' });
        this.setLocalDescription = vi.fn().mockResolvedValue(undefined);
        this.setRemoteDescription = vi.fn().mockResolvedValue(undefined);
        this.addIceCandidate = vi.fn().mockResolvedValue(undefined);
        this.close = vi.fn().mockImplementation(() => {
          this.connectionState = 'closed';
        });

        MediaTestRTCPeerConnection.lastInstance = this;
        MediaTestRTCPeerConnection.instances.push(this);
      }
    }

    class MockRTCSessionDescription {
      constructor(desc) {
        Object.assign(this, desc);
      }
    }

    class MockRTCIceCandidate {
      constructor(cand) {
        Object.assign(this, cand);
      }
    }

    const deviceListeners = {};
    const mockMediaDevices = {
      getUserMedia: vi.fn(),
      addEventListener: vi.fn((event, handler) => {
        deviceListeners[event] = handler;
      }),
      removeEventListener: vi.fn((event) => {
        delete deviceListeners[event];
      }),
      dispatchEvent: vi.fn((event) => {
        if (deviceListeners[event.type]) {
          deviceListeners[event.type](event);
        }
      }),
    };

    beforeEach(() => {
      mockMediaDevices.getUserMedia.mockReset();
      MediaTestRTCPeerConnection.lastInstance = null;
      MediaTestRTCPeerConnection.instances = [];
      originalMediaDevices = navigator.mediaDevices;
      OriginalRTCPeerConnection = globalThis.RTCPeerConnection;
      OriginalRTCSessionDescription = globalThis.RTCSessionDescription;
      OriginalRTCIceCandidate = globalThis.RTCIceCandidate;

      navigator.mediaDevices = mockMediaDevices;
      globalThis.RTCPeerConnection = MediaTestRTCPeerConnection;
      globalThis.RTCSessionDescription = MockRTCSessionDescription;
      globalThis.RTCIceCandidate = MockRTCIceCandidate;

      client.leaveMeeting.mockResolvedValue({ message: 'Left meeting' });
      client.joinMeeting.mockResolvedValue({});
      client.getMeetingParticipants.mockResolvedValue([]);
    });

    afterEach(() => {
      navigator.mediaDevices = originalMediaDevices;
      globalThis.RTCPeerConnection = OriginalRTCPeerConnection;
      globalThis.RTCSessionDescription = OriginalRTCSessionDescription;
      globalThis.RTCIceCandidate = OriginalRTCIceCandidate;
      cleanup();
    });

    const setupLiveRoom = async (extraParticipants = []) => {
      const liveMeeting = {
        _id: 'meeting-123',
        workspaceId: 'ws-1',
        title: 'Media Reliability Test',
        status: 'live',
        createdBy: mockUser.id,
      };

      const participants = [
        { userId: mockUser.id, name: mockUser.name, role: 'host' },
        ...extraParticipants.map((p) => ({
          userId: p.userId || p.id || p._id,
          name: p.name,
          role: p.role || 'participant',
        })),
      ];

      client.getMeeting.mockResolvedValue(liveMeeting);
      client.getMeetingParticipants.mockResolvedValue(participants);
      client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

      renderMeetingRoom('meeting-123', mockUser);

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
      });

      if (socketHandlers['meeting:presence']) {
        socketHandlers['meeting:presence']({
          meetingId: 'meeting-123',
          participants,
        });
      }
    };

    // 1. Microphone permission denied
    it('handles microphone permission denied cleanly with clear feedback and retry path', async () => {
      const deniedErr = new Error('Permission denied');
      deniedErr.name = 'NotAllowedError';

      const videoStream = createMockStream(false, true);

      // Combined fails -> audio-only fails with NotAllowedError -> video succeeds
      mockMediaDevices.getUserMedia.mockImplementation(async (opts) => {
        if (opts.audio && opts.video) throw deniedErr;
        if (opts.audio && !opts.video) throw deniedErr;
        if (opts.video && !opts.audio) return videoStream;
        throw new Error('Unexpected constraints');
      });

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('media-permission-alert')).toBeInTheDocument();
      });

      expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/microphone permission denied/i);
      expect(screen.getByTestId('local-mic-badge')).toHaveAttribute('data-media-state', 'denied');
      expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/unavailable/i);
      expect(screen.getByTestId('toggle-mic-btn')).toHaveTextContent(/retry mic/i);
    });

    // 2. Camera permission denied
    it('handles camera permission denied cleanly while preserving microphone access', async () => {
      const deniedErr = new Error('Permission denied');
      deniedErr.name = 'NotAllowedError';

      const audioStream = createMockStream(true, false);

      mockMediaDevices.getUserMedia.mockImplementation(async (opts) => {
        if (opts.audio && opts.video) throw deniedErr;
        if (opts.audio && !opts.video) return audioStream;
        if (opts.video && !opts.audio) throw deniedErr;
        throw new Error('Unexpected constraints');
      });

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('media-permission-alert')).toBeInTheDocument();
      });

      expect(screen.getByTestId('local-cam-badge')).toHaveAttribute('data-media-state', 'denied');
      expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: off/i);
      expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
      expect(screen.getByTestId('toggle-camera-btn')).toHaveTextContent(/retry camera/i);
    });

    // 3. Camera denied but microphone works (Audio-only fallback)
    it('enters audio-only mode when camera is denied but microphone works', async () => {
      const videoDeniedErr = new Error('Camera permission denied');
      videoDeniedErr.name = 'NotAllowedError';

      const audioStream = createMockStream(true, false);

      mockMediaDevices.getUserMedia.mockImplementation(async (opts) => {
        if (opts.audio && opts.video) throw videoDeniedErr;
        if (opts.audio && !opts.video) return audioStream;
        throw videoDeniedErr;
      });

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('audio-only-badge')).toBeInTheDocument();
      });

      expect(screen.getByTestId('audio-only-indicator')).toBeInTheDocument();
      expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
      expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: off/i);
      expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/audio-only mode/i);
    });

    // 4. Microphone denied but camera works
    it('continues in video-active mode when microphone is denied but camera works', async () => {
      const audioDeniedErr = new Error('Microphone permission denied');
      audioDeniedErr.name = 'NotAllowedError';

      const videoStream = createMockStream(false, true);

      mockMediaDevices.getUserMedia.mockImplementation(async (opts) => {
        if (opts.audio && opts.video) throw audioDeniedErr;
        if (opts.audio && !opts.video) throw audioDeniedErr;
        if (opts.video && !opts.audio) return videoStream;
        throw new Error('Unexpected');
      });

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('local-video-preview')).toBeInTheDocument();
      });

      expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
      expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/unavailable/i);
      expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/microphone permission denied/i);
    });

    // 5. Both devices unavailable
    it('handles both devices unavailable with an informative error without terminating room', async () => {
      const notFoundErr = new Error('No devices found');
      notFoundErr.name = 'NotFoundError';

      mockMediaDevices.getUserMedia.mockRejectedValue(notFoundErr);

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('media-permission-alert')).toBeInTheDocument();
      });

      expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/unavailable/i);
      expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/unavailable/i);
      expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/unavailable/i);
      expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
    });

    // 6. Camera track ends unexpectedly
    it('handles unexpected camera track ending by updating camera state and notifying user', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
      });

      // Fire unexpected ended event on the camera track
      fullStream._videoTrack._triggerEnded();

      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/unavailable/i);
      });

      expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/camera was disconnected/i);
      expect(screen.getByTestId('toggle-camera-btn')).toHaveTextContent(/retry camera/i);
    });

    // 7. Microphone track ends unexpectedly
    it('handles unexpected microphone track ending by updating audio state and notifying user', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
      });

      // Fire unexpected ended event on audio track
      fullStream._audioTrack._triggerEnded();

      await waitFor(() => {
        expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/unavailable/i);
      });

      expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/microphone was disconnected/i);
      expect(screen.getByTestId('toggle-mic-btn')).toHaveTextContent(/retry mic/i);
    });

    // 8. Camera retry succeeds after permission becomes available
    it('allows participant to retry camera access and successfully restores video preview', async () => {
      const deniedErr = new Error('Permission denied');
      deniedErr.name = 'NotAllowedError';

      const audioStream = createMockStream(true, false);
      const newVideoStream = createMockStream(false, true);

      mockMediaDevices.getUserMedia
        .mockRejectedValueOnce(deniedErr) // combined
        .mockResolvedValueOnce(audioStream) // fallback audio
        .mockResolvedValueOnce(newVideoStream); // retry video

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('toggle-camera-btn')).toHaveTextContent(/retry camera/i);
      });

      // Click Retry Camera
      fireEvent.click(screen.getByTestId('toggle-camera-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
        expect(screen.getByTestId('local-video-preview')).toBeInTheDocument();
      });

      expect(screen.queryByTestId('media-permission-alert')).toBeNull();
    });

    // 9. Audio-only participant enables video later without duplicate tracks
    it('allows audio-only participant to enable video later without duplicating connections or tracks', async () => {
      const deniedErr = new Error('Camera denied');
      deniedErr.name = 'NotAllowedError';

      const audioStream = createMockStream(true, false);
      const videoStream = createMockStream(false, true);

      mockMediaDevices.getUserMedia.mockImplementation(async (opts) => {
        if (opts.audio && opts.video) throw deniedErr;
        if (opts.audio && !opts.video) return audioStream;
        if (opts.video && !opts.audio) return videoStream;
        throw new Error('Unexpected');
      });

      await setupLiveRoom([mockAttendee]);

      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      await waitFor(() => {
        expect(screen.getByTestId(`webrtc-status-${mockAttendee.id}`)).toBeInTheDocument();
      });

      const pc = MediaTestRTCPeerConnection.lastInstance;
      expect(pc).toBeDefined();

      // Participant turns on video
      fireEvent.click(screen.getByTestId('toggle-camera-btn'));

      await waitFor(() => {
        expect(screen.queryByTestId('audio-only-badge')).toBeNull();
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
      });

      // Verify no duplicate peer connection instances created
      expect(MediaTestRTCPeerConnection.instances.length).toBe(1);
    });

    // 10. Device disconnect during a meeting (devicechange event)
    it('detects dead tracks on devicechange event and alerts the participant', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
      });

      // Mark track as ended physically
      fullStream._audioTrack.readyState = 'ended';

      // Dispatch devicechange event
      mockMediaDevices.dispatchEvent(new Event('devicechange'));

      await waitFor(() => {
        expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/unavailable/i);
        expect(screen.getByTestId('media-permission-alert')).toHaveTextContent(/disconnected/i);
      });
    });

    // 11. Multiple simultaneous retry attempts do not produce duplicate getUserMedia calls
    it('coalesces multiple concurrent retry calls into a single underlying getUserMedia invocation', async () => {
      let getUserMediaCallCount = 0;
      let resolvePromise;

      mockMediaDevices.getUserMedia.mockImplementation(() => {
        getUserMediaCallCount += 1;
        return new Promise((resolve) => {
          resolvePromise = resolve;
        });
      });

      const liveMeeting = {
        _id: 'meeting-123',
        workspaceId: 'ws-1',
        title: 'Concurrent Media Test',
        status: 'live',
        createdBy: mockUser.id,
      };

      client.getMeeting.mockResolvedValue(liveMeeting);
      client.getMeetingParticipants.mockResolvedValue([]);
      client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

      renderMeetingRoom('meeting-123', mockUser);

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
        expect(getUserMediaCallCount).toBe(1);
      });

      // Trigger parallel toggle clicks while request is in flight
      fireEvent.click(screen.getByTestId('toggle-camera-btn'));
      fireEvent.click(screen.getByTestId('toggle-camera-btn'));

      // Verify no extra call was made while first call was in flight
      expect(getUserMediaCallCount).toBe(1);

      // Now resolve the in-flight promise
      const stream = createMockStream(true, true);
      resolvePromise(stream);

      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
      });
    });

    // 12. Leaving during a pending media permission request safely stops tracks on resolve
    it('stops media tracks immediately if the user leaves while permission request was pending', async () => {
      let pendingResolve;
      const deferredPromise = new Promise((resolve) => {
        pendingResolve = resolve;
      });

      mockMediaDevices.getUserMedia.mockImplementation(() => deferredPromise);

      const liveMeeting = {
        _id: 'meeting-123',
        workspaceId: 'ws-1',
        title: 'Cancel On Leave Test',
        status: 'live',
        createdBy: mockUser.id,
      };

      client.getMeeting.mockResolvedValue(liveMeeting);
      client.getMeetingParticipants.mockResolvedValue([]);
      client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

      renderMeetingRoom('meeting-123', mockUser);

      await waitFor(() => {
        expect(screen.getByTestId('leave-meeting-btn')).toBeInTheDocument();
      });

      // User leaves before getUserMedia resolves
      fireEvent.click(screen.getByTestId('leave-meeting-btn'));

      // Permission prompt subsequently resolves
      const resolvedStream = createMockStream(true, true);
      pendingResolve(resolvedStream);

      await waitFor(() => {
        // Tracks must be stopped immediately to avoid hardware lock leaks
        expect(resolvedStream._audioTrack.stop).toHaveBeenCalled();
        expect(resolvedStream._videoTrack.stop).toHaveBeenCalled();
      });
    });

    // 13. Meeting ends while media is active stops all tracks
    it('stops active media tracks and resets states when host concludes the meeting', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('local-video-preview')).toBeInTheDocument();
      });

      // Conclude meeting
      socketHandlers['meeting:ended']({ meetingId: 'meeting-123' });

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-ended')).toBeInTheDocument();
      });

      expect(fullStream._audioTrack.stop).toHaveBeenCalled();
      expect(fullStream._videoTrack.stop).toHaveBeenCalled();
    });

    // 14. No duplicate tracks or peer connections after retries
    it('ensures no duplicate tracks or peer connections exist across retry cycles', async () => {
      const audioStream = createMockStream(true, false);
      const videoStream1 = createMockStream(false, true);
      const videoStream2 = createMockStream(false, true);

      mockMediaDevices.getUserMedia
        .mockResolvedValueOnce(audioStream)
        .mockResolvedValueOnce(videoStream1)
        .mockResolvedValueOnce(videoStream2);

      await setupLiveRoom([mockAttendee]);

      socketHandlers['webrtc:peer-joined']({
        meetingId: 'meeting-123',
        userId: mockAttendee.id,
      });

      await waitFor(() => {
        expect(screen.getByTestId(`webrtc-status-${mockAttendee.id}`)).toBeInTheDocument();
      });

      const pc = MediaTestRTCPeerConnection.lastInstance;

      // Turn on video attempt 1
      fireEvent.click(screen.getByTestId('toggle-camera-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
      });

      // Disconnect and retry attempt 2
      videoStream1._videoTrack._triggerEnded();
      await waitFor(() => {
        expect(screen.getByTestId('toggle-camera-btn')).toHaveTextContent(/retry camera/i);
      });

      fireEvent.click(screen.getByTestId('toggle-camera-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
      });

      // Verify peer connections remained single and no duplicate connection entries
      expect(MediaTestRTCPeerConnection.instances.length).toBe(1);
    });

    // 15. All media tracks stop after leaving
    it('stops all media tracks when participant leaves the meeting room', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('leave-meeting-btn')).toBeInTheDocument();
        expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
      });

      fireEvent.click(screen.getByTestId('leave-meeting-btn'));

      await waitFor(() => {
        expect(fullStream._audioTrack.stop).toHaveBeenCalled();
        expect(fullStream._videoTrack.stop).toHaveBeenCalled();
      });
    });
  });

  describe('Milestone 5.3.3: Meeting Lifecycle and Resource Cleanup', () => {
    let OriginalRTCPeerConnection;
    let OriginalRTCSessionDescription;
    let OriginalRTCIceCandidate;
    let originalMediaDevices;

    const createMockStream = (hasAudio = true, hasVideo = true) => {
      const tracks = [];
      let audioTrack = null;
      let videoTrack = null;

      if (hasAudio) {
        audioTrack = {
          id: `audio-${Math.random()}`,
          kind: 'audio',
          enabled: true,
          readyState: 'live',
          stop: vi.fn().mockImplementation(() => {
            audioTrack.readyState = 'ended';
          }),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        tracks.push(audioTrack);
      }

      if (hasVideo) {
        videoTrack = {
          id: `video-${Math.random()}`,
          kind: 'video',
          enabled: true,
          readyState: 'live',
          stop: vi.fn().mockImplementation(() => {
            videoTrack.readyState = 'ended';
          }),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        tracks.push(videoTrack);
      }

      return {
        _audioTrack: audioTrack,
        _videoTrack: videoTrack,
        getTracks: () => [...tracks],
        getAudioTracks: () => (audioTrack ? [audioTrack] : []),
        getVideoTracks: () => (videoTrack ? [videoTrack] : []),
        addTrack: vi.fn((t) => tracks.push(t)),
        removeTrack: vi.fn(),
      };
    };

    class LifecycleRTCPeerConnection {
      static lastInstance = null;
      static instances = [];

      constructor() {
        this.senders = [];
        this.connectionState = 'connected';
        this.iceConnectionState = 'connected';
        this.signalingState = 'stable';
        this.onconnectionstatechange = null;
        this.oniceconnectionstatechange = null;
        this.onicecandidate = null;
        this.ontrack = null;
        this.pendingCandidates = [];

        this.addTrack = vi.fn().mockImplementation((track) => {
          const sender = { track, replaceTrack: vi.fn() };
          this.senders.push(sender);
          return sender;
        });
        this.getSenders = vi.fn().mockImplementation(() => this.senders);
        this.createOffer = vi.fn().mockResolvedValue({ type: 'offer', sdp: 'v=0\r\noffer' });
        this.createAnswer = vi.fn().mockResolvedValue({ type: 'answer', sdp: 'v=0\r\nanswer' });
        this.setLocalDescription = vi.fn().mockResolvedValue(undefined);
        this.setRemoteDescription = vi.fn().mockResolvedValue(undefined);
        this.addIceCandidate = vi.fn().mockResolvedValue(undefined);
        this.close = vi.fn().mockImplementation(() => {
          this.connectionState = 'closed';
        });

        LifecycleRTCPeerConnection.lastInstance = this;
        LifecycleRTCPeerConnection.instances.push(this);
      }
    }

    class MockRTCSessionDescription {
      constructor(desc) {
        Object.assign(this, desc);
      }
    }

    class MockRTCIceCandidate {
      constructor(cand) {
        Object.assign(this, cand);
      }
    }

    const mockMediaDevices = {
      getUserMedia: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    beforeEach(() => {
      mockMediaDevices.getUserMedia.mockReset();
      LifecycleRTCPeerConnection.lastInstance = null;
      LifecycleRTCPeerConnection.instances = [];
      originalMediaDevices = navigator.mediaDevices;
      OriginalRTCPeerConnection = globalThis.RTCPeerConnection;
      OriginalRTCSessionDescription = globalThis.RTCSessionDescription;
      OriginalRTCIceCandidate = globalThis.RTCIceCandidate;

      navigator.mediaDevices = mockMediaDevices;
      globalThis.RTCPeerConnection = LifecycleRTCPeerConnection;
      globalThis.RTCSessionDescription = MockRTCSessionDescription;
      globalThis.RTCIceCandidate = MockRTCIceCandidate;

      client.leaveMeeting.mockResolvedValue({ message: 'Left meeting' });
      client.joinMeeting.mockResolvedValue({});
      client.getMeetingParticipants.mockResolvedValue([]);
    });

    afterEach(() => {
      navigator.mediaDevices = originalMediaDevices;
      globalThis.RTCPeerConnection = OriginalRTCPeerConnection;
      globalThis.RTCSessionDescription = OriginalRTCSessionDescription;
      globalThis.RTCIceCandidate = OriginalRTCIceCandidate;
      cleanup();
    });

    const setupLiveRoom = async (extraParticipants = [], currentUser = mockUser) => {
      const liveMeeting = {
        _id: 'meeting-123',
        workspaceId: 'ws-1',
        title: 'Lifecycle Cleanup Test',
        status: 'live',
        createdBy: mockUser.id,
      };

      const participants = [
        {
          userId: currentUser.id,
          name: currentUser.name,
          role: currentUser.id === mockUser.id ? 'host' : 'participant',
        },
        ...extraParticipants.map((p) => ({
          userId: p.userId || p.id || p._id,
          name: p.name,
          role: p.role || 'participant',
        })),
      ];

      client.getMeeting.mockResolvedValue(liveMeeting);
      client.getMeetingParticipants.mockResolvedValue(participants);
      client.joinMeeting.mockResolvedValue({ meeting: liveMeeting });

      const renderResult = renderMeetingRoom('meeting-123', currentUser);

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
      });

      if (socketHandlers['meeting:presence']) {
        socketHandlers['meeting:presence']({
          meetingId: 'meeting-123',
          participants,
        });
      }

      return renderResult;
    };

    // 1. Participant leaving cleans up all resources
    it('handles participant leaving by stopping local tracks, closing peer connections, and emitting leave', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom([mockAttendee]);

      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      await waitFor(() => {
        expect(LifecycleRTCPeerConnection.lastInstance).toBeTruthy();
      });
      const pc = LifecycleRTCPeerConnection.lastInstance;

      fireEvent.click(screen.getByTestId('leave-meeting-btn'));

      await waitFor(() => {
        expect(client.leaveMeeting).toHaveBeenCalledWith('meeting-123');
        expect(mockSocket.emit).toHaveBeenCalledWith('meeting:leave', { meetingId: 'meeting-123' });
        expect(fullStream._audioTrack.stop).toHaveBeenCalled();
        expect(fullStream._videoTrack.stop).toHaveBeenCalled();
        expect(pc.close).toHaveBeenCalled();
      });
    });

    // 2. Host ending live meeting
    it('handles host ending live meeting by stopping local tracks, closing peer connections, and showing ended view', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      client.updateMeeting.mockResolvedValue({
        _id: 'meeting-123',
        workspaceId: 'ws-1',
        title: 'Lifecycle Cleanup Test',
        status: 'ended',
        endedAt: new Date().toISOString(),
      });

      await setupLiveRoom([mockAttendee], mockUser);

      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      const pc = LifecycleRTCPeerConnection.lastInstance;

      // Click end meeting button and confirm in modal
      fireEvent.click(screen.getByTestId('end-meeting-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('confirm-end-meeting-btn')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('confirm-end-meeting-btn'));

      await waitFor(() => {
        expect(client.updateMeeting).toHaveBeenCalledWith('meeting-123', { status: 'ended' });
        expect(fullStream._audioTrack.stop).toHaveBeenCalled();
        expect(fullStream._videoTrack.stop).toHaveBeenCalled();
        expect(pc.close).toHaveBeenCalled();
        expect(screen.getByTestId('meeting-room-ended')).toBeInTheDocument();
      });
    });

    // 3. Remote meeting termination via meeting:ended
    it('handles remote meeting termination via meeting:ended socket event by stopping tracks and closing peer connections', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom([mockAttendee]);

      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      const pc = LifecycleRTCPeerConnection.lastInstance;

      // Remote host ends the meeting
      socketHandlers['meeting:ended']({
        meetingId: 'meeting-123',
        endedAt: new Date().toISOString(),
      });

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-ended')).toBeInTheDocument();
      });

      expect(fullStream._audioTrack.stop).toHaveBeenCalled();
      expect(fullStream._videoTrack.stop).toHaveBeenCalled();
      expect(pc.close).toHaveBeenCalled();
    });

    // 4. Component unmount
    it('safely cleans up media tracks, closes peer connections, and triggers leave API on unmount', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      const renderResult = await setupLiveRoom([mockAttendee]);

      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      const pc = LifecycleRTCPeerConnection.lastInstance;

      // Unmount the component
      renderResult.unmount();

      expect(fullStream._audioTrack.stop).toHaveBeenCalled();
      expect(fullStream._videoTrack.stop).toHaveBeenCalled();
      expect(pc.close).toHaveBeenCalled();
      expect(client.leaveMeeting).toHaveBeenCalledWith('meeting-123');
    });

    // 5. In-flight media acquisition cancellation
    it('stops tracks immediately if user leaves while getUserMedia acquisition is in flight', async () => {
      let resolveGetUserMedia;
      const deferredPromise = new Promise((resolve) => {
        resolveGetUserMedia = resolve;
      });

      mockMediaDevices.getUserMedia.mockImplementation(() => deferredPromise);

      await setupLiveRoom();

      await waitFor(() => {
        expect(screen.getByTestId('leave-meeting-btn')).toBeInTheDocument();
      });

      // User leaves before media permissions prompt returns
      fireEvent.click(screen.getByTestId('leave-meeting-btn'));

      // Media prompt finally grants access
      const lateStream = createMockStream(true, true);
      resolveGetUserMedia(lateStream);

      await waitFor(() => {
        expect(lateStream._audioTrack.stop).toHaveBeenCalled();
        expect(lateStream._videoTrack.stop).toHaveBeenCalled();
      });
    });

    // 6. Cleanup during ICE recovery
    it('cancels active recovery timers and closes peer connection if meeting ends during ICE recovery', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom([mockAttendee]);

      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      const pc = LifecycleRTCPeerConnection.lastInstance;

      // Simulate disconnection triggering recovery grace period
      pc.connectionState = 'disconnected';
      pc.iceConnectionState = 'disconnected';
      if (pc.onconnectionstatechange) {
        pc.onconnectionstatechange();
      }

      await waitFor(() => {
        expect(screen.getByTestId(`webrtc-status-${mockAttendee.id}`)).toHaveTextContent(/disconnected/i);
        expect(screen.getByTestId(`signaling-status-${mockAttendee.id}`)).toHaveTextContent(/reconnecting/i);
      });

      // Host ends the meeting before recovery timer fires
      socketHandlers['meeting:ended']({
        meetingId: 'meeting-123',
      });

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-ended')).toBeInTheDocument();
        expect(pc.close).toHaveBeenCalled();
      });

      // Verify stray answer or candidate sent now does not trigger errors or recovery
      if (socketHandlers['webrtc:answer']) {
        expect(() => {
          socketHandlers['webrtc:answer']({
            meetingId: 'meeting-123',
            senderUserId: mockAttendee.id,
            answer: { type: 'answer', sdp: 'v=0' },
          });
        }).not.toThrow();
      }
    });

    // 7. Repeated join/leave operations
    it('supports repeated join and leave cycles without leaking peer connections or active tracks', async () => {
      const stream1 = createMockStream(true, true);
      const stream2 = createMockStream(true, true);

      mockMediaDevices.getUserMedia
        .mockResolvedValueOnce(stream1)
        .mockResolvedValueOnce(stream2);

      // Cycle 1: Join & leave
      const renderResult1 = await setupLiveRoom([mockAttendee]);
      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }
      expect(LifecycleRTCPeerConnection.instances.length).toBe(1);
      const pc1 = LifecycleRTCPeerConnection.instances[0];

      fireEvent.click(screen.getByTestId('leave-meeting-btn'));
      await waitFor(() => {
        expect(stream1._audioTrack.stop).toHaveBeenCalled();
        expect(stream1._videoTrack.stop).toHaveBeenCalled();
        expect(pc1.close).toHaveBeenCalled();
      });

      renderResult1.unmount();
      cleanup();

      // Cycle 2: Join again
      await setupLiveRoom([mockAttendee]);
      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      await waitFor(() => {
        expect(LifecycleRTCPeerConnection.instances.length).toBe(2);
      });
      const pc2 = LifecycleRTCPeerConnection.instances[1];
      expect(pc2.connectionState).toBe('connected');
      expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
    });

    // 8. Presence deduplication and departed peer protection
    it('deduplicates participants from presence events and rejects stray ICE candidates from departed peers', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom();

      // Send presence payload with duplicated participant ids
      if (socketHandlers['meeting:presence']) {
        socketHandlers['meeting:presence']({
          meetingId: 'meeting-123',
          participants: [
            { userId: mockUser.id, name: mockUser.name, role: 'host' },
            { userId: mockAttendee.id, name: mockAttendee.name, role: 'participant' },
            { userId: mockAttendee.id, name: mockAttendee.name, role: 'participant' },
          ],
        });
      }

      await waitFor(() => {
        const participantRows = screen.getByTestId('active-participants-list').children;
        // Host (Alex Host) + Sam Attendee = exactly 2 unique participant rows
        expect(participantRows.length).toBe(2);
      });

      // Peer leaves
      if (socketHandlers['webrtc:peer-left']) {
        socketHandlers['webrtc:peer-left']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      const instanceCountBefore = LifecycleRTCPeerConnection.instances.length;

      // Stray ICE candidate arrives for departed peer
      if (socketHandlers['webrtc:ice-candidate']) {
        await socketHandlers['webrtc:ice-candidate']({
          meetingId: 'meeting-123',
          senderUserId: mockAttendee.id,
          candidate: { candidate: 'candidate:stray 1 udp', sdpMid: '0', sdpMLineIndex: 0 },
        });
      }

      // No new peer connection instance was resurrected for departed peer
      expect(LifecycleRTCPeerConnection.instances.length).toBe(instanceCountBefore);
    });

    // 9. Rejoining active meeting
    it('allows rejoining an active meeting after leaving and restores full media functionality', async () => {
      const stream1 = createMockStream(true, true);
      const stream2 = createMockStream(true, true);

      mockMediaDevices.getUserMedia
        .mockResolvedValueOnce(stream1)
        .mockResolvedValueOnce(stream2);

      const renderResult = await setupLiveRoom([], mockAttendee);

      await waitFor(() => {
        expect(screen.getByTestId('leave-meeting-btn')).toBeInTheDocument();
      });

      // Attendee leaves
      fireEvent.click(screen.getByTestId('leave-meeting-btn'));
      await waitFor(() => {
        expect(client.leaveMeeting).toHaveBeenCalledWith('meeting-123');
      });

      renderResult.unmount();
      cleanup();

      // Re-enter room while still live
      await setupLiveRoom([], mockAttendee);

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
        expect(screen.getByTestId('local-mic-badge')).toHaveTextContent(/mic: on/i);
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent(/camera: on/i);
      });
    });

    // 10. Remote stream release on peer departure
    it('releases remote media tracks and cleans up remote video tile when remote peer departs', async () => {
      const fullStream = createMockStream(true, true);
      mockMediaDevices.getUserMedia.mockResolvedValue(fullStream);

      await setupLiveRoom([mockAttendee]);

      if (socketHandlers['webrtc:peer-joined']) {
        await socketHandlers['webrtc:peer-joined']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      const pc = LifecycleRTCPeerConnection.lastInstance;
      expect(pc).toBeTruthy();

      // Simulate remote track arriving
      const remoteStream = createMockStream(true, true);
      pc.ontrack({
        streams: [remoteStream],
        track: remoteStream._videoTrack,
      });

      await waitFor(() => {
        expect(screen.getByTestId(`remote-video-${mockAttendee.id}`)).toBeInTheDocument();
      });

      // Remote peer departs
      if (socketHandlers['webrtc:peer-left']) {
        socketHandlers['webrtc:peer-left']({
          meetingId: 'meeting-123',
          userId: mockAttendee.id,
        });
      }

      await waitFor(() => {
        expect(remoteStream._audioTrack.stop).toHaveBeenCalled();
        expect(remoteStream._videoTrack.stop).toHaveBeenCalled();
        expect(screen.queryByTestId(`remote-video-${mockAttendee.id}`)).toBeNull();
      });
    });
  });

  describe('Workspace Owner/Admin Role Parity inside Meeting Room', () => {
    it('allows a workspace owner who is not the meeting creator to start a scheduled meeting inside /meetings/:id', async () => {
      const scheduledByOther = {
        _id: 'meeting-role-owner',
        workspaceId: 'ws-1',
        title: 'Team Sync by Member',
        status: 'scheduled',
        scheduledStartAt: new Date(Date.now() + 3600000).toISOString(),
        createdBy: 'some-other-member-id',
        callerRole: 'owner',
        canManage: true,
      };
      client.getMeeting.mockResolvedValueOnce(scheduledByOther);
      client.updateMeeting.mockResolvedValueOnce({ ...scheduledByOther, status: 'live' });

      renderMeetingRoom('meeting-role-owner', mockAttendee);

      await waitFor(() => {
        expect(screen.getByTestId('start-meeting-now-btn')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('waiting-for-host-notice')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('start-meeting-now-btn'));

      await waitFor(() => {
        expect(client.updateMeeting).toHaveBeenCalledWith('meeting-role-owner', { status: 'live' });
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
      });
    });

    it('allows a workspace admin resolved via getWorkspace fallback to start and end a scheduled meeting', async () => {
      const scheduledByOther = {
        _id: 'meeting-role-admin',
        workspaceId: 'ws-admin-1',
        title: 'Design Critique',
        status: 'scheduled',
        scheduledStartAt: new Date(Date.now() + 3600000).toISOString(),
        createdBy: 'some-other-member-id',
      };
      client.getMeeting.mockResolvedValueOnce(scheduledByOther);
      client.getWorkspace.mockResolvedValueOnce({ _id: 'ws-admin-1', role: 'admin' });
      client.updateMeeting.mockResolvedValueOnce({ ...scheduledByOther, status: 'live' });

      renderMeetingRoom('meeting-role-admin', mockAttendee);

      await waitFor(() => {
        expect(screen.getByTestId('start-meeting-now-btn')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('start-meeting-now-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
        expect(screen.getByTestId('end-meeting-btn')).toBeInTheDocument();
      });
    });

    it('keeps non-host regular workspace members on the waiting screen for scheduled meetings', async () => {
      const scheduledByOther = {
        _id: 'meeting-role-member',
        workspaceId: 'ws-1',
        title: 'Host-Only Start Meeting',
        status: 'scheduled',
        scheduledStartAt: new Date(Date.now() + 3600000).toISOString(),
        createdBy: 'host-user-1',
        callerRole: 'member',
        canManage: false,
      };
      client.getMeeting.mockResolvedValueOnce(scheduledByOther);

      renderMeetingRoom('meeting-role-member', mockAttendee);

      await waitFor(() => {
        expect(screen.getByTestId('waiting-for-host-notice')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('start-meeting-now-btn')).not.toBeInTheDocument();
    });
  });

  describe('WebRTC Screen Sharing', () => {
    class ScreenShareRTCPeerConnection {
      static instances = [];
      static reset() {
        ScreenShareRTCPeerConnection.instances = [];
      }

      constructor() {
        this.localDescription = null;
        this.remoteDescription = null;
        this.connectionState = 'connected';
        this.iceConnectionState = 'connected';
        this.signalingState = 'stable';
        this.senders = [];
        this.onicecandidate = null;
        this.onconnectionstatechange = null;
        this.oniceconnectionstatechange = null;
        this.ontrack = null;
        this.addTrack = vi.fn((track) => {
          const sender = {
            track,
            replaceTrack: vi.fn(async (nextTrack) => {
              sender.track = nextTrack;
            }),
          };
          this.senders.push(sender);
          return sender;
        });
        this.getSenders = vi.fn(() => this.senders);
        this.createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'screen-offer-sdp' }));
        this.createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'screen-answer-sdp' }));
        this.setLocalDescription = vi.fn(async (desc) => {
          this.localDescription = desc;
        });
        this.setRemoteDescription = vi.fn(async (desc) => {
          this.remoteDescription = desc;
        });
        this.addIceCandidate = vi.fn(async () => {});
        this.close = vi.fn();
        ScreenShareRTCPeerConnection.instances.push(this);
      }
    }

    function createCameraMicStream() {
      const audioTrack = { kind: 'audio', enabled: true, readyState: 'live', stop: vi.fn(), onended: null };
      const videoTrack = { kind: 'video', enabled: true, readyState: 'live', stop: vi.fn(), onended: null };
      const tracks = [audioTrack, videoTrack];
      return {
        getAudioTracks: () => [audioTrack],
        getVideoTracks: () => [videoTrack],
        getTracks: () => [...tracks],
        _audioTrack: audioTrack,
        _videoTrack: videoTrack,
      };
    }

    function createDisplayStream() {
      const screenTrack = {
        kind: 'video',
        enabled: true,
        readyState: 'live',
        stop: vi.fn(() => {
          screenTrack.readyState = 'ended';
        }),
        onended: null,
        addEventListener: vi.fn((evt, cb) => {
          if (evt === 'ended') screenTrack._endedListener = cb;
        }),
        removeEventListener: vi.fn(),
      };
      return {
        getVideoTracks: () => [screenTrack],
        getTracks: () => [screenTrack],
        _screenTrack: screenTrack,
      };
    }

    const originalRTC = globalThis.RTCPeerConnection;
    const originalMediaDevices = navigator.mediaDevices;

    beforeEach(() => {
      ScreenShareRTCPeerConnection.reset();
      globalThis.RTCPeerConnection = ScreenShareRTCPeerConnection;
      socketHandlers = {};
    });

    afterEach(() => {
      globalThis.RTCPeerConnection = originalRTC;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: originalMediaDevices,
      });
    });

    function setupLiveScreenMeeting(currentUser = mockUser, { withDisplayMedia = true } = {}) {
      const camStream = createCameraMicStream();
      const displayStream = createDisplayStream();
      const getUserMediaMock = vi.fn().mockResolvedValue(camStream);
      const getDisplayMediaMock = vi.fn().mockResolvedValue(displayStream);

      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: withDisplayMedia
          ? { getUserMedia: getUserMediaMock, getDisplayMedia: getDisplayMediaMock }
          : { getUserMedia: getUserMediaMock },
      });

      const liveMeeting = {
        _id: 'meeting-screen-1',
        workspaceId: 'ws-1',
        title: 'Screen Share Room',
        status: 'live',
        createdBy: mockUser.id,
      };
      client.getMeeting.mockResolvedValue(liveMeeting);
      client.joinMeeting.mockResolvedValue({
        meeting: liveMeeting,
        participant: { userId: currentUser.id, name: currentUser.name, role: 'host' },
      });
      client.getMeetingParticipants.mockResolvedValue([
        { userId: currentUser.id, name: currentUser.name, role: 'host' },
      ]);

      const utils = renderMeetingRoom('meeting-screen-1', currentUser);
      return { ...utils, camStream, displayStream, getDisplayMediaMock };
    }

    it('disables Share Screen button when getDisplayMedia is unavailable', async () => {
      setupLiveScreenMeeting(mockUser, { withDisplayMedia: false });

      const shareBtn = await screen.findByTestId('toggle-screen-share-btn');
      expect(shareBtn).toBeDisabled();
      expect(shareBtn).toHaveTextContent(/share screen/i);
    });

    it('starts screen sharing, updates peer video sender, and renders local presenter stage', async () => {
      const { displayStream, getDisplayMediaMock } = setupLiveScreenMeeting(mockUser);

      await waitFor(() => {
        expect(screen.getByTestId('toggle-screen-share-btn')).toBeEnabled();
        expect(socketHandlers['webrtc:peer-joined']).toBeDefined();
      });

      // Connect a peer before starting screen share
      await socketHandlers['webrtc:peer-joined']({
        meetingId: 'meeting-screen-1',
        userId: mockAttendee.id,
      });

      const pc = ScreenShareRTCPeerConnection.instances[0];
      expect(pc).toBeDefined();

      fireEvent.click(screen.getByTestId('toggle-screen-share-btn'));

      await waitFor(() => {
        expect(getDisplayMediaMock).toHaveBeenCalledWith({ video: true, audio: false });
        expect(screen.getByTestId('screen-share-stage')).toBeInTheDocument();
        expect(screen.getByTestId('screen-share-banner')).toHaveTextContent(/you are sharing your screen/i);
        expect(screen.getByTestId('local-screen-preview')).toBeInTheDocument();
        expect(screen.getByTestId('toggle-screen-share-btn')).toHaveTextContent(/stop sharing/i);
      });

      const videoSender = pc.senders.find((s) => s.track === displayStream._screenTrack);
      expect(videoSender).toBeDefined();
      expect(mockSocket.emit).toHaveBeenCalledWith('webrtc:screen-share-started', {
        meetingId: 'meeting-screen-1',
      });
    });

    it('handles getDisplayMedia permission denial non-fatally without dropping meeting', async () => {
      const { getDisplayMediaMock } = setupLiveScreenMeeting(mockUser);
      const deniedErr = new Error('Permission denied by user');
      deniedErr.name = 'NotAllowedError';
      getDisplayMediaMock.mockRejectedValueOnce(deniedErr);

      const shareBtn = await screen.findByTestId('toggle-screen-share-btn');
      await waitFor(() => expect(shareBtn).toBeEnabled());

      fireEvent.click(shareBtn);

      await waitFor(() => {
        expect(screen.getByTestId('screen-share-error-alert')).toBeInTheDocument();
        expect(screen.getByTestId('screen-share-error-message')).toHaveTextContent(/denied or cancelled/i);
      });
      expect(screen.queryByTestId('screen-share-stage')).not.toBeInTheDocument();
      expect(screen.getByTestId('meeting-room-live-layout')).toBeInTheDocument();
    });

    it('renders remote presenter stage when peer shares screen and clears when stopped', async () => {
      setupLiveScreenMeeting(mockUser);

      await waitFor(() => {
        expect(socketHandlers['webrtc:peer-joined']).toBeDefined();
        expect(socketHandlers['webrtc:screen-share-started']).toBeDefined();
        expect(socketHandlers['webrtc:screen-share-stopped']).toBeDefined();
      });

      await socketHandlers['webrtc:peer-joined']({
        meetingId: 'meeting-screen-1',
        userId: mockAttendee.id,
      });

      const pc = ScreenShareRTCPeerConnection.instances[0];
      const remoteScreenStream = createCameraMicStream();
      pc.ontrack({
        streams: [remoteScreenStream],
        track: remoteScreenStream._videoTrack,
      });

      socketHandlers['webrtc:screen-share-started']({
        meetingId: 'meeting-screen-1',
        userId: mockAttendee.id,
        name: mockAttendee.name,
      });

      await waitFor(() => {
        expect(screen.getByTestId('screen-share-stage')).toBeInTheDocument();
        expect(screen.getByTestId('screen-share-banner')).toHaveTextContent(`${mockAttendee.name} is sharing their screen`);
        expect(screen.getByTestId(`remote-screen-video-${mockAttendee.id}`)).toBeInTheDocument();
      });

      socketHandlers['webrtc:screen-share-stopped']({
        meetingId: 'meeting-screen-1',
        userId: mockAttendee.id,
      });

      await waitFor(() => {
        expect(screen.queryByTestId('screen-share-stage')).not.toBeInTheDocument();
      });
    });

    it('stops screen share on native browser track ended event and restores prior muted camera state', async () => {
      const { camStream, displayStream } = setupLiveScreenMeeting(mockUser);

      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent('Camera: On');
        expect(socketHandlers['webrtc:peer-joined']).toBeDefined();
      });

      // Turn camera off first before starting screen share
      fireEvent.click(screen.getByTestId('toggle-camera-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent('Camera: Off');
      });

      await socketHandlers['webrtc:peer-joined']({
        meetingId: 'meeting-screen-1',
        userId: mockAttendee.id,
      });
      const pc = ScreenShareRTCPeerConnection.instances[0];

      fireEvent.click(screen.getByTestId('toggle-screen-share-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('screen-share-stage')).toBeInTheDocument();
      });

      // Simulate browser native "Stop sharing" button firing track ended
      displayStream._screenTrack._endedListener();

      await waitFor(() => {
        expect(screen.queryByTestId('screen-share-stage')).not.toBeInTheDocument();
        expect(displayStream._screenTrack.stop).toHaveBeenCalled();
        expect(mockSocket.emit).toHaveBeenCalledWith('webrtc:screen-share-stopped', {
          meetingId: 'meeting-screen-1',
        });
        // Prior camera muted state is preserved after screen sharing ends
        expect(screen.getByTestId('local-cam-badge')).toHaveTextContent('Camera: Off');
        expect(camStream._videoTrack.enabled).toBe(false);
        const videoSender = pc.senders.find((s) => s._syncoraVideoSender);
        expect(videoSender.track).toBe(camStream._videoTrack);
      });
    });

    it('stops active screen share tracks cleanly on leave/unmount', async () => {
      const { displayStream, unmount } = setupLiveScreenMeeting(mockUser);

      await waitFor(() => {
        expect(screen.getByTestId('toggle-screen-share-btn')).toBeEnabled();
      });

      fireEvent.click(screen.getByTestId('toggle-screen-share-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('screen-share-stage')).toBeInTheDocument();
      });

      unmount();
      expect(displayStream._screenTrack.stop).toHaveBeenCalled();
    });
  });
});
