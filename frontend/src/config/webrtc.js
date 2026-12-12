export const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/**
 * Returns configured ICE servers from VITE_ICE_SERVERS or fallback public STUN servers.
 */
export function getIceServers() {
  const envIce = typeof import.meta !== 'undefined' ? import.meta.env?.VITE_ICE_SERVERS : undefined;
  if (envIce) {
    try {
      const parsed = JSON.parse(envIce);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      const urls = String(envIce)
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean);
      if (urls.length > 0) {
        return [{ urls }];
      }
    }
  }
  return DEFAULT_ICE_SERVERS;
}

/**
 * Returns standard RTCPeerConnection configuration object.
 */
export function getWebRTCConfiguration() {
  return {
    iceServers: getIceServers(),
    iceCandidatePoolSize: 2,
  };
}

