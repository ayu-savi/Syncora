import { useEffect, useState } from 'react';
import {
  createWorkspaceNote,
  deleteWorkspaceNote,
  listWorkspaceNotes,
  updateWorkspaceNote,
} from '../../api/client.js';
import { useAuth } from '../../state/AuthContext.jsx';

function formatNoteDate(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function WorkspaceNotes({ workspaceId, callerRole = 'member' }) {
  const { user } = useAuth();
  const currentUserId = user?.id || user?._id;

  const [notes, setNotes] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [selectedNoteId, setSelectedNoteId] = useState(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  const [formData, setFormData] = useState({ title: '', content: '' });
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError('');

    listWorkspaceNotes(workspaceId)
      .then((items) => {
        if (active) {
          setNotes(items);
          if (items.length > 0) {
            setSelectedNoteId(items[0]._id);
          }
        }
      })
      .catch((err) => {
        if (active) {
          setLoadError(err?.message || 'Failed to load notes for this workspace.');
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  const selectedNote = notes.find((n) => n._id === selectedNoteId) || null;

  function canModify(note) {
    if (!note) return false;
    if (callerRole === 'owner' || callerRole === 'admin') return true;
    const creatorId = note.creator?._id || note.createdBy;
    return String(creatorId) === String(currentUserId);
  }

  function handleStartCreate() {
    setIsCreating(true);
    setIsEditing(false);
    setFormData({ title: '', content: '' });
    setFormError('');
    setSuccessMessage('');
  }

  function handleStartEdit() {
    if (!selectedNote) return;
    setIsEditing(true);
    setIsCreating(false);
    setFormData({ title: selectedNote.title, content: selectedNote.content || '' });
    setFormError('');
    setSuccessMessage('');
  }

  function handleCancelForm() {
    setIsCreating(false);
    setIsEditing(false);
    setFormData({ title: '', content: '' });
    setFormError('');
  }

  async function handleSaveNote(e) {
    e.preventDefault();
    const title = formData.title.trim();
    if (!title) {
      setFormError('Note title is required.');
      return;
    }

    setIsSaving(true);
    setFormError('');
    setSuccessMessage('');

    try {
      if (isCreating) {
        const created = await createWorkspaceNote(workspaceId, {
          title,
          content: formData.content.trim(),
        });
        setNotes((prev) => [created, ...prev]);
        setSelectedNoteId(created._id);
        setIsCreating(false);
        setSuccessMessage('Note created successfully.');
      } else if (isEditing && selectedNoteId) {
        const updated = await updateWorkspaceNote(workspaceId, selectedNoteId, {
          title,
          content: formData.content.trim(),
        });
        setNotes((prev) => prev.map((n) => (n._id === selectedNoteId ? updated : n)));
        setIsEditing(false);
        setSuccessMessage('Note updated successfully.');
      }
    } catch (err) {
      setFormError(err?.message || 'Failed to save note. Please check your input.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDeleteNote(noteId) {
    setIsDeleting(true);
    setDeleteError('');
    setSuccessMessage('');

    try {
      await deleteWorkspaceNote(workspaceId, noteId);
      const remaining = notes.filter((n) => n._id !== noteId);
      setNotes(remaining);
      setConfirmDeleteId(null);
      setSuccessMessage('Note deleted.');
      if (selectedNoteId === noteId) {
        setSelectedNoteId(remaining.length > 0 ? remaining[0]._id : null);
      }
    } catch (err) {
      setDeleteError(err?.message || 'Failed to delete note.');
    } finally {
      setIsDeleting(false);
    }
  }

  const filteredNotes = notes.filter((note) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return note.title.toLowerCase().includes(q) || (note.content || '').toLowerCase().includes(q);
  });

  return (
    <div className="workspace-notes" data-testid="workspace-notes">
      <header className="workspace-notes__header">
        <div>
          <h2>Workspace Notes</h2>
          <p className="workspace-page__description">
            Capture thoughts, documentation, and shared workspace knowledge.
          </p>
        </div>
        <button
          className="workspace-action"
          type="button"
          onClick={handleStartCreate}
          disabled={isLoading || isCreating}
        >
          + New note
        </button>
      </header>

      {successMessage && (
        <div className="workspace-message workspace-message--success" role="status">
          {successMessage}
        </div>
      )}

      {isLoading && (
        <p className="workspace-message" role="status">
          Loading notes…
        </p>
      )}

      {!isLoading && loadError && (
        <p className="workspace-message workspace-message--error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading && !loadError && notes.length === 0 && !isCreating && (
        <div className="workspace-empty" data-testid="workspace-notes-empty">
          <h2>No notes yet</h2>
          <p>Document ideas, meeting notes, and workspace knowledge.</p>
          <button className="workspace-action" type="button" onClick={handleStartCreate}>
            Create your first note
          </button>
        </div>
      )}

      {/* Editor Modal/Panel when creating or editing */}
      {(isCreating || isEditing) && (
        <form className="workspace-form workspace-notes__form" onSubmit={handleSaveNote} noValidate>
          <h3>{isCreating ? 'Create a new note' : 'Edit note'}</h3>

          <label htmlFor="note-title">Title</label>
          <input
            id="note-title"
            name="title"
            type="text"
            required
            maxLength={200}
            placeholder="Note title"
            value={formData.title}
            onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
            disabled={isSaving}
          />

          <label htmlFor="note-content">Content</label>
          <textarea
            id="note-content"
            name="content"
            maxLength={50000}
            placeholder="Write your note here…"
            value={formData.content}
            onChange={(e) => setFormData((prev) => ({ ...prev, content: e.target.value }))}
            rows={8}
            disabled={isSaving}
          />

          {formError && (
            <p className="workspace-message workspace-message--error" role="alert">
              {formError}
            </p>
          )}

          <div className="workspace-form__actions">
            <button
              className="workspace-form__cancel"
              type="button"
              onClick={handleCancelForm}
              disabled={isSaving}
            >
              Cancel
            </button>
            <button className="workspace-action" type="submit" disabled={isSaving}>
              {isSaving ? 'Saving…' : isCreating ? 'Create note' : 'Save changes'}
            </button>
          </div>
        </form>
      )}

      {/* Main Notes Layout: List + Viewer */}
      {!isLoading && !loadError && notes.length > 0 && !isCreating && (
        <div className="workspace-notes__body">
          <div className="workspace-notes__sidebar">
            <div className="workspace-notes__search">
              <input
                type="search"
                placeholder="Search notes…"
                value={searchQuery}
                aria-label="Search notes"
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="workspace-notes__list" role="list" aria-label="Notes list">
              {filteredNotes.length === 0 ? (
                <p className="workspace-notes__no-results">No notes match your search.</p>
              ) : (
                filteredNotes.map((note) => {
                  const isSelected = note._id === selectedNoteId;
                  return (
                    <article
                      key={note._id}
                      className={`workspace-note-item${isSelected ? ' workspace-note-item--active' : ''}`}
                      onClick={() => {
                        setSelectedNoteId(note._id);
                        setIsEditing(false);
                        setConfirmDeleteId(null);
                        setDeleteError('');
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedNoteId(note._id);
                          setIsEditing(false);
                        }
                      }}
                    >
                      <h4 className="workspace-note-item__title">{note.title}</h4>
                      {(note.sourceMeetingId || note.linkedMeetingId) && (
                        <span
                          className="artifact-origin-badge"
                          data-testid={`note-meeting-badge-${note._id}`}
                        >
                          From Meeting
                        </span>
                      )}
                      <p className="workspace-note-item__snippet">
                        {note.content ? note.content.slice(0, 90) : 'No content'}
                      </p>
                      <span className="workspace-note-item__date">
                        {formatNoteDate(note.updatedAt || note.createdAt)}
                      </span>
                    </article>
                  );
                })
              )}
            </div>
          </div>

          <div className="workspace-notes__content-pane">
            {selectedNote ? (
              <article className="workspace-note-detail">
                <header className="workspace-note-detail__header">
                  <div>
                    <h3 className="workspace-note-detail__title">{selectedNote.title}</h3>
                    <div className="workspace-note-detail__meta">
                      {(selectedNote.sourceMeetingId || selectedNote.linkedMeetingId) && (
                        <span
                          className="artifact-origin-badge"
                          data-testid="note-detail-meeting-badge"
                        >
                          From Meeting
                        </span>
                      )}
                      {selectedNote.creator?.name && (
                        <span>By {selectedNote.creator.name}</span>
                      )}
                      <span>
                        Updated {formatNoteDate(selectedNote.updatedAt || selectedNote.createdAt)}
                      </span>
                    </div>
                  </div>

                  {canModify(selectedNote) && (
                    <div className="workspace-note-detail__actions">
                      <button
                        className="workspace-btn-outline-sm"
                        type="button"
                        onClick={handleStartEdit}
                      >
                        Edit
                      </button>

                      {confirmDeleteId !== selectedNote._id ? (
                        <button
                          className="workspace-btn-danger-outline"
                          type="button"
                          onClick={() => setConfirmDeleteId(selectedNote._id)}
                        >
                          Delete
                        </button>
                      ) : (
                        <div className="workspace-confirm-box">
                          <span>Delete this note?</span>
                          <button
                            className="workspace-btn-danger-sm"
                            type="button"
                            disabled={isDeleting}
                            onClick={() => handleDeleteNote(selectedNote._id)}
                          >
                            {isDeleting ? 'Deleting…' : 'Confirm'}
                          </button>
                          <button
                            className="workspace-btn-cancel-sm"
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </header>

                {deleteError && (
                  <p className="workspace-message workspace-message--error" role="alert">
                    {deleteError}
                  </p>
                )}

                <div className="workspace-note-detail__body">
                  {selectedNote.content ? (
                    <p className="workspace-note-detail__text">{selectedNote.content}</p>
                  ) : (
                    <p className="workspace-note-detail__empty-body">This note has no content yet.</p>
                  )}
                </div>
              </article>
            ) : (
              <div className="workspace-note-detail__placeholder">
                <p>Select a note from the left to read or edit its contents.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
