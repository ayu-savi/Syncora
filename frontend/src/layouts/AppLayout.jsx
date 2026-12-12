import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar.jsx';
import { useAuth } from '../state/AuthContext.jsx';
import {
  getMyProfile,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  updateMyProfile,
} from '../api/client.js';

export default function AppLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, socket, isAuthenticated, updateUser } = useAuth();

  const isWorkspacePath = pathname.startsWith('/workspaces');
  const pageName = isWorkspacePath ? 'Workspaces' : 'Overview';

  // Notifications state
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifications, setShowNotifications] = useState(false);

  // User Profile Modal state
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileTitle, setProfileTitle] = useState('');
  const [profileBio, setProfileBio] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  useEffect(() => {
    if (!isAuthenticated) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    let active = true;
    listNotifications({ limit: 20 })
      .then((res) => {
        if (!active || !res) return;
        setNotifications(Array.isArray(res.notifications) ? res.notifications : []);
        setUnreadCount(Number(res.unreadCount || 0));
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!socket || typeof socket.on !== 'function') return undefined;

    function handleIncomingNotification(payload) {
      const incoming = payload?.notification;
      if (!incoming) return;
      setNotifications((prev) => {
        if (prev.some((item) => String(item._id) === String(incoming._id))) {
          return prev;
        }
        return [incoming, ...prev];
      });
      if (!incoming.readAt) {
        setUnreadCount((prev) => prev + 1);
      }
    }

    socket.on('notification:new', handleIncomingNotification);
    return () => {
      socket.off?.('notification:new', handleIncomingNotification);
    };
  }, [socket]);

  async function handleNotificationClick(notification) {
    if (!notification?._id) return;
    if (!notification.readAt) {
      try {
        const updated = await markNotificationRead(notification._id);
        setNotifications((prev) =>
          prev.map((n) => (String(n._id) === String(notification._id) ? updated : n)),
        );
        setUnreadCount((prev) => Math.max(0, prev - 1));
      } catch {
        // Keep UI resilient
      }
    }
    setShowNotifications(false);
    if (notification.link) {
      navigate(notification.link);
    }
  }

  async function handleMarkAllRead() {
    try {
      await markAllNotificationsRead();
      const nowIso = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: nowIso })));
      setUnreadCount(0);
    } catch {
      // Keep UI resilient
    }
  }

  function handleOpenProfile() {
    setProfileName(user?.name || '');
    setProfileTitle(user?.title || '');
    setProfileBio(user?.bio || '');
    setProfileError('');
    setProfileSuccess('');
    setShowProfileModal(true);

    getMyProfile()
      .then((fresh) => {
        if (!fresh) return;
        setProfileName(fresh.name || '');
        setProfileTitle(fresh.title || '');
        setProfileBio(fresh.bio || '');
        updateUser(fresh);
      })
      .catch(() => {});
  }

  async function handleSaveProfile(event) {
    event.preventDefault();
    const trimmedName = profileName.trim();
    if (!trimmedName) {
      setProfileError('Name cannot be empty.');
      return;
    }

    setIsSavingProfile(true);
    setProfileError('');
    setProfileSuccess('');
    try {
      const updated = await updateMyProfile({
        name: trimmedName,
        title: profileTitle.trim(),
        bio: profileBio.trim(),
      });
      updateUser(updated);
      setProfileSuccess('Profile updated.');
    } catch (err) {
      setProfileError(err?.message || 'Unable to update profile.');
    } finally {
      setIsSavingProfile(false);
    }
  }

  const avatarInitial = user?.name?.[0]?.toUpperCase() || 'S';

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        <header className="topbar">
          <div className="breadcrumb">
            <Link to="/dashboard">Syncora</Link>
            <span aria-hidden="true">/</span>
            <strong>{pageName}</strong>
          </div>
          <div className="topbar-actions">
            <span className="phase-label"><span /> PHASE 01 · FOUNDATION</span>

            <div className="topbar-notifications">
              <button
                type="button"
                className="notifications-bell-btn"
                aria-label="Notifications"
                aria-expanded={showNotifications}
                onClick={() => setShowNotifications((prev) => !prev)}
                data-testid="notifications-bell-btn"
              >
                <span aria-hidden="true">🔔</span>
                {unreadCount > 0 && (
                  <span className="notifications-unread-badge" data-testid="notifications-unread-badge">
                    {unreadCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div
                  className="notifications-popover"
                  role="region"
                  aria-label="Notifications"
                  data-testid="notifications-popover"
                >
                  <div className="notifications-popover__header">
                    <strong>Notifications</strong>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        className="notifications-mark-all-btn"
                        onClick={handleMarkAllRead}
                        data-testid="notifications-mark-all-btn"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <p className="notifications-empty">You are all caught up.</p>
                  ) : (
                    <ul className="notifications-list">
                      {notifications.map((n) => (
                        <li
                          key={n._id}
                          className={`notification-item${n.readAt ? '' : ' notification-item--unread'}`}
                        >
                          <button
                            type="button"
                            className="notification-item__btn"
                            onClick={() => handleNotificationClick(n)}
                            data-testid={`notification-item-${n._id}`}
                          >
                            <strong>{n.title}</strong>
                            {n.body && <small>{n.body}</small>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <button
              className="avatar-button"
              type="button"
              aria-label="Syncora profile"
              onClick={handleOpenProfile}
              data-testid="profile-trigger-btn"
            >
              {avatarInitial}
            </button>
          </div>
        </header>
        <main className="page-content"><Outlet /></main>
      </div>

      {showProfileModal && (
        <div
          className="workspace-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-profile-modal-title"
          data-testid="user-profile-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSavingProfile) {
              setShowProfileModal(false);
            }
          }}
        >
          <div className="workspace-modal">
            <div className="workspace-modal__header">
              <div>
                <h3 id="user-profile-modal-title">Your Profile</h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', opacity: 0.75 }}>{user?.email || ''}</p>
              </div>
              <button
                type="button"
                className="meeting-artifacts__close-btn"
                aria-label="Close profile"
                onClick={() => setShowProfileModal(false)}
                disabled={isSavingProfile}
              >
                ×
              </button>
            </div>
            <form className="workspace-modal__body workspace-form" onSubmit={handleSaveProfile}>
              <label htmlFor="profile-name">Full Name</label>
              <input
                id="profile-name"
                type="text"
                maxLength={80}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                disabled={isSavingProfile}
                data-testid="profile-name-input"
              />

              <label htmlFor="profile-title">Role / Title</label>
              <input
                id="profile-title"
                type="text"
                maxLength={100}
                placeholder="e.g., Product Engineer"
                value={profileTitle}
                onChange={(e) => setProfileTitle(e.target.value)}
                disabled={isSavingProfile}
                data-testid="profile-title-input"
              />

              <label htmlFor="profile-bio">Bio</label>
              <textarea
                id="profile-bio"
                rows={3}
                maxLength={500}
                placeholder="Tell your team what you are focusing on..."
                value={profileBio}
                onChange={(e) => setProfileBio(e.target.value)}
                disabled={isSavingProfile}
                data-testid="profile-bio-input"
              />

              {profileError && (
                <p className="workspace-message workspace-message--error" role="alert">
                  {profileError}
                </p>
              )}
              {profileSuccess && (
                <p className="workspace-message workspace-message--success" role="status" data-testid="profile-saved-msg">
                  {profileSuccess}
                </p>
              )}

              <div className="workspace-form__actions">
                <button
                  type="button"
                  className="workspace-form__cancel"
                  onClick={() => setShowProfileModal(false)}
                  disabled={isSavingProfile}
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="workspace-action"
                  disabled={isSavingProfile}
                  data-testid="profile-save-btn"
                >
                  {isSavingProfile ? 'Saving…' : 'Save profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
