import { useEffect, useRef, useState } from 'react';
import {
  deleteWorkspaceFile,
  downloadWorkspaceFile,
  listWorkspaceFiles,
  uploadWorkspaceFile,
} from '../../api/client.js';
import { useAuth } from '../../state/AuthContext.jsx';

function formatFileSize(bytes) {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDisplayDate(dateStr) {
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

function getFileExtension(filename) {
  if (!filename) return '';
  const idx = filename.lastIndexOf('.');
  return idx !== -1 ? filename.slice(idx + 1).toUpperCase() : '';
}

export default function WorkspaceFiles({ workspaceId, callerRole = 'member' }) {
  const { user } = useAuth();
  const currentUserId = user?.id || user?._id;
  const fileInputRef = useRef(null);

  const [files, setFiles] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError('');

    listWorkspaceFiles(workspaceId)
      .then((items) => {
        if (active) setFiles(items);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err?.message || 'Failed to load files for this workspace.');
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  function canDelete(file) {
    if (!file) return false;
    if (callerRole === 'owner' || callerRole === 'admin') return true;
    const uploaderId = file.uploadedBy?._id || file.uploadedBy;
    return String(uploaderId) === String(currentUserId);
  }

  async function processUpload(fileToUpload) {
    if (!fileToUpload) return;

    if (fileToUpload.size === 0) {
      setUploadError('Cannot upload an empty file (0 bytes).');
      return;
    }

    if (fileToUpload.size > 10 * 1024 * 1024) {
      setUploadError('File size exceeds the 10MB limit.');
      return;
    }

    setIsUploading(true);
    setUploadError('');
    setSuccessMessage('');

    try {
      const uploaded = await uploadWorkspaceFile(workspaceId, fileToUpload);
      setFiles((prev) => [uploaded, ...prev]);
      setSuccessMessage(`"${uploaded.filename}" uploaded successfully.`);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch (err) {
      setUploadError(err?.message || 'Failed to upload file.');
    } finally {
      setIsUploading(false);
    }
  }

  function handleFileInputChange(e) {
    const file = e.target.files?.[0];
    if (file) {
      processUpload(file);
    }
  }

  function handleDragOver(e) {
    e.preventDefault();
    setIsDragOver(true);
  }

  function handleDragLeave(e) {
    e.preventDefault();
    setIsDragOver(false);
  }

  function handleDrop(e) {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processUpload(file);
    }
  }

  async function handleDownload(file) {
    try {
      await downloadWorkspaceFile(workspaceId, file._id, file.filename);
    } catch (err) {
      setLoadError(err?.message || 'Failed to download file.');
    }
  }

  async function handleDelete(fileId) {
    setIsDeleting(true);
    setDeleteError('');
    setSuccessMessage('');

    try {
      await deleteWorkspaceFile(workspaceId, fileId);
      setFiles((prev) => prev.filter((f) => f._id !== fileId));
      setConfirmDeleteId(null);
      setSuccessMessage('File deleted.');
    } catch (err) {
      setDeleteError(err?.message || 'Failed to delete file.');
    } finally {
      setIsDeleting(false);
    }
  }

  const filteredFiles = files.filter((f) => {
    if (!searchQuery.trim()) return true;
    return f.filename.toLowerCase().includes(searchQuery.toLowerCase());
  });

  return (
    <div className="workspace-files" data-testid="workspace-files">
      <header className="workspace-files__header">
        <div>
          <h2>Workspace Files</h2>
          <p className="workspace-page__description">
            Upload, share, and manage project documents and assets.
          </p>
        </div>
        <button
          className="workspace-action"
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoading || isUploading}
        >
          {isUploading ? 'Uploading…' : '+ Upload file'}
        </button>
      </header>

      {/* Hidden file input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileInputChange}
        style={{ display: 'none' }}
        data-testid="file-upload-input"
        aria-label="Upload file"
      />

      {successMessage && (
        <div className="workspace-message workspace-message--success" role="status">
          {successMessage}
        </div>
      )}

      {isLoading && (
        <p className="workspace-message" role="status">
          Loading files…
        </p>
      )}

      {!isLoading && loadError && (
        <p className="workspace-message workspace-message--error" role="alert">
          {loadError}
        </p>
      )}

      {uploadError && (
        <p className="workspace-message workspace-message--error" role="alert">
          {uploadError}
        </p>
      )}

      {deleteError && (
        <p className="workspace-message workspace-message--error" role="alert">
          {deleteError}
        </p>
      )}

      {/* Upload Dropzone */}
      <div
        className={`workspace-files__dropzone${isDragOver ? ' workspace-files__dropzone--active' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        aria-label="Drag and drop a file or click to upload"
      >
        <span className="workspace-files__dropzone-icon" aria-hidden="true">
          📁
        </span>
        <div className="workspace-files__dropzone-text">
          <strong>Drag and drop files here, or click to browse</strong>
          <small>PDF, images, documents, spreadsheets, data up to 10MB</small>
        </div>
        {isUploading && (
          <span className="workspace-files__uploading-badge" role="status">
            Uploading…
          </span>
        )}
      </div>

      {/* Empty State */}
      {!isLoading && !loadError && files.length === 0 && (
        <div className="workspace-empty" data-testid="workspace-files-empty">
          <h2>No files yet</h2>
          <p>Upload PDFs, images, documents, and spreadsheets to collaborate with your team.</p>
          <button
            className="workspace-action"
            type="button"
            onClick={() => fileInputRef.current?.click()}
          >
            Upload your first file
          </button>
        </div>
      )}

      {/* Files List */}
      {!isLoading && !loadError && files.length > 0 && (
        <div className="workspace-files__content">
          <div className="workspace-files__toolbar" role="region" aria-label="File search">
            <input
              type="search"
              className="workspace-files__search"
              placeholder="Search files by name…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search files by name"
            />
          </div>

          <div className="workspace-files__list" role="list" aria-label="Files list">
            {filteredFiles.length === 0 ? (
              <p className="workspace-files__no-results">No files match your search.</p>
            ) : (
              filteredFiles.map((file) => {
                const ext = getFileExtension(file.filename);
                const uploaderName = file.uploader?.name || file.uploader?.email || 'Member';

                return (
                  <article key={file._id} className="workspace-file-card" role="listitem">
                    <div className="workspace-file-card__main">
                      <div className="workspace-file-card__icon-box" aria-hidden="true">
                        <span className="workspace-file-card__ext">{ext || 'FILE'}</span>
                      </div>

                      <div className="workspace-file-card__info">
                        <h3 className="workspace-file-card__title" title={file.filename}>
                          {file.filename}
                        </h3>

                        <div className="workspace-file-card__meta">
                          {(file.sourceMeetingId || file.linkedMeetingId) && (
                            <span
                              className="artifact-origin-badge"
                              data-testid={`file-meeting-badge-${file._id}`}
                            >
                              From Meeting
                            </span>
                          )}
                          <span className="workspace-file-card__size">
                            {formatFileSize(file.sizeBytes)}
                          </span>
                          <span className="workspace-file-card__uploader">
                            Uploaded by {uploaderName}
                          </span>
                          <span className="workspace-file-card__date">
                            {formatDisplayDate(file.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="workspace-file-card__actions">
                      <button
                        className="workspace-btn-outline-sm"
                        type="button"
                        onClick={() => handleDownload(file)}
                        aria-label={`Download ${file.filename}`}
                      >
                        Download
                      </button>

                      {canDelete(file) && confirmDeleteId !== file._id && (
                        <button
                          className="workspace-btn-danger-outline"
                          type="button"
                          onClick={() => setConfirmDeleteId(file._id)}
                          aria-label={`Delete ${file.filename}`}
                        >
                          Delete
                        </button>
                      )}

                      {confirmDeleteId === file._id && (
                        <div className="workspace-confirm-box">
                          <span>Delete this file?</span>
                          <button
                            className="workspace-btn-danger-sm"
                            type="button"
                            disabled={isDeleting}
                            onClick={() => handleDelete(file._id)}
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
                  </article>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

