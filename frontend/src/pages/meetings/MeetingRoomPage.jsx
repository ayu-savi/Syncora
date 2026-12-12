import { useState, useRef, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useMeetingRoom } from '../../hooks/useMeetingRoom.js';
import { useAuth } from '../../state/AuthContext.jsx';
import MeetingArtifactsPanel from '../../components/meeting/MeetingArtifactsPanel.jsx';
import MeetingIntelligencePanel from '../../components/meeting/MeetingIntelligencePanel.jsx';

function MediaStreamVideo({ stream, isMuted = false, testId, className }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return undefined;

    if (stream) {
      videoEl.srcObject = stream;
      const playPromise = videoEl.play?.();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    } else {
      videoEl.srcObject = null;
    }

    return () => {
      videoEl.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={isMuted}
      data-testid={testId}
      className={className || 'participant-tile__video'}
    />
  );
}

export default function MeetingRoomPage() {
  const { meetingId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [showEndModal, setShowEndModal] = useState(false);
  const [showArtifactsPanel, setShowArtifactsPanel] = useState(false);
  const [showIntelligencePanel, setShowIntelligencePanel] = useState(false);
  const [transcriptEnabledOverride, setTranscriptEnabledOverride] = useState(null);

  const {
    meeting,
    participants,
    isLoading,
    error,
    isEnded,
    isScheduled,
    isHost,
    isCreator,
    isStarting,
    isEnding,
    currentUserId,
    localStream,
    localScreenStream = null,
    isScreenSharing = false,
    activeScreenSharer = null,
    screenShareError = null,
    canShareScreen = false,
    remoteStreams = {},
    peerConnectionStates = {},
    peerSignalingStates = {},
    isAudioMuted,
    isVideoMuted,
    audioState = 'inactive',
    videoState = 'inactive',
    isAudioOnly = false,
    mediaError,
    toggleAudio,
    toggleVideo,
    startScreenShare,
    stopScreenShare,
    retryAudio,
    retryVideo,
    retryMedia,
    handleStartMeeting,
    handleEndMeeting,
    handleLeaveMeeting,
  } = useMeetingRoom(meetingId);

  async function onLeaveClick() {
    await handleLeaveMeeting();
    if (meeting?.workspaceId) {
      navigate(`/workspaces/${meeting.workspaceId}/meetings`, { replace: true });
    } else {
      navigate('/workspaces', { replace: true });
    }
  }

  async function onConfirmEnd() {
    await handleEndMeeting();
    setShowEndModal(false);
  }

  // 1. Loading State
  if (isLoading) {
    return (
      <div className="meeting-room-layout" data-testid="meeting-room-loading-layout">
        <div className="meeting-room__center-card" data-testid="meeting-room-loading">
          <h2>Joining meeting…</h2>
          <p>Connecting to Syncora meeting room session.</p>
        </div>
      </div>
    );
  }

  // 2. Error / Unauthorized / 404 State
  if (error || !meeting) {
    return (
      <div className="meeting-room-layout" data-testid="meeting-room-error-layout">
        <div className="meeting-room__center-card" role="alert" data-testid="meeting-room-error">
          <h2>Access Denied</h2>
          <p>{error || 'This meeting could not be found or you do not have access to it.'}</p>
          <Link to="/workspaces" className="workspace-action" data-testid="back-to-workspaces-btn">
            Return to Workspaces
          </Link>
        </div>
      </div>
    );
  }

  const workspaceReturnUrl = meeting.workspaceId
    ? `/workspaces/${meeting.workspaceId}/meetings`
    : '/workspaces';

  // 3. Ended State
  if (isEnded) {
    return (
      <div className="meeting-room-layout" data-testid="meeting-room-ended-layout">
        <header className="meeting-room__top-bar">
          <div className="meeting-room__top-bar-left">
            <h1 className="meeting-room__title">{meeting.title}</h1>
            <span className="meeting-status-pill meeting-status-pill--ended">Ended</span>
          </div>
          <div className="meeting-room__top-bar-actions">
            <button
              type="button"
              className="workspace-action workspace-action--sm workspace-action--secondary"
              onClick={() => setShowIntelligencePanel((prev) => !prev)}
              aria-expanded={showIntelligencePanel}
              data-testid="toggle-meeting-intelligence-btn"
            >
              {showIntelligencePanel ? 'Hide AI Intelligence' : 'AI Intelligence'}
            </button>
            <Link to={workspaceReturnUrl} className="workspace-action workspace-action--sm workspace-action--secondary">
              Exit
            </Link>
          </div>
        </header>

        <div className="meeting-room__content">
          <div className="meeting-room__stage">
            <div className="meeting-room__center-card" data-testid="meeting-room-ended">
              <h2>This meeting has ended</h2>
              <p>The host or team concluded this session.</p>
              {meeting.endedAt && (
                <p style={{ fontSize: '11px', color: '#7a8c82' }}>
                  Ended at: {new Date(meeting.endedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </p>
              )}
              <Link
                to={workspaceReturnUrl}
                className="workspace-action workspace-action--primary"
                data-testid="return-to-workspace-btn"
              >
                Return to Workspace Meetings
              </Link>
            </div>
          </div>

          {showIntelligencePanel && (
            <aside
              className="meeting-room__artifacts-drawer"
              aria-label="AI meeting intelligence"
              data-testid="meeting-room-intelligence-drawer"
            >
              <MeetingIntelligencePanel
                meetingId={meetingId}
                workspaceId={String(meeting?.workspaceId?._id || meeting?.workspaceId || '')}
                initialTranscriptEnabled={
                  transcriptEnabledOverride !== null
                    ? transcriptEnabledOverride
                    : meeting?.transcriptEnabled
                }
                canManageTranscript={Boolean(isHost || isCreator)}
                variant="drawer"
                onClose={() => setShowIntelligencePanel(false)}
                onTranscriptEnabledChange={(enabled) => setTranscriptEnabledOverride(enabled)}
              />
            </aside>
          )}
        </div>
      </div>
    );
  }

  // 4. Scheduled State (Waiting for host or ready to start)
  if (isScheduled) {
    const scheduledTime = meeting.scheduledStartAt
      ? new Date(meeting.scheduledStartAt).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'the scheduled time';

    return (
      <div className="meeting-room-layout" data-testid="meeting-room-scheduled-layout">
        <header className="meeting-room__top-bar">
          <div className="meeting-room__top-bar-left">
            <h1 className="meeting-room__title">{meeting.title}</h1>
            <span className="meeting-status-pill meeting-status-pill--scheduled">Scheduled</span>
          </div>
          <Link to={workspaceReturnUrl} className="workspace-action workspace-action--sm workspace-action--secondary">
            Back
          </Link>
        </header>

        <div className="meeting-room__stage">
          <div className="meeting-room__center-card" data-testid="meeting-room-scheduled">
            <h2>{meeting.title}</h2>
            <p>This meeting is scheduled for {scheduledTime}.</p>

            {isHost ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%' }}>
                <p style={{ fontSize: '12px', color: '#8fa096' }}>
                  {isCreator
                    ? 'You are the host. You can start this meeting now for your team.'
                    : 'You are a workspace admin. You can start this meeting now for your team.'}
                </p>
                <button
                  type="button"
                  className="workspace-action workspace-action--primary"
                  onClick={handleStartMeeting}
                  disabled={isStarting}
                  data-testid="start-meeting-now-btn"
                >
                  {isStarting ? 'Starting meeting…' : 'Start Meeting Now'}
                </button>
              </div>
            ) : (
              <p className="workspace-notice" data-testid="waiting-for-host-notice">
                Waiting for the host to start the meeting.
              </p>
            )}

            <Link
              to={workspaceReturnUrl}
              className="workspace-action workspace-action--secondary"
              data-testid="return-to-workspace-btn"
            >
              Return to Workspace Meetings
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 5. Live Meeting State
  const activeParticipants = participants.length > 0
    ? participants
    : [
        {
          userId: currentUserId,
          _id: currentUserId,
          name: user?.name || 'You',
          email: user?.email || '',
          role: isCreator ? 'host' : 'participant',
          color: '#16a34a',
        },
      ];

  const isLocalPresenter = Boolean(
    isScreenSharing ||
      (activeScreenSharer && currentUserId && String(activeScreenSharer.userId) === String(currentUserId)),
  );
  const screenStageStream = isLocalPresenter
    ? localScreenStream
    : activeScreenSharer
    ? remoteStreams[String(activeScreenSharer.userId)] || null
    : null;
  const screenPresenterName = isLocalPresenter
    ? user?.name || 'You'
    : activeScreenSharer?.name || 'Participant';

  return (
    <div className="meeting-room-layout" data-testid="meeting-room-live-layout">
      {/* Top Navigation Bar */}
      <header className="meeting-room__top-bar" data-testid="meeting-room-header">
        <div className="meeting-room__top-bar-left">
          <h1 className="meeting-room__title" data-testid="meeting-room-title">
            {meeting.title}
          </h1>
          <span className="meeting-status-pill meeting-status-pill--live" data-testid="meeting-room-live-pill">
            <span className="meeting-status-dot" aria-hidden="true" />
            Live
          </span>
          {isAudioOnly && (
            <span className="meeting-status-pill meeting-status-pill--audio-only" data-testid="audio-only-indicator">
              Audio Only
            </span>
          )}
          <span style={{ fontSize: '12px', color: '#8fa096' }} data-testid="meeting-participant-count">
            {activeParticipants.length} {activeParticipants.length === 1 ? 'participant' : 'participants'}
          </span>
          {activeParticipants.length > 1 && (
            <span className="meeting-room__signaling-mesh" data-testid="signaling-mesh-indicator">
              Signaling: Active
            </span>
          )}
        </div>

        <div className="meeting-room__top-bar-actions">
          <button
            type="button"
            className="workspace-action workspace-action--sm workspace-action--secondary"
            onClick={() => {
              setShowIntelligencePanel(false);
              setShowArtifactsPanel((prev) => !prev);
            }}
            aria-expanded={showArtifactsPanel}
            data-testid="toggle-meeting-artifacts-btn"
          >
            {showArtifactsPanel ? 'Hide Notes & Tasks' : 'Notes & Tasks'}
          </button>

          <button
            type="button"
            className="workspace-action workspace-action--sm workspace-action--secondary"
            onClick={() => {
              setShowArtifactsPanel(false);
              setShowIntelligencePanel((prev) => !prev);
            }}
            aria-expanded={showIntelligencePanel}
            data-testid="toggle-meeting-intelligence-btn"
          >
            {showIntelligencePanel ? 'Hide AI Intelligence' : 'AI Intelligence'}
          </button>

          {isHost && (
            <button
              type="button"
              className="workspace-action workspace-action--sm workspace-action--danger"
              onClick={() => setShowEndModal(true)}
              disabled={isEnding}
              data-testid="end-meeting-btn"
            >
              End Meeting
            </button>
          )}

          <button
            type="button"
            className="workspace-action workspace-action--sm workspace-action--secondary"
            onClick={onLeaveClick}
            data-testid="leave-meeting-btn"
          >
            Leave
          </button>
        </div>
      </header>

      {/* Meeting Room Main Workspace */}
      <div className="meeting-room__content">
        {/* Main Stage Grid */}
        <main className="meeting-room__stage" data-testid="meeting-stage">
          {/* Media Permission / Hardware Alert Banner */}
          {mediaError && (
            <div className="meeting-media-alert" role="alert" data-testid="media-permission-alert">
              <span data-testid="media-error-message">⚠️ {mediaError}</span>
              <button
                type="button"
                className="meeting-media-alert__retry-btn"
                onClick={retryMedia}
                data-testid="retry-media-btn"
              >
                Retry Media
              </button>
            </div>
          )}

          {/* Screen Share Error Banner */}
          {screenShareError && (
            <div className="meeting-media-alert" role="alert" data-testid="screen-share-error-alert">
              <span data-testid="screen-share-error-message">⚠️ {screenShareError}</span>
            </div>
          )}

          {/* Active Screen Share Presenter Stage */}
          {(activeScreenSharer || (isScreenSharing && localScreenStream)) && (
            <section className="meeting-screen-stage" data-testid="screen-share-stage" aria-label="Shared screen presentation">
              <div className="meeting-screen-stage__banner" data-testid="screen-share-banner">
                <span>
                  🖥️{' '}
                  {isLocalPresenter
                    ? 'You are sharing your screen'
                    : `${screenPresenterName} is sharing their screen`}
                </span>
                {isLocalPresenter && (
                  <button
                    type="button"
                    className="meeting-screen-stage__stop-btn"
                    onClick={() => stopScreenShare?.()}
                    data-testid="banner-stop-screen-share-btn"
                  >
                    Stop Sharing
                  </button>
                )}
              </div>
              {screenStageStream ? (
                <div className="meeting-screen-stage__video-wrap">
                  <MediaStreamVideo
                    stream={screenStageStream}
                    isMuted={true}
                    testId={
                      isLocalPresenter
                        ? 'local-screen-preview'
                        : `remote-screen-video-${activeScreenSharer.userId}`
                    }
                    className="meeting-screen-stage__video"
                  />
                </div>
              ) : (
                <p className="meeting-screen-stage__connecting" data-testid="screen-share-connecting">
                  Connecting screen share stream…
                </p>
              )}
            </section>
          )}

          <div className="meeting-room__grid" data-testid="participant-grid">
            {activeParticipants.map((p) => {
              const participantId = String(p.userId || p._id || p.id);
              const isSelf = participantId === String(currentUserId);
              const isParticipantHost = p.role === 'host' || String(meeting.createdBy?._id || meeting.createdBy) === participantId;
              const remoteStream = !isSelf ? remoteStreams[participantId] : null;

              return (
                <div
                  className="participant-tile"
                  key={participantId || p.socketId}
                  data-testid={`participant-tile-${participantId}`}
                >
                  {/* Media Preview / Video Element */}
                  {isSelf ? (
                    localStream && !isVideoMuted && videoState === 'active' ? (
                      <div className="participant-tile__video-wrapper">
                        <MediaStreamVideo
                          stream={localStream}
                          isMuted={true}
                          testId="local-video-preview"
                        />
                      </div>
                    ) : (
                      <div
                        className="participant-tile__avatar"
                        style={{ backgroundColor: p.color || '#2563eb' }}
                        aria-hidden="true"
                      >
                        {p.name?.[0]?.toUpperCase() || 'U'}
                      </div>
                    )
                  ) : remoteStream ? (
                    <div className="participant-tile__video-wrapper">
                      <MediaStreamVideo
                        stream={remoteStream}
                        isMuted={false}
                        testId={`remote-video-${participantId}`}
                      />
                    </div>
                  ) : (
                    <div
                      className="participant-tile__avatar"
                      style={{ backgroundColor: p.color || '#2563eb' }}
                      aria-hidden="true"
                    >
                      {p.name?.[0]?.toUpperCase() || 'U'}
                    </div>
                  )}

                  <span className="participant-tile__name">
                    {p.name} {isSelf && '(You)'}
                  </span>

                  <div className="participant-tile__badges">
                    <span className={`attendance-role-pill attendance-role-pill--${isParticipantHost ? 'host' : 'attendee'}`}>
                      {isParticipantHost ? 'Host' : 'Attendee'}
                    </span>
                    <span className="attendance-active-badge">
                      <span className="meeting-status-dot" aria-hidden="true" /> Connected
                    </span>
                    {activeScreenSharer && String(activeScreenSharer.userId) === participantId && (
                      <span
                        className="media-track-badge media-track-badge--sharing"
                        data-testid={`sharing-badge-${participantId}`}
                      >
                        Sharing Screen
                      </span>
                    )}

                    {/* Local Track Status Badges */}
                    {isSelf && (
                      <>
                        {isAudioOnly && (
                          <span className="media-track-badge media-track-badge--audio-only" data-testid="audio-only-badge">
                            Audio Only
                          </span>
                        )}
                        <span
                          className={`media-track-badge ${audioState === 'unavailable' || audioState === 'denied' || isAudioMuted ? 'media-track-badge--off' : ''}`}
                          data-testid="local-mic-badge"
                          data-media-state={audioState}
                        >
                          {audioState === 'active'
                            ? 'Mic: On'
                            : audioState === 'muted'
                            ? 'Mic: Muted'
                            : audioState === 'denied'
                            ? 'Mic: Unavailable (Denied)'
                            : audioState === 'unavailable'
                            ? 'Mic: Unavailable'
                            : isAudioMuted
                            ? 'Mic: Muted'
                            : 'Mic: On'}
                        </span>
                        <span
                          className={`media-track-badge ${videoState === 'unavailable' || videoState === 'denied' || isVideoMuted ? 'media-track-badge--off' : ''}`}
                          data-testid="local-cam-badge"
                          data-media-state={videoState}
                        >
                          {videoState === 'active'
                            ? 'Camera: On'
                            : videoState === 'denied'
                            ? 'Camera: Off (Denied)'
                            : videoState === 'unavailable'
                            ? 'Camera: Off (Unavailable)'
                            : isVideoMuted
                            ? 'Camera: Off'
                            : 'Camera: On'}
                        </span>
                      </>
                    )}

                    {/* Remote Peer Signaling & WebRTC Connection Status Badges */}
                    {!isSelf && (
                      <>
                        <span
                          className={`signaling-badge signaling-badge--${peerSignalingStates[participantId] || 'connecting'}`}
                          data-testid={`signaling-status-${participantId}`}
                          data-signaling-state={peerSignalingStates[participantId] || 'connecting'}
                        >
                          Signaling: {peerSignalingStates[participantId] || 'connecting'}
                        </span>
                        <span
                          className={`signaling-badge signaling-badge--${peerConnectionStates[participantId] || 'connecting'}`}
                          data-testid={`webrtc-status-${participantId}`}
                          data-connection-state={peerConnectionStates[participantId] || 'connecting'}
                        >
                          WebRTC: {peerConnectionStates[participantId] || 'connecting'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {activeParticipants.length === 1 && (
            <p style={{ marginTop: '20px', fontSize: '13px', color: '#7a8c82' }} data-testid="alone-notice">
              You are the only one in this meeting room right now.
            </p>
          )}

          {/* Real Media Controls (Mute Mic, Turn Off/On Camera) */}
          <div className="meeting-room__controls" data-testid="meeting-media-controls">
            <button
              type="button"
              className={`meeting-control-btn ${audioState !== 'active' ? 'meeting-control-btn--off' : ''}`}
              onClick={toggleAudio}
              data-testid="toggle-mic-btn"
              title={
                audioState === 'denied' || audioState === 'unavailable'
                  ? 'Retry microphone access'
                  : isAudioMuted
                  ? 'Unmute microphone'
                  : 'Mute microphone'
              }
            >
              {audioState === 'denied' || audioState === 'unavailable'
                ? '🎤 Retry Mic'
                : isAudioMuted
                ? '🔇 Unmute'
                : '🎤 Mute'}
            </button>

            <button
              type="button"
              className={`meeting-control-btn ${videoState !== 'active' ? 'meeting-control-btn--off' : ''}`}
              onClick={toggleVideo}
              data-testid="toggle-camera-btn"
              title={
                videoState === 'denied' || videoState === 'unavailable'
                  ? 'Retry camera access'
                  : isVideoMuted
                  ? 'Turn on camera'
                  : 'Turn off camera'
              }
            >
              {videoState === 'denied' || videoState === 'unavailable'
                ? '📹 Retry Camera'
                : isVideoMuted
                ? '📹 Camera On'
                : '📷 Camera Off'}
            </button>

            <button
              type="button"
              className={`meeting-control-btn ${isScreenSharing ? 'meeting-control-btn--sharing' : ''}`}
              onClick={() => (isScreenSharing ? stopScreenShare?.() : startScreenShare?.())}
              disabled={!canShareScreen && !isScreenSharing}
              data-testid="toggle-screen-share-btn"
              aria-pressed={isScreenSharing}
              title={
                !canShareScreen
                  ? 'Screen sharing is not supported in this browser'
                  : isScreenSharing
                  ? 'Stop sharing your screen'
                  : 'Share your screen'
              }
            >
              {isScreenSharing ? '🛑 Stop Sharing' : '🖥️ Share Screen'}
            </button>
          </div>
        </main>

        {/* Side Info & Participant Roster */}
        <aside className="meeting-room__sidebar" data-testid="meeting-sidebar">
          <div>
            <h3>Active Participants ({activeParticipants.length})</h3>
            <div className="meeting-room__participants-list" style={{ marginTop: '10px' }} data-testid="active-participants-list">
              {activeParticipants.map((p) => {
                const participantId = String(p.userId || p._id || p.id);
                return (
                  <div className="meeting-room__participant-row" key={participantId}>
                    <span>
                      {p.name} {participantId === String(currentUserId) && '(You)'}
                    </span>
                    <span className={`attendance-role-pill attendance-role-pill--${p.role === 'host' ? 'host' : 'attendee'}`}>
                      {p.role}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ marginTop: 'auto', paddingTop: '16px', borderTop: '1px solid #23332b' }}>
            <p style={{ fontSize: '11px', color: '#7a8c82', margin: '0 0 6px' }}>
              Workspace:
            </p>
            <Link
              to={workspaceReturnUrl}
              style={{ fontSize: '12px', color: '#a3b8ad', textDecoration: 'underline' }}
              data-testid="sidebar-workspace-link"
            >
              Open Workspace Meetings ↗
            </Link>
          </div>
        </aside>

        {showArtifactsPanel && (
          <aside
            className="meeting-room__artifacts-drawer"
            aria-label="Meeting notes and tasks"
            data-testid="meeting-room-artifacts-drawer"
          >
            <MeetingArtifactsPanel
              meetingId={meetingId}
              workspaceId={String(meeting?.workspaceId?._id || meeting?.workspaceId || '')}
              variant="drawer"
              onClose={() => setShowArtifactsPanel(false)}
            />
          </aside>
        )}

        {showIntelligencePanel && (
          <aside
            className="meeting-room__artifacts-drawer"
            aria-label="AI meeting intelligence"
            data-testid="meeting-room-intelligence-drawer"
          >
            <MeetingIntelligencePanel
              meetingId={meetingId}
              initialTranscriptEnabled={
                transcriptEnabledOverride !== null
                  ? transcriptEnabledOverride
                  : meeting?.transcriptEnabled
              }
              canManageTranscript={Boolean(isHost || isCreator)}
              variant="drawer"
              onClose={() => setShowIntelligencePanel(false)}
              onTranscriptEnabledChange={(enabled) => setTranscriptEnabledOverride(enabled)}
            />
          </aside>
        )}
      </div>

      {/* Host End Meeting Confirmation Modal */}
      {showEndModal && (
        <div
          className="meeting-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="end-meeting-title"
          data-testid="end-meeting-modal"
        >
          <div className="meeting-modal">
            <h3 id="end-meeting-title">End Meeting for Everyone?</h3>
            <p>
              This will conclude the meeting session for all active participants and mark it as completed.
            </p>
            <div className="meeting-modal__actions">
              <button
                type="button"
                className="workspace-action workspace-action--secondary"
                onClick={() => setShowEndModal(false)}
                disabled={isEnding}
                data-testid="cancel-end-meeting-btn"
              >
                Keep Meeting
              </button>
              <button
                type="button"
                className="workspace-action workspace-action--danger"
                onClick={onConfirmEnd}
                disabled={isEnding}
                data-testid="confirm-end-meeting-btn"
              >
                {isEnding ? 'Ending…' : 'Yes, End Meeting'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
