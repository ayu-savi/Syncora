function getInitials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export default function WorkspacePresence({
  members = [],
  isConnected = false,
  isJoined = false,
  error = null,
  currentUserId = null,
}) {
  const isOnline = isConnected && isJoined;
  const count = members.length;

  let statusText = 'Connecting…';
  let dotClass = 'workspace-presence-dot--connecting';
  let title = 'Connecting to workspace presence…';

  if (error) {
    statusText = 'Offline';
    dotClass = 'workspace-presence-dot--disconnected';
    title = error;
  } else if (!isConnected) {
    statusText = isJoined ? 'Reconnecting…' : 'Connecting…';
    dotClass = 'workspace-presence-dot--connecting';
    title = 'Reconnecting to presence server…';
  } else if (isOnline) {
    statusText = count === 1 ? '1 online' : `${count} online`;
    dotClass = 'workspace-presence-dot--active';
    title = `${count} active member${count === 1 ? '' : 's'} in this workspace`;
  }

  return (
    <div
      className="workspace-presence-bar"
      data-testid="workspace-presence-bar"
      role="status"
      aria-label="Workspace online presence"
    >
      <div className="workspace-presence-status" title={title}>
        <span
          className={`workspace-presence-dot ${dotClass}`}
          data-testid="workspace-presence-dot"
          aria-hidden="true"
        />
        <span
          className="workspace-presence-status-text"
          data-testid="workspace-presence-status"
        >
          {statusText}
        </span>
      </div>

      {isOnline && count > 0 && (
        <div
          className="workspace-presence-avatars"
          data-testid="workspace-presence-avatars"
        >
          {members.map((member) => {
            const memberId = member.userId || member._id;
            const isSelf = currentUserId && String(memberId) === String(currentUserId);
            const label = `${member.name || 'Member'} (${member.email || 'Online'})${isSelf ? ' (You)' : ''}`;

            return (
              <div
                key={memberId}
                className={`workspace-presence-avatar${isSelf ? ' workspace-presence-avatar--self' : ''}`}
                style={{ backgroundColor: member.color || '#2563eb' }}
                title={label}
                aria-label={label}
                data-testid={`presence-avatar-${memberId}`}
              >
                {getInitials(member.name)}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

