import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import {
  createMeeting,
  deleteMeeting,
  getMeetingParticipants,
  listMeetings,
  updateMeeting,
} from '../../api/client.js';
import { useAuth } from '../../state/AuthContext.jsx';
import MeetingArtifactsPanel from '../meeting/MeetingArtifactsPanel.jsx';
import MeetingIntelligencePanel from '../meeting/MeetingIntelligencePanel.jsx';

export function localDateTimeToIsoString(localDateTimeStr) {
  if (!localDateTimeStr) return null;
  const [datePart, timePart] = localDateTimeStr.split('T');
  if (!datePart || !timePart) return null;
  const [year, month, day] = datePart.split('-').map(Number);
  const [hours, minutes] = timePart.split(':').map(Number);
  const localDate = new Date(year, month - 1, day, hours, minutes, 0, 0);
  if (isNaN(localDate.getTime())) return null;
  return localDate.toISOString();
}

export function isoToLocalDateTimeString(isoStr) {
  if (!isoStr) return '';
  const date = new Date(isoStr);
  if (isNaN(date.getTime())) return '';
  const pad = (num) => String(num).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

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

export function formatDisplayTime(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDuration(joinedAtStr, leftAtStr) {
  if (!joinedAtStr) return '';
  const start = new Date(joinedAtStr).getTime();
  const end = leftAtStr ? new Date(leftAtStr).getTime() : Date.now();
  if (isNaN(start) || isNaN(end) || end < start) return '';
  const diffSec = Math.floor((end - start) / 1000);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 1) return '< 1 min';
  if (diffMin < 60) return `${diffMin} min${diffMin > 1 ? 's' : ''}`;
  const hrs = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  return `${hrs} hr${hrs > 1 ? 's' : ''}${remMin > 0 ? ` ${remMin} min${remMin > 1 ? 's' : ''}` : ''}`;
}

export function formatMeetingTime(meeting) {
  if (!meeting) return '';
  if (meeting.status === 'live') {
    return `Started ${formatDisplayDate(meeting.startedAt || meeting.createdAt)}`;
  }
  if (meeting.status === 'ended') {
    return `Ended ${formatDisplayDate(meeting.endedAt || meeting.updatedAt)}`;
  }
  // Default scheduled
  if (meeting.scheduledStartAt) {
    const startStr = formatDisplayDate(meeting.scheduledStartAt);
    if (meeting.scheduledEndAt) {
      return `${startStr} – ${formatDisplayTime(meeting.scheduledEndAt)}`;
    }
    return startStr;
  }
  return formatDisplayDate(meeting.createdAt);
}

export default function WorkspaceMeetings({ workspaceId, callerRole }) {
  const { user } = useAuth();
  const currentUserId = user?.id || user?._id || '';
  const [meetings, setMeetings] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 20, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [activeFilter, setActiveFilter] = useState('upcoming');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [actionError, setActionError] = useState('');

  // Instant meeting state
  const [isSubmittingInstant, setIsSubmittingInstant] = useState(false);

  // Scheduling modal state
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [isSubmittingSchedule, setIsSubmittingSchedule] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleForm, setScheduleForm] = useState({
    title: '',
    description: '',
    scheduledStartAt: '',
    scheduledEndAt: '',
  });

  // Edit modal state
  const [editingMeeting, setEditingMeeting] = useState(null);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [editForm, setEditForm] = useState({
    title: '',
    description: '',
    scheduledStartAt: '',
    scheduledEndAt: '',
  });

  // Confirmation modals state
  const [cancellingMeeting, setCancellingMeeting] = useState(null);
  const [endingMeeting, setEndingMeeting] = useState(null);
  const [deletingMeeting, setDeletingMeeting] = useState(null);
  const [isActionSubmitting, setIsActionSubmitting] = useState(false);

  // Attendance modal state
  const [attendanceMeeting, setAttendanceMeeting] = useState(null);
  const [attendanceList, setAttendanceList] = useState(null);
  const [isLoadingAttendance, setIsLoadingAttendance] = useState(false);
  const [attendanceError, setAttendanceError] = useState('');
  const [artifactsMeeting, setArtifactsMeeting] = useState(null);
  const [intelligenceMeeting, setIntelligenceMeeting] = useState(null);

  const isAnyActionSubmitting =
    isSubmittingInstant || isSubmittingSchedule || isSubmittingEdit || isActionSubmitting;

  async function fetchMeetings(targetPage = page, targetFilter = activeFilter) {
    setIsLoading(true);
    setError('');

    const query = {
      page: targetPage,
      limit: 20,
    };

    if (targetFilter === 'upcoming') {
      query.status = 'scheduled';
    } else if (targetFilter === 'live') {
      query.status = 'live';
    } else if (targetFilter === 'past') {
      query.status = 'ended';
    }

    try {
      const result = await listMeetings(workspaceId, query);
      setMeetings(result.meetings || []);
      setPagination(result.pagination || { total: 0, page: targetPage, limit: 20, totalPages: 1 });
    } catch (err) {
      setError(err?.message || 'Failed to load meetings.');
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError('');

    const query = {
      page,
      limit: 20,
    };
    if (activeFilter === 'upcoming') {
      query.status = 'scheduled';
    } else if (activeFilter === 'live') {
      query.status = 'live';
    } else if (activeFilter === 'past') {
      query.status = 'ended';
    }

    listMeetings(workspaceId, query)
      .then((result) => {
        if (active) {
          setMeetings(result.meetings || []);
          setPagination(result.pagination || { total: 0, page, limit: 20, totalPages: 1 });
        }
      })
      .catch((err) => {
        if (active) {
          setError(err?.message || 'Failed to load meetings.');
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
  }, [workspaceId, activeFilter, page]);

  function handleFilterChange(newFilter) {
    setActiveFilter(newFilter);
    setPage(1);
    setSuccessMessage('');
    setActionError('');
  }

  function handlePageChange(newPage) {
    setPage(newPage);
  }

  async function handleStartInstantMeeting() {
    if (isAnyActionSubmitting) return;
    setIsSubmittingInstant(true);
    setError('');
    setActionError('');
    setSuccessMessage('');

    try {
      const meeting = await createMeeting(workspaceId, { title: 'Instant Meeting' });
      setSuccessMessage(`Instant meeting "${meeting.title}" is now live.`);
      setActiveFilter('live');
      setPage(1);
      await fetchMeetings(1, 'live');
    } catch (err) {
      setError(err?.message || 'Failed to start instant meeting.');
    } finally {
      setIsSubmittingInstant(false);
    }
  }

  function handleOpenScheduleModal() {
    setScheduleForm({
      title: '',
      description: '',
      scheduledStartAt: '',
      scheduledEndAt: '',
    });
    setScheduleError('');
    setShowScheduleModal(true);
  }

  function handleCloseScheduleModal() {
    if (isSubmittingSchedule) return;
    setShowScheduleModal(false);
    setScheduleError('');
  }

  async function handleScheduleSubmit(e) {
    e.preventDefault();
    if (isSubmittingSchedule) return;

    const trimmedTitle = scheduleForm.title.trim();
    if (!trimmedTitle) {
      setScheduleError('Title is required.');
      return;
    }
    if (trimmedTitle.length > 150) {
      setScheduleError('Title cannot exceed 150 characters.');
      return;
    }

    if (scheduleForm.description && scheduleForm.description.trim().length > 1000) {
      setScheduleError('Description cannot exceed 1000 characters.');
      return;
    }

    if (!scheduleForm.scheduledStartAt) {
      setScheduleError('Start date and time are required.');
      return;
    }

    const startIso = localDateTimeToIsoString(scheduleForm.scheduledStartAt);
    if (!startIso) {
      setScheduleError('Invalid start date and time format.');
      return;
    }

    let endIso = null;
    if (scheduleForm.scheduledEndAt) {
      endIso = localDateTimeToIsoString(scheduleForm.scheduledEndAt);
      if (!endIso) {
        setScheduleError('Invalid end date and time format.');
        return;
      }
      if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
        setScheduleError('End time must be after start time.');
        return;
      }
    }

    setIsSubmittingSchedule(true);
    setScheduleError('');

    const payload = {
      title: trimmedTitle,
      scheduledStartAt: startIso,
    };
    if (scheduleForm.description?.trim()) {
      payload.description = scheduleForm.description.trim();
    }
    if (endIso) {
      payload.scheduledEndAt = endIso;
    }

    try {
      const created = await createMeeting(workspaceId, payload);
      setShowScheduleModal(false);
      setSuccessMessage(`Meeting "${created.title}" scheduled successfully.`);
      setActiveFilter('upcoming');
      setPage(1);
      await fetchMeetings(1, 'upcoming');
    } catch (err) {
      setScheduleError(err?.message || 'Failed to schedule meeting.');
    } finally {
      setIsSubmittingSchedule(false);
    }
  }

  // Edit meeting handlers
  function handleOpenEditModal(meeting) {
    setEditingMeeting(meeting);
    setEditForm({
      title: meeting.title || '',
      description: meeting.description || '',
      scheduledStartAt: isoToLocalDateTimeString(meeting.scheduledStartAt),
      scheduledEndAt: isoToLocalDateTimeString(meeting.scheduledEndAt),
    });
    setEditError('');
    setActionError('');
  }

  function handleCloseEditModal() {
    if (isSubmittingEdit) return;
    setEditingMeeting(null);
    setEditError('');
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    if (!editingMeeting || isSubmittingEdit) return;

    const trimmedTitle = editForm.title.trim();
    if (!trimmedTitle) {
      setEditError('Title is required.');
      return;
    }
    if (trimmedTitle.length > 150) {
      setEditError('Title cannot exceed 150 characters.');
      return;
    }

    if (editForm.description && editForm.description.trim().length > 1000) {
      setEditError('Description cannot exceed 1000 characters.');
      return;
    }

    if (!editForm.scheduledStartAt) {
      setEditError('Start date and time are required.');
      return;
    }

    const startIso = localDateTimeToIsoString(editForm.scheduledStartAt);
    if (!startIso) {
      setEditError('Invalid start date and time format.');
      return;
    }

    let endIso = null;
    if (editForm.scheduledEndAt) {
      endIso = localDateTimeToIsoString(editForm.scheduledEndAt);
      if (!endIso) {
        setEditError('Invalid end date and time format.');
        return;
      }
      if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
        setEditError('End time must be after start time.');
        return;
      }
    }

    setIsSubmittingEdit(true);
    setEditError('');

    const payload = {
      title: trimmedTitle,
      scheduledStartAt: startIso,
      scheduledEndAt: endIso || null,
      description: editForm.description ? editForm.description.trim() : '',
    };

    try {
      const updated = await updateMeeting(editingMeeting._id, payload);
      setEditingMeeting(null);
      setSuccessMessage(`Meeting "${updated.title}" updated successfully.`);
      await fetchMeetings(page, activeFilter);
    } catch (err) {
      setEditError(err?.message || 'Failed to update meeting.');
    } finally {
      setIsSubmittingEdit(false);
    }
  }

  // Cancel meeting handlers
  function handleOpenCancelModal(meeting) {
    setCancellingMeeting(meeting);
    setActionError('');
  }

  function handleCloseCancelModal() {
    if (isActionSubmitting) return;
    setCancellingMeeting(null);
  }

  async function handleConfirmCancel() {
    if (!cancellingMeeting || isActionSubmitting) return;
    setIsActionSubmitting(true);
    setActionError('');
    setSuccessMessage('');

    try {
      await updateMeeting(cancellingMeeting._id, { status: 'ended' });
      const cancelledTitle = cancellingMeeting.title;
      setCancellingMeeting(null);
      setSuccessMessage(`Meeting "${cancelledTitle}" has been cancelled.`);
      await fetchMeetings(page, activeFilter);
    } catch (err) {
      setActionError(err?.message || 'Failed to cancel meeting.');
      setCancellingMeeting(null);
    } finally {
      setIsActionSubmitting(false);
    }
  }

  // End meeting handlers
  function handleOpenEndModal(meeting) {
    setEndingMeeting(meeting);
    setActionError('');
  }

  function handleCloseEndModal() {
    if (isActionSubmitting) return;
    setEndingMeeting(null);
  }

  async function handleConfirmEnd() {
    if (!endingMeeting || isActionSubmitting) return;
    setIsActionSubmitting(true);
    setActionError('');
    setSuccessMessage('');

    try {
      await updateMeeting(endingMeeting._id, { status: 'ended' });
      const endedTitle = endingMeeting.title;
      setEndingMeeting(null);
      setSuccessMessage(`Meeting "${endedTitle}" has ended.`);
      await fetchMeetings(page, activeFilter);
    } catch (err) {
      setActionError(err?.message || 'Failed to end meeting.');
      setEndingMeeting(null);
    } finally {
      setIsActionSubmitting(false);
    }
  }

  // Delete meeting handlers
  function handleOpenDeleteModal(meeting) {
    setDeletingMeeting(meeting);
    setActionError('');
  }

  function handleCloseDeleteModal() {
    if (isActionSubmitting) return;
    setDeletingMeeting(null);
  }

  async function handleConfirmDelete() {
    if (!deletingMeeting || isActionSubmitting) return;
    setIsActionSubmitting(true);
    setActionError('');
    setSuccessMessage('');

    try {
      await deleteMeeting(deletingMeeting._id);
      const deletedTitle = deletingMeeting.title;
      setDeletingMeeting(null);
      setSuccessMessage(`Meeting "${deletedTitle}" deleted successfully.`);
      await fetchMeetings(page, activeFilter);
    } catch (err) {
      setActionError(err?.message || 'Failed to delete meeting.');
      setDeletingMeeting(null);
    } finally {
      setIsActionSubmitting(false);
    }
  }

  // Attendance handlers
  async function fetchAttendance(meetingId) {
    setIsLoadingAttendance(true);
    setAttendanceError('');

    try {
      const participants = await getMeetingParticipants(meetingId);
      setAttendanceList(participants || []);
    } catch (err) {
      setAttendanceError(err?.message || 'Failed to load attendance records.');
    } finally {
      setIsLoadingAttendance(false);
    }
  }

  function handleOpenAttendanceModal(meeting) {
    setAttendanceMeeting(meeting);
    setAttendanceList(null);
    fetchAttendance(meeting._id);
  }

  function handleCloseAttendanceModal() {
    setAttendanceMeeting(null);
    setAttendanceList(null);
    setAttendanceError('');
  }

  const totalPages = pagination.totalPages || 1;

  return (
    <div className="workspace-meetings" data-testid="workspace-meetings">
      <header className="workspace-meetings__header">
        <div>
          <h2>Meetings</h2>
          <p className="workspace-page__description">
            Schedule, start, and collaborate in real-time audio and video sessions with your team.
          </p>
        </div>

        <div className="workspace-meetings__actions">
          <button
            type="button"
            className="workspace-action"
            onClick={handleStartInstantMeeting}
            disabled={isAnyActionSubmitting || isLoading}
            data-testid="start-instant-meeting-btn"
          >
            {isSubmittingInstant ? 'Starting…' : 'Start Instant Meeting'}
          </button>
          <button
            type="button"
            className="workspace-action workspace-action--primary"
            onClick={handleOpenScheduleModal}
            disabled={isAnyActionSubmitting}
            data-testid="schedule-meeting-btn"
          >
            Schedule Meeting
          </button>
        </div>
      </header>

      {successMessage && (
        <div
          className="workspace-message workspace-message--success"
          role="status"
          data-testid="meetings-success-message"
        >
          {successMessage}
        </div>
      )}

      {actionError && (
        <div
          className="workspace-message workspace-message--error"
          role="alert"
          data-testid="meeting-action-error"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>{actionError}</span>
          <button
            type="button"
            className="workspace-action workspace-action--sm"
            onClick={() => setActionError('')}
            style={{
              padding: '2px 8px',
              fontSize: '11px',
              background: 'transparent',
              color: '#991b1b',
              border: '1px solid #f87171',
            }}
            data-testid="dismiss-action-error-btn"
          >
            Dismiss
          </button>
        </div>
      )}

      {showScheduleModal && (
        <div
          className="workspace-form"
          role="dialog"
          aria-modal="true"
          aria-labelledby="schedule-modal-title"
          data-testid="schedule-meeting-modal"
        >
          <h2 id="schedule-modal-title">Schedule a Meeting</h2>
          <p className="workspace-page__description">
            Set a start time and invite your team to collaborate.
          </p>

          {scheduleError && (
            <p
              className="workspace-message workspace-message--error"
              role="alert"
              data-testid="schedule-form-error"
            >
              {scheduleError}
            </p>
          )}

          <form noValidate onSubmit={handleScheduleSubmit}>
            <label htmlFor="meeting-title">Meeting Title *</label>
            <input
              id="meeting-title"
              type="text"
              required
              maxLength={150}
              placeholder="e.g., Weekly Sync, Sprint Planning"
              value={scheduleForm.title}
              onChange={(e) => setScheduleForm({ ...scheduleForm, title: e.target.value })}
              disabled={isSubmittingSchedule}
            />

            <label htmlFor="meeting-description">Description (optional)</label>
            <textarea
              id="meeting-description"
              rows={3}
              maxLength={1000}
              placeholder="Agenda or context for attendees…"
              value={scheduleForm.description}
              onChange={(e) => setScheduleForm({ ...scheduleForm, description: e.target.value })}
              disabled={isSubmittingSchedule}
            />

            <div className="workspace-meetings__form-grid">
              <div>
                <label htmlFor="meeting-start-time">Start Date & Time *</label>
                <input
                  id="meeting-start-time"
                  type="datetime-local"
                  required
                  value={scheduleForm.scheduledStartAt}
                  onChange={(e) => setScheduleForm({ ...scheduleForm, scheduledStartAt: e.target.value })}
                  disabled={isSubmittingSchedule}
                />
              </div>

              <div>
                <label htmlFor="meeting-end-time">End Date & Time (optional)</label>
                <input
                  id="meeting-end-time"
                  type="datetime-local"
                  value={scheduleForm.scheduledEndAt}
                  onChange={(e) => setScheduleForm({ ...scheduleForm, scheduledEndAt: e.target.value })}
                  disabled={isSubmittingSchedule}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
              <button
                type="submit"
                className="workspace-action workspace-action--primary"
                disabled={isSubmittingSchedule}
                data-testid="submit-schedule-btn"
              >
                {isSubmittingSchedule ? 'Scheduling…' : 'Schedule Meeting'}
              </button>
              <button
                type="button"
                className="workspace-action"
                onClick={handleCloseScheduleModal}
                disabled={isSubmittingSchedule}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {editingMeeting && (
        <div
          className="workspace-form"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-modal-title"
          data-testid="edit-meeting-modal"
        >
          <h2 id="edit-modal-title">Edit Meeting</h2>
          <p className="workspace-page__description">
            Update meeting schedule or details.
          </p>

          {editError && (
            <p
              className="workspace-message workspace-message--error"
              role="alert"
              data-testid="edit-meeting-error"
            >
              {editError}
            </p>
          )}

          <form noValidate onSubmit={handleEditSubmit}>
            <label htmlFor="edit-meeting-title">Meeting Title *</label>
            <input
              id="edit-meeting-title"
              type="text"
              required
              maxLength={150}
              placeholder="e.g., Weekly Sync, Sprint Planning"
              value={editForm.title}
              onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
              disabled={isSubmittingEdit}
            />

            <label htmlFor="edit-meeting-description">Description (optional)</label>
            <textarea
              id="edit-meeting-description"
              rows={3}
              maxLength={1000}
              placeholder="Agenda or context for attendees…"
              value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
              disabled={isSubmittingEdit}
            />

            <div className="workspace-meetings__form-grid">
              <div>
                <label htmlFor="edit-meeting-start-time">Start Date & Time *</label>
                <input
                  id="edit-meeting-start-time"
                  type="datetime-local"
                  required
                  value={editForm.scheduledStartAt}
                  onChange={(e) => setEditForm({ ...editForm, scheduledStartAt: e.target.value })}
                  disabled={isSubmittingEdit}
                />
              </div>

              <div>
                <label htmlFor="edit-meeting-end-time">End Date & Time (optional)</label>
                <input
                  id="edit-meeting-end-time"
                  type="datetime-local"
                  value={editForm.scheduledEndAt}
                  onChange={(e) => setEditForm({ ...editForm, scheduledEndAt: e.target.value })}
                  disabled={isSubmittingEdit}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
              <button
                type="submit"
                className="workspace-action workspace-action--primary"
                disabled={isSubmittingEdit}
                data-testid="submit-edit-btn"
              >
                {isSubmittingEdit ? 'Saving…' : 'Save Changes'}
              </button>
              <button
                type="button"
                className="workspace-action workspace-action--secondary"
                onClick={handleCloseEditModal}
                disabled={isSubmittingEdit}
                data-testid="cancel-edit-btn"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {cancellingMeeting && (
        <div
          className="meeting-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-modal-title"
          data-testid="cancel-confirmation-modal"
        >
          <div className="meeting-modal">
            <h3 id="cancel-modal-title">Cancel Meeting</h3>
            <p>
              Are you sure you want to cancel the scheduled meeting "{cancellingMeeting.title}"?
            </p>
            <div className="meeting-modal__actions">
              <button
                type="button"
                className="workspace-action workspace-action--secondary"
                onClick={handleCloseCancelModal}
                disabled={isActionSubmitting}
                data-testid="abort-cancel-btn"
              >
                Keep Meeting
              </button>
              <button
                type="button"
                className="workspace-action workspace-action--danger"
                onClick={handleConfirmCancel}
                disabled={isActionSubmitting}
                data-testid="confirm-cancel-btn"
              >
                {isActionSubmitting ? 'Cancelling…' : 'Cancel Meeting'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* End Meeting Confirmation Modal */}
      {endingMeeting && (
        <div
          className="meeting-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="end-modal-title"
          data-testid="end-confirmation-modal"
        >
          <div className="meeting-modal">
            <h3 id="end-modal-title">End Meeting</h3>
            <p>
              Are you sure you want to end "{endingMeeting.title}"? This will terminate the meeting session for all participants.
            </p>
            <div className="meeting-modal__actions">
              <button
                type="button"
                className="workspace-action workspace-action--secondary"
                onClick={handleCloseEndModal}
                disabled={isActionSubmitting}
                data-testid="abort-end-btn"
              >
                Keep Live
              </button>
              <button
                type="button"
                className="workspace-action workspace-action--danger"
                onClick={handleConfirmEnd}
                disabled={isActionSubmitting}
                data-testid="confirm-end-btn"
              >
                {isActionSubmitting ? 'Ending…' : 'End Meeting'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingMeeting && (
        <div
          className="meeting-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          data-testid="delete-confirmation-modal"
        >
          <div className="meeting-modal">
            <h3 id="delete-modal-title">Delete Meeting</h3>
            <p>
              Are you sure you want to delete "{deletingMeeting.title}"? This action cannot be undone.
            </p>
            <div className="meeting-modal__actions">
              <button
                type="button"
                className="workspace-action workspace-action--secondary"
                onClick={handleCloseDeleteModal}
                disabled={isActionSubmitting}
                data-testid="cancel-delete-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                className="workspace-action workspace-action--danger"
                onClick={handleConfirmDelete}
                disabled={isActionSubmitting}
                data-testid="confirm-delete-btn"
              >
                {isActionSubmitting ? 'Deleting…' : 'Delete Meeting'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Attendance History Modal */}
      {attendanceMeeting && (
        <div
          className="meeting-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="attendance-modal-title"
          data-testid="attendance-modal"
        >
          <div className="meeting-modal" style={{ maxWidth: '600px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <h3 id="attendance-modal-title" style={{ margin: 0 }}>
                Attendance — {attendanceMeeting.title}
              </h3>
              <button
                type="button"
                className="workspace-action workspace-action--secondary workspace-action--sm"
                onClick={handleCloseAttendanceModal}
                data-testid="close-attendance-btn"
              >
                ✕ Close
              </button>
            </div>

            <p style={{ margin: '0 0 16px', fontSize: '12px', color: '#6a776e' }}>
              Participant history and attendance log for this session.
            </p>

            {isLoadingAttendance && (
              <p className="workspace-message" role="status" data-testid="attendance-loading">
                Loading attendance history…
              </p>
            )}

            {attendanceError && !isLoadingAttendance && (
              <div className="workspace-meetings__error-box" role="alert" data-testid="attendance-error">
                <p className="workspace-message workspace-message--error">{attendanceError}</p>
                <button
                  className="workspace-action workspace-action--sm"
                  type="button"
                  onClick={() => fetchAttendance(attendanceMeeting._id)}
                  data-testid="attendance-retry-btn"
                >
                  Retry
                </button>
              </div>
            )}

            {!isLoadingAttendance && !attendanceError && attendanceList && attendanceList.length === 0 && (
              <div className="workspace-empty" data-testid="attendance-empty" style={{ margin: '16px 0', padding: '24px' }}>
                <p style={{ margin: 0 }}>No attendance records found for this meeting.</p>
              </div>
            )}

            {!isLoadingAttendance && !attendanceError && attendanceList && attendanceList.length > 0 && (
              <div className="attendance-history-list" data-testid="attendance-list">
                {attendanceList.map((participant) => {
                  const displayName = participant.displayName || participant.user?.name || 'Unknown User';
                  const initial = displayName.charAt(0).toUpperCase();
                  const isHost = participant.role === 'host';
                  const duration = formatDuration(participant.joinedAt, participant.leftAt);

                  return (
                    <div
                      key={participant._id || `${participant.userId}-${participant.joinedAt}`}
                      className="attendance-participant-item"
                      data-testid={`attendance-item-${participant._id || participant.userId}`}
                    >
                      <div className="attendance-participant-item__info">
                        <div className="attendance-participant-item__avatar" aria-hidden="true">
                          {initial}
                        </div>
                        <div className="attendance-participant-item__details">
                          <span className="attendance-participant-item__name">
                            {displayName}
                          </span>
                          <span className="attendance-participant-item__times">
                            Joined: {formatDisplayDate(participant.joinedAt)}
                            {participant.leftAt ? (
                              <> · Left: {formatDisplayDate(participant.leftAt)}{duration ? ` (${duration})` : ''}</>
                            ) : (
                              <> · <span className="attendance-active-badge"><span className="meeting-status-dot" aria-hidden="true" />Active now</span></>
                            )}
                          </span>
                        </div>
                      </div>

                      <span className={`attendance-role-pill attendance-role-pill--${isHost ? 'host' : 'attendee'}`}>
                        {isHost ? 'Host' : 'Attendee'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Meeting Artifacts Modal */}
      {artifactsMeeting && (
        <div
          className="workspace-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Meeting artifacts"
          data-testid="artifacts-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setArtifactsMeeting(null);
            }
          }}
        >
          <div className="workspace-modal workspace-modal--wide">
            <div className="workspace-modal__header">
              <div>
                <h3>{artifactsMeeting.title} — Artifacts</h3>
              </div>
            </div>
            <div className="workspace-modal__body">
              <MeetingArtifactsPanel
                meetingId={artifactsMeeting._id}
                workspaceId={workspaceId}
                variant="modal"
                onClose={() => setArtifactsMeeting(null)}
              />
            </div>
          </div>
        </div>
      )}

      {/* AI Meeting Intelligence Modal */}
      {intelligenceMeeting && (
        <div
          className="workspace-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="AI meeting intelligence"
          data-testid="intelligence-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIntelligenceMeeting(null);
            }
          }}
        >
          <div className="workspace-modal workspace-modal--wide">
            <div className="workspace-modal__header">
              <div>
                <h3>{intelligenceMeeting.title} — AI Intelligence</h3>
              </div>
            </div>
            <div className="workspace-modal__body">
              <MeetingIntelligencePanel
                meetingId={intelligenceMeeting._id}
                workspaceId={workspaceId}
                initialTranscriptEnabled={intelligenceMeeting.transcriptEnabled}
                canManageTranscript={Boolean(
                  callerRole === 'owner' ||
                    callerRole === 'admin' ||
                    (currentUserId &&
                      String(intelligenceMeeting.createdBy?._id || intelligenceMeeting.createdBy) ===
                        String(currentUserId)),
                )}
                variant="modal"
                onClose={() => setIntelligenceMeeting(null)}
                onTranscriptEnabledChange={(enabled) => {
                  setMeetings((prev) =>
                    prev.map((m) =>
                      m._id === intelligenceMeeting._id ? { ...m, transcriptEnabled: enabled } : m,
                    ),
                  );
                  setIntelligenceMeeting((prev) =>
                    prev ? { ...prev, transcriptEnabled: enabled } : prev,
                  );
                }}
              />
            </div>
          </div>
        </div>
      )}

      <div className="workspace-meetings__toolbar">
        <div className="workspace-meetings__filter-tabs" role="tablist" aria-label="Meeting filters">
          <button
            type="button"
            role="tab"
            aria-selected={activeFilter === 'upcoming'}
            className={`workspace-tab${activeFilter === 'upcoming' ? ' workspace-tab--active' : ''}`}
            onClick={() => handleFilterChange('upcoming')}
            data-testid="filter-upcoming"
          >
            Upcoming
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeFilter === 'live'}
            className={`workspace-tab${activeFilter === 'live' ? ' workspace-tab--active' : ''}`}
            onClick={() => handleFilterChange('live')}
            data-testid="filter-live"
          >
            Live
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeFilter === 'past'}
            className={`workspace-tab${activeFilter === 'past' ? ' workspace-tab--active' : ''}`}
            onClick={() => handleFilterChange('past')}
            data-testid="filter-past"
          >
            Past
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeFilter === 'all'}
            className={`workspace-tab${activeFilter === 'all' ? ' workspace-tab--active' : ''}`}
            onClick={() => handleFilterChange('all')}
            data-testid="filter-all"
          >
            All
          </button>
        </div>
      </div>

      {isLoading && (
        <p className="workspace-message" role="status">
          Loading meetings…
        </p>
      )}

      {error && !isLoading && (
        <div className="workspace-meetings__error-box" role="alert">
          <p className="workspace-message workspace-message--error">{error}</p>
          <button
            className="workspace-action"
            type="button"
            onClick={() => fetchMeetings(page, activeFilter)}
            data-testid="retry-btn"
          >
            Retry
          </button>
        </div>
      )}

      {!isLoading && !error && meetings.length === 0 && (
        <div className="workspace-empty" data-testid="workspace-meetings-empty">
          <h2>No {activeFilter === 'all' ? '' : activeFilter} meetings</h2>
          <p>
            {activeFilter === 'upcoming'
              ? 'There are no upcoming scheduled meetings. Schedule one or start an instant meeting!'
              : activeFilter === 'live'
              ? 'There are no live meetings currently in progress.'
              : activeFilter === 'past'
              ? 'No past meetings found.'
              : 'No meetings have been scheduled or held yet in this workspace.'}
          </p>
        </div>
      )}

      {!isLoading && !error && meetings.length > 0 && (
        <>
          <div className="workspace-meetings__list" data-testid="workspace-meetings-list">
            {meetings.map((meeting) => {
              const creatorId =
                meeting.createdBy?._id ||
                meeting.createdBy?.id ||
                (typeof meeting.createdBy === 'string' ? meeting.createdBy : '') ||
                meeting.creator?._id ||
                meeting.creator?.id ||
                '';
              const isMeetingHost = Boolean(
                currentUserId && creatorId && String(creatorId) === String(currentUserId)
              );
              const isWorkspaceManager = callerRole === 'owner' || callerRole === 'admin';
              const canManageMeeting = isMeetingHost || isWorkspaceManager;

              return (
              <article
                key={meeting._id}
                className={`workspace-meeting-card workspace-meeting-card--${meeting.status}`}
                data-testid={`meeting-card-${meeting._id}`}
              >
                <div className="workspace-meeting-card__main">
                  <div className="workspace-meeting-card__header">
                    <h3 className="workspace-meeting-card__title">{meeting.title}</h3>
                    <span
                      className={`meeting-status-pill meeting-status-pill--${meeting.status}`}
                      data-testid={`meeting-status-${meeting._id}`}
                    >
                      {meeting.status === 'live' && <span className="meeting-status-dot" aria-hidden="true" />}
                      {meeting.status}
                    </span>
                  </div>

                  {meeting.description && (
                    <p className="workspace-meeting-card__description">{meeting.description}</p>
                  )}

                  <div className="workspace-meeting-card__meta">
                    <span className="workspace-meeting-card__time" data-testid="meeting-time">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" width="14" height="14">
                        <circle cx="12" cy="12" r="10" />
                        <polyline points="12 6 12 12 16 14" />
                      </svg>
                      {formatMeetingTime(meeting)}
                    </span>

                    {meeting.creator?.name && (
                      <span className="workspace-meeting-card__host" data-testid="meeting-host">
                        Host: {meeting.creator.name}
                      </span>
                    )}
                  </div>
                </div>

                <div className="workspace-meeting-card__actions" data-testid={`meeting-actions-${meeting._id}`}>
                  {meeting.status === 'scheduled' && (
                    <>
                      {canManageMeeting ? (
                        <Link
                          to={`/meetings/${meeting._id}`}
                          className="workspace-action workspace-action--sm workspace-action--primary"
                          data-testid={`start-meeting-btn-${meeting._id}`}
                        >
                          Start Meeting
                        </Link>
                      ) : (
                        <Link
                          to={`/meetings/${meeting._id}`}
                          className="workspace-action workspace-action--sm workspace-action--secondary"
                          data-testid={`open-meeting-btn-${meeting._id}`}
                        >
                          Open Room
                        </Link>
                      )}
                      {canManageMeeting && (
                        <>
                          <button
                            type="button"
                            className="workspace-action workspace-action--sm workspace-action--secondary"
                            onClick={() => handleOpenEditModal(meeting)}
                            disabled={isAnyActionSubmitting}
                            data-testid={`edit-meeting-btn-${meeting._id}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="workspace-action workspace-action--sm workspace-action--secondary"
                            onClick={() => handleOpenCancelModal(meeting)}
                            disabled={isAnyActionSubmitting}
                            data-testid={`cancel-meeting-btn-${meeting._id}`}
                          >
                            Cancel
                          </button>
                        </>
                      )}
                    </>
                  )}

                  {meeting.status === 'live' && (
                    <>
                      <Link
                        to={`/meetings/${meeting._id}`}
                        className="workspace-action workspace-action--sm workspace-action--primary"
                        data-testid={`join-meeting-btn-${meeting._id}`}
                      >
                        Join Meeting
                      </Link>
                      {canManageMeeting && (
                        <button
                          type="button"
                          className="workspace-action workspace-action--sm workspace-action--danger"
                          onClick={() => handleOpenEndModal(meeting)}
                          disabled={isAnyActionSubmitting}
                          data-testid={`end-meeting-btn-${meeting._id}`}
                        >
                          End Meeting
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    className="workspace-action workspace-action--sm workspace-action--secondary"
                    onClick={() => handleOpenAttendanceModal(meeting)}
                    disabled={isAnyActionSubmitting}
                    data-testid={`attendance-meeting-btn-${meeting._id}`}
                  >
                    Attendance
                  </button>

                  <button
                    type="button"
                    className="workspace-action workspace-action--sm workspace-action--secondary"
                    onClick={() => setArtifactsMeeting(meeting)}
                    disabled={isAnyActionSubmitting}
                    data-testid={`artifacts-meeting-btn-${meeting._id}`}
                  >
                    Artifacts
                  </button>

                  <button
                    type="button"
                    className="workspace-action workspace-action--sm workspace-action--secondary"
                    onClick={() => setIntelligenceMeeting(meeting)}
                    disabled={isAnyActionSubmitting}
                    data-testid={`intelligence-meeting-btn-${meeting._id}`}
                  >
                    AI Intelligence
                  </button>

                  {canManageMeeting && (
                    <button
                      type="button"
                      className="workspace-action workspace-action--sm workspace-action--danger-outline"
                      onClick={() => handleOpenDeleteModal(meeting)}
                      disabled={isAnyActionSubmitting}
                      data-testid={`delete-meeting-btn-${meeting._id}`}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="workspace-meetings__pagination" data-testid="workspace-meetings-pagination">
              <button
                className="workspace-action"
                type="button"
                disabled={page <= 1 || isLoading || isAnyActionSubmitting}
                onClick={() => handlePageChange(page - 1)}
                aria-label="Previous page"
              >
                ← Previous
              </button>
              <span className="workspace-meetings__page-indicator">
                Page {page} of {totalPages}
              </span>
              <button
                className="workspace-action"
                type="button"
                disabled={page >= totalPages || isLoading || isAnyActionSubmitting}
                onClick={() => handlePageChange(page + 1)}
                aria-label="Next page"
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
