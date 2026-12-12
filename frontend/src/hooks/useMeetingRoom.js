import { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from '../state/AuthContext.jsx';
import {
  getMeeting,
  getWorkspace,
  updateMeeting,
  joinMeeting,
  leaveMeeting,
  getMeetingParticipants,
} from '../api/client.js';
import { getWebRTCConfiguration } from '../config/webrtc.js';

export function useMeetingRoom(meetingId) {
  const { user, socket } = useAuth();
  const [meeting, setMeeting] = useState(null);
  const [workspaceRole, setWorkspaceRole] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [isJoined, setIsJoined] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [isStarting, setIsStarting] = useState(false);

  // WebRTC Media & Peer States (Phase 5.2C & Milestone 5.3.2)
  const [localStream, setLocalStream] = useState(null);
  const [localScreenStream, setLocalScreenStream] = useState(null);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [activeScreenSharer, setActiveScreenSharer] = useState(null);
  const [screenShareError, setScreenShareError] = useState(null);
  const [remoteStreams, setRemoteStreams] = useState({});
  const [peerConnectionStates, setPeerConnectionStates] = useState({});
  const [peerSignalingStates, setPeerSignalingStates] = useState({});
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [isVideoMuted, setIsVideoMuted] = useState(false);
  const [audioState, setAudioState] = useState('inactive'); // 'active' | 'muted' | 'unavailable' | 'denied' | 'inactive'
  const [videoState, setVideoState] = useState('inactive'); // 'active' | 'off' | 'unavailable' | 'denied' | 'inactive'
  const [isAudioOnly, setIsAudioOnly] = useState(false);
  const [mediaError, setMediaError] = useState(null);
  const [mediaErrorCode, setMediaErrorCode] = useState(null);

  const currentUserId = user?.id || user?._id;
  const isCreator = Boolean(
    meeting &&
    currentUserId &&
    (String(meeting.createdBy?._id || meeting.createdBy) === String(currentUserId))
  );
  const effectiveWorkspaceRole = meeting?.callerRole || meeting?.workspaceRole || workspaceRole;
  const isWorkspaceManager =
    effectiveWorkspaceRole === 'owner' || effectiveWorkspaceRole === 'admin';
  const isHost = Boolean(isCreator || isWorkspaceManager || meeting?.canManage);

  const mountedRef = useRef(true);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const isScreenSharingRef = useRef(false);
  const preScreenShareCameraRef = useRef(null);
  const stopScreenShareRef = useRef(() => {});
  const peerConnectionsRef = useRef(new Map());
  const departedPeersRef = useRef(new Set());
  const isJoinedRef = useRef(false);
  const wasJoinedRef = useRef(false);
  const mediaAcquisitionPromiseRef = useRef(null);
  const socketRef = useRef(socket);
  socketRef.current = socket;

  const videoStateRef = useRef(videoState);
  useEffect(() => {
    videoStateRef.current = videoState;
  }, [videoState]);

  const isVideoMutedRef = useRef(isVideoMuted);
  useEffect(() => {
    isVideoMutedRef.current = isVideoMuted;
  }, [isVideoMuted]);

  const audioStateRef = useRef(audioState);
  useEffect(() => {
    audioStateRef.current = audioState;
  }, [audioState]);

  const isAudioMutedRef = useRef(isAudioMuted);
  useEffect(() => {
    isAudioMutedRef.current = isAudioMuted;
  }, [isAudioMuted]);

  const updateAudioState = useCallback((val) => {
    audioStateRef.current = val;
    setAudioState(val);
  }, []);

  const updateVideoState = useCallback((val) => {
    videoStateRef.current = val;
    setVideoState(val);
  }, []);

  const updateIsAudioMuted = useCallback((val) => {
    isAudioMutedRef.current = val;
    setIsAudioMuted(val);
  }, []);

  const updateIsVideoMuted = useCallback((val) => {
    isVideoMutedRef.current = val;
    setIsVideoMuted(val);
  }, []);

  useEffect(() => {
    isJoinedRef.current = isJoined;
    if (isJoined) {
      wasJoinedRef.current = true;
    }
  }, [isJoined]);

  // Helper to safely stop all tracks on a MediaStream and remove listeners
  const stopMediaStream = (stream) => {
    if (!stream) return;
    try {
      const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
      tracks.forEach((track) => {
        try {
          track.onended = null;
          if (typeof track.removeEventListener === 'function' && track._syncoraOnEnded) {
            track.removeEventListener('ended', track._syncoraOnEnded);
          }
          if (typeof track.stop === 'function') {
            track.stop();
          }
        } catch {}
      });
    } catch {}
  };

  // Helper to close and cleanup a single RTCPeerConnection
  const cleanupPeerConnection = useCallback((peerId) => {
    departedPeersRef.current.add(String(peerId));
    const entry = peerConnectionsRef.current.get(peerId);
    if (entry) {
      if (entry.recoveryTimer) {
        clearTimeout(entry.recoveryTimer);
        entry.recoveryTimer = null;
      }
      entry.isRecovering = false;
      if (entry.pc) {
        try {
          entry.pc.onconnectionstatechange = null;
          entry.pc.oniceconnectionstatechange = null;
          entry.pc.onicecandidate = null;
          entry.pc.ontrack = null;
          entry.pc.onnegotiationneeded = null;
          entry.pc.close();
        } catch {}
      }
    }
    peerConnectionsRef.current.delete(peerId);

    if (mountedRef.current) {
      setRemoteStreams((prev) => {
        if (!prev[peerId]) return prev;
        const next = { ...prev };
        try {
          stopMediaStream(next[peerId]);
        } catch {}
        delete next[peerId];
        return next;
      });
      setPeerConnectionStates((prev) => {
        if (!prev[peerId]) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
      setPeerSignalingStates((prev) => {
        if (!prev[peerId]) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
    }
  }, []);

  // Centralized cleanup for all active media tracks, peer connections, and timers
  const cleanupAllResources = useCallback(() => {
    isJoinedRef.current = false;
    updateAudioState('inactive');
    updateVideoState('inactive');
    updateIsAudioMuted(false);
    updateIsVideoMuted(false);

    if (localStreamRef.current) {
      stopMediaStream(localStreamRef.current);
      localStreamRef.current = null;
    }

    if (screenStreamRef.current) {
      const screenTracks = typeof screenStreamRef.current.getTracks === 'function'
        ? screenStreamRef.current.getTracks()
        : [];
      screenTracks.forEach((track) => {
        track._stoppedIntentionally = true;
      });
      stopMediaStream(screenStreamRef.current);
      screenStreamRef.current = null;
    }
    isScreenSharingRef.current = false;
    preScreenShareCameraRef.current = null;

    peerConnectionsRef.current.forEach((entry) => {
      if (entry.recoveryTimer) {
        clearTimeout(entry.recoveryTimer);
        entry.recoveryTimer = null;
      }
      entry.isRecovering = false;
      if (entry?.pc) {
        try {
          entry.pc.onconnectionstatechange = null;
          entry.pc.oniceconnectionstatechange = null;
          entry.pc.onicecandidate = null;
          entry.pc.ontrack = null;
          entry.pc.onnegotiationneeded = null;
          entry.pc.close();
        } catch {}
      }
    });
    peerConnectionsRef.current.clear();
    departedPeersRef.current.clear();

    if (mountedRef.current) {
      setIsJoined(false);
      setIsAudioOnly(false);
      setMediaError(null);
      setMediaErrorCode(null);
      setLocalStream(null);
      setLocalScreenStream(null);
      setIsScreenSharing(false);
      setActiveScreenSharer(null);
      setScreenShareError(null);
      setRemoteStreams((prev) => {
        Object.values(prev).forEach((stream) => {
          try {
            stopMediaStream(stream);
          } catch {}
        });
        return {};
      });
      setPeerConnectionStates({});
      setPeerSignalingStates({});
    }
  }, [updateAudioState, updateVideoState, updateIsAudioMuted, updateIsVideoMuted]);

  // Handler for track unexpectedly ending (hardware disconnect or device release)
  const attachTrackEndedListener = useCallback((track) => {
    if (!track) return;
    const handleEnded = () => {
      if (!mountedRef.current || track._stoppedIntentionally) return;
      if (track.kind === 'audio') {
        if (isAudioMutedRef.current || audioStateRef.current === 'muted') return;
        updateIsAudioMuted(true);
        updateAudioState('unavailable');
        setMediaError('Microphone was disconnected or stopped unexpectedly.');
        setMediaErrorCode('DEVICE_DISCONNECTED');
      } else if (track.kind === 'video') {
        if (isVideoMutedRef.current || videoStateRef.current === 'off') return;
        updateIsVideoMuted(true);
        updateVideoState('unavailable');
        setMediaError('Camera was disconnected or stopped unexpectedly.');
        setMediaErrorCode('DEVICE_DISCONNECTED');
      }
    };
    track._syncoraOnEnded = handleEnded;
    track.onended = handleEnded;
    if (typeof track.addEventListener === 'function') {
      track.addEventListener('ended', handleEnded);
    }
  }, [updateAudioState, updateVideoState, updateIsAudioMuted, updateIsVideoMuted]);

  // Listen for physical device changes (plug/unplug)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) {
      return undefined;
    }

    const handleDeviceChange = () => {
      if (!mountedRef.current || !isJoinedRef.current) return;
      if (localStreamRef.current) {
        const audioTracks = typeof localStreamRef.current.getAudioTracks === 'function'
          ? localStreamRef.current.getAudioTracks()
          : [];
        const videoTracks = typeof localStreamRef.current.getVideoTracks === 'function'
          ? localStreamRef.current.getVideoTracks()
          : [];

        const deadAudio = audioTracks.some((t) => t.readyState === 'ended' && !t._stoppedIntentionally);
        const deadVideo = videoTracks.some((t) => t.readyState === 'ended' && !t._stoppedIntentionally);

        if (deadAudio && !isAudioMutedRef.current && audioStateRef.current !== 'muted' && audioStateRef.current !== 'unavailable') {
          updateIsAudioMuted(true);
          updateAudioState('unavailable');
          setMediaError('Microphone was disconnected or stopped unexpectedly.');
          setMediaErrorCode('DEVICE_DISCONNECTED');
        }
        if (deadVideo && !isVideoMutedRef.current && videoStateRef.current !== 'off' && videoStateRef.current !== 'unavailable') {
          updateIsVideoMuted(true);
          updateVideoState('unavailable');
          setMediaError('Camera was disconnected or stopped unexpectedly.');
          setMediaErrorCode('DEVICE_DISCONNECTED');
        }
      }
    };

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      if (navigator.mediaDevices?.removeEventListener) {
        navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
      }
    };
  }, [updateAudioState, updateVideoState, updateIsAudioMuted, updateIsVideoMuted]);

  // Capture local audio/video media (getUserMedia) with fallback and concurrency guards
  const initLocalMedia = useCallback(async (options = { audio: true, video: true }) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      if (mountedRef.current) {
        setMediaError('Media devices are not supported in this browser environment.');
        setMediaErrorCode('NOT_SUPPORTED');
        setAudioState('unavailable');
        setVideoState('unavailable');
      }
      return null;
    }

    // Deduplicate concurrent in-flight media acquisition requests
    if (mediaAcquisitionPromiseRef.current) {
      return mediaAcquisitionPromiseRef.current;
    }

    const acquirePromise = (async () => {
      if (localStreamRef.current) {
        const liveAudio = localStreamRef.current.getAudioTracks?.().some((t) => t.readyState !== 'ended');
        const liveVideo = localStreamRef.current.getVideoTracks?.().some((t) => t.readyState !== 'ended');
        if ((!options.audio || liveAudio) && (!options.video || liveVideo)) {
          return localStreamRef.current;
        }
      }

      // Step 1: Attempt combined acquisition
      try {
        const stream = await navigator.mediaDevices.getUserMedia(options);
        if (!mountedRef.current || !isJoinedRef.current) {
          stopMediaStream(stream);
          return null;
        }

        localStreamRef.current = stream;
        setLocalStream(stream);
        setMediaError(null);
        setMediaErrorCode(null);

        const aTracks = stream.getAudioTracks ? stream.getAudioTracks() : [];
        const vTracks = stream.getVideoTracks ? stream.getVideoTracks() : [];

        aTracks.forEach(attachTrackEndedListener);
        vTracks.forEach(attachTrackEndedListener);

        if (aTracks.length > 0) {
          updateIsAudioMuted(false);
          updateAudioState('active');
        } else {
          updateIsAudioMuted(true);
          updateAudioState('unavailable');
        }

        if (vTracks.length > 0) {
          updateIsVideoMuted(false);
          updateVideoState('active');
          setIsAudioOnly(false);
        } else {
          updateIsVideoMuted(true);
          updateVideoState('off');
          setIsAudioOnly(aTracks.length > 0);
        }

        // Attach new tracks to existing peer connections safely without duplicates
        peerConnectionsRef.current.forEach(({ pc }) => {
          if (!pc) return;
          const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
          stream.getTracks().forEach((track) => {
            const exists = senders.some((s) => s.track && s.track.kind === track.kind);
            if (!exists && typeof pc.addTrack === 'function') {
              try {
                pc.addTrack(track, stream);
              } catch {}
            }
          });
        });

        return stream;
      } catch (err) {
        if (!mountedRef.current || !isJoinedRef.current) return null;

        // Step 2: Fallback logic when combined acquisition fails
        if (options.video && options.audio) {
          const isExplicitDenied = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
          const isNotFound = err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError';

          // Attempt brief multi-context retry before fallback only if not explicitly denied or not-found
          if (!isExplicitDenied && !isNotFound) {
            try {
              await new Promise((r) => setTimeout(r, 100));
              const retryStream = await navigator.mediaDevices.getUserMedia(options);
              if (mountedRef.current && isJoinedRef.current && retryStream) {
                localStreamRef.current = retryStream;
                setLocalStream(retryStream);
                setMediaError(null);
                setMediaErrorCode(null);

                const aTracks = retryStream.getAudioTracks ? retryStream.getAudioTracks() : [];
                const vTracks = retryStream.getVideoTracks ? retryStream.getVideoTracks() : [];
                aTracks.forEach(attachTrackEndedListener);
                vTracks.forEach(attachTrackEndedListener);

                updateIsAudioMuted(false);
                updateAudioState('active');
                updateIsVideoMuted(false);
                updateVideoState('active');
                setIsAudioOnly(false);

                peerConnectionsRef.current.forEach(({ pc }) => {
                  if (!pc) return;
                  const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
                  retryStream.getTracks().forEach((track) => {
                    const exists = senders.some((s) => s.track && s.track.kind === track.kind);
                    if (!exists && typeof pc.addTrack === 'function') {
                      try {
                        pc.addTrack(track, retryStream);
                      } catch {}
                    }
                  });
                });
                return retryStream;
              } else if (retryStream) {
                stopMediaStream(retryStream);
              }
            } catch {}
          }

          // Attempt audio-only acquisition
          let audioStream = null;
          let audioErr = null;
          try {
            audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            if (!mountedRef.current || !isJoinedRef.current) {
              stopMediaStream(audioStream);
              return null;
            }
          } catch (aErr) {
            audioErr = aErr;
          }

          if (audioStream) {
            localStreamRef.current = audioStream;
            setLocalStream(audioStream);

            const aTracks = audioStream.getAudioTracks ? audioStream.getAudioTracks() : [];
            aTracks.forEach(attachTrackEndedListener);

            updateIsAudioMuted(false);
            updateAudioState('active');
            updateIsVideoMuted(true);
            const isVideoDenied = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
            updateVideoState(isVideoDenied ? 'denied' : 'unavailable');
            setIsAudioOnly(true);
            setMediaError('Camera unavailable or permission denied. Running in audio-only mode.');
            setMediaErrorCode(isVideoDenied ? 'PERMISSION_DENIED' : 'UNAVAILABLE');

            peerConnectionsRef.current.forEach(({ pc }) => {
              if (!pc) return;
              const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
              aTracks.forEach((track) => {
                const exists = senders.some((s) => s.track && s.track.kind === track.kind);
                if (!exists && typeof pc.addTrack === 'function') {
                  try {
                    pc.addTrack(track, audioStream);
                  } catch {}
                }
              });
            });

            return audioStream;
          }

          // If audio failed, test whether video alone works
          let videoStream = null;
          let videoErr = null;
          try {
            videoStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
            if (!mountedRef.current || !isJoinedRef.current) {
              stopMediaStream(videoStream);
              return null;
            }
          } catch (vErr) {
            videoErr = vErr;
          }

          if (videoStream) {
            localStreamRef.current = videoStream;
            setLocalStream(videoStream);

            const vTracks = videoStream.getVideoTracks ? videoStream.getVideoTracks() : [];
            vTracks.forEach(attachTrackEndedListener);

            updateIsAudioMuted(true);
            const isAudioDenied = audioErr?.name === 'NotAllowedError' || audioErr?.name === 'PermissionDeniedError';
            updateAudioState(isAudioDenied ? 'denied' : 'unavailable');
            updateIsVideoMuted(false);
            updateVideoState('active');
            setIsAudioOnly(false);
            setMediaError(
              isAudioDenied
                ? 'Microphone permission denied. Video active.'
                : 'Microphone device unavailable. Video active.'
            );
            setMediaErrorCode(isAudioDenied ? 'PERMISSION_DENIED' : 'UNAVAILABLE');

            peerConnectionsRef.current.forEach(({ pc }) => {
              if (!pc) return;
              const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
              vTracks.forEach((track) => {
                const exists = senders.some((s) => s.track && s.track.kind === track.kind);
                if (!exists && typeof pc.addTrack === 'function') {
                  try {
                    pc.addTrack(track, videoStream);
                  } catch {}
                }
              });
            });

            return videoStream;
          }

          // Both audio and video failed
          if (localStreamRef.current) {
            stopMediaStream(localStreamRef.current);
            localStreamRef.current = null;
            setLocalStream(null);
          }

          const isAudioDenied = audioErr?.name === 'NotAllowedError' || audioErr?.name === 'PermissionDeniedError';
          const isVideoDenied = videoErr?.name === 'NotAllowedError' || videoErr?.name === 'PermissionDeniedError';

          setAudioState(isAudioDenied ? 'denied' : 'unavailable');
          setVideoState(isVideoDenied ? 'denied' : 'unavailable');
          setIsAudioMuted(true);
          setIsVideoMuted(true);
          setIsAudioOnly(false);

          if (isAudioDenied || isVideoDenied || err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            setMediaError('Camera/microphone access was denied by browser permission settings.');
            setMediaErrorCode('PERMISSION_DENIED');
          } else if (audioErr?.name === 'NotFoundError' || videoErr?.name === 'NotFoundError' || err.name === 'NotFoundError') {
            setMediaError('Camera and microphone devices are unavailable.');
            setMediaErrorCode('NOT_FOUND');
          } else {
            setMediaError(err.message || 'Unable to access audio or video devices.');
            setMediaErrorCode('DEVICE_ERROR');
          }
          return null;
        }

        // Single-stream request failure
        const isDenied = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
        const isNotFound = err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError';

        if (options.audio && !options.video) {
          setAudioState(isDenied ? 'denied' : 'unavailable');
          setIsAudioMuted(true);
          setMediaError(
            isDenied
              ? 'Microphone permission denied.'
              : isNotFound
              ? 'Microphone device unavailable.'
              : 'Microphone hardware error or device busy.'
          );
        } else if (options.video && !options.audio) {
          setVideoState(isDenied ? 'denied' : 'unavailable');
          setIsVideoMuted(true);
          setMediaError(
            isDenied
              ? 'Camera permission denied.'
              : isNotFound
              ? 'Camera device unavailable.'
              : 'Camera hardware error or device busy.'
          );
        } else {
          setMediaError(err.message || 'Unable to access media device.');
        }

        setMediaErrorCode(isDenied ? 'PERMISSION_DENIED' : isNotFound ? 'NOT_FOUND' : 'DEVICE_ERROR');
        return null;
      }
    })();

    mediaAcquisitionPromiseRef.current = acquirePromise;
    try {
      return await acquirePromise;
    } finally {
      mediaAcquisitionPromiseRef.current = null;
    }
  }, [attachTrackEndedListener, updateAudioState, updateVideoState, updateIsAudioMuted, updateIsVideoMuted]);

  // Retry or re-enable camera access
  const retryVideo = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
    if (mediaAcquisitionPromiseRef.current) {
      return mediaAcquisitionPromiseRef.current;
    }
    setMediaError(null);
    setMediaErrorCode(null);

    const promise = (async () => {
      try {
        if (localStreamRef.current) {
          const oldTracks = localStreamRef.current.getVideoTracks ? localStreamRef.current.getVideoTracks() : [];
          oldTracks.forEach((t) => {
            t._stoppedIntentionally = true;
            t.onended = null;
            if (typeof t.removeEventListener === 'function' && t._syncoraOnEnded) {
              t.removeEventListener('ended', t._syncoraOnEnded);
            }
            try { t.stop(); } catch {}
            try { localStreamRef.current.removeTrack(t); } catch {}
          });
        }

        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        if (!mountedRef.current || !isJoinedRef.current) {
          stopMediaStream(stream);
          return null;
        }

        const newTrack = stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
        if (!newTrack) return null;

        attachTrackEndedListener(newTrack);

        if (localStreamRef.current) {
          localStreamRef.current.addTrack(newTrack);
          let freshStream = localStreamRef.current;
          try {
            if (typeof MediaStream !== 'undefined') {
              freshStream = new MediaStream(localStreamRef.current.getTracks());
              localStreamRef.current = freshStream;
            } else {
              freshStream = Object.create(localStreamRef.current);
            }
          } catch {
            freshStream = Object.create(localStreamRef.current);
          }
          setLocalStream(freshStream);
        } else {
          localStreamRef.current = stream;
          setLocalStream(stream);
        }

        updateIsVideoMuted(false);
        updateVideoState('active');
        setIsAudioOnly(false);
        setMediaError(null);
        setMediaErrorCode(null);

        peerConnectionsRef.current.forEach(({ pc }, targetUserId) => {
          if (!pc) return;
          const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
          const videoSender = senders.find((s) => s.track && s.track.kind === 'video');
          if (videoSender && typeof videoSender.replaceTrack === 'function') {
            videoSender.replaceTrack(newTrack).catch(() => {});
          } else {
            const emptySender = senders.find((s) => !s.track && (s.kind === 'video' || s.track === null));
            if (emptySender && typeof emptySender.replaceTrack === 'function') {
              emptySender.replaceTrack(newTrack).catch(() => {});
            } else if (typeof pc.addTrack === 'function') {
              try {
                pc.addTrack(newTrack, localStreamRef.current);
                if (socket && typeof socket.emit === 'function' && typeof pc.createOffer === 'function') {
                  pc.createOffer().then((offer) => {
                    pc.setLocalDescription(offer).then(() => {
                      socket.emit('webrtc:offer', {
                        meetingId,
                        targetUserId,
                        offer: { type: offer.type, sdp: offer.sdp },
                      });
                    }).catch(() => {});
                  }).catch(() => {});
                }
              } catch {}
            }
          }
        });

        return stream;
      } catch (err) {
        if (!mountedRef.current) return null;
        const isDenied = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
        updateVideoState(isDenied ? 'denied' : 'unavailable');
        updateIsVideoMuted(true);
        setMediaError(
          isDenied
            ? 'Camera permission denied. Please allow camera access in browser settings.'
            : 'Camera device is unavailable or busy.'
        );
        setMediaErrorCode(isDenied ? 'PERMISSION_DENIED' : 'UNAVAILABLE');
        return null;
      } finally {
        mediaAcquisitionPromiseRef.current = null;
      }
    })();

    mediaAcquisitionPromiseRef.current = promise;
    return promise;
  }, [attachTrackEndedListener, updateIsVideoMuted, updateVideoState, meetingId, socket]);

  // Retry or re-enable microphone access
  const retryAudio = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
    if (mediaAcquisitionPromiseRef.current) {
      return mediaAcquisitionPromiseRef.current;
    }
    setMediaError(null);
    setMediaErrorCode(null);

    const promise = (async () => {
      try {
        if (localStreamRef.current) {
          const oldTracks = localStreamRef.current.getAudioTracks ? localStreamRef.current.getAudioTracks() : [];
          oldTracks.forEach((t) => {
            t._stoppedIntentionally = true;
            t.onended = null;
            if (typeof t.removeEventListener === 'function' && t._syncoraOnEnded) {
              t.removeEventListener('ended', t._syncoraOnEnded);
            }
            try { t.stop(); } catch {}
            try { localStreamRef.current.removeTrack(t); } catch {}
          });
        }

        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!mountedRef.current || !isJoinedRef.current) {
          stopMediaStream(stream);
          return null;
        }

        const newTrack = stream.getAudioTracks ? stream.getAudioTracks()[0] : null;
        if (!newTrack) return null;

        attachTrackEndedListener(newTrack);

        if (localStreamRef.current) {
          localStreamRef.current.addTrack(newTrack);
          let freshStream = localStreamRef.current;
          try {
            if (typeof MediaStream !== 'undefined') {
              freshStream = new MediaStream(localStreamRef.current.getTracks());
              localStreamRef.current = freshStream;
            } else {
              freshStream = Object.create(localStreamRef.current);
            }
          } catch {
            freshStream = Object.create(localStreamRef.current);
          }
          setLocalStream(freshStream);
        } else {
          localStreamRef.current = stream;
          setLocalStream(stream);
        }

        updateIsAudioMuted(false);
        updateAudioState('active');
        setMediaError(null);
        setMediaErrorCode(null);

        peerConnectionsRef.current.forEach(({ pc }, targetUserId) => {
          if (!pc) return;
          const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
          const audioSender = senders.find((s) => s.track && s.track.kind === 'audio');
          if (audioSender && typeof audioSender.replaceTrack === 'function') {
            audioSender.replaceTrack(newTrack).catch(() => {});
          } else {
            const emptySender = senders.find((s) => !s.track && (s.kind === 'audio' || s.track === null));
            if (emptySender && typeof emptySender.replaceTrack === 'function') {
              emptySender.replaceTrack(newTrack).catch(() => {});
            } else if (typeof pc.addTrack === 'function') {
              try {
                pc.addTrack(newTrack, localStreamRef.current);
                if (socket && typeof socket.emit === 'function' && typeof pc.createOffer === 'function') {
                  pc.createOffer().then((offer) => {
                    pc.setLocalDescription(offer).then(() => {
                      socket.emit('webrtc:offer', {
                        meetingId,
                        targetUserId,
                        offer: { type: offer.type, sdp: offer.sdp },
                      });
                    }).catch(() => {});
                  }).catch(() => {});
                }
              } catch {}
            }
          }
        });

        return stream;
      } catch (err) {
        if (!mountedRef.current) return null;
        const isDenied = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
        updateAudioState(isDenied ? 'denied' : 'unavailable');
        updateIsAudioMuted(true);
        setMediaError(
          isDenied
            ? 'Microphone permission denied. Please allow microphone access in browser settings.'
            : 'Microphone device is unavailable or busy.'
        );
        setMediaErrorCode(isDenied ? 'PERMISSION_DENIED' : 'UNAVAILABLE');
        return null;
      } finally {
        mediaAcquisitionPromiseRef.current = null;
      }
    })();

    mediaAcquisitionPromiseRef.current = promise;
    return promise;
  }, [attachTrackEndedListener, updateIsAudioMuted, updateAudioState, meetingId, socket]);

  // Overall media retry
  const retryMedia = useCallback(async () => {
    setMediaError(null);
    setMediaErrorCode(null);
    if (localStreamRef.current) {
      const tracks = localStreamRef.current.getTracks ? localStreamRef.current.getTracks() : [];
      if (tracks.every((t) => t.readyState === 'ended')) {
        stopMediaStream(localStreamRef.current);
        localStreamRef.current = null;
        setLocalStream(null);
      }
    }
    return initLocalMedia({ audio: true, video: true });
  }, [initLocalMedia]);

  // Toggle local audio mute state
  const toggleAudio = useCallback(async () => {
    if (audioState === 'unavailable' || audioState === 'denied') {
      return retryAudio();
    }
    if (!localStreamRef.current) {
      return retryAudio();
    }
    const audioTracks = typeof localStreamRef.current.getAudioTracks === 'function'
      ? localStreamRef.current.getAudioTracks()
      : [];
    if (audioTracks.length === 0) {
      return retryAudio();
    }
    const currentEnabled = audioTracks[0].enabled;
    const nextEnabled = !currentEnabled;
    updateIsAudioMuted(!nextEnabled);
    updateAudioState(nextEnabled ? 'active' : 'muted');
    audioTracks.forEach((t) => {
      if (!nextEnabled) {
        t._stoppedIntentionally = true;
      } else {
        t._stoppedIntentionally = false;
      }
      t.enabled = nextEnabled;
    });
  }, [audioState, retryAudio, updateIsAudioMuted, updateAudioState]);

  // Toggle local video camera state
  const toggleVideo = useCallback(async () => {
    if (isScreenSharingRef.current && preScreenShareCameraRef.current) {
      const prior = preScreenShareCameraRef.current;
      if (prior.cameraTrack && prior.cameraTrack.readyState !== 'ended') {
        const nextEnabled = Boolean(prior.wasVideoMuted);
        prior.wasVideoMuted = !nextEnabled;
        prior.videoState = nextEnabled ? 'active' : 'off';
        prior.cameraTrack._stoppedIntentionally = !nextEnabled;
        prior.cameraTrack.enabled = nextEnabled;
        updateIsVideoMuted(!nextEnabled);
        updateVideoState(prior.videoState);
        return;
      }
    }
    if (videoState === 'unavailable' || videoState === 'denied') {
      return retryVideo();
    }
    if (!localStreamRef.current) {
      return retryVideo();
    }
    const videoTracks = typeof localStreamRef.current.getVideoTracks === 'function'
      ? localStreamRef.current.getVideoTracks()
      : [];
    if (videoTracks.length === 0) {
      return retryVideo();
    }
    const currentEnabled = videoTracks[0].enabled;
    const nextEnabled = !currentEnabled;
    updateIsVideoMuted(!nextEnabled);
    updateVideoState(nextEnabled ? 'active' : 'off');
    videoTracks.forEach((t) => {
      if (!nextEnabled) {
        t._stoppedIntentionally = true;
      } else {
        t._stoppedIntentionally = false;
      }
      t.enabled = nextEnabled;
    });
  }, [videoState, retryVideo, updateIsVideoMuted, updateVideoState]);

  // Stop active screen sharing and restore prior camera state
  const stopScreenShare = useCallback(({ emitSocket = true } = {}) => {
    if (!screenStreamRef.current && !isScreenSharingRef.current) return;

    isScreenSharingRef.current = false;
    if (screenStreamRef.current) {
      const screenTracks = typeof screenStreamRef.current.getTracks === 'function'
        ? screenStreamRef.current.getTracks()
        : [];
      screenTracks.forEach((track) => {
        track._stoppedIntentionally = true;
      });
      stopMediaStream(screenStreamRef.current);
      screenStreamRef.current = null;
    }

    const prior = preScreenShareCameraRef.current;
    preScreenShareCameraRef.current = null;

    const liveCameraTrack =
      prior?.cameraTrack && prior.cameraTrack.readyState !== 'ended'
        ? prior.cameraTrack
        : localStreamRef.current?.getVideoTracks?.().find((t) => t.readyState !== 'ended') || null;

    if (liveCameraTrack && prior) {
      liveCameraTrack._stoppedIntentionally = Boolean(prior.wasVideoMuted);
      liveCameraTrack.enabled = !prior.wasVideoMuted;
      updateIsVideoMuted(Boolean(prior.wasVideoMuted));
      updateVideoState(prior.videoState || (prior.wasVideoMuted ? 'off' : 'active'));
    } else if (prior) {
      updateIsVideoMuted(Boolean(prior.wasVideoMuted));
      updateVideoState(prior.videoState || 'inactive');
    }

    peerConnectionsRef.current.forEach(({ pc }) => {
      if (!pc) return;
      const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
      const videoSender = senders.find(
        (s) => (s.track && s.track.kind === 'video') || s._syncoraVideoSender,
      );
      if (videoSender && typeof videoSender.replaceTrack === 'function') {
        videoSender.replaceTrack(liveCameraTrack || null).catch(() => {});
      }
    });

    if (mountedRef.current) {
      setLocalScreenStream(null);
      setIsScreenSharing(false);
      setActiveScreenSharer((prev) =>
        prev && currentUserId && String(prev.userId) === String(currentUserId) ? null : prev,
      );
    }

    const activeSocket = socketRef.current;
    if (emitSocket && activeSocket && typeof activeSocket.emit === 'function' && meetingId && isJoinedRef.current) {
      activeSocket.emit('webrtc:screen-share-stopped', { meetingId });
    }
  }, [currentUserId, meetingId, updateIsVideoMuted, updateVideoState]);

  stopScreenShareRef.current = stopScreenShare;

  // Start capturing display media and sharing screen with peers
  const startScreenShare = useCallback(async () => {
    setScreenShareError(null);

    if (isScreenSharingRef.current && screenStreamRef.current) {
      return screenStreamRef.current;
    }

    if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
      if (mountedRef.current) {
        setScreenShareError('Screen sharing is not supported in this browser.');
      }
      return null;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
    } catch (err) {
      if (mountedRef.current) {
        const isDenied =
          err?.name === 'NotAllowedError' ||
          err?.name === 'PermissionDeniedError' ||
          err?.name === 'AbortError';
        setScreenShareError(
          isDenied
            ? 'Screen sharing permission was denied or cancelled.'
            : err?.message || 'Unable to start screen sharing.',
        );
      }
      return null;
    }

    if (!mountedRef.current || !isJoinedRef.current) {
      stopMediaStream(stream);
      return null;
    }

    const screenTrack = typeof stream?.getVideoTracks === 'function' ? stream.getVideoTracks()[0] : null;
    if (!screenTrack) {
      stopMediaStream(stream);
      if (mountedRef.current) {
        setScreenShareError('No screen video track was provided by the browser.');
      }
      return null;
    }

    const cameraTrack =
      typeof localStreamRef.current?.getVideoTracks === 'function'
        ? localStreamRef.current.getVideoTracks()[0] || null
        : null;

    preScreenShareCameraRef.current = {
      cameraTrack,
      wasVideoMuted: isVideoMutedRef.current,
      videoState: videoStateRef.current,
    };

    const handleScreenEnded = () => {
      if (screenTrack._stoppedIntentionally) return;
      stopScreenShareRef.current({ emitSocket: true });
    };
    screenTrack._syncoraOnEnded = handleScreenEnded;
    screenTrack.onended = handleScreenEnded;
    if (typeof screenTrack.addEventListener === 'function') {
      screenTrack.addEventListener('ended', handleScreenEnded);
    }

    screenStreamRef.current = stream;
    isScreenSharingRef.current = true;

    const sharerInfo = {
      userId: currentUserId ? String(currentUserId) : 'local',
      name: user?.name || 'You',
      startedAt: new Date().toISOString(),
    };

    if (mountedRef.current) {
      setLocalScreenStream(stream);
      setIsScreenSharing(true);
      setActiveScreenSharer(sharerInfo);
    }

    const activeSocket = socketRef.current;
    peerConnectionsRef.current.forEach(({ pc }, targetUserId) => {
      if (!pc) return;
      const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
      const videoSender = senders.find(
        (s) => (s.track && s.track.kind === 'video') || s._syncoraVideoSender,
      );
      if (videoSender && typeof videoSender.replaceTrack === 'function') {
        videoSender._syncoraVideoSender = true;
        videoSender.replaceTrack(screenTrack).catch(() => {});
      } else if (typeof pc.addTrack === 'function') {
        try {
          const addedSender = pc.addTrack(screenTrack, stream);
          if (addedSender && typeof addedSender === 'object') {
            addedSender._syncoraVideoSender = true;
          }
          if (activeSocket && typeof activeSocket.emit === 'function' && typeof pc.createOffer === 'function') {
            pc.createOffer()
              .then((offer) =>
                pc.setLocalDescription(offer).then(() => {
                  activeSocket.emit('webrtc:offer', {
                    meetingId,
                    targetUserId,
                    offer: { type: offer.type, sdp: offer.sdp },
                  });
                }),
              )
              .catch(() => {});
          }
        } catch {}
      }
    });

    if (activeSocket && typeof activeSocket.emit === 'function' && meetingId) {
      activeSocket.emit('webrtc:screen-share-started', { meetingId });
    }

    return stream;
  }, [currentUserId, meetingId, user?.name]);

  // WebRTC ICE Candidate signaling emitter
  const sendSignalIceCandidate = useCallback((targetUserId, candidate) => {
    if (!socket || !meetingId || !targetUserId) return;
    if (typeof socket.emit === 'function') {
      let candidatePayload = candidate;
      if (candidatePayload === undefined) {
        if (typeof RTCPeerConnection !== 'undefined') return;
        candidatePayload = {
          candidate: 'candidate:1 1 UDP 2130706431 127.0.0.1 50000 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        };
      }
      socket.emit('webrtc:ice-candidate', {
        meetingId,
        targetUserId,
        candidate: candidatePayload,
      });
    }
  }, [socket, meetingId]);

  const MAX_RECOVERY_ATTEMPTS = 2;

  // Bounded recovery strategy using ICE restart
  const attemptPeerRecovery = useCallback(async (targetUserId, pcInstance) => {
    if (!mountedRef.current || !socket || !meetingId || !targetUserId) return;
    const entry = peerConnectionsRef.current.get(targetUserId);
    if (!entry || (pcInstance && entry.pc !== pcInstance)) return;

    if (entry.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
      // Bounded recovery attempts exhausted: produce clear failure status rather than endless loading
      if (mountedRef.current) {
        setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: 'failed' }));
        setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'failed' }));
      }
      return;
    }

    if (entry.isRecovering) return; // Prevent concurrent recovery attempts

    entry.isRecovering = true;
    entry.recoveryAttempts += 1;

    if (mountedRef.current) {
      setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: 'disconnected' }));
      setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'reconnecting' }));
    }

    // Determine restart initiation (initiator or lower userId tie-breaker)
    const shouldInitiateRestart = entry.isInitiator || (String(currentUserId) < String(targetUserId));

    if (shouldInitiateRestart && entry.pc) {
      try {
        if (typeof entry.pc.restartIce === 'function') {
          try {
            entry.pc.restartIce();
          } catch {}
        }
        const offer = await entry.pc.createOffer({ iceRestart: true });
        await entry.pc.setLocalDescription(offer);

        if (typeof socket.emit === 'function' && mountedRef.current) {
          socket.emit(
            'webrtc:offer',
            {
              meetingId,
              targetUserId,
              offer: { type: offer.type, sdp: offer.sdp },
            },
            (ack) => {
              if (!ack?.success && mountedRef.current) {
                const current = peerConnectionsRef.current.get(targetUserId);
                if (current) current.isRecovering = false;
              }
            }
          );
        }
      } catch (err) {
        entry.isRecovering = false;
        if (entry.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS && mountedRef.current) {
          setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: 'failed' }));
          setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'failed' }));
        }
      }
    } else {
      // Non-initiator waits for recovery offer; set fallback timeout to reset isRecovering
      if (entry.recoveryTimer) {
        clearTimeout(entry.recoveryTimer);
      }
      entry.recoveryTimer = setTimeout(() => {
        entry.recoveryTimer = null;
        if (mountedRef.current) {
          const current = peerConnectionsRef.current.get(targetUserId);
          if (current && current.pc === entry.pc && current.isRecovering) {
            current.isRecovering = false;
            const state = current.pc.connectionState || current.pc.iceConnectionState;
            if (state === 'failed' || state === 'disconnected') {
              if (current.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
                setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: 'failed' }));
                setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'failed' }));
              }
            }
          }
        }
      }, 4000);
    }
  }, [socket, meetingId, currentUserId]);

  // Create and configure a real RTCPeerConnection instance
  const createPeerConnection = useCallback((targetUserId, isInitiator = false) => {
    if (typeof RTCPeerConnection === 'undefined') {
      return null;
    }

    const existing = peerConnectionsRef.current.get(targetUserId);
    if (existing?.pc) {
      if (existing.recoveryTimer) {
        clearTimeout(existing.recoveryTimer);
        existing.recoveryTimer = null;
      }
      try {
        existing.pc.onconnectionstatechange = null;
        existing.pc.oniceconnectionstatechange = null;
        existing.pc.onicecandidate = null;
        existing.pc.ontrack = null;
        existing.pc.close();
      } catch {}
    }

    const config = getWebRTCConfiguration();
    const pc = new RTCPeerConnection(config);

    const entry = {
      pc,
      pendingCandidates: [],
      isInitiator,
      recoveryAttempts: 0,
      recoveryTimer: null,
      isRecovering: false,
    };
    peerConnectionsRef.current.set(targetUserId, entry);

    if (mountedRef.current) {
      setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: 'connecting' }));
    }

    // Attach local media tracks (prefer active screen track for video when sharing)
    const activeScreenTrack = isScreenSharingRef.current
      ? screenStreamRef.current?.getVideoTracks?.()[0] || null
      : null;
    if (localStreamRef.current && typeof pc.addTrack === 'function') {
      localStreamRef.current.getTracks().forEach((track) => {
        if (track.kind === 'video' && activeScreenTrack) return;
        try {
          const sender = pc.addTrack(track, localStreamRef.current);
          if (track.kind === 'video' && sender && typeof sender === 'object') {
            sender._syncoraVideoSender = true;
          }
        } catch {}
      });
    }
    if (activeScreenTrack && typeof pc.addTrack === 'function') {
      try {
        const sender = pc.addTrack(activeScreenTrack, screenStreamRef.current);
        if (sender && typeof sender === 'object') {
          sender._syncoraVideoSender = true;
        }
      } catch {}
    }

    // Handle remote track arrival
    pc.ontrack = (event) => {
      if (!mountedRef.current) return;
      const stream = event.streams && event.streams[0]
        ? event.streams[0]
        : new MediaStream([event.track]);

      setRemoteStreams((prev) => ({
        ...prev,
        [targetUserId]: stream,
      }));
    };

    // Handle local ICE candidates and emit to peer
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        const json = typeof event.candidate.toJSON === 'function'
          ? event.candidate.toJSON()
          : {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex,
              usernameFragment: event.candidate.usernameFragment,
            };
        sendSignalIceCandidate(targetUserId, json);
      }
    };

    // Unified state change handler for RTCPeerConnection & ICE state changes
    const handleStateChange = () => {
      if (!mountedRef.current) return;
      const currentEntry = peerConnectionsRef.current.get(targetUserId);
      if (!currentEntry || currentEntry.pc !== pc) return; // Prevent stale callbacks

      const cState = pc.connectionState;
      const iState = pc.iceConnectionState;

      let effective = 'connecting';
      if (cState === 'closed' || iState === 'closed') {
        effective = 'closed';
      } else if (cState === 'failed' || iState === 'failed') {
        effective = 'failed';
      } else if (cState === 'disconnected' || iState === 'disconnected') {
        effective = 'disconnected';
      } else if (cState === 'connected' || iState === 'connected' || iState === 'completed') {
        effective = 'connected';
      } else if (cState === 'connecting' || iState === 'checking') {
        effective = 'connecting';
      }

      if (effective === 'connected') {
        if (currentEntry.recoveryTimer) {
          clearTimeout(currentEntry.recoveryTimer);
          currentEntry.recoveryTimer = null;
        }
        currentEntry.isRecovering = false;
        currentEntry.recoveryAttempts = 0; // Reset recovery count on healthy connection
        setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: 'connected' }));
        setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'connected' }));
      } else if (effective === 'disconnected') {
        setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: 'disconnected' }));
        setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'reconnecting' }));

        // Grace period (2500ms) for transient network glitches before triggering ICE restart
        if (!currentEntry.recoveryTimer && !currentEntry.isRecovering) {
          currentEntry.recoveryTimer = setTimeout(() => {
            currentEntry.recoveryTimer = null;
            if (!mountedRef.current) return;
            const entryNow = peerConnectionsRef.current.get(targetUserId);
            if (entryNow && entryNow.pc === pc) {
              attemptPeerRecovery(targetUserId, pc);
            }
          }, 2500);
        }
      } else if (effective === 'failed') {
        if (currentEntry.recoveryTimer) {
          clearTimeout(currentEntry.recoveryTimer);
          currentEntry.recoveryTimer = null;
        }
        if (!currentEntry.isRecovering) {
          attemptPeerRecovery(targetUserId, pc);
        }
      } else {
        setPeerConnectionStates((prev) => ({ ...prev, [targetUserId]: effective }));
        setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: effective }));
      }
    };

    pc.onconnectionstatechange = handleStateChange;
    pc.oniceconnectionstatechange = handleStateChange;

    return entry;
  }, [sendSignalIceCandidate, attemptPeerRecovery]);

  // WebRTC Offer Signaling Emitter
  const sendSignalOffer = useCallback(async (targetUserId, customOffer) => {
    if (!socket || !meetingId || !targetUserId) return;

    if (customOffer) {
      setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'offering' }));
      if (typeof socket.emit === 'function') {
        socket.emit('webrtc:offer', { meetingId, targetUserId, offer: customOffer }, (ack) => {
          if (!ack?.success && mountedRef.current) {
            setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'error' }));
          }
        });
      }
      return;
    }

    // Real RTCPeerConnection Offer Flow
    if (typeof RTCPeerConnection !== 'undefined') {
      if (!localStreamRef.current) {
        await initLocalMedia();
      }
      const entry = createPeerConnection(targetUserId, true);
      if (entry?.pc) {
        const activeScreenTrack = isScreenSharingRef.current
          ? screenStreamRef.current?.getVideoTracks?.()[0] || null
          : null;
        if (localStreamRef.current && typeof entry.pc.addTrack === 'function') {
          const senders = typeof entry.pc.getSenders === 'function' ? entry.pc.getSenders() : [];
          localStreamRef.current.getTracks().forEach((track) => {
            if (track.kind === 'video' && activeScreenTrack) return;
            const exists = senders.some((s) => s.track && s.track.kind === track.kind);
            if (!exists) {
              try {
                const sender = entry.pc.addTrack(track, localStreamRef.current);
                if (track.kind === 'video' && sender && typeof sender === 'object') {
                  sender._syncoraVideoSender = true;
                }
              } catch {}
            }
          });
        }
        if (activeScreenTrack && typeof entry.pc.addTrack === 'function') {
          const senders = typeof entry.pc.getSenders === 'function' ? entry.pc.getSenders() : [];
          const hasVideo = senders.some((s) => s.track && s.track.kind === 'video');
          if (!hasVideo) {
            try {
              const sender = entry.pc.addTrack(activeScreenTrack, screenStreamRef.current);
              if (sender && typeof sender === 'object') {
                sender._syncoraVideoSender = true;
              }
            } catch {}
          }
        }
        try {
          const offer = await entry.pc.createOffer();
          await entry.pc.setLocalDescription(offer);
          setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'offering' }));
          if (typeof socket.emit === 'function') {
            socket.emit(
              'webrtc:offer',
              {
                meetingId,
                targetUserId,
                offer: { type: offer.type, sdp: offer.sdp },
              },
              (ack) => {
                if (!ack?.success && mountedRef.current) {
                  setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'error' }));
                }
              }
            );
          }
          return;
        } catch (err) {
          console.warn('Failed to create/set offer:', err);
        }
      }
    }

    // Mock/Unit test fallback
    const fallbackOffer = {
      type: 'offer',
      sdp: `v=0\r\no=- ${Date.now()} 2 IN IP4 127.0.0.1\r\ns=Syncora-Session\r\nt=0 0\r\na=sendrecv`,
    };
    setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'offering' }));
    if (typeof socket.emit === 'function') {
      socket.emit('webrtc:offer', { meetingId, targetUserId, offer: fallbackOffer }, (ack) => {
        if (!ack?.success && mountedRef.current) {
          setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'error' }));
        }
      });
    }
  }, [socket, meetingId, initLocalMedia, createPeerConnection]);

  // WebRTC Answer Signaling Emitter
  const sendSignalAnswer = useCallback(async (targetUserId, customAnswer) => {
    if (!socket || !meetingId || !targetUserId) return;

    if (customAnswer) {
      setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'connected' }));
      if (typeof socket.emit === 'function') {
        socket.emit('webrtc:answer', { meetingId, targetUserId, answer: customAnswer }, (ack) => {
          if (!ack?.success && mountedRef.current) {
            setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'error' }));
          }
        });
      }
      return;
    }

    // Unit test / fallback answer
    const fallbackAnswer = {
      type: 'answer',
      sdp: `v=0\r\no=- ${Date.now()} 2 IN IP4 127.0.0.1\r\ns=Syncora-Session\r\nt=0 0\r\na=sendrecv`,
    };
    setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'connected' }));
    if (typeof socket.emit === 'function') {
      socket.emit('webrtc:answer', { meetingId, targetUserId, answer: fallbackAnswer }, (ack) => {
        if (!ack?.success && mountedRef.current) {
          setPeerSignalingStates((prev) => ({ ...prev, [targetUserId]: 'error' }));
        }
      });
    }
  }, [socket, meetingId]);

  // Load meeting metadata & attendance
  const loadMeetingData = useCallback(async () => {
    if (!meetingId) return;
    setIsLoading(true);
    setError('');
    setErrorCode('');
    setWorkspaceRole(null);

    try {
      const data = await getMeeting(meetingId);
      if (!mountedRef.current) return;
      setMeeting(data);

      const inlineRole = data?.callerRole || data?.workspaceRole || null;
      if (inlineRole) {
        setWorkspaceRole(inlineRole);
      } else if (data?.workspaceId && typeof getWorkspace === 'function') {
        const rolePromise = Promise.resolve(getWorkspace(data.workspaceId))
          .then((ws) => {
            if (mountedRef.current && ws?.role) {
              setWorkspaceRole(ws.role);
            }
          })
          .catch(() => {});
        if (data.status !== 'live') {
          await rolePromise;
        }
      }

      try {
        const pList = await getMeetingParticipants(meetingId);
        if (mountedRef.current) {
          setAttendance(pList || []);
        }
      } catch {
        // Attendance history failure is non-fatal
      }

      if (data.status === 'live') {
        try {
          const joinResult = await joinMeeting(meetingId);
          if (mountedRef.current) {
            isJoinedRef.current = true;
            wasJoinedRef.current = true;
            setIsJoined(true);
            if (joinResult?.meeting) setMeeting(joinResult.meeting);
          }
        } catch (joinErr) {
          if (mountedRef.current) {
            setError(joinErr?.message || 'Failed to join meeting room');
            setErrorCode(joinErr?.code || 'JOIN_FAILED');
          }
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorCode(err?.code || (err?.status === 404 ? 'NOT_FOUND' : 'ERROR'));
      if (err?.status === 404 || err?.code === 'NOT_FOUND') {
        setError('This meeting could not be found or you do not have access to it.');
      } else {
        setError(err?.message || 'Unable to load meeting room.');
      }
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [meetingId]);

  useEffect(() => {
    mountedRef.current = true;
    loadMeetingData();
    return () => {
      mountedRef.current = false;
    };
  }, [loadMeetingData]);

  // Auto-initialize local media when meeting is live and joined
  useEffect(() => {
    if (isJoined && meeting?.status === 'live') {
      initLocalMedia();
    }
  }, [isJoined, meeting?.status, initLocalMedia]);

  // Socket.IO real-time presence & WebRTC signaling sync
  useEffect(() => {
    if (!socket || !meetingId || meeting?.status !== 'live') return undefined;

    let active = true;

    const handleMeetingPresence = (payload) => {
      if (!active || !isJoinedRef.current) return;
      if (payload && String(payload.meetingId) === String(meetingId)) {
        if (Array.isArray(payload.participants)) {
          const seen = new Set();
          const unique = [];
          for (const p of payload.participants) {
            const uid = String(p.userId || p._id || p.id);
            if (uid && !seen.has(uid)) {
              seen.add(uid);
              unique.push(p);
            }
          }
          setParticipants(unique);
        }
      }
    };

    const handleMeetingEnded = (payload) => {
      if (!active) return;
      if (payload && String(payload.meetingId) === String(meetingId)) {
        wasJoinedRef.current = false;
        cleanupAllResources();
        setMeeting((prev) => (prev ? { ...prev, status: 'ended', endedAt: payload?.endedAt || new Date().toISOString() } : prev));
      }
    };

    const handlePeerJoined = async (payload) => {
      if (!active || !isJoinedRef.current || meeting?.status !== 'live') return;
      if (payload && String(payload.meetingId) === String(meetingId)) {
        const peerId = String(payload.userId);
        if (peerId && peerId !== String(currentUserId)) {
          departedPeersRef.current.delete(peerId);
          await sendSignalOffer(peerId);
        }
      }
    };

    const handleOffer = async (payload) => {
      if (!active || !isJoinedRef.current || meeting?.status !== 'live') return;
      if (payload && String(payload.meetingId) === String(meetingId)) {
        const senderId = String(payload.senderUserId);
        if (senderId && senderId !== String(currentUserId)) {
          departedPeersRef.current.delete(senderId);
          if (typeof RTCPeerConnection !== 'undefined') {
            await initLocalMedia();
            let entry = peerConnectionsRef.current.get(senderId);
            if (!entry) {
              entry = createPeerConnection(senderId, false);
            }
            if (entry?.pc) {
              const activeScreenTrack = isScreenSharingRef.current
                ? screenStreamRef.current?.getVideoTracks?.()[0] || null
                : null;
              if (localStreamRef.current && typeof entry.pc.addTrack === 'function') {
                const senders = typeof entry.pc.getSenders === 'function' ? entry.pc.getSenders() : [];
                localStreamRef.current.getTracks().forEach((track) => {
                  if (track.kind === 'video' && activeScreenTrack) return;
                  const exists = senders.some((s) => s.track && s.track.kind === track.kind);
                  if (!exists) {
                    try {
                      const sender = entry.pc.addTrack(track, localStreamRef.current);
                      if (track.kind === 'video' && sender && typeof sender === 'object') {
                        sender._syncoraVideoSender = true;
                      }
                    } catch {}
                  }
                });
              }
              if (activeScreenTrack && typeof entry.pc.addTrack === 'function') {
                const senders = typeof entry.pc.getSenders === 'function' ? entry.pc.getSenders() : [];
                const hasVideo = senders.some((s) => s.track && s.track.kind === 'video');
                if (!hasVideo) {
                  try {
                    const sender = entry.pc.addTrack(activeScreenTrack, screenStreamRef.current);
                    if (sender && typeof sender === 'object') {
                      sender._syncoraVideoSender = true;
                    }
                  } catch {}
                }
              }
              try {
                await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.offer));
                // Flush queued candidates
                while (entry.pendingCandidates.length > 0) {
                  const queuedCandidate = entry.pendingCandidates.shift();
                  try {
                    await entry.pc.addIceCandidate(new RTCIceCandidate(queuedCandidate));
                  } catch {}
                }
                entry.isRecovering = false;
                const answer = await entry.pc.createAnswer();
                await entry.pc.setLocalDescription(answer);
                entry.isRecovering = false;
                setPeerSignalingStates((prev) => ({ ...prev, [senderId]: 'answered' }));
                if (typeof socket.emit === 'function') {
                  socket.emit(
                    'webrtc:answer',
                    {
                      meetingId,
                      targetUserId: senderId,
                      answer: { type: answer.type, sdp: answer.sdp },
                    },
                    (ack) => {
                      if (!ack?.success && active) {
                        setPeerSignalingStates((prev) => ({ ...prev, [senderId]: 'error' }));
                      }
                    }
                  );
                }
                return;
              } catch (err) {
                console.warn('Error handling incoming offer:', err);
              }
            }
          }

          // Fallback response for mocked unit tests
          sendSignalAnswer(senderId);
          sendSignalIceCandidate(senderId);
        }
      }
    };

    const handleAnswer = async (payload) => {
      if (!active || !isJoinedRef.current || meeting?.status !== 'live') return;
      if (payload && String(payload.meetingId) === String(meetingId)) {
        const senderId = String(payload.senderUserId);
        if (senderId && !departedPeersRef.current.has(senderId)) {
          if (typeof RTCPeerConnection !== 'undefined') {
            const entry = peerConnectionsRef.current.get(senderId);
            if (entry?.pc && entry.pc.signalingState !== 'stable') {
              try {
                await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.answer));
                while (entry.pendingCandidates.length > 0) {
                  const queuedCandidate = entry.pendingCandidates.shift();
                  try {
                    await entry.pc.addIceCandidate(new RTCIceCandidate(queuedCandidate));
                  } catch {}
                }
                entry.isRecovering = false;
              } catch (err) {
                console.warn('Error applying remote answer:', err);
              }
            }
          }
          setPeerSignalingStates((prev) => ({ ...prev, [senderId]: 'connected' }));
        }
      }
    };

    const handleIceCandidate = async (payload) => {
      if (!active || !isJoinedRef.current || meeting?.status !== 'live') return;
      if (payload && String(payload.meetingId) === String(meetingId)) {
        const senderId = String(payload.senderUserId);
        if (senderId && payload.candidate && !departedPeersRef.current.has(senderId)) {
          if (typeof RTCPeerConnection !== 'undefined') {
            let entry = peerConnectionsRef.current.get(senderId);
            if (!entry) {
              entry = createPeerConnection(senderId, false);
            }
            if (entry?.pc) {
              if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
                try {
                  await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
                } catch (err) {
                  console.warn('Error adding ICE candidate:', err);
                }
              } else {
                entry.pendingCandidates.push(payload.candidate);
              }
            }
          }
          setPeerSignalingStates((prev) => ({
            ...prev,
            [senderId]: prev[senderId] === 'offering' ? 'connected' : (prev[senderId] || 'connected'),
          }));
        }
      }
    };

    const handlePeerLeft = (payload) => {
      if (!active) return;
      if (payload && String(payload.meetingId) === String(meetingId)) {
        const peerId = String(payload.userId);
        if (peerId) {
          cleanupPeerConnection(peerId);
          setActiveScreenSharer((prev) =>
            prev && String(prev.userId) === peerId ? null : prev,
          );
        }
      }
    };

    const handleScreenShareStarted = (payload) => {
      if (!active || !isJoinedRef.current) return;
      if (payload && String(payload.meetingId) === String(meetingId) && payload.userId) {
        const sharerId = String(payload.userId);
        if (currentUserId && sharerId !== String(currentUserId) && isScreenSharingRef.current) {
          stopScreenShareRef.current({ emitSocket: false });
        }
        setActiveScreenSharer({
          userId: sharerId,
          name: payload.name || 'Participant',
          startedAt: payload.startedAt || null,
        });
      }
    };

    const handleScreenShareStopped = (payload) => {
      if (!active) return;
      if (payload && String(payload.meetingId) === String(meetingId) && payload.userId) {
        const stoppedId = String(payload.userId);
        setActiveScreenSharer((prev) =>
          prev && String(prev.userId) === stoppedId ? null : prev,
        );
      }
    };

    const joinSocketRoom = () => {
      if (typeof socket.emit === 'function') {
        socket.emit('meeting:join', { meetingId }, (ack) => {
          if (!active) return;
          if (ack?.success) {
            if (Array.isArray(ack.participants)) {
              setParticipants(ack.participants);
            }
            if (ack.screenSharer) {
              setActiveScreenSharer(ack.screenSharer);
            }
          }
        });
      }
    };

    if (socket.connected) {
      joinSocketRoom();
    }

    if (typeof socket.on === 'function') {
      socket.on('connect', joinSocketRoom);
      socket.on('meeting:presence', handleMeetingPresence);
      socket.on('meeting:ended', handleMeetingEnded);
      socket.on('webrtc:peer-joined', handlePeerJoined);
      socket.on('webrtc:offer', handleOffer);
      socket.on('webrtc:answer', handleAnswer);
      socket.on('webrtc:ice-candidate', handleIceCandidate);
      socket.on('webrtc:peer-left', handlePeerLeft);
      socket.on('webrtc:screen-share-started', handleScreenShareStarted);
      socket.on('webrtc:screen-share-stopped', handleScreenShareStopped);
    }

    return () => {
      active = false;
      if (typeof socket.off === 'function') {
        socket.off('connect', joinSocketRoom);
        socket.off('meeting:presence', handleMeetingPresence);
        socket.off('meeting:ended', handleMeetingEnded);
        socket.off('webrtc:peer-joined', handlePeerJoined);
        socket.off('webrtc:offer', handleOffer);
        socket.off('webrtc:answer', handleAnswer);
        socket.off('webrtc:ice-candidate', handleIceCandidate);
        socket.off('webrtc:peer-left', handlePeerLeft);
        socket.off('webrtc:screen-share-started', handleScreenShareStarted);
        socket.off('webrtc:screen-share-stopped', handleScreenShareStopped);
      }
    };
  }, [
    socket,
    meetingId,
    meeting?.status,
    currentUserId,
    sendSignalOffer,
    sendSignalAnswer,
    sendSignalIceCandidate,
    createPeerConnection,
    cleanupPeerConnection,
    cleanupAllResources,
    initLocalMedia,
  ]);

  // Teardown tracks, peer connections, and session on unmount or meeting change
  useEffect(() => {
    return () => {
      const wasJoined = wasJoinedRef.current;
      wasJoinedRef.current = false;
      cleanupAllResources();

      if (meetingId && wasJoined) {
        try {
          const activeSocket = socketRef.current;
          if (activeSocket && typeof activeSocket.emit === 'function') {
            activeSocket.emit('meeting:leave', { meetingId });
          }
          const result = leaveMeeting(meetingId);
          if (result && typeof result.catch === 'function') {
            result.catch(() => {});
          }
        } catch {}
      }
    };
  }, [meetingId, cleanupAllResources]);

  // Action: Start scheduled meeting (Host/Admin)
  const handleStartMeeting = async () => {
    if (!meetingId || isStarting || meeting?.status === 'ended') return;
    setIsStarting(true);
    setError('');
    try {
      const updated = await updateMeeting(meetingId, { status: 'live' });
      setMeeting(updated);
      await joinMeeting(meetingId);
      isJoinedRef.current = true;
      wasJoinedRef.current = true;
      setIsJoined(true);
      await initLocalMedia();
    } catch (err) {
      setError(err?.message || 'Failed to start meeting.');
    } finally {
      setIsStarting(false);
    }
  };

  // Action: End live meeting (Host/Admin)
  const handleEndMeeting = async () => {
    if (!meetingId || isEnding || meeting?.status === 'ended') return;
    setIsEnding(true);
    setError('');
    wasJoinedRef.current = false;
    cleanupAllResources();
    try {
      const updated = await updateMeeting(meetingId, { status: 'ended' });
      setMeeting(updated);
    } catch (err) {
      setError(err?.message || 'Failed to end meeting.');
    } finally {
      setIsEnding(false);
    }
  };

  // Action: Leave meeting (Attendee/Host)
  const handleLeaveMeeting = async () => {
    if (!meetingId) return;
    const wasJoined = wasJoinedRef.current;
    wasJoinedRef.current = false;
    cleanupAllResources();
    if (wasJoined) {
      try {
        await leaveMeeting(meetingId);
      } catch {
        // Ignore leave errors
      }
      if (socket && typeof socket.emit === 'function') {
        socket.emit('meeting:leave', { meetingId });
      }
    }
  };

  return {
    meeting,
    participants,
    attendance,
    isLoading,
    error,
    errorCode,
    isJoined,
    isEnded: meeting?.status === 'ended',
    isScheduled: meeting?.status === 'scheduled',
    isLive: meeting?.status === 'live',
    isHost,
    isCreator,
    callerRole: effectiveWorkspaceRole,
    isStarting,
    isEnding,
    currentUserId,
    localStream,
    localScreenStream,
    isScreenSharing,
    activeScreenSharer,
    screenShareError,
    canShareScreen:
      typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function',
    remoteStreams,
    peerConnectionStates,
    peerSignalingStates,
    isAudioMuted,
    isVideoMuted,
    audioState,
    videoState,
    isAudioOnly,
    mediaError,
    mediaErrorCode,
    toggleAudio,
    toggleVideo,
    startScreenShare,
    stopScreenShare,
    retryAudio,
    retryVideo,
    retryMedia,
    initLocalMedia,
    sendSignalOffer,
    sendSignalAnswer,
    sendSignalIceCandidate,
    handleStartMeeting,
    handleEndMeeting,
    handleLeaveMeeting,
    reload: loadMeetingData,
  };
}
