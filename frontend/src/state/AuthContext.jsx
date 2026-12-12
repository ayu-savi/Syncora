import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  login as loginRequest,
  logout as logoutRequest,
  register as registerRequest,
  refreshAccessToken,
  restoreSession,
  setAccessToken,
  setAuthCallbacks,
} from '../api/client.js';
import { createAuthenticatedSocket } from '../api/socket.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const [user, setUser] = useState(null);
  const [accessToken, setToken] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState('');

  function applySession(session) {
    setAccessToken(session.accessToken);
    setToken(session.accessToken);
    setUser(session.user);
  }

  function clearSession() {
    setAccessToken(null);
    setToken(null);
    setUser(null);
  }

  useEffect(() => {
    let active = true;
    setAuthCallbacks({
      onExpired: () => {
        if (!active) return;
        clearSession();
        navigateRef.current('/login', { replace: true });
      },
      onRefreshed: (session) => {
        if (active) applySession(session);
      },
    });

    restoreSession()
      .then((session) => {
        if (active) applySession(session);
      })
      .catch(() => {
        if (active) clearSession();
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
      setAuthCallbacks({});
    };
  }, []);

  const [socket, setSocket] = useState(null);
  const socketRef = useRef(null);
  const refreshingSocketRef = useRef(false);

  useEffect(() => {
    if (isLoading || !accessToken) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setSocket(null);
      return undefined;
    }

    // Preserve the active Socket.IO instance across access token refreshes so
    // live rooms (workspaces, whiteboards, meetings) are not torn down.
    if (socketRef.current) {
      socketRef.current.auth = { accessToken };
      if (!socketRef.current.connected && typeof socketRef.current.connect === 'function') {
        socketRef.current.connect();
      }
      return undefined;
    }

    let active = true;
    const socketInstance = createAuthenticatedSocket(accessToken);
    socketRef.current = socketInstance;
    setSocket(socketInstance);

    socketInstance.on('connect_error', async (error) => {
      if (error.message !== 'Invalid or expired access token' || refreshingSocketRef.current) return;
      refreshingSocketRef.current = true;
      try {
        const session = await refreshAccessToken();
        if (active) applySession(session);
      } catch {
        if (active) {
          clearSession();
          setAuthError('Your session expired. Please sign in again.');
          navigateRef.current('/login', { replace: true });
        }
      } finally {
        refreshingSocketRef.current = false;
      }
    });
    socketInstance.connect();

    return undefined;
  }, [accessToken, isLoading]);

  useEffect(() => {
    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, []);

  async function login(credentials) {
    const session = await loginRequest(credentials);
    applySession(session);
    return session.user;
  }

  async function register(details) {
    const session = await registerRequest(details);
    applySession(session);
    return session.user;
  }

  async function logout() {
    try {
      await logoutRequest();
      setAuthError('');
    } catch {
      setAuthError('Your device signed out, but the server could not be reached to revoke this session.');
    } finally {
      clearSession();
      navigate('/login', { replace: true });
    }
  }

  function updateUser(nextUser) {
    if (!nextUser) return;
    setUser((prev) => ({ ...(prev || {}), ...nextUser }));
  }

  const value = useMemo(() => ({
    user,
    accessToken,
    socket,
    isAuthenticated: Boolean(user && accessToken),
    isLoading,
    authError,
    login,
    register,
    logout,
    updateUser,
  }), [user, accessToken, socket, isLoading, authError]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
