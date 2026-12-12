import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  createWorkspace,
  listMyWorkspaceInvitations,
  listWorkspaces,
  respondWorkspaceInvitation,
} from '../../api/client.js';

function requestError(error, action) {
  if (error?.status === 401) return 'Your session has expired. Please sign in again.';
  if (error?.status > 0) return error.message || `Unable to ${action} workspaces.`;
  return `The server could not be reached. Please try again to ${action} workspaces.`;
}

export default function WorkspaceListPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const selectTarget = searchParams.get('select');
  const isChatSelection = selectTarget === 'chat';
  const isNotesSelection = selectTarget === 'notes';
  const isTasksSelection = selectTarget === 'tasks';
  const isFilesSelection = selectTarget === 'files';
  const isWhiteboardSelection = selectTarget === 'whiteboard';
  const isMeetingsSelection = selectTarget === 'meetings';
  const [workspaces, setWorkspaces] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [respondingWorkspaceId, setRespondingWorkspaceId] = useState('');
  const [invitationFeedback, setInvitationFeedback] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      listWorkspaces(),
      listMyWorkspaceInvitations().catch(() => []),
    ])
      .then(([items, pendingInvites]) => {
        if (!active) return;
        setWorkspaces(items);
        setInvitations(Array.isArray(pendingInvites) ? pendingInvites : []);
      })
      .catch((error) => {
        if (active) setLoadError(requestError(error, 'load'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleRespondInvitation(workspaceId, action) {
    if (respondingWorkspaceId) return;
    setRespondingWorkspaceId(workspaceId);
    setInvitationFeedback('');
    try {
      const result = await respondWorkspaceInvitation(workspaceId, action);
      setInvitations((prev) => prev.filter((inv) => String(inv.workspaceId) !== String(workspaceId)));
      if (action === 'accept' && result?.workspace) {
        setWorkspaces((prev) => {
          if (prev.some((ws) => String(ws._id) === String(result.workspace._id))) {
            return prev;
          }
          return [result.workspace, ...prev];
        });
        setInvitationFeedback(`Joined "${result.workspace.name}".`);
      } else if (action === 'decline') {
        setInvitationFeedback('Invitation declined.');
      }
    } catch (error) {
      setInvitationFeedback(requestError(error, 'respond to'));
    } finally {
      setRespondingWorkspaceId('');
    }
  }

  async function handleCreate(event) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedDescription = description.trim();
    if (!trimmedName) {
      setFormError('Workspace name is required.');
      return;
    }
    if (trimmedName.length > 100 || trimmedDescription.length > 500) {
      setFormError('Workspace name must be 100 characters or fewer and description 500 characters or fewer.');
      return;
    }

    setIsCreating(true);
    setFormError('');
    try {
      const workspace = await createWorkspace({
        name: trimmedName,
        description: trimmedDescription,
      });
      setWorkspaces((current) => [workspace, ...current]);
      navigate(`/workspaces/${encodeURIComponent(workspace._id)}`);
    } catch (error) {
      setFormError(requestError(error, 'create'));
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <section className="workspace-page">
      <header className="workspace-page__heading">
        <div>
          <p className="eyebrow">YOUR COLLABORATION SPACES</p>
          <h1>Workspaces</h1>
          <p className="workspace-page__description">A focused home for each team and project.</p>
        </div>
        {!showForm && !isLoading && (loadError || workspaces.length > 0) && (
          <button className="workspace-action" type="button" onClick={() => setShowForm(true)}>
            Create workspace
          </button>
        )}
      </header>

      {invitationFeedback && (
        <p className="workspace-message workspace-message--success" role="status" data-testid="invitation-feedback">
          {invitationFeedback}
        </p>
      )}

      {!isLoading && invitations.length > 0 && (
        <section
          className="pending-invitations"
          aria-label="Pending workspace invitations"
          data-testid="pending-invitations-section"
        >
          <div className="pending-invitations__header">
            <h2>Pending Invitations ({invitations.length})</h2>
          </div>
          <div className="pending-invitations__list">
            {invitations.map((inv) => (
              <article
                key={inv._id || inv.workspaceId}
                className="pending-invitation-card"
                data-testid={`pending-invite-card-${inv.workspaceId}`}
              >
                <div>
                  <strong>{inv.workspace?.name || 'Workspace'}</strong>
                  <p style={{ margin: '2px 0 0', fontSize: '12px', opacity: 0.78 }}>
                    Invited as {inv.role}
                    {inv.inviter?.name ? ` by ${inv.inviter.name}` : ''}
                  </p>
                </div>
                <div className="pending-invitation-card__actions">
                  <button
                    type="button"
                    className="workspace-action workspace-action--sm"
                    disabled={respondingWorkspaceId === inv.workspaceId}
                    onClick={() => handleRespondInvitation(inv.workspaceId, 'accept')}
                    data-testid={`accept-invite-${inv.workspaceId}`}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="workspace-action workspace-action--sm workspace-action--secondary"
                    disabled={respondingWorkspaceId === inv.workspaceId}
                    onClick={() => handleRespondInvitation(inv.workspaceId, 'decline')}
                    data-testid={`decline-invite-${inv.workspaceId}`}
                  >
                    Decline
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {showForm && (
        <form className="workspace-form" onSubmit={handleCreate}>
          <h2>Create a workspace</h2>
          <label htmlFor="workspace-name">Name</label>
          <input
            id="workspace-name"
            name="name"
            maxLength={100}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <label htmlFor="workspace-description">Description (optional)</label>
          <textarea
            id="workspace-description"
            name="description"
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          {formError && <p className="workspace-message workspace-message--error" role="alert">{formError}</p>}
          <div className="workspace-form__actions">
            <button
              className="workspace-form__cancel"
              type="button"
              onClick={() => {
                setShowForm(false);
                setFormError('');
              }}
            >
              Cancel
            </button>
            <button className="workspace-action" type="submit" disabled={isCreating}>
              {isCreating ? 'Creating…' : 'Create workspace'}
            </button>
          </div>
        </form>
      )}

      {(isChatSelection || isNotesSelection || isTasksSelection || isFilesSelection || isWhiteboardSelection || isMeetingsSelection) && !isLoading && !loadError && (
        <div className="workspace-notice" role="status">
          {isChatSelection
            ? 'Select a workspace to open its chat.'
            : isNotesSelection
              ? 'Select a workspace to open its notes.'
              : isTasksSelection
                ? 'Select a workspace to open its tasks.'
                : isFilesSelection
                  ? 'Select a workspace to open its files.'
                  : isWhiteboardSelection
                    ? 'Select a workspace to open its whiteboard.'
                    : 'Select a workspace to open its meetings.'}
        </div>
      )}

      {isLoading && <p className="workspace-message" role="status">Loading workspaces…</p>}
      {!isLoading && loadError && (
        <p className="workspace-message workspace-message--error" role="alert">{loadError}</p>
      )}
      {!isLoading && !loadError && workspaces.length === 0 && !showForm && (
        <div className="workspace-empty">
          <h2>
            {isChatSelection
              ? 'Create a workspace to start chatting'
              : isNotesSelection
                ? 'Create a workspace to start taking notes'
                : isTasksSelection
                  ? 'Create a workspace to start managing tasks'
                  : isFilesSelection
                    ? 'Create a workspace to start sharing files'
                    : isWhiteboardSelection
                      ? 'Create a workspace to start drawing on the whiteboard'
                      : isMeetingsSelection
                        ? 'Create a workspace to schedule or start meetings'
                        : 'Your first workspace starts here'}
          </h2>
          <p>Create a workspace to give your team a place to work together.</p>
          <button className="workspace-action" type="button" onClick={() => setShowForm(true)}>
            Create workspace
          </button>
        </div>
      )}
      {!isLoading && !loadError && workspaces.length > 0 && (
        <div className="workspace-card-grid">
          {workspaces.map((workspace) => (
            <Link
              className="workspace-card"
              to={
                isChatSelection
                  ? `/workspaces/${encodeURIComponent(workspace._id)}/chat`
                  : isNotesSelection
                    ? `/workspaces/${encodeURIComponent(workspace._id)}/notes`
                    : isTasksSelection
                      ? `/workspaces/${encodeURIComponent(workspace._id)}/tasks`
                      : isFilesSelection
                        ? `/workspaces/${encodeURIComponent(workspace._id)}/files`
                        : isWhiteboardSelection
                          ? `/workspaces/${encodeURIComponent(workspace._id)}/whiteboard`
                          : isMeetingsSelection
                            ? `/workspaces/${encodeURIComponent(workspace._id)}/meetings`
                            : `/workspaces/${encodeURIComponent(workspace._id)}`
              }
              key={workspace._id}
            >
              <h2>{workspace.name}</h2>
              <p>{workspace.description || 'No description provided.'}</p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
