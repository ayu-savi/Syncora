import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  addMeetingTranscriptSegments,
  approveMeetingActionItems,
  dismissMeetingActionItem,
  generateMeetingIntelligence,
  getMeetingIntelligence,
  listMeetingTranscriptSegments,
  listWorkspaceMembers,
  updateMeeting,
  uploadMeetingAudioForTranscript,
} from '../../api/client.js';

function formatTimestamp(ms) {
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export default function MeetingIntelligencePanel({
  meetingId,
  workspaceId: fallbackWorkspaceId = '',
  initialTranscriptEnabled,
  canManageTranscript = false,
  variant = 'drawer',
  onClose,
  onTranscriptEnabledChange,
}) {
  const [activeTab, setActiveTab] = useState('transcript');
  const [transcriptEnabled, setTranscriptEnabled] = useState(
    initialTranscriptEnabled !== undefined ? Boolean(initialTranscriptEnabled) : true,
  );
  const [segments, setSegments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [intelligence, setIntelligence] = useState(null);
  const [members, setMembers] = useState([]);
  const [draftItems, setDraftItems] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [dismissingItemId, setDismissingItemId] = useState('');
  const [isSubmittingSegment, setIsSubmittingSegment] = useState(false);
  const [isEnablingTranscript, setIsEnablingTranscript] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [approveMessage, setApproveMessage] = useState('');
  const [speakerName, setSpeakerName] = useState('');
  const [segmentText, setSegmentText] = useState('');

  const resolvedWorkspaceId = String(intelligence?.workspaceId || fallbackWorkspaceId || '');

  function syncDraftsFromIntelligence(nextIntel) {
    const items = Array.isArray(nextIntel?.actionItems) ? nextIntel.actionItems : [];
    setDraftItems((prev) => {
      const next = {};
      for (const item of items) {
        const key = String(item.itemId);
        const existingDraft = prev[key];
        next[key] = {
          selected:
            item.status === 'pending'
              ? existingDraft?.selected !== undefined
                ? existingDraft.selected
                : true
              : false,
          title: existingDraft?.title !== undefined && item.status === 'pending' ? existingDraft.title : item.title || '',
          description: item.description || '',
          priority:
            existingDraft?.priority !== undefined && item.status === 'pending'
              ? existingDraft.priority
              : item.priority || 'medium',
          assigneeId:
            existingDraft?.assigneeId !== undefined && item.status === 'pending'
              ? existingDraft.assigneeId
              : item.suggestedAssigneeId || '',
          dueDate:
            existingDraft?.dueDate !== undefined && item.status === 'pending'
              ? existingDraft.dueDate
              : item.suggestedDueDate
              ? String(item.suggestedDueDate).slice(0, 10)
              : '',
        };
      }
      return next;
    });
  }

  const loadInitialData = useCallback(async () => {
    if (!meetingId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const [transcriptRes, intelligenceRes] = await Promise.all([
        listMeetingTranscriptSegments(meetingId, { page: 1, limit: 25 }),
        getMeetingIntelligence(meetingId),
      ]);

      const enabled =
        transcriptRes?.transcriptEnabled !== undefined
          ? Boolean(transcriptRes.transcriptEnabled)
          : intelligenceRes?.transcriptEnabled !== undefined
          ? Boolean(intelligenceRes.transcriptEnabled)
          : true;

      const loadedIntel = intelligenceRes?.intelligence || null;
      setTranscriptEnabled(enabled);
      setSegments(Array.isArray(transcriptRes?.segments) ? transcriptRes.segments : []);
      setPagination(transcriptRes?.pagination || { page: 1, limit: 25, total: 0, totalPages: 1 });
      setIntelligence(loadedIntel);
      syncDraftsFromIntelligence(loadedIntel);

      const wsId = String(loadedIntel?.workspaceId || fallbackWorkspaceId || '');
      if (wsId) {
        listWorkspaceMembers(wsId)
          .then((list) => {
            if (Array.isArray(list)) setMembers(list);
          })
          .catch(() => {});
      }
    } catch (err) {
      setError(err?.message || 'Unable to load meeting intelligence');
    } finally {
      setIsLoading(false);
    }
  }, [meetingId, fallbackWorkspaceId]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  function updateDraftField(itemId, field, value) {
    setDraftItems((prev) => ({
      ...prev,
      [itemId]: {
        ...(prev[itemId] || {}),
        [field]: value,
      },
    }));
  }

  async function handleApproveSelected() {
    if (!meetingId || isApproving) return;
    const pendingItems = (intelligence?.actionItems || []).filter((i) => i.status === 'pending');
    const selected = pendingItems
      .filter((i) => draftItems[i.itemId]?.selected)
      .map((i) => {
        const draft = draftItems[i.itemId] || {};
        return {
          itemId: i.itemId,
          title: (draft.title || i.title || '').trim(),
          description: draft.description ?? i.description ?? '',
          priority: draft.priority || i.priority || 'medium',
          assigneeId: draft.assigneeId || null,
          dueDate: draft.dueDate || null,
        };
      });

    if (selected.length === 0) {
      setActionError('Select at least one action item to convert to a workspace task');
      return;
    }

    setIsApproving(true);
    setActionError('');
    setApproveMessage('');
    try {
      const res = await approveMeetingActionItems(meetingId, selected);
      const updatedIntel = res?.intelligence || intelligence;
      setIntelligence(updatedIntel);
      syncDraftsFromIntelligence(updatedIntel);
      const createdCount = Array.isArray(res?.tasks) ? res.tasks.length : selected.length;
      setApproveMessage(`Created ${createdCount} workspace ${createdCount === 1 ? 'task' : 'tasks'} for team tracking.`);
    } catch (err) {
      setActionError(err?.message || 'Failed to create tasks from action items');
    } finally {
      setIsApproving(false);
    }
  }

  async function handleDismissItem(itemId) {
    if (!meetingId || dismissingItemId) return;
    setDismissingItemId(itemId);
    setActionError('');
    setApproveMessage('');
    try {
      const res = await dismissMeetingActionItem(meetingId, itemId);
      const updatedIntel = res?.intelligence || intelligence;
      setIntelligence(updatedIntel);
      syncDraftsFromIntelligence(updatedIntel);
    } catch (err) {
      setActionError(err?.message || 'Failed to dismiss action item');
    } finally {
      setDismissingItemId('');
    }
  }

  async function handleEnableTranscript() {
    if (!meetingId || isEnablingTranscript) return;
    setIsEnablingTranscript(true);
    setActionError('');
    try {
      await updateMeeting(meetingId, { transcriptEnabled: true });
      setTranscriptEnabled(true);
      onTranscriptEnabledChange?.(true);
    } catch (err) {
      setActionError(err?.message || 'Unable to enable transcription for this meeting');
    } finally {
      setIsEnablingTranscript(false);
    }
  }

  async function handleLoadMoreSegments() {
    if (isLoadingMore || pagination.page >= pagination.totalPages) return;
    const nextPage = pagination.page + 1;
    setIsLoadingMore(true);
    setActionError('');
    try {
      const res = await listMeetingTranscriptSegments(meetingId, { page: nextPage, limit: pagination.limit || 25 });
      const incoming = Array.isArray(res?.segments) ? res.segments : [];
      setSegments((prev) => {
        const byId = new Map(prev.map((s) => [String(s._id), s]));
        for (const item of incoming) {
          byId.set(String(item._id), item);
        }
        return Array.from(byId.values()).sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
      });
      setPagination(res?.pagination || { ...pagination, page: nextPage });
    } catch (err) {
      setActionError(err?.message || 'Unable to load additional transcript segments');
    } finally {
      setIsLoadingMore(false);
    }
  }

  async function handleAddSegment(event) {
    event.preventDefault();
    const trimmed = segmentText.trim();
    if (!trimmed) {
      setActionError('Transcript line cannot be empty');
      return;
    }

    setIsSubmittingSegment(true);
    setActionError('');
    try {
      const payload = {
        text: trimmed,
        source: 'manual',
        timestampMs: segments.length * 5000,
      };
      if (speakerName.trim()) {
        payload.speakerName = speakerName.trim();
      }
      const res = await addMeetingTranscriptSegments(meetingId, payload);
      const created = Array.isArray(res?.segments) ? res.segments : [];
      setSegments((prev) => [...prev, ...created]);
      setPagination((prev) => ({
        ...prev,
        total: (prev.total || 0) + created.length,
      }));
      setSegmentText('');
    } catch (err) {
      setActionError(err?.message || 'Failed to add transcript segment');
    } finally {
      setIsSubmittingSegment(false);
    }
  }

  async function handleAudioUpload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsSubmittingSegment(true);
    setActionError('');
    try {
      const res = await uploadMeetingAudioForTranscript(meetingId, file, {
        speakerName: speakerName.trim() || undefined,
        timestampMs: segments.length * 5000,
      });
      const created = Array.isArray(res?.segments) ? res.segments : [];
      setSegments((prev) => [...prev, ...created]);
      setPagination((prev) => ({
        ...prev,
        total: (prev.total || 0) + created.length,
      }));
    } catch (err) {
      setActionError(err?.message || 'Failed to transcribe uploaded audio');
    } finally {
      setIsSubmittingSegment(false);
    }
  }

  async function handleGenerateIntelligence() {
    if (!meetingId || isGenerating) return;
    setIsGenerating(true);
    setActionError('');
    try {
      const res = await generateMeetingIntelligence(meetingId);
      const nextIntel = res?.intelligence || null;
      setIntelligence(nextIntel);
      syncDraftsFromIntelligence(nextIntel);
      setApproveMessage('');
      setActiveTab('insights');
    } catch (err) {
      setActionError(err?.message || 'Failed to generate AI meeting intelligence');
      try {
        const latest = await getMeetingIntelligence(meetingId);
        if (latest?.intelligence) {
          setIntelligence(latest.intelligence);
        }
      } catch {
        // Keep primary generation error
      }
    } finally {
      setIsGenerating(false);
    }
  }

  const hasTranscript = segments.length > 0;
  const isReady = intelligence?.status === 'ready';
  const isFailed = intelligence?.status === 'failed';
  const isProcessing = isGenerating || intelligence?.status === 'processing';

  return (
    <div
      className={`meeting-intelligence meeting-intelligence--${variant}`}
      data-testid="meeting-intelligence-panel"
    >
      <div className="meeting-intelligence__header">
        <div>
          <h3 className="meeting-intelligence__title">AI Meeting Intelligence</h3>
          <p className="meeting-intelligence__subtitle">
            {segments.length} transcript {segments.length === 1 ? 'segment' : 'segments'}
            {intelligence?.provider ? ` · Provider: ${intelligence.provider}` : ''}
          </p>
        </div>
        <div className="meeting-intelligence__header-actions">
          <button
            type="button"
            className="workspace-action workspace-action--sm"
            onClick={handleGenerateIntelligence}
            disabled={isLoading || isProcessing || !transcriptEnabled || !hasTranscript}
            data-testid="generate-intelligence-btn"
          >
            {isProcessing
              ? 'Generating…'
              : isReady
              ? 'Regenerate AI Summary'
              : 'Generate AI Summary'}
          </button>
          {onClose && (
            <button
              type="button"
              className="meeting-artifacts__close-btn"
              onClick={onClose}
              aria-label="Close AI meeting intelligence"
              data-testid="close-meeting-intelligence-btn"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {!isLoading && !transcriptEnabled && (
        <div className="meeting-intelligence__notice" data-testid="transcript-disabled-banner">
          <span>Transcription and AI insights are currently disabled for this meeting.</span>
          {canManageTranscript && (
            <button
              type="button"
              className="meeting-artifacts__action-btn"
              onClick={handleEnableTranscript}
              disabled={isEnablingTranscript}
              data-testid="enable-transcript-btn"
            >
              {isEnablingTranscript ? 'Enabling…' : 'Enable Transcript & AI'}
            </button>
          )}
        </div>
      )}

      {actionError && (
        <div className="meeting-artifacts__error" role="alert" data-testid="intelligence-error-banner">
          <span>{actionError}</span>
          <button
            type="button"
            className="meeting-artifacts__retry-btn"
            onClick={handleGenerateIntelligence}
            disabled={isProcessing || !hasTranscript || !transcriptEnabled}
          >
            Retry
          </button>
        </div>
      )}

      <div className="meeting-artifacts__tabs" role="tablist" aria-label="AI intelligence sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'transcript'}
          className={`meeting-artifacts__tab ${activeTab === 'transcript' ? 'meeting-artifacts__tab--active' : ''}`}
          onClick={() => setActiveTab('transcript')}
          data-testid="intelligence-tab-transcript"
        >
          Transcript ({segments.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'insights'}
          className={`meeting-artifacts__tab ${activeTab === 'insights' ? 'meeting-artifacts__tab--active' : ''}`}
          onClick={() => setActiveTab('insights')}
          data-testid="intelligence-tab-insights"
        >
          AI Summary &amp; Insights
        </button>
      </div>

      {isLoading ? (
        <div className="meeting-artifacts__state" data-testid="intelligence-loading-state">
          Loading transcript &amp; AI insights…
        </div>
      ) : error ? (
        <div className="meeting-artifacts__error" role="alert" data-testid="intelligence-load-error">
          <span>{error}</span>
          <button type="button" className="meeting-artifacts__retry-btn" onClick={loadInitialData}>
            Retry
          </button>
        </div>
      ) : activeTab === 'transcript' ? (
        <div className="meeting-intelligence__body" data-testid="intelligence-transcript-view">
          {transcriptEnabled && (
            <form
              className="meeting-artifacts__composer"
              onSubmit={handleAddSegment}
              data-testid="transcript-entry-form"
            >
              <input
                type="text"
                placeholder="Speaker name (optional)"
                value={speakerName}
                onChange={(e) => setSpeakerName(e.target.value)}
                disabled={isSubmittingSegment}
                aria-label="Speaker name"
                data-testid="transcript-speaker-input"
              />
              <textarea
                rows={2}
                placeholder="Add spoken note, decision, or transcript line..."
                value={segmentText}
                onChange={(e) => setSegmentText(e.target.value)}
                disabled={isSubmittingSegment}
                aria-label="Transcript text"
                data-testid="transcript-text-input"
              />
              <div className="meeting-artifacts__composer-row">
                <label className="meeting-intelligence__audio-label">
                  <span>Upload Audio</span>
                  <input
                    type="file"
                    accept="audio/*,.webm,.mp3,.wav,.m4a,.ogg"
                    onChange={handleAudioUpload}
                    disabled={isSubmittingSegment}
                    data-testid="transcript-audio-input"
                  />
                </label>
                <button
                  type="submit"
                  className="workspace-action workspace-action--sm"
                  disabled={isSubmittingSegment}
                  data-testid="transcript-submit-btn"
                >
                  {isSubmittingSegment ? 'Saving…' : 'Add Transcript Line'}
                </button>
              </div>
            </form>
          )}

          {segments.length === 0 ? (
            <p className="meeting-artifacts__empty" data-testid="transcript-empty-state">
              No transcript segments recorded yet. Add transcript notes or upload meeting audio to enable AI summary generation.
            </p>
          ) : (
            <>
              <ul className="meeting-intelligence__segments" data-testid="transcript-segments-list">
                {segments.map((seg) => (
                  <li key={seg._id} className="meeting-intelligence__segment">
                    <div className="meeting-intelligence__segment-meta">
                      <strong>{seg.speakerName}</strong>
                      <span>{formatTimestamp(seg.timestampMs)}</span>
                      <span className="meeting-artifacts__pill">{seg.source}</span>
                    </div>
                    <p className="meeting-intelligence__segment-text">{seg.text}</p>
                  </li>
                ))}
              </ul>

              {pagination.page < pagination.totalPages && (
                <button
                  type="button"
                  className="meeting-artifacts__action-btn"
                  onClick={handleLoadMoreSegments}
                  disabled={isLoadingMore}
                  data-testid="transcript-load-more-btn"
                >
                  {isLoadingMore ? 'Loading more…' : 'Load More Transcript'}
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="meeting-intelligence__body" data-testid="intelligence-insights-view">
          {isProcessing && (
            <div className="meeting-intelligence__processing" role="status" data-testid="intelligence-processing-state">
              Generating AI summary, key points, decisions, and action items…
            </div>
          )}

          {isFailed && intelligence?.errorMessage && !actionError && (
            <div className="meeting-artifacts__error" role="alert" data-testid="intelligence-failed-state">
              <span>Last generation failed: {intelligence.errorMessage}</span>
              <button
                type="button"
                className="meeting-artifacts__retry-btn"
                onClick={handleGenerateIntelligence}
                disabled={isProcessing || !hasTranscript || !transcriptEnabled}
              >
                Retry
              </button>
            </div>
          )}

          {!isReady && !isProcessing ? (
            <div className="meeting-intelligence__empty-insights" data-testid="intelligence-empty-state">
              <p>
                {hasTranscript
                  ? 'Transcript is ready for analysis. Click "Generate AI Summary" to extract insights.'
                  : 'Record or add transcript segments first to generate AI meeting intelligence.'}
              </p>
            </div>
          ) : isReady ? (
            <div className="meeting-intelligence__cards">
              <section className="meeting-intelligence__card" data-testid="intelligence-summary-card">
                <h4>Executive Summary</h4>
                <p>{intelligence.summary}</p>
              </section>

              <section className="meeting-intelligence__card" data-testid="intelligence-keypoints-card">
                <h4>Key Points ({intelligence.keyPoints?.length || 0})</h4>
                {intelligence.keyPoints?.length > 0 ? (
                  <ul>
                    {intelligence.keyPoints.map((point, idx) => (
                      <li key={idx}>{point}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="meeting-artifacts__empty">No key points extracted.</p>
                )}
              </section>

              <section className="meeting-intelligence__card" data-testid="intelligence-decisions-card">
                <h4>Decisions ({intelligence.decisions?.length || 0})</h4>
                {intelligence.decisions?.length > 0 ? (
                  <ul>
                    {intelligence.decisions.map((decision, idx) => (
                      <li key={idx}>{decision}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="meeting-artifacts__empty">No formal decisions detected.</p>
                )}
              </section>

              <section className="meeting-intelligence__card" data-testid="intelligence-actions-card">
                <div className="meeting-artifacts__section-head">
                  <h4>Extracted Action Items ({intelligence.actionItems?.length || 0})</h4>
                  {resolvedWorkspaceId && (
                    <Link to={`/workspaces/${resolvedWorkspaceId}/tasks`}>Open Tasks Board ↗</Link>
                  )}
                </div>

                {approveMessage && (
                  <p className="workspace-message workspace-message--success" role="status" data-testid="approve-success-banner">
                    {approveMessage}
                  </p>
                )}

                {intelligence.actionItems?.length > 0 ? (
                  <>
                    <ul className="meeting-intelligence__action-list">
                      {intelligence.actionItems.map((item) => {
                        const draft = draftItems[item.itemId] || {};
                        const isApproved = item.status === 'approved';
                        const isDismissed = item.status === 'dismissed';
                        const isPending = !isApproved && !isDismissed;

                        return (
                          <li
                            key={item.itemId}
                            className="meeting-intelligence__action-item"
                            data-testid={`action-item-row-${item.itemId}`}
                          >
                            <div className="meeting-artifacts__item-top">
                              <div className="meeting-intelligence__action-head">
                                {isPending && (
                                  <input
                                    type="checkbox"
                                    checked={Boolean(draft.selected)}
                                    onChange={(e) =>
                                      updateDraftField(item.itemId, 'selected', e.target.checked)
                                    }
                                    aria-label={`Select action item ${item.title}`}
                                    data-testid={`action-item-checkbox-${item.itemId}`}
                                  />
                                )}
                                <strong>{item.title}</strong>
                              </div>

                              <div className="meeting-intelligence__action-badges">
                                <span className="meeting-artifacts__pill">
                                  {PRIORITY_LABELS[item.priority] || item.priority}
                                </span>
                                {isApproved && (
                                  <span
                                    className="artifact-origin-badge"
                                    data-testid={`linked-task-badge-${item.itemId}`}
                                  >
                                    Linked to Task
                                  </span>
                                )}
                                {isDismissed && (
                                  <span
                                    className="meeting-artifacts__pill"
                                    data-testid={`dismissed-badge-${item.itemId}`}
                                  >
                                    Dismissed
                                  </span>
                                )}
                              </div>
                            </div>

                            {item.description && (
                              <p className="meeting-artifacts__item-preview">{item.description}</p>
                            )}

                            <div className="meeting-artifacts__item-meta">
                              {item.suggestedAssigneeName && (
                                <span>Suggested Assignee: {item.suggestedAssigneeName}</span>
                              )}
                              {item.suggestedDueDate && <span>Suggested Due: {item.suggestedDueDate}</span>}
                            </div>

                            {isPending && (
                              <div className="meeting-intelligence__action-editor">
                                <input
                                  type="text"
                                  value={draft.title ?? item.title}
                                  onChange={(e) =>
                                    updateDraftField(item.itemId, 'title', e.target.value)
                                  }
                                  aria-label={`Edit title for ${item.title}`}
                                  data-testid={`action-item-title-${item.itemId}`}
                                />
                                <div className="meeting-intelligence__action-controls">
                                  <select
                                    value={draft.priority ?? item.priority ?? 'medium'}
                                    onChange={(e) =>
                                      updateDraftField(item.itemId, 'priority', e.target.value)
                                    }
                                    aria-label={`Priority for ${item.title}`}
                                    data-testid={`action-item-priority-${item.itemId}`}
                                  >
                                    <option value="low">Low</option>
                                    <option value="medium">Medium</option>
                                    <option value="high">High</option>
                                    <option value="urgent">Urgent</option>
                                  </select>

                                  <select
                                    value={draft.assigneeId || ''}
                                    onChange={(e) =>
                                      updateDraftField(item.itemId, 'assigneeId', e.target.value)
                                    }
                                    aria-label={`Assignee for ${item.title}`}
                                    data-testid={`action-item-assignee-${item.itemId}`}
                                  >
                                    <option value="">Unassigned</option>
                                    {members.map((m) => {
                                      const memberUserId = String(m.userId || m.user?._id || m._id);
                                      const memberName = m.user?.name || m.user?.email || 'Member';
                                      return (
                                        <option key={m._id || memberUserId} value={memberUserId}>
                                          {memberName}
                                        </option>
                                      );
                                    })}
                                  </select>

                                  <input
                                    type="date"
                                    value={draft.dueDate || ''}
                                    onChange={(e) =>
                                      updateDraftField(item.itemId, 'dueDate', e.target.value)
                                    }
                                    aria-label={`Due date for ${item.title}`}
                                    data-testid={`action-item-due-${item.itemId}`}
                                  />

                                  <button
                                    type="button"
                                    className="meeting-artifacts__action-btn"
                                    onClick={() => handleDismissItem(item.itemId)}
                                    disabled={dismissingItemId === item.itemId || isApproving}
                                    data-testid={`dismiss-action-item-${item.itemId}`}
                                  >
                                    {dismissingItemId === item.itemId ? 'Dismissing…' : 'Dismiss'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>

                    {intelligence.actionItems.some((item) => item.status === 'pending') && (
                      <div className="meeting-intelligence__approve-bar">
                        <button
                          type="button"
                          className="workspace-action workspace-action--sm"
                          onClick={handleApproveSelected}
                          disabled={
                            isApproving ||
                            !intelligence.actionItems.some(
                              (item) => item.status === 'pending' && draftItems[item.itemId]?.selected,
                            )
                          }
                          data-testid="approve-action-items-btn"
                        >
                          {isApproving ? 'Creating Tasks…' : 'Create Approved Tasks'}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="meeting-artifacts__empty">No action items extracted.</p>
                )}
              </section>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
