import { Link, NavLink, useLocation } from 'react-router-dom';
import { navigationItems } from '../constants/navigation.js';
import { useAuth } from '../state/AuthContext.jsx';
import BrandMark from './BrandMark.jsx';

const icons = {
  overview: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
  chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-2 2v-6a7.5 7.5 0 1 1 17-3.5Z" /><path d="M7 10h7M7 14h4" /></>,
  tasks: <><path d="m5 12 4 4L19 6" /><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" /></>,
  files: <><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" /><polyline points="14 2 14 8 20 8" /></>,
  whiteboard: <><rect x="3" y="3" width="18" height="12" rx="2" /><path d="M8 21h8M12 15v6" /></>,
  meetings: <><rect x="3" y="5" width="13" height="14" rx="3" /><path d="m16 10 5-3v10l-5-3" /></>,
  notes: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h8" /></>,
};

function NavIcon({ name }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icons[name]}
    </svg>
  );
}

export default function Sidebar() {
  const { user, logout } = useAuth();
  const location = useLocation();

  const workspaceMatch = location.pathname.match(/^\/workspaces\/([a-f\d]{24})/i);
  let activeWorkspaceId = workspaceMatch ? workspaceMatch[1] : null;
  if (!activeWorkspaceId && typeof window !== 'undefined' && window.sessionStorage) {
    activeWorkspaceId = window.sessionStorage.getItem('syncora_active_workspace_id');
  }

  const chatTarget = activeWorkspaceId
    ? `/workspaces/${activeWorkspaceId}/chat`
    : '/workspaces?select=chat';

  const notesTarget = activeWorkspaceId
    ? `/workspaces/${activeWorkspaceId}/notes`
    : '/workspaces?select=notes';

  const tasksTarget = activeWorkspaceId
    ? `/workspaces/${activeWorkspaceId}/tasks`
    : '/workspaces?select=tasks';

  const filesTarget = activeWorkspaceId
    ? `/workspaces/${activeWorkspaceId}/files`
    : '/workspaces?select=files';

  const whiteboardTarget = activeWorkspaceId
    ? `/workspaces/${activeWorkspaceId}/whiteboard`
    : '/workspaces?select=whiteboard';

  const meetingsTarget = activeWorkspaceId
    ? `/workspaces/${activeWorkspaceId}/meetings`
    : '/workspaces?select=meetings';

  return (
    <aside className="sidebar">
      <div className="sidebar-brand"><BrandMark /></div>
      <Link className="workspace-switcher" to="/workspaces">
        <span className="workspace-avatar">S</span>
        <span className="workspace-switcher__copy"><strong>Workspaces</strong><small>Your spaces</small></span>
        <span className="chevron" aria-hidden="true">⌄</span>
      </Link>
      <nav className="side-nav" aria-label="Main navigation">
        <p className="nav-caption">WORKSPACE</p>
        {navigationItems.map((item) => {
          if (!item.available) {
            return (
              <div className="nav-item nav-item--disabled" key={item.label} aria-disabled="true" title="Available in a later phase">
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
                <span className="nav-soon">SOON</span>
              </div>
            );
          }

          if (item.label === 'Chat') {
            const isChatActive = location.pathname.includes('/chat') || location.search.includes('tab=chat');
            return (
              <NavLink
                className={`nav-item${isChatActive ? ' nav-item--active' : ''}`}
                key={item.label}
                to={chatTarget}
                aria-label="Workspace Chat"
              >
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
              </NavLink>
            );
          }

          if (item.label === 'Tasks') {
            const isTasksActive = location.pathname.includes('/tasks') || location.search.includes('tab=tasks');
            return (
              <NavLink
                className={`nav-item${isTasksActive ? ' nav-item--active' : ''}`}
                key={item.label}
                to={tasksTarget}
                aria-label="Workspace Tasks"
              >
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
              </NavLink>
            );
          }

          if (item.label === 'Files') {
            const isFilesActive = location.pathname.includes('/files') || location.search.includes('tab=files');
            return (
              <NavLink
                className={`nav-item${isFilesActive ? ' nav-item--active' : ''}`}
                key={item.label}
                to={filesTarget}
                aria-label="Workspace Files"
              >
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
              </NavLink>
            );
          }

          if (item.label === 'Whiteboard') {
            const isWhiteboardActive = location.pathname.includes('/whiteboard') || location.search.includes('tab=whiteboard');
            return (
              <NavLink
                className={`nav-item${isWhiteboardActive ? ' nav-item--active' : ''}`}
                key={item.label}
                to={whiteboardTarget}
                aria-label="Workspace Whiteboard"
              >
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
              </NavLink>
            );
          }

          if (item.label === 'Meetings') {
            const isMeetingsActive = location.pathname.includes('/meetings') || location.search.includes('tab=meetings');
            return (
              <NavLink
                className={`nav-item${isMeetingsActive ? ' nav-item--active' : ''}`}
                key={item.label}
                to={meetingsTarget}
                aria-label="Workspace Meetings"
              >
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
              </NavLink>
            );
          }

          if (item.label === 'Notes') {
            const isNotesActive = location.pathname.includes('/notes') || location.search.includes('tab=notes');
            return (
              <NavLink
                className={`nav-item${isNotesActive ? ' nav-item--active' : ''}`}
                key={item.label}
                to={notesTarget}
                aria-label="Workspace Notes"
              >
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
              </NavLink>
            );
          }

          return (
            <NavLink
              className={({ isActive }) => `nav-item${isActive ? ' nav-item--active' : ''}`}
              key={item.label}
              to={item.to}
              end={item.to === '/dashboard'}
            >
              <NavIcon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
      <div className="sidebar-bottom">
        <span className="sidebar-bottom__label">A calmer way to work together.</span>
        <div className="sidebar-profile">
          <span className="profile-avatar" aria-hidden="true">{user?.name?.[0]?.toUpperCase() || 'S'}</span>
          <span className="sidebar-profile__copy"><strong>{user?.name || 'Syncora'}</strong><small>{user?.email || 'Signed in'}</small></span>
          <button className="logout-button" type="button" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </div>
    </aside>
  );
}
