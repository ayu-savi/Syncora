import { useEffect, useState } from 'react';
import { useAuth } from '../state/AuthContext.jsx';

export function useWorkspacePresence(workspaceId) {
  const { user, socket } = useAuth();
  const [members, setMembers] = useState([]);
  const [isConnected, setIsConnected] = useState(Boolean(socket?.connected));
  const [isJoined, setIsJoined] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!socket || !workspaceId) {
      setMembers([]);
      setIsJoined(false);
      setIsConnected(false);
      return undefined;
    }

    let active = true;

    if (typeof socket.emit !== 'function' || typeof socket.on !== 'function') {
      return undefined;
    }

    const joinWorkspace = () => {
      socket.emit('workspace:join', { workspaceId }, (ack) => {
        if (!active) return;
        if (ack?.success) {
          setIsJoined(true);
          setError(null);
          if (Array.isArray(ack.members)) {
            setMembers(ack.members);
          }
        } else {
          setError(ack?.error || 'Failed to join workspace presence');
        }
      });
    };

    if (socket.connected) {
      setIsConnected(true);
      joinWorkspace();
    } else {
      setIsConnected(false);
    }

    const handleConnect = () => {
      if (!active) return;
      setIsConnected(true);
      joinWorkspace();
    };

    const handleDisconnect = () => {
      if (!active) return;
      setIsConnected(false);
      setIsJoined(false);
    };

    const handlePresence = (payload) => {
      if (!active) return;
      if (payload && String(payload.workspaceId) === String(workspaceId) && Array.isArray(payload.members)) {
        setMembers(payload.members);
      }
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('workspace:presence', handlePresence);

    return () => {
      active = false;
      if (typeof socket.emit === 'function') {
        socket.emit('workspace:leave', { workspaceId });
      }
      if (typeof socket.off === 'function') {
        socket.off('connect', handleConnect);
        socket.off('disconnect', handleDisconnect);
        socket.off('workspace:presence', handlePresence);
      }
    };
  }, [socket, workspaceId]);

  return {
    members,
    isConnected,
    isJoined,
    error,
    currentUserId: user?.id || user?._id,
  };
}
