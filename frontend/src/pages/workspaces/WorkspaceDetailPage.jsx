import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  addWorkspaceMember,
  deleteWorkspace,
  getWorkspace,
  getWorkspaceInsights,
  inviteWorkspaceMember,
  listWorkspaceMembers,
  removeWorkspaceMember,
  searchWorkspace,
  updateWorkspace,
  updateWorkspaceMemberRole,
} from '../../api/client.js';
import { useAuth } from '../../state/AuthContext.jsx';
import WorkspaceChat from '../../components/workspace/WorkspaceChat.jsx';
import WorkspaceNotes from '../../components/workspace/WorkspaceNotes.jsx';
import WorkspaceTasks from '../../components/workspace/WorkspaceTasks.jsx';
import WorkspaceFiles from '../../components/workspace/WorkspaceFiles.jsx';
import WorkspaceWhiteboard from '../../components/workspace/WorkspaceWhiteboard.jsx';
import WorkspacePresence from '../../components/workspace/WorkspacePresence.jsx';
import WorkspaceActivity from '../../components/workspace/WorkspaceActivity.jsx';
import WorkspaceMeetings from '../../components/workspace/WorkspaceMeetings.jsx';
import { useWorkspacePresence } from '../../hooks/useWorkspacePresence.js';

const futureSections = ['Chat', 'Notes', 'Tasks', 'Files', 'Whiteboard', 'Activity', 'Meetings'];

function formatErrorMessage(error, defaultMsg) {
  if (error?.status === 401) return 'Your session has expired. Please sign in again.';
  if (error?.status === 403) return 'You do not have permission to perform this action.';
  if (error?.status === 404) return 'The requested resource was not found.';
  if (error?.status === 409) return 'User is already a member of this workspace.';
  return error?.message || defaultMsg;
}

export default function WorkspaceDetailPage({ defaultTab }) {
  const { workspaceId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const presence = useWorkspacePresence(workspaceId);

  const [workspace, setWorkspace] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const initialTab = defaultTab
    || (location.pathname.endsWith('/meetings')
      ? 'meetings'
      : location.pathname.endsWith('/activity')
      ? 'activity'
      : location.pathname.endsWith('/whiteboard')
      ? 'whiteboard'
      : location.pathname.endsWith('/files')
        ? 'files'
        : location.pathname.endsWith('/tasks')
          ? 'tasks'
          : location.pathname.endsWith('/notes')
            ? 'notes'
            : location.pathname.endsWith('/chat')
              ? 'chat'
              : searchParams.get('tab') || 'overview');
  const [activeTab, setActiveTab] = useState(initialTab);

  useEffect(() => {
    if (defaultTab) {
      setActiveTab(defaultTab);
    } else if (location.pathname.endsWith('/meetings')) {
      setActiveTab('meetings');
    } else if (location.pathname.endsWith('/activity')) {
      setActiveTab('activity');
    } else if (location.pathname.endsWith('/whiteboard')) {
      setActiveTab('whiteboard');
    } else if (location.pathname.endsWith('/files')) {
      setActiveTab('files');
    } else if (location.pathname.endsWith('/tasks')) {
      setActiveTab('tasks');
    } else if (location.pathname.endsWith('/notes')) {
      setActiveTab('notes');
    } else if (location.pathname.endsWith('/chat')) {
      setActiveTab('chat');
    } else {
      const tabParam = searchParams.get('tab');
      if (tabParam && ['overview', 'chat', 'notes', 'tasks', 'files', 'whiteboard', 'activity', 'meetings', 'members', 'settings'].includes(tabParam)) {
        setActiveTab(tabParam);
      }
    }
  }, [defaultTab, location.pathname, searchParams]);

  // Members state
  const [members, setMembers] = useState([]);
  const [isMembersLoading, setIsMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState('');
  const [showAddMember, setShowAddMember] = useState(false);
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState('member');
  const [isAddingMember, setIsAddingMember] = useState(false);
  const [addMemberError, setAddMemberError] = useState('');
  const [confirmingRemoveId, setConfirmingRemoveId] = useState(null);
  const [isRemoving, setIsRemoving] = useState(false);

  // Settings state
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [settingsSuccess, setSettingsSuccess] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Project insights state
  const [insightsData, setInsightsData] = useState(null);
  const [isInsightsLoading, setIsInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState('');

  // Pending invitation form state
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('member');
  const [isInvitingMember, setIsInvitingMember] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [inviteSuccess, setInviteSuccess] = useState('');

  // Global search state
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [globalSearchResults, setGlobalSearchResults] = useState(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  const callerRole = workspace?.role || 'member';
  const isOwner = callerRole === 'owner';
  const isAdmin = callerRole === 'admin' || isOwner;

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setWorkspace(null);
    setError('');

    getWorkspace(workspaceId)
      .then((result) => {
        if (active) {
          setWorkspace(result);
          setEditName(result.name || '');
          setEditDescription(result.description || '');
          if (typeof window !== 'undefined' && window.sessionStorage) {
            window.sessionStorage.setItem('syncora_active_workspace_id', result._id);
          }
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.status === 404
            ? 'This workspace could not be found or you do not have access to it.'
            : requestError.status === 401
              ? 'Your session has expired. Please sign in again.'
              : requestError.message || 'Unable to load this workspace.');
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    setIsMembersLoading(true);
    setMembersError('');

    listWorkspaceMembers(workspaceId)
      .then((items) => {
        if (active) setMembers(items);
      })
      .catch((err) => {
        if (active) setMembersError(formatErrorMessage(err, 'Unable to load workspace members.'));
      })
      .finally(() => {
        if (active) setIsMembersLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  async function loadWorkspaceInsights() {
    if (!workspaceId) return;
    setIsInsightsLoading(true);
    setInsightsError('');
    try {
      const data = await getWorkspaceInsights(workspaceId);
      setInsightsData(data);
    } catch (err) {
      setInsightsError(err?.message || 'Insights are currently unavailable.');
    } finally {
      setIsInsightsLoading(false);
    }
  }

  useEffect(() => {
    if (!workspaceId || !workspace || activeTab !== 'overview') return;
    loadWorkspaceInsights();
  }, [workspaceId, Boolean(workspace), activeTab]);

  async function handleGlobalSearchSubmit(e) {
    e.preventDefault();
    const trimmed = globalSearchQuery.trim();
    if (!trimmed) {
      setGlobalSearchResults(null);
      return;
    }

    setIsSearching(true);
    setSearchError('');
    try {
      const data = await searchWorkspace(workspaceId, trimmed);
      setGlobalSearchResults(data);
    } catch (err) {
      setSearchError(formatErrorMessage(err, 'Search failed.'));
    } finally {
      setIsSearching(false);
    }
  }

  async function handleSendInvitation(e) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setIsInvitingMember(true);
    setInviteError('');
    setInviteSuccess('');
    try {
      await inviteWorkspaceMember(workspaceId, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteSuccess(`Invitation sent to ${inviteEmail.trim()}.`);
      setInviteEmail('');
      setInviteRole('member');
      setShowInviteForm(false);
    } catch (err) {
      setInviteError(formatErrorMessage(err, 'Failed to send invitation.'));
    } finally {
      setIsInvitingMember(false);
    }
  }

  async function handleAddMember(event) {
    event.preventDefault();
    const email = newMemberEmail.trim();
    if (!email) {
      setAddMemberError('Email address is required.');
      return;
    }

    setIsAddingMember(true);
    setAddMemberError('');
    try {
      const added = await addWorkspaceMember(workspaceId, { email, role: newMemberRole });
      setMembers((prev) => [...prev, added]);
      setNewMemberEmail('');
      setNewMemberRole('member');
      setShowAddMember(false);
    } catch (err) {
      setAddMemberError(formatErrorMessage(err, 'Failed to add member.'));
    } finally {
      setIsAddingMember(false);
    }
  }

  async function handleRoleChange(memberId, newRole) {
    try {
      const updated = await updateWorkspaceMemberRole(workspaceId, memberId, newRole);
      setMembers((prev) => prev.map((m) => (m._id === memberId ? updated : m)));
      // If ownership was transferred by caller, refresh workspace to update caller's role
      if (newRole === 'owner') {
        const refreshedWorkspace = await getWorkspace(workspaceId);
        setWorkspace(refreshedWorkspace);
      }
    } catch (err) {
      setMembersError(formatErrorMessage(err, 'Failed to update member role.'));
    }
  }

  async function handleRemoveMember(memberId, isSelf) {
    setIsRemoving(true);
    setMembersError('');
    try {
      await removeWorkspaceMember(workspaceId, memberId);
      if (isSelf) {
        navigate('/workspaces', { replace: true });
        return;
      }
      setMembers((prev) => prev.filter((m) => m._id !== memberId));
      setConfirmingRemoveId(null);
    } catch (err) {
      setMembersError(formatErrorMessage(err, 'Failed to remove member.'));
    } finally {
      setIsRemoving(false);
    }
  }

  async function handleSaveSettings(event) {
    event.preventDefault();
    const trimmedName = editName.trim();
    const trimmedDesc = editDescription.trim();
    if (!trimmedName) {
      setSettingsError('Workspace name is required.');
      return;
    }
    if (trimmedName.length > 100 || trimmedDesc.length > 500) {
      setSettingsError('Workspace name must be 100 characters or fewer and description 500 characters or fewer.');
      return;
    }

    setIsSavingSettings(true);
    setSettingsError('');
    setSettingsSuccess('');
    try {
      const updated = await updateWorkspace(workspaceId, {
        name: trimmedName,
        description: trimmedDesc,
      });
      setWorkspace((prev) => ({ ...prev, ...updated }));
      setSettingsSuccess('Workspace settings updated successfully.');
    } catch (err) {
      setSettingsError(formatErrorMessage(err, 'Failed to update workspace settings.'));
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function handleDeleteWorkspace() {
    setIsDeleting(true);
    setDeleteError('');
    try {
      await deleteWorkspace(workspaceId);
      navigate('/workspaces', { replace: true });
    } catch (err) {
      setDeleteError(formatErrorMessage(err, 'Failed to delete workspace.'));
      setIsDeleting(false);
    }
  }

  if (isLoading) {
    return <p className="workspace-message" role="status">Loading workspace…</p>;
  }

  if (error) {
    return (
      <section className="workspace-page">
        <p className="workspace-message workspace-message--error" role="alert">{error}</p>
        <Link className="primary-link" to="/workspaces">Back to workspaces</Link>
      </section>
    );
  }

  return (
    <section className="workspace-page">
      <Link className="workspace-back-link" to="/workspaces">← All workspaces</Link>
      
      <header className="workspace-detail">
        <div className="workspace-detail__header-row">
          <div>
            <p className="eyebrow">WORKSPACE</p>
            <h1>{workspace.name}</h1>
            {workspace.description && <p className="workspace-page__description">{workspace.description}</p>}
          </div>

          <div className="workspace-global-search">
            <form className="workspace-global-search__form" onSubmit={handleGlobalSearchSubmit}>
              <input
                type="search"
                className="workspace-global-search__input"
                placeholder="Search tasks, notes, files, chat, meetings…"
                aria-label="Search workspace"
                value={globalSearchQuery}
                onChange={(e) => {
                  setGlobalSearchQuery(e.target.value);
                  if (!e.target.value.trim()) {
                    setGlobalSearchResults(null);
                  }
                }}
                data-testid="workspace-global-search-input"
              />
              <button
                type="submit"
                className="workspace-action workspace-action--sm workspace-action--secondary"
                disabled={isSearching}
                data-testid="workspace-global-search-btn"
              >
                {isSearching ? '…' : 'Search'}
              </button>
            </form>

            {searchError && (
              <p className="workspace-message workspace-message--error" role="alert">
                {searchError}
              </p>
            )}

            {globalSearchResults && (
              <div className="workspace-search-results" data-testid="workspace-search-results">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{globalSearchResults.totalCount} result(s) for &ldquo;{globalSearchResults.query}&rdquo;</strong>
                  <button
                    type="button"
                    className="meeting-artifacts__close-btn"
                    onClick={() => setGlobalSearchResults(null)}
                    aria-label="Close search results"
                  >
                    ×
                  </button>
                </div>

                {globalSearchResults.totalCount === 0 ? (
                  <p style={{ margin: 0, fontSize: '12px', opacity: 0.75 }}>No matching items found.</p>
                ) : (
                  <>
                    {globalSearchResults.results?.tasks?.length > 0 && (
                      <div className="workspace-search-group">
                        <h4>Tasks</h4>
                        {globalSearchResults.results.tasks.map((t) => (
                          <button key={t._id} type="button" onClick={() => { setActiveTab('tasks'); setGlobalSearchResults(null); }}>
                            {t.title} ({t.status})
                          </button>
                        ))}
                      </div>
                    )}
                    {globalSearchResults.results?.notes?.length > 0 && (
                      <div className="workspace-search-group">
                        <h4>Notes</h4>
                        {globalSearchResults.results.notes.map((n) => (
                          <button key={n._id} type="button" onClick={() => { setActiveTab('notes'); setGlobalSearchResults(null); }}>
                            {n.title}
                          </button>
                        ))}
                      </div>
                    )}
                    {globalSearchResults.results?.files?.length > 0 && (
                      <div className="workspace-search-group">
                        <h4>Files</h4>
                        {globalSearchResults.results.files.map((f) => (
                          <button key={f._id} type="button" onClick={() => { setActiveTab('files'); setGlobalSearchResults(null); }}>
                            {f.filename}
                          </button>
                        ))}
                      </div>
                    )}
                    {globalSearchResults.results?.messages?.length > 0 && (
                      <div className="workspace-search-group">
                        <h4>Chat</h4>
                        {globalSearchResults.results.messages.map((m) => (
                          <button key={m._id} type="button" onClick={() => { setActiveTab('chat'); setGlobalSearchResults(null); }}>
                            {m.sender?.name ? `${m.sender.name}: ` : ''}{m.content}
                          </button>
                        ))}
                      </div>
                    )}
                    {globalSearchResults.results?.meetings?.length > 0 && (
                      <div className="workspace-search-group">
                        <h4>Meetings</h4>
                        {globalSearchResults.results.meetings.map((m) => (
                          <button key={m._id} type="button" onClick={() => { setActiveTab('meetings'); setGlobalSearchResults(null); }}>
                            {m.title} ({m.status})
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <WorkspacePresence
            members={presence.members}
            isConnected={presence.isConnected}
            isJoined={presence.isJoined}
            error={presence.error}
            currentUserId={presence.currentUserId}
          />
        </div>
      </header>

      <nav className="workspace-tabs" role="tablist" aria-label="Workspace views">
        <button
          className={`workspace-tab${activeTab === 'overview' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
        >
          Overview
        </button>
        <button
          className={`workspace-tab${activeTab === 'chat' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'chat'}
          onClick={() => setActiveTab('chat')}
        >
          Chat
        </button>
        <button
          className={`workspace-tab${activeTab === 'notes' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'notes'}
          onClick={() => setActiveTab('notes')}
        >
          Notes
        </button>
        <button
          className={`workspace-tab${activeTab === 'tasks' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'tasks'}
          onClick={() => setActiveTab('tasks')}
        >
          Tasks
        </button>
        <button
          className={`workspace-tab${activeTab === 'files' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'files'}
          onClick={() => setActiveTab('files')}
        >
          Files
        </button>
        <button
          className={`workspace-tab${activeTab === 'whiteboard' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'whiteboard'}
          onClick={() => setActiveTab('whiteboard')}
        >
          Whiteboard
        </button>
        <button
          className={`workspace-tab${activeTab === 'activity' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'activity'}
          onClick={() => setActiveTab('activity')}
        >
          Activity
        </button>
        <button
          className={`workspace-tab${activeTab === 'meetings' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'meetings'}
          onClick={() => setActiveTab('meetings')}
        >
          Meetings
        </button>
        <button
          className={`workspace-tab${activeTab === 'members' ? ' workspace-tab--active' : ''}`}
          role="tab"
          aria-selected={activeTab === 'members'}
          onClick={() => setActiveTab('members')}
        >
          Members ({members.length})
        </button>
        {isAdmin && (
          <button
            className={`workspace-tab${activeTab === 'settings' ? ' workspace-tab--active' : ''}`}
            role="tab"
            aria-selected={activeTab === 'settings'}
            onClick={() => setActiveTab('settings')}
          >
            Settings
          </button>
        )}
      </nav>

      {activeTab === 'overview' && (
        <>
          <div className="workspace-presence-overview-card" data-testid="workspace-presence-overview">
            <div className="workspace-presence-overview-header">
              <h2 className="workspace-presence-overview-title">Active in Workspace</h2>
              <span className="workspace-presence-status">
                <span
                  className={`workspace-presence-dot ${presence.isConnected && presence.isJoined ? 'workspace-presence-dot--active' : 'workspace-presence-dot--connecting'}`}
                  aria-hidden="true"
                />
                <span data-testid="overview-presence-status-text">
                  {presence.isConnected && presence.isJoined
                    ? `${presence.members.length} online`
                    : presence.error ? 'Offline' : 'Connecting…'}
                </span>
              </span>
            </div>
            {presence.isConnected && presence.isJoined ? (
              presence.members.length > 0 ? (
                <div className="workspace-presence-overview-list" data-testid="workspace-presence-overview-list">
                  {presence.members.map((member) => {
                    const memberId = member.userId || member._id;
                    const isSelf = presence.currentUserId && String(memberId) === String(presence.currentUserId);
                    return (
                      <div
                        key={memberId}
                        className={`workspace-presence-overview-badge${isSelf ? ' workspace-presence-overview-badge--self' : ''}`}
                        data-testid={`overview-presence-member-${memberId}`}
                      >
                        <span className="workspace-presence-overview-dot" aria-hidden="true" />
                        <span className="workspace-presence-overview-name">
                          {member.name || 'Member'}{isSelf ? ' (You)' : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="workspace-presence-overview-empty">No members are currently online.</p>
              )
            ) : (
              <p className="workspace-presence-overview-empty">
                {presence.error ? 'Presence is currently unavailable.' : 'Connecting to workspace presence…'}
              </p>
            )}
          </div>

          <div className="workspace-feature-grid">
            {futureSections.map((section) => {
              if (section === 'Chat') {
                return (
                  <article
                    className="workspace-feature workspace-feature--active"
                    key={section}
                    onClick={() => setActiveTab('chat')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTab('chat');
                      }
                    }}
                    aria-label="Open Workspace Chat"
                  >
                    <h2>{section}</h2>
                    <p>Real-time team messaging and discussions.</p>
                    <span className="workspace-feature__action">Open Chat →</span>
                  </article>
                );
              }
              if (section === 'Notes') {
                return (
                  <article
                    className="workspace-feature workspace-feature--active"
                    key={section}
                    onClick={() => setActiveTab('notes')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTab('notes');
                      }
                    }}
                    aria-label="Open Workspace Notes"
                  >
                    <h2>{section}</h2>
                    <p>Capture thoughts, documentation, and shared workspace knowledge.</p>
                    <span className="workspace-feature__action">Open Notes →</span>
                  </article>
                );
              }
              if (section === 'Tasks') {
                return (
                  <article
                    className="workspace-feature workspace-feature--active"
                    key={section}
                    onClick={() => setActiveTab('tasks')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTab('tasks');
                      }
                    }}
                    aria-label="Open Workspace Tasks"
                  >
                    <h2>{section}</h2>
                    <p>Track progress, assign work, and organize team deliverables.</p>
                    <span className="workspace-feature__action">Open Tasks →</span>
                  </article>
                );
              }
              if (section === 'Files') {
                return (
                  <article
                    className="workspace-feature workspace-feature--active"
                    key={section}
                    onClick={() => setActiveTab('files')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTab('files');
                      }
                    }}
                    aria-label="Open Workspace Files"
                  >
                    <h2>{section}</h2>
                    <p>Upload, share, and manage project documents and assets.</p>
                    <span className="workspace-feature__action">Open Files →</span>
                  </article>
                );
              }
              if (section === 'Whiteboard') {
                return (
                  <article
                    className="workspace-feature workspace-feature--active"
                    key={section}
                    onClick={() => setActiveTab('whiteboard')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTab('whiteboard');
                      }
                    }}
                    aria-label="Open Workspace Whiteboard"
                  >
                    <h2>{section}</h2>
                    <p>Collaborative drawing, diagrams, and visual brainstorming.</p>
                    <span className="workspace-feature__action">Open Whiteboard →</span>
                  </article>
                );
              }
              if (section === 'Activity') {
                return (
                  <article
                    className="workspace-feature workspace-feature--active"
                    key={section}
                    onClick={() => setActiveTab('activity')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTab('activity');
                      }
                    }}
                    aria-label="Open Workspace Activity"
                  >
                    <h2>{section}</h2>
                    <p>Audit trail of actions, updates, and workspace events.</p>
                    <span className="workspace-feature__action">Open Activity →</span>
                  </article>
                );
              }
              if (section === 'Meetings') {
                return (
                  <article
                    className="workspace-feature workspace-feature--active"
                    key={section}
                    onClick={() => setActiveTab('meetings')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTab('meetings');
                      }
                    }}
                    aria-label="Open Workspace Meetings"
                  >
                    <h2>{section}</h2>
                    <p>Schedule, collaborate, and join real-time audio and video sessions.</p>
                    <span className="workspace-feature__action">Open Meetings →</span>
                  </article>
                );
              }
              return (
                <article className="workspace-feature" key={section}>
                  <h2>{section}</h2>
                  <p>Coming in a future phase.</p>
                </article>
              );
            })}
          </div>

          <section className="workspace-insights-card" data-testid="workspace-project-insights">
            <div className="workspace-insights-card__header">
              <div>
                <h2 style={{ margin: 0, fontSize: '16px' }}>Project Insights</h2>
                <p style={{ margin: '2px 0 0', fontSize: '12px', opacity: 0.78 }}>
                  AI synthesis across workspace meetings, decisions, and task health.
                </p>
              </div>
              <button
                type="button"
                className="workspace-action workspace-action--sm workspace-action--secondary"
                onClick={loadWorkspaceInsights}
                disabled={isInsightsLoading}
                data-testid="refresh-insights-btn"
              >
                {isInsightsLoading ? 'Refreshing…' : 'Refresh Insights'}
              </button>
            </div>

            {isInsightsLoading && !insightsData ? (
              <p style={{ margin: 0, fontSize: '13px', opacity: 0.75 }}>Analyzing workspace activity…</p>
            ) : insightsError && !insightsData ? (
              <p style={{ margin: 0, fontSize: '13px', opacity: 0.78 }} data-testid="insights-fallback-msg">
                Insights are temporarily unavailable ({insightsError}).
              </p>
            ) : insightsData?.insights ? (
              <>
                <div className="workspace-insights-card__metrics">
                  <span className="meeting-artifacts__pill">
                    Total Tasks: {insightsData.metrics?.taskStats?.total ?? 0}
                  </span>
                  <span className="meeting-artifacts__pill">
                    Blocked: {insightsData.metrics?.taskStats?.blocked ?? 0}
                  </span>
                  <span className="meeting-artifacts__pill">
                    Overdue: {insightsData.metrics?.taskStats?.overdue ?? 0}
                  </span>
                  <span className="meeting-artifacts__pill">
                    Meetings: {insightsData.metrics?.meetingCount ?? 0}
                  </span>
                </div>

                <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.5 }} data-testid="insights-overview-text">
                  {insightsData.insights.overview}
                </p>

                <div className="workspace-insights-card__grid">
                  <div className="workspace-insights-card__panel">
                    <h3>Highlights</h3>
                    <ul>
                      {(insightsData.insights.highlights || []).map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="workspace-insights-card__panel">
                    <h3>Risks &amp; Blockers</h3>
                    {insightsData.insights.risks?.length > 0 ? (
                      <ul>
                        {insightsData.insights.risks.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    ) : (
                      <p style={{ margin: 0, fontSize: '12px', opacity: 0.75 }}>No active blockers detected.</p>
                    )}
                  </div>

                  <div className="workspace-insights-card__panel">
                    <h3>Recommended Next Steps</h3>
                    <ul>
                      {(insightsData.insights.recommendedNextSteps || []).map((step, i) => (
                        <li key={i}>
                          <strong>{step.title}</strong> ({step.priority}) — {step.rationale}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </>
            ) : null}
          </section>
        </>
      )}

      {activeTab === 'chat' && (
        <div className="workspace-section">
          <WorkspaceChat workspaceId={workspaceId} />
        </div>
      )}

      {activeTab === 'notes' && (
        <div className="workspace-section">
          <WorkspaceNotes workspaceId={workspaceId} callerRole={callerRole} />
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="workspace-section">
          <WorkspaceTasks workspaceId={workspaceId} callerRole={callerRole} members={members} />
        </div>
      )}

      {activeTab === 'files' && (
        <div className="workspace-section">
          <WorkspaceFiles workspaceId={workspaceId} callerRole={callerRole} />
        </div>
      )}

      {activeTab === 'whiteboard' && (
        <div className="workspace-section">
          <WorkspaceWhiteboard workspaceId={workspaceId} callerRole={callerRole} />
        </div>
      )}

      {activeTab === 'activity' && (
        <div className="workspace-section">
          <WorkspaceActivity key={workspaceId} workspaceId={workspaceId} />
        </div>
      )}

      {activeTab === 'meetings' && (
        <div className="workspace-section">
          <WorkspaceMeetings workspaceId={workspaceId} callerRole={callerRole} />
        </div>
      )}

      {activeTab === 'members' && (
        <div className="workspace-section">
          <div className="workspace-section-header">
            <div>
              <h2>Team members</h2>
              <p className="workspace-page__description">People who have access to this workspace.</p>
            </div>
            {isAdmin && (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {!showInviteForm && (
                  <button
                    className="workspace-action workspace-action--secondary"
                    type="button"
                    onClick={() => {
                      setShowInviteForm(true);
                      setShowAddMember(false);
                      setInviteError('');
                      setInviteSuccess('');
                    }}
                    data-testid="open-invite-member-btn"
                  >
                    Invite by email
                  </button>
                )}
                {!showAddMember && (
                  <button
                    className="workspace-action"
                    type="button"
                    onClick={() => {
                      setShowAddMember(true);
                      setShowInviteForm(false);
                      setAddMemberError('');
                    }}
                  >
                    Add member
                  </button>
                )}
              </div>
            )}
          </div>

          {inviteSuccess && (
            <p className="workspace-message workspace-message--success" role="status" data-testid="invite-member-success">
              {inviteSuccess}
            </p>
          )}

          {showInviteForm && (
            <form className="workspace-form" onSubmit={handleSendInvitation} data-testid="invite-member-form">
              <h2>Send a workspace invitation</h2>
              <p className="workspace-page__description">
                Send a pending invitation to a registered user so they can accept or decline.
              </p>
              <label htmlFor="invite-member-email">Email address</label>
              <input
                id="invite-member-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="colleague@example.com"
                data-testid="invite-member-email-input"
              />
              <label htmlFor="invite-member-role">Role</label>
              <select
                id="invite-member-role"
                className="workspace-select"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
                data-testid="invite-member-role-select"
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>

              {inviteError && (
                <p className="workspace-message workspace-message--error" role="alert">
                  {inviteError}
                </p>
              )}

              <div className="workspace-form__actions">
                <button
                  className="workspace-form__cancel"
                  type="button"
                  onClick={() => setShowInviteForm(false)}
                >
                  Cancel
                </button>
                <button
                  className="workspace-action"
                  type="submit"
                  disabled={isInvitingMember}
                  data-testid="submit-invite-member-btn"
                >
                  {isInvitingMember ? 'Sending…' : 'Send invitation'}
                </button>
              </div>
            </form>
          )}

          {showAddMember && (
            <form className="workspace-form" onSubmit={handleAddMember}>
              <h2>Add a team member</h2>
              <p className="workspace-page__description">
                Invite an existing registered user by their email address.
              </p>
              <label htmlFor="member-email">Email address</label>
              <input
                id="member-email"
                type="email"
                required
                value={newMemberEmail}
                onChange={(e) => setNewMemberEmail(e.target.value)}
                placeholder="colleague@example.com"
              />
              <label htmlFor="member-role">Role</label>
              <select
                id="member-role"
                className="workspace-select"
                value={newMemberRole}
                onChange={(e) => setNewMemberRole(e.target.value)}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>

              {addMemberError && (
                <p className="workspace-message workspace-message--error" role="alert">
                  {addMemberError}
                </p>
              )}

              <div className="workspace-form__actions">
                <button
                  className="workspace-form__cancel"
                  type="button"
                  onClick={() => setShowAddMember(false)}
                >
                  Cancel
                </button>
                <button className="workspace-action" type="submit" disabled={isAddingMember}>
                  {isAddingMember ? 'Adding…' : 'Add member'}
                </button>
              </div>
            </form>
          )}

          {isMembersLoading && <p className="workspace-message" role="status">Loading members…</p>}

          {membersError && (
            <p className="workspace-message workspace-message--error" role="alert">
              {membersError}
            </p>
          )}

          {!isMembersLoading && members.length > 0 && (
            <div className="workspace-member-list">
              {members.map((m) => {
                const memberUser = m.user || {};
                const isSelf = String(memberUser._id || m.userId) === String(user?.id);
                const isMemberOwner = m.role === 'owner';
                const isMemberAdmin = m.role === 'admin';
                const canChangeRole = isOwner && !isMemberOwner;
                const canRemove = (isOwner && !isMemberOwner)
                  || (callerRole === 'admin' && !isMemberOwner && !isMemberAdmin)
                  || (isSelf && !isMemberOwner);

                return (
                  <article className="workspace-member-card" key={m._id}>
                    <div className="workspace-member-info">
                      <span className="workspace-member-avatar" aria-hidden="true">
                        {memberUser.name?.[0]?.toUpperCase() || 'U'}
                      </span>
                      <div className="workspace-member-meta">
                        <strong>
                          {memberUser.name || 'Member'} {isSelf && '(You)'}
                        </strong>
                        <small>{memberUser.email || 'No email provided'}</small>
                      </div>
                    </div>

                    <div className="workspace-member-actions">
                      <span className={`role-badge role-badge--${m.role}`}>
                        {m.role}
                      </span>

                      {canChangeRole && (
                        <select
                          className="workspace-select"
                          value={m.role}
                          aria-label={`Change role for ${memberUser.name || 'member'}`}
                          onChange={(e) => handleRoleChange(m._id, e.target.value)}
                        >
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                          <option value="owner">Transfer Ownership</option>
                        </select>
                      )}

                      {canRemove && confirmingRemoveId !== m._id && (
                        <button
                          className="workspace-btn-danger-outline"
                          type="button"
                          onClick={() => setConfirmingRemoveId(m._id)}
                        >
                          {isSelf ? 'Leave workspace' : 'Remove'}
                        </button>
                      )}

                      {confirmingRemoveId === m._id && (
                        <div className="workspace-confirm-box">
                          <span>{isSelf ? 'Leave this workspace?' : 'Remove this member?'}</span>
                          <button
                            className="workspace-btn-danger-sm"
                            type="button"
                            disabled={isRemoving}
                            onClick={() => handleRemoveMember(m._id, isSelf)}
                          >
                            {isRemoving ? 'Removing…' : 'Confirm'}
                          </button>
                          <button
                            className="workspace-btn-cancel-sm"
                            type="button"
                            onClick={() => setConfirmingRemoveId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'settings' && isAdmin && (
        <div className="workspace-section">
          <form className="workspace-form" onSubmit={handleSaveSettings}>
            <h2>Workspace settings</h2>
            <p className="workspace-page__description">
              Update your workspace profile and configuration.
            </p>

            <label htmlFor="settings-name">Name</label>
            <input
              id="settings-name"
              name="name"
              maxLength={100}
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />

            <label htmlFor="settings-desc">Description (optional)</label>
            <textarea
              id="settings-desc"
              name="description"
              maxLength={500}
              value={editDescription}
              onChange={(e) => setEditDescription(e.target.value)}
            />

            {settingsError && (
              <p className="workspace-message workspace-message--error" role="alert">
                {settingsError}
              </p>
            )}

            {settingsSuccess && (
              <p className="workspace-message workspace-message--success" role="status">
                {settingsSuccess}
              </p>
            )}

            <div className="workspace-form__actions">
              <button className="workspace-action" type="submit" disabled={isSavingSettings}>
                {isSavingSettings ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>

          {isOwner && (
            <div className="workspace-danger-zone">
              <h3>Delete workspace</h3>
              <p>
                Permanently archive this workspace and revoke access for all members. This action cannot be undone.
              </p>

              {!confirmingDelete && (
                <button
                  className="workspace-btn-danger-outline"
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                >
                  Delete this workspace
                </button>
              )}

              {confirmingDelete && (
                <div className="workspace-confirm-box">
                  <span>Are you sure you want to delete this workspace?</span>
                  <button
                    className="workspace-btn-danger-sm"
                    type="button"
                    disabled={isDeleting}
                    onClick={handleDeleteWorkspace}
                  >
                    {isDeleting ? 'Deleting…' : 'Yes, delete workspace'}
                  </button>
                  <button
                    className="workspace-btn-cancel-sm"
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {deleteError && (
                <p className="workspace-message workspace-message--error" role="alert">
                  {deleteError}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
