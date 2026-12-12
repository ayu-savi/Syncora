import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  createWorkspaceNote,
  createWorkspaceTask,
  downloadWorkspaceFile,
  getMeetingArtifacts,
} from '../../api/client.js';

const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

const STATUS_LABELS = {
  todo: 'To Do',
  in_progress: 'In Progress',
  done: 'Done',
  blocked: 'Blocked',
};

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MeetingArtifactsPanel({
  meetingId,
  workspaceId: fallbackWorkspaceId = '',
  variant = 'drawer',
  onClose,
  onArtifactCreated,
}) {
  const [artifacts, setArtifacts] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [composerMode, setComposerMode] = useState(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskPriority, setTaskPriority] = useState('medium');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [downloadingId, setDownloadingId] = useState('');

  const loadArtifacts = useCallback(async () => {
    if (!meetingId) {
      setArtifacts(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError('');
    try {
      const data = await getMeetingArtifacts(meetingId);
      setArtifacts({
        meeting: data?.meeting || null,
        tasks: Array.isArray(data?.tasks) ? data.tasks : [],
        notes: Array.isArray(data?.notes) ? data.notes : [],
        files: Array.isArray(data?.files) ? data.files : [],
      });
    } catch (err) {
      setError(err?.message || 'Unable to load meeting artifacts');
    } finally {
      setIsLoading(false);
    }
  }, [meetingId]);

  useEffect(() => {
    loadArtifacts();
  }, [loadArtifacts]);

  const resolvedWorkspaceId = String(
    artifacts?.meeting?.workspaceId || fallbackWorkspaceId || ''
  );
  const tasks = artifacts?.tasks || [];
  const notes = artifacts?.notes || [];
  const files = artifacts?.files || [];

  function openComposer(mode) {
    setFormError('');
    setComposerMode((prev) => (prev === mode ? null : mode));
  }

  async function handleCreateTask(event) {
    event.preventDefault();
    const trimmedTitle = taskTitle.trim();
    if (!trimmedTitle) {
      setFormError('Task title is required');
      return;
    }
    if (!resolvedWorkspaceId) {
      setFormError('Workspace context is missing for this meeting');
      return;
    }

    setIsSubmitting(true);
    setFormError('');
    try {
      const created = await createWorkspaceTask(resolvedWorkspaceId, {
        title: trimmedTitle,
        description: taskDescription.trim(),
        priority: taskPriority,
        sourceMeetingId: meetingId,
      });
      setArtifacts((prev) => ({
        meeting: prev?.meeting || null,
        tasks: [created, ...(prev?.tasks || [])],
        notes: prev?.notes || [],
        files: prev?.files || [],
      }));
      setTaskTitle('');
      setTaskDescription('');
      setTaskPriority('medium');
      setComposerMode(null);
      onArtifactCreated?.('task', created);
    } catch (err) {
      setFormError(err?.message || 'Unable to create meeting task');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateNote(event) {
    event.preventDefault();
    const trimmedTitle = noteTitle.trim();
    if (!trimmedTitle) {
      setFormError('Note title is required');
      return;
    }
    if (!resolvedWorkspaceId) {
      setFormError('Workspace context is missing for this meeting');
      return;
    }

    setIsSubmitting(true);
    setFormError('');
    try {
      const created = await createWorkspaceNote(resolvedWorkspaceId, {
        title: trimmedTitle,
        content: noteContent.trim(),
        sourceMeetingId: meetingId,
      });
      setArtifacts((prev) => ({
        meeting: prev?.meeting || null,
        tasks: prev?.tasks || [],
        notes: [created, ...(prev?.notes || [])],
        files: prev?.files || [],
      }));
      setNoteTitle('');
      setNoteContent('');
      setComposerMode(null);
      onArtifactCreated?.('note', created);
    } catch (err) {
      setFormError(err?.message || 'Unable to create meeting note');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDownloadFile(file) {
    if (!resolvedWorkspaceId || !file?._id) return;
    setDownloadingId(file._id);
    setFormError('');
    try {
      await downloadWorkspaceFile(
        resolvedWorkspaceId,
        file._id,
        file.filename || file.originalName || 'download',
      );
    } catch (err) {
      setFormError(err?.message || 'Unable to download file');
    } finally {
      setDownloadingId('');
    }
  }

  const showTasks = activeTab === 'all' || activeTab === 'tasks';
  const showNotes = activeTab === 'all' || activeTab === 'notes';
  const showFiles = activeTab === 'all' || activeTab === 'files';

  return (
    <div
      className={`meeting-artifacts meeting-artifacts--${variant}`}
      data-testid="meeting-artifacts-panel"
    >
      <div className="meeting-artifacts__header">
        <div>
          <h3 className="meeting-artifacts__title">Meeting Notes &amp; Tasks</h3>
          <p className="meeting-artifacts__subtitle">
            {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'} · {notes.length}{' '}
            {notes.length === 1 ? 'note' : 'notes'} · {files.length}{' '}
            {files.length === 1 ? 'file' : 'files'}
          </p>
        </div>
        <div className="meeting-artifacts__header-actions">
          <button
            type="button"
            className="meeting-artifacts__action-btn"
            onClick={() => openComposer('task')}
            disabled={isLoading || !resolvedWorkspaceId}
            data-testid="meeting-artifact-new-task-btn"
          >
            {composerMode === 'task' ? 'Close Task' : '+ Add Task'}
          </button>
          <button
            type="button"
            className="meeting-artifacts__action-btn"
            onClick={() => openComposer('note')}
            disabled={isLoading || !resolvedWorkspaceId}
            data-testid="meeting-artifact-new-note-btn"
          >
            {composerMode === 'note' ? 'Close Note' : '+ Add Note'}
          </button>
          {onClose && (
            <button
              type="button"
              className="meeting-artifacts__close-btn"
              onClick={onClose}
              aria-label="Close meeting notes and tasks"
              data-testid="close-meeting-artifacts-btn"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {formError && (
        <div className="meeting-artifacts__error" role="alert" data-testid="meeting-artifacts-form-error">
          {formError}
        </div>
      )}

      {composerMode === 'task' && (
        <form
          className="meeting-artifacts__composer"
          onSubmit={handleCreateTask}
          data-testid="meeting-artifact-task-form"
        >
          <input
            type="text"
            placeholder="Follow-up task title"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            disabled={isSubmitting}
            aria-label="Meeting task title"
            data-testid="meeting-artifact-task-title-input"
          />
          <textarea
            rows={2}
            placeholder="Task details (optional)"
            value={taskDescription}
            onChange={(e) => setTaskDescription(e.target.value)}
            disabled={isSubmitting}
            aria-label="Meeting task description"
            data-testid="meeting-artifact-task-desc-input"
          />
          <div className="meeting-artifacts__composer-row">
            <select
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value)}
              disabled={isSubmitting}
              aria-label="Meeting task priority"
              data-testid="meeting-artifact-task-priority-select"
            >
              <option value="low">Low priority</option>
              <option value="medium">Medium priority</option>
              <option value="high">High priority</option>
              <option value="urgent">Urgent priority</option>
            </select>
            <button
              type="submit"
              className="workspace-action workspace-action--sm"
              disabled={isSubmitting}
              data-testid="meeting-artifact-task-submit-btn"
            >
              {isSubmitting ? 'Saving...' : 'Save Task'}
            </button>
          </div>
        </form>
      )}

      {composerMode === 'note' && (
        <form
          className="meeting-artifacts__composer"
          onSubmit={handleCreateNote}
          data-testid="meeting-artifact-note-form"
        >
          <input
            type="text"
            placeholder="Meeting note title"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            disabled={isSubmitting}
            aria-label="Meeting note title"
            data-testid="meeting-artifact-note-title-input"
          />
          <textarea
            rows={3}
            placeholder="Decisions, agenda notes, or summary..."
            value={noteContent}
            onChange={(e) => setNoteContent(e.target.value)}
            disabled={isSubmitting}
            aria-label="Meeting note content"
            data-testid="meeting-artifact-note-content-input"
          />
          <div className="meeting-artifacts__composer-row meeting-artifacts__composer-row--end">
            <button
              type="submit"
              className="workspace-action workspace-action--sm"
              disabled={isSubmitting}
              data-testid="meeting-artifact-note-submit-btn"
            >
              {isSubmitting ? 'Saving...' : 'Save Note'}
            </button>
          </div>
        </form>
      )}

      <div className="meeting-artifacts__tabs" role="tablist" aria-label="Filter meeting artifacts">
        {[
          { id: 'all', label: `All (${tasks.length + notes.length + files.length})` },
          { id: 'tasks', label: `Tasks (${tasks.length})` },
          { id: 'notes', label: `Notes (${notes.length})` },
          { id: 'files', label: `Files (${files.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`meeting-artifacts__tab ${activeTab === tab.id ? 'meeting-artifacts__tab--active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
            data-testid={`meeting-artifacts-tab-${tab.id}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="meeting-artifacts__state" data-testid="meeting-artifacts-loading">
          Loading meeting artifacts...
        </div>
      ) : error ? (
        <div className="meeting-artifacts__error" role="alert" data-testid="meeting-artifacts-error">
          <span>{error}</span>
          <button type="button" className="meeting-artifacts__retry-btn" onClick={loadArtifacts}>
            Retry
          </button>
        </div>
      ) : (
        <div className="meeting-artifacts__body">
          {showTasks && (
            <section className="meeting-artifacts__section" data-testid="meeting-artifacts-tasks">
              <div className="meeting-artifacts__section-head">
                <h4>Linked Tasks</h4>
                {resolvedWorkspaceId && (
                  <Link to={`/workspaces/${resolvedWorkspaceId}/tasks`}>Open Tasks Board ↗</Link>
                )}
              </div>
              {tasks.length === 0 ? (
                <p className="meeting-artifacts__empty">No tasks linked to this meeting yet.</p>
              ) : (
                <ul className="meeting-artifacts__list">
                  {tasks.map((task) => (
                    <li key={task._id} className="meeting-artifacts__item">
                      <div className="meeting-artifacts__item-top">
                        <strong>{task.title}</strong>
                        <span className="meeting-artifacts__pill">
                          {STATUS_LABELS[task.status] || task.status}
                        </span>
                      </div>
                      <div className="meeting-artifacts__item-meta">
                        <span>Priority: {PRIORITY_LABELS[task.priority] || task.priority}</span>
                        {task.assignee?.name && <span>Assignee: {task.assignee.name}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {showNotes && (
            <section className="meeting-artifacts__section" data-testid="meeting-artifacts-notes">
              <div className="meeting-artifacts__section-head">
                <h4>Linked Notes</h4>
                {resolvedWorkspaceId && (
                  <Link to={`/workspaces/${resolvedWorkspaceId}/notes`}>Open Notes ↗</Link>
                )}
              </div>
              {notes.length === 0 ? (
                <p className="meeting-artifacts__empty">No notes linked to this meeting yet.</p>
              ) : (
                <ul className="meeting-artifacts__list">
                  {notes.map((note) => (
                    <li key={note._id} className="meeting-artifacts__item">
                      <div className="meeting-artifacts__item-top">
                        <strong>{note.title}</strong>
                        {note.author?.name && (
                          <span className="meeting-artifacts__meta-inline">{note.author.name}</span>
                        )}
                      </div>
                      {note.content && (
                        <p className="meeting-artifacts__item-preview">
                          {note.content.slice(0, 140)}
                          {note.content.length > 140 ? '…' : ''}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {showFiles && (
            <section className="meeting-artifacts__section" data-testid="meeting-artifacts-files">
              <div className="meeting-artifacts__section-head">
                <h4>Linked Files</h4>
                {resolvedWorkspaceId && (
                  <Link to={`/workspaces/${resolvedWorkspaceId}/files`}>Open Files ↗</Link>
                )}
              </div>
              {files.length === 0 ? (
                <p className="meeting-artifacts__empty">No files linked to this meeting yet.</p>
              ) : (
                <ul className="meeting-artifacts__list">
                  {files.map((file) => {
                    const uploaderName = file.uploader?.name || file.uploadedBy?.name;
                    return (
                      <li key={file._id} className="meeting-artifacts__item">
                        <div className="meeting-artifacts__item-top">
                          <strong>{file.filename || file.originalName}</strong>
                          <button
                            type="button"
                            className="meeting-artifacts__download-btn"
                            onClick={() => handleDownloadFile(file)}
                            disabled={downloadingId === file._id}
                          >
                            {downloadingId === file._id ? 'Downloading...' : 'Download'}
                          </button>
                        </div>
                        <div className="meeting-artifacts__item-meta">
                          <span>{formatFileSize(file.sizeBytes)}</span>
                          {uploaderName && <span>By {uploaderName}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
