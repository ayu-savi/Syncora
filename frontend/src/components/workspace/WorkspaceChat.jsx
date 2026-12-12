import { useEffect, useRef, useState } from 'react';
import { listWorkspaceMessages, sendWorkspaceMessage } from '../../api/client.js';
import { useAuth } from '../../state/AuthContext.jsx';

function formatTimestamp(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getInitials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export default function WorkspaceChat({ workspaceId }) {
  const { user, socket } = useAuth();
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [inputContent, setInputContent] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [isConnected, setIsConnected] = useState(Boolean(socket?.connected));

  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    if (typeof messagesEndRef.current?.scrollIntoView === 'function') {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  };

  // Load message history
  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError('');

    listWorkspaceMessages(workspaceId)
      .then((data) => {
        if (active) {
          setMessages(Array.isArray(data) ? data : []);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err.message || 'Failed to load messages');
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  // Connect to Socket.IO room for real-time messages
  useEffect(() => {
    if (!socket || !workspaceId) return undefined;

    const joinRoom = () => {
      socket.emit('workspace:join', { workspaceId }, (ack) => {
        if (ack?.success) {
          setIsConnected(true);
        }
      });
    };

    if (socket.connected) {
      joinRoom();
    }

    const handleConnect = () => {
      setIsConnected(true);
      joinRoom();
    };

    const handleDisconnect = () => {
      setIsConnected(false);
    };

    const handleNewMessage = (newMsg) => {
      if (newMsg && newMsg.workspaceId === workspaceId) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === newMsg._id)) {
            return prev;
          }
          return [...prev, newMsg];
        });
      }
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('workspace:message', handleNewMessage);

    return () => {
      socket.emit('workspace:leave', { workspaceId });
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('workspace:message', handleNewMessage);
    };
  }, [socket, workspaceId]);

  // Auto-scroll when new messages arrive
  useEffect(() => {
    if (!isLoading) {
      scrollToBottom();
    }
  }, [messages, isLoading]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    const content = inputContent.trim();
    if (!content || isSending) return;

    setIsSending(true);
    setSendError('');

    try {
      const created = await sendWorkspaceMessage(workspaceId, { content });
      setMessages((prev) => {
        if (prev.some((m) => m._id === created._id)) {
          return prev;
        }
        return [...prev, created];
      });
      setInputContent('');
    } catch (err) {
      setSendError(err.message || 'Failed to send message');
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage(e);
    }
  };

  return (
    <div className="workspace-chat" data-testid="workspace-chat">
      <div className="workspace-chat__header">
        <h2>Workspace Chat</h2>
        <div className="workspace-chat__status" title={isConnected ? 'Connected' : 'Connecting'}>
          <span
            className={`workspace-chat__status-dot${!isConnected ? ' workspace-chat__status-dot--offline' : ''}`}
            aria-hidden="true"
          />
          <span>{isConnected ? 'Live' : 'Connecting'}</span>
        </div>
      </div>

      <div className="workspace-chat__messages" role="log" aria-label="Workspace messages">
        {isLoading && (
          <p className="workspace-message" role="status">
            Loading messages…
          </p>
        )}

        {error && (
          <p className="workspace-message workspace-message--error" role="alert">
            {error}
          </p>
        )}

        {!isLoading && !error && messages.length === 0 && (
          <div className="workspace-chat__empty">
            <p>No messages yet.</p>
            <small>Send a message below to start collaborating with your team.</small>
          </div>
        )}

        {!isLoading && messages.map((m) => {
          const currentUserId = user?.id || user?._id;
          const isSelf = Boolean(
            currentUserId &&
              (String(m.senderId || '') === String(currentUserId) ||
                String(m.sender?._id || m.sender?.id || '') === String(currentUserId))
          );
          const senderName = m.sender?.name || (isSelf ? user?.name : 'Workspace Member');
          const initials = getInitials(senderName);

          return (
            <article
              key={m._id}
              className={`workspace-chat__message${isSelf ? ' workspace-chat__message--self' : ''}`}
              data-testid={`message-${m._id}`}
            >
              <div className="workspace-chat__avatar" aria-hidden="true">
                {initials}
              </div>
              <div className="workspace-chat__bubble">
                <div className="workspace-chat__meta">
                  <span className="workspace-chat__sender">
                    {senderName} {isSelf && '(You)'}
                  </span>
                  <time className="workspace-chat__time" dateTime={m.createdAt}>
                    {formatTimestamp(m.createdAt)}
                  </time>
                </div>
                <div className="workspace-chat__content">
                  {m.content}
                </div>
              </div>
            </article>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {sendError && (
        <p className="workspace-message workspace-message--error" style={{ margin: '0 20px 8px' }} role="alert">
          {sendError}
        </p>
      )}

      <form className="workspace-chat__form" onSubmit={handleSendMessage}>
        <input
          className="workspace-chat__input"
          type="text"
          placeholder="Type a message… (Press Enter to send)"
          maxLength={5000}
          value={inputContent}
          onChange={(e) => setInputContent(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isSending}
          aria-label="Message content"
        />
        <button
          className="workspace-chat__send-btn"
          type="submit"
          disabled={isSending || !inputContent.trim()}
        >
          {isSending ? 'Sending…' : 'Send'}
        </button>
      </form>
    </div>
  );
}

