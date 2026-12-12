import { useEffect, useState } from 'react';
import { listWorkspaceActivities } from '../../api/client.js';

export function formatDisplayDate(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFileSize(bytes) {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getActivityDescription(activity) {
  if (!activity || typeof activity !== 'object') return 'Activity recorded';
  const type = activity.type || '';
  const meta = activity.metadata || {};

  switch (type) {
    case 'workspace:created':
      return meta.name ? `created the workspace "${meta.name}"` : 'created the workspace';
    case 'workspace:updated':
      return meta.name ? `updated the workspace name to "${meta.name}"` : 'updated workspace details';
    case 'member:added':
      return meta.name
        ? `added ${meta.name} as ${meta.role || 'member'}`
        : `added a new member as ${meta.role || 'member'}`;
    case 'member:updated':
      if (meta.role === 'owner') {
        return 'transferred workspace ownership';
      }
      return `updated a member role to ${meta.role || 'member'}`;
    case 'member:removed':
      return 'removed a member from the workspace';
    case 'message:sent':
      return meta.replyTo ? 'replied to a message in chat' : 'sent a message in chat';
    case 'note:created':
      return meta.title ? `created note "${meta.title}"` : 'created a note';
    case 'note:updated':
      return meta.title ? `updated note "${meta.title}"` : 'updated a note';
    case 'note:deleted':
      return meta.title ? `deleted note "${meta.title}"` : 'deleted a note';
    case 'task:created':
      return meta.title ? `created task "${meta.title}"` : 'created a task';
    case 'task:updated':
      return meta.title ? `updated task "${meta.title}"` : 'updated a task';
    case 'task:deleted':
      return meta.title ? `deleted task "${meta.title}"` : 'deleted a task';
    case 'file:uploaded':
      return meta.filename ? `uploaded file "${meta.filename}"` : 'uploaded a file';
    case 'file:deleted':
      return meta.filename ? `deleted file "${meta.filename}"` : 'deleted a file';
    case 'whiteboard:cleared':
      return meta.title ? `cleared whiteboard "${meta.title}"` : 'cleared the whiteboard';
    case 'meeting:created':
      return meta.title ? `created meeting "${meta.title}"` : 'created a meeting';
    case 'meeting:started':
      return meta.title ? `started meeting "${meta.title}"` : 'started a meeting';
    case 'meeting:ended':
      return meta.title ? `ended meeting "${meta.title}"` : 'ended a meeting';
    case 'meeting:deleted':
      return meta.title ? `deleted meeting "${meta.title}"` : 'deleted a meeting';
    case 'meeting:intelligence-generated':
      return meta.title ? `generated AI intelligence for "${meta.title}"` : 'generated AI meeting intelligence';
    default:
      return `performed action (${type || 'unknown'})`;
  }
}

export function getActivityCategory(type = '') {
  if (type.startsWith('workspace:')) return 'workspace';
  if (type.startsWith('member:')) return 'member';
  if (type.startsWith('message:')) return 'chat';
  if (type.startsWith('note:')) return 'note';
  if (type.startsWith('task:')) return 'task';
  if (type.startsWith('file:')) return 'file';
  if (type.startsWith('whiteboard:')) return 'whiteboard';
  if (type.startsWith('meeting:')) return 'meeting';
  return 'general';
}

export function getActivityCategoryLabel(type = '') {
  const cat = getActivityCategory(type);
  switch (cat) {
    case 'workspace': return 'Workspace';
    case 'member': return 'Member';
    case 'chat': return 'Chat';
    case 'note': return 'Note';
    case 'task': return 'Task';
    case 'file': return 'File';
    case 'whiteboard': return 'Whiteboard';
    case 'meeting': return 'Meeting';
    default: return 'Event';
  }
}

const FILTER_OPTIONS = [
  { value: '', label: 'All activities' },
  { value: 'message:sent', label: 'Chat messages' },
  { value: 'note:created', label: 'Notes created' },
  { value: 'note:updated', label: 'Notes updated' },
  { value: 'note:deleted', label: 'Notes deleted' },
  { value: 'task:created', label: 'Tasks created' },
  { value: 'task:updated', label: 'Tasks updated' },
  { value: 'task:deleted', label: 'Tasks deleted' },
  { value: 'file:uploaded', label: 'Files uploaded' },
  { value: 'file:deleted', label: 'Files deleted' },
  { value: 'whiteboard:cleared', label: 'Whiteboard cleared' },
  { value: 'meeting:created', label: 'Meetings created' },
  { value: 'meeting:started', label: 'Meetings started' },
  { value: 'meeting:ended', label: 'Meetings ended' },
  { value: 'meeting:deleted', label: 'Meetings deleted' },
  { value: 'member:added', label: 'Members added' },
  { value: 'member:updated', label: 'Member roles updated' },
  { value: 'member:removed', label: 'Members removed' },
  { value: 'workspace:updated', label: 'Workspace updated' },
];

export default function WorkspaceActivity({ workspaceId }) {
  const [activities, setActivities] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [fetchTrigger, setFetchTrigger] = useState(0);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError('');

    listWorkspaceActivities(workspaceId, { page, limit: 20, type: typeFilter })
      .then((data) => {
        if (!active) return;
        setActivities(data.activities || []);
        setPagination(data.pagination || { page, limit: 20, total: data.activities?.length || 0, totalPages: 1 });
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Failed to load workspace activity feed.');
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [workspaceId, page, typeFilter, fetchTrigger]);

  function handleFilterChange(e) {
    setTypeFilter(e.target.value);
    setPage(1);
  }

  function handleRetry() {
    setFetchTrigger((c) => c + 1);
  }

  const totalPages = pagination.totalPages || 1;

  return (
    <div className="workspace-activity" data-testid="workspace-activity-container">
      <div className="workspace-activity__header">
        <div>
          <h2>Activity Log</h2>
          <p className="workspace-page__description">
            Audit trail of events, updates, and collaboration across this workspace.
          </p>
        </div>

        <div className="workspace-activity__toolbar">
          <label htmlFor="activity-type-filter" className="sr-only">
            Filter activities by type
          </label>
          <select
            id="activity-type-filter"
            className="workspace-select"
            value={typeFilter}
            onChange={handleFilterChange}
            aria-label="Filter activities by type"
          >
            {FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            className="workspace-btn-outline-sm"
            type="button"
            onClick={handleRetry}
            disabled={isLoading}
            aria-label="Refresh activity feed"
          >
            Refresh
          </button>
        </div>
      </div>

      {isLoading && (
        <p className="workspace-message" role="status">
          Loading workspace activities…
        </p>
      )}

      {error && !isLoading && (
        <div className="workspace-activity__error-box" role="alert">
          <p className="workspace-message workspace-message--error">{error}</p>
          <button
            className="workspace-btn-outline-sm"
            type="button"
            onClick={handleRetry}
          >
            Retry
          </button>
        </div>
      )}

      {!isLoading && !error && activities.length === 0 && (
        <div className="workspace-activity__empty" data-testid="workspace-activity-empty">
          <p>
            {typeFilter
              ? 'No activities match the selected filter.'
              : 'No activities recorded yet for this workspace.'}
          </p>
        </div>
      )}

      {!isLoading && !error && activities.length > 0 && (
        <>
          <div className="workspace-activity__list" role="feed" aria-label="Workspace activity feed">
            {activities.map((activity) => {
              const actorName = activity.actor?.name || 'Workspace Member';
              const actorAvatarUrl = activity.actor?.avatarUrl;
              const actorInitial = actorName.charAt(0).toUpperCase() || 'M';
              const description = getActivityDescription(activity);
              const category = getActivityCategory(activity.type);
              const categoryLabel = getActivityCategoryLabel(activity.type);
              const meta = activity.metadata || {};

              return (
                <article
                  key={activity._id}
                  className="workspace-activity-card"
                  data-testid={`activity-item-${activity._id}`}
                >
                  <div className="workspace-activity-card__avatar" aria-hidden="true">
                    {actorAvatarUrl ? (
                      <img
                        src={actorAvatarUrl}
                        alt=""
                        className="workspace-activity-card__avatar-img"
                      />
                    ) : (
                      <span>{actorInitial}</span>
                    )}
                  </div>

                  <div className="workspace-activity-card__body">
                    <div className="workspace-activity-card__header">
                      <strong className="workspace-activity-card__actor">{actorName}</strong>{' '}
                      <span className="workspace-activity-card__desc">{description}</span>
                    </div>

                    <div className="workspace-activity-card__meta">
                      <time
                        dateTime={activity.createdAt}
                        className="workspace-activity-card__time"
                      >
                        {formatDisplayDate(activity.createdAt)}
                      </time>

                      <span
                        className={`activity-type-pill activity-type-pill--${category}`}
                        data-testid="activity-type-pill"
                      >
                        {categoryLabel}
                      </span>

                      {/* Safe metadata tags */}
                      {meta.status && (
                        <span className="activity-meta-tag activity-meta-tag--status">
                          Status: {meta.status}
                        </span>
                      )}
                      {meta.priority && (
                        <span className="activity-meta-tag activity-meta-tag--priority">
                          Priority: {meta.priority}
                        </span>
                      )}
                      {meta.sizeBytes ? (
                        <span className="activity-meta-tag activity-meta-tag--size">
                          {formatFileSize(meta.sizeBytes)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div
            className="workspace-activity__pagination"
            data-testid="workspace-activity-pagination"
          >
            <button
              className="workspace-btn-outline-sm"
              type="button"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((prev) => Math.max(prev - 1, 1))}
              aria-label="Previous page"
            >
              ← Previous
            </button>

            <span className="workspace-activity__page-indicator">
              Page {pagination.page || page} of {totalPages}
            </span>

            <button
              className="workspace-btn-outline-sm"
              type="button"
              disabled={page >= totalPages || isLoading}
              onClick={() => setPage((prev) => prev + 1)}
              aria-label="Next page"
            >
              Next →
            </button>
          </div>
        </>
      )}
    </div>
  );
}
