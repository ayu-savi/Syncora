import { useEffect, useState } from 'react';
import {
  createWorkspaceTask,
  deleteWorkspaceTask,
  listWorkspaceMembers,
  listWorkspaceTasks,
  updateWorkspaceTask,
} from '../../api/client.js';
import { useAuth } from '../../state/AuthContext.jsx';

function formatDisplayDate(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateForInput(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return '';
  return date.toISOString().split('T')[0];
}

const STATUS_OPTIONS = [
  { value: 'todo', label: 'To Do' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'done', label: 'Done' },
  { value: 'blocked', label: 'Blocked' },
];

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

function getTaskOriginBadge(task) {
  if (!task) return null;
  if (task.source === 'ai-generated') {
    return { label: 'AI Generated', className: 'task-badge--origin-ai' };
  }
  if (task.sourceMeetingId || task.source === 'meeting-linked') {
    return { label: 'From Meeting', className: 'task-badge--origin-meeting' };
  }
  return null;
}

export default function WorkspaceTasks({ workspaceId, callerRole = 'member', members: initialMembers = [] }) {
  const { user } = useAuth();
  const currentUserId = user?.id || user?._id;

  const [tasks, setTasks] = useState([]);
  const [members, setMembers] = useState(initialMembers);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [isCreating, setIsCreating] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState(null);

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    status: 'todo',
    priority: 'medium',
    assigneeId: '',
    dueDate: '',
  });
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Filters & view mode
  const [viewMode, setViewMode] = useState('list');
  const [draggedTaskId, setDraggedTaskId] = useState(null);
  const [dragOverStatus, setDragOverStatus] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError('');

    Promise.all([
      listWorkspaceTasks(workspaceId),
      initialMembers.length > 0 ? Promise.resolve(initialMembers) : listWorkspaceMembers(workspaceId).catch(() => []),
    ])
      .then(([taskList, memberList]) => {
        if (active) {
          setTasks(taskList);
          if (memberList && memberList.length > 0) {
            setMembers(memberList);
          }
        }
      })
      .catch((err) => {
        if (active) {
          setLoadError(err?.message || 'Failed to load tasks for this workspace.');
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspaceId, initialMembers]);

  function canDelete(task) {
    if (!task) return false;
    if (callerRole === 'owner' || callerRole === 'admin') return true;
    const creatorId = task.createdBy?._id || task.createdBy;
    return String(creatorId) === String(currentUserId);
  }

  function handleStartCreate() {
    setIsCreating(true);
    setEditingTaskId(null);
    setFormData({
      title: '',
      description: '',
      status: 'todo',
      priority: 'medium',
      assigneeId: '',
      dueDate: '',
    });
    setFormError('');
    setSuccessMessage('');
  }

  function handleStartEdit(task) {
    setIsCreating(false);
    setEditingTaskId(task._id);
    const rawAssignee = task.assigneeId?._id || task.assigneeId || '';
    setFormData({
      title: task.title,
      description: task.description || '',
      status: task.status || 'todo',
      priority: task.priority || 'medium',
      assigneeId: rawAssignee ? String(rawAssignee) : '',
      dueDate: formatDateForInput(task.dueDate),
    });
    setFormError('');
    setSuccessMessage('');
  }

  function handleCancelForm() {
    setIsCreating(false);
    setEditingTaskId(null);
    setFormData({
      title: '',
      description: '',
      status: 'todo',
      priority: 'medium',
      assigneeId: '',
      dueDate: '',
    });
    setFormError('');
  }

  async function handleSaveTask(e) {
    e.preventDefault();
    const title = formData.title.trim();
    if (!title) {
      setFormError('Task title is required.');
      return;
    }

    setIsSaving(true);
    setFormError('');
    setSuccessMessage('');

    const payload = {
      title,
      description: formData.description.trim(),
      status: formData.status,
      priority: formData.priority,
      assigneeId: formData.assigneeId ? formData.assigneeId : null,
      dueDate: formData.dueDate ? formData.dueDate : null,
    };

    try {
      if (isCreating) {
        const created = await createWorkspaceTask(workspaceId, payload);
        setTasks((prev) => [created, ...prev]);
        setIsCreating(false);
        setSuccessMessage('Task created successfully.');
      } else if (editingTaskId) {
        const updated = await updateWorkspaceTask(workspaceId, editingTaskId, payload);
        setTasks((prev) => prev.map((t) => (t._id === editingTaskId ? updated : t)));
        setEditingTaskId(null);
        setSuccessMessage('Task updated successfully.');
      }
    } catch (err) {
      setFormError(err?.message || 'Failed to save task. Please check your input.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleQuickStatusChange(taskId, newStatus) {
    try {
      const updated = await updateWorkspaceTask(workspaceId, taskId, { status: newStatus });
      setTasks((prev) => prev.map((t) => (t._id === taskId ? updated : t)));
      setSuccessMessage('Task status updated.');
    } catch (err) {
      setLoadError(err?.message || 'Failed to update task status.');
    }
  }

  function handleKanbanDragStart(e, taskId) {
    setDraggedTaskId(taskId);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(taskId));
    }
  }

  function handleKanbanDragEnd() {
    setDraggedTaskId(null);
    setDragOverStatus(null);
  }

  async function handleKanbanDrop(e, targetStatus) {
    e.preventDefault();
    const droppedId = e.dataTransfer?.getData('text/plain') || draggedTaskId;
    setDraggedTaskId(null);
    setDragOverStatus(null);
    if (!droppedId) return;

    const task = tasks.find((t) => String(t._id) === String(droppedId));
    if (!task || task.status === targetStatus) return;

    await handleQuickStatusChange(task._id, targetStatus);
  }

  async function handleDeleteTask(taskId) {
    setIsDeleting(true);
    setDeleteError('');
    setSuccessMessage('');

    try {
      await deleteWorkspaceTask(workspaceId, taskId);
      setTasks((prev) => prev.filter((t) => t._id !== taskId));
      setConfirmDeleteId(null);
      setSuccessMessage('Task deleted.');
    } catch (err) {
      setDeleteError(err?.message || 'Failed to delete task.');
    } finally {
      setIsDeleting(false);
    }
  }

  const filteredTasks = tasks.filter((task) => {
    if (statusFilter !== 'all' && task.status !== statusFilter) return false;
    if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
    if (assigneeFilter !== 'all') {
      const assigneeId = String(task.assigneeId?._id || task.assigneeId || '');
      if (assigneeFilter === 'unassigned') {
        if (assigneeId) return false;
      } else if (assigneeId !== assigneeFilter) {
        return false;
      }
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTitle = task.title.toLowerCase().includes(q);
      const matchDesc = (task.description || '').toLowerCase().includes(q);
      if (!matchTitle && !matchDesc) return false;
    }
    return true;
  });

  return (
    <div className="workspace-tasks" data-testid="workspace-tasks">
      <header className="workspace-tasks__header">
        <div>
          <h2>Workspace Tasks</h2>
          <p className="workspace-page__description">
            Track progress, assign work, and organize team deliverables.
          </p>
        </div>
        <button
          className="workspace-action"
          type="button"
          onClick={handleStartCreate}
          disabled={isLoading || isCreating}
        >
          + New task
        </button>
      </header>

      {successMessage && (
        <div className="workspace-message workspace-message--success" role="status">
          {successMessage}
        </div>
      )}

      {isLoading && (
        <p className="workspace-message" role="status">
          Loading tasks…
        </p>
      )}

      {!isLoading && loadError && (
        <p className="workspace-message workspace-message--error" role="alert">
          {loadError}
        </p>
      )}

      {deleteError && (
        <p className="workspace-message workspace-message--error" role="alert">
          {deleteError}
        </p>
      )}

      {!isLoading && !loadError && tasks.length === 0 && !isCreating && (
        <div className="workspace-empty" data-testid="workspace-tasks-empty">
          <h2>No tasks yet</h2>
          <p>Create tasks to organize sprints, assign work, and track deliverables.</p>
          <button className="workspace-action" type="button" onClick={handleStartCreate}>
            Create your first task
          </button>
        </div>
      )}

      {/* Create / Edit Form */}
      {(isCreating || editingTaskId) && (
        <form className="workspace-form workspace-tasks__form" onSubmit={handleSaveTask} noValidate>
          <h3>{isCreating ? 'Create a new task' : 'Edit task'}</h3>

          <label htmlFor="task-title">Title</label>
          <input
            id="task-title"
            name="title"
            type="text"
            required
            maxLength={200}
            placeholder="Task title"
            value={formData.title}
            onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
            disabled={isSaving}
          />

          <label htmlFor="task-description">Description (optional)</label>
          <textarea
            id="task-description"
            name="description"
            maxLength={2000}
            placeholder="Describe the task…"
            value={formData.description}
            onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
            rows={4}
            disabled={isSaving}
          />

          <div className="workspace-tasks__form-grid">
            <div className="workspace-tasks__form-field">
              <label htmlFor="task-status">Status</label>
              <select
                id="task-status"
                name="status"
                className="workspace-select"
                value={formData.status}
                onChange={(e) => setFormData((prev) => ({ ...prev, status: e.target.value }))}
                disabled={isSaving}
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="workspace-tasks__form-field">
              <label htmlFor="task-priority">Priority</label>
              <select
                id="task-priority"
                name="priority"
                className="workspace-select"
                value={formData.priority}
                onChange={(e) => setFormData((prev) => ({ ...prev, priority: e.target.value }))}
                disabled={isSaving}
              >
                {PRIORITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="workspace-tasks__form-field">
              <label htmlFor="task-assignee">Assignee</label>
              <select
                id="task-assignee"
                name="assigneeId"
                className="workspace-select"
                value={formData.assigneeId}
                onChange={(e) => setFormData((prev) => ({ ...prev, assigneeId: e.target.value }))}
                disabled={isSaving}
              >
                <option value="">Unassigned</option>
                {members.map((m) => {
                  const memberUserId = m.userId || m.user?._id || m._id;
                  const memberName = m.user?.name || m.name || m.user?.email || 'Member';
                  return (
                    <option key={m._id} value={memberUserId}>
                      {memberName}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="workspace-tasks__form-field">
              <label htmlFor="task-due-date">Due Date</label>
              <input
                id="task-due-date"
                name="dueDate"
                type="date"
                value={formData.dueDate}
                onChange={(e) => setFormData((prev) => ({ ...prev, dueDate: e.target.value }))}
                disabled={isSaving}
              />
            </div>
          </div>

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
              {isSaving ? 'Saving…' : isCreating ? 'Create task' : 'Save changes'}
            </button>
          </div>
        </form>
      )}

      {/* Filter toolbar & Tasks list */}
      {!isLoading && !loadError && tasks.length > 0 && !isCreating && (
        <div className="workspace-tasks__content">
          <div className="workspace-tasks__toolbar" role="region" aria-label="Task filters">
            <input
              type="search"
              className="workspace-tasks__search"
              placeholder="Search tasks…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search tasks"
            />

            <select
              className="workspace-select workspace-tasks__filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
            >
              <option value="all">All Statuses</option>
              <option value="todo">To Do</option>
              <option value="in_progress">In Progress</option>
              <option value="done">Done</option>
              <option value="blocked">Blocked</option>
            </select>

            <select
              className="workspace-select workspace-tasks__filter"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              aria-label="Filter by priority"
            >
              <option value="all">All Priorities</option>
              <option value="low">Low Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="high">High Priority</option>
            </select>

            <select
              className="workspace-select workspace-tasks__filter"
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              aria-label="Filter by assignee"
            >
              <option value="all">All Assignees</option>
              <option value="unassigned">Unassigned</option>
              {members.map((m) => {
                const memberUserId = m.userId || m.user?._id || m._id;
                const memberName = m.user?.name || m.name || m.user?.email || 'Member';
                return (
                  <option key={m._id} value={memberUserId}>
                    {memberName}
                  </option>
                );
              })}
            </select>

            <div className="workspace-tasks__view-toggle" role="group" aria-label="Task view mode">
              <button
                type="button"
                className={`workspace-view-btn${viewMode === 'list' ? ' workspace-view-btn--active' : ''}`}
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                data-testid="tasks-view-list-btn"
              >
                List View
              </button>
              <button
                type="button"
                className={`workspace-view-btn${viewMode === 'kanban' ? ' workspace-view-btn--active' : ''}`}
                aria-pressed={viewMode === 'kanban'}
                onClick={() => setViewMode('kanban')}
                data-testid="tasks-view-kanban-btn"
              >
                Kanban Board
              </button>
            </div>
          </div>

          {viewMode === 'list' ? (
            <div className="workspace-tasks__list" role="list" aria-label="Tasks list">
              {filteredTasks.length === 0 ? (
                <p className="workspace-tasks__no-results">No tasks match your filters.</p>
              ) : (
                filteredTasks.map((task) => {
                  const assigneeName = task.assigneeId?.name || task.assigneeId?.email || null;
                  const isOverdue = task.dueDate && task.status !== 'done' && new Date(task.dueDate) < new Date(new Date().setHours(0, 0, 0, 0));
                  const originBadge = getTaskOriginBadge(task);

                  return (
                    <article
                      key={task._id}
                      className={`workspace-task-card workspace-task-card--${task.status}`}
                      role="listitem"
                    >
                      <div className="workspace-task-card__main">
                        <div className="workspace-task-card__header">
                          <span className={`task-badge task-badge--status task-badge--${task.status}`}>
                            {STATUS_OPTIONS.find((s) => s.value === task.status)?.label || task.status}
                          </span>
                          <span className={`task-badge task-badge--priority task-badge--${task.priority}`}>
                            {PRIORITY_OPTIONS.find((p) => p.value === task.priority)?.label || task.priority}
                          </span>
                          {task.dueDate && (
                            <span className={`task-badge task-badge--date${isOverdue ? ' task-badge--overdue' : ''}`}>
                              Due {formatDisplayDate(task.dueDate)}
                            </span>
                          )}
                          {originBadge && (
                            <span
                              className={`task-badge ${originBadge.className}`}
                              data-testid={`task-origin-badge-${task._id}`}
                            >
                              {originBadge.label}
                            </span>
                          )}
                        </div>

                        <h3 className="workspace-task-card__title">{task.title}</h3>

                        {task.description && (
                          <p className="workspace-task-card__description">{task.description}</p>
                        )}

                        <div className="workspace-task-card__meta">
                          <span className="workspace-task-card__assignee">
                            Assignee: <strong>{assigneeName || 'Unassigned'}</strong>
                          </span>
                          {task.createdBy?.name && (
                            <span className="workspace-task-card__creator">
                              Created by {task.createdBy.name}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="workspace-task-card__actions">
                        <select
                          className="workspace-select workspace-select--sm"
                          value={task.status}
                          aria-label={`Update status for ${task.title}`}
                          onChange={(e) => handleQuickStatusChange(task._id, e.target.value)}
                        >
                          {STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <button
                          className="workspace-btn-outline-sm"
                          type="button"
                          onClick={() => handleStartEdit(task)}
                        >
                          Edit
                        </button>

                        {canDelete(task) && confirmDeleteId !== task._id && (
                          <button
                            className="workspace-btn-danger-outline"
                            type="button"
                            onClick={() => setConfirmDeleteId(task._id)}
                          >
                            Delete
                          </button>
                        )}

                        {confirmDeleteId === task._id && (
                          <div className="workspace-confirm-box">
                            <span>Delete this task?</span>
                            <button
                              className="workspace-btn-danger-sm"
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDeleteTask(task._id)}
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
          ) : (
            <div className="workspace-kanban" data-testid="tasks-kanban-board" aria-label="Tasks Kanban board">
              {STATUS_OPTIONS.map((col) => {
                const columnTasks = filteredTasks.filter((t) => (t.status || 'todo') === col.value);
                const isDropTarget = dragOverStatus === col.value;

                return (
                  <section
                    key={col.value}
                    className={`kanban-column kanban-column--${col.value}${isDropTarget ? ' kanban-column--drag-over' : ''}`}
                    aria-label={`${col.label} column`}
                    data-testid={`kanban-column-${col.value}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverStatus !== col.value) {
                        setDragOverStatus(col.value);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverStatus === col.value) {
                        setDragOverStatus(null);
                      }
                    }}
                    onDrop={(e) => handleKanbanDrop(e, col.value)}
                  >
                    <header className="kanban-column__header">
                      <h3 className="kanban-column__title">{col.label}</h3>
                      <span className="kanban-column__count" data-testid={`kanban-column-count-${col.value}`}>
                        {columnTasks.length}
                      </span>
                    </header>

                    <div className="kanban-column__cards">
                      {columnTasks.length === 0 ? (
                        <p className="kanban-column__empty" data-testid={`kanban-empty-${col.value}`}>
                          No tasks in {col.label}
                        </p>
                      ) : (
                        columnTasks.map((task) => {
                          const assigneeName = task.assigneeId?.name || task.assigneeId?.email || null;
                          const isOverdue = task.dueDate && task.status !== 'done' && new Date(task.dueDate) < new Date(new Date().setHours(0, 0, 0, 0));
                          const originBadge = getTaskOriginBadge(task);

                          return (
                            <article
                              key={task._id}
                              className={`kanban-card kanban-card--${task.status}${draggedTaskId === task._id ? ' kanban-card--dragging' : ''}`}
                              draggable
                              onDragStart={(e) => handleKanbanDragStart(e, task._id)}
                              onDragEnd={handleKanbanDragEnd}
                              data-testid={`kanban-card-${task._id}`}
                            >
                              <div className="kanban-card__badges">
                                <span className={`task-badge task-badge--priority task-badge--${task.priority}`}>
                                  {PRIORITY_OPTIONS.find((p) => p.value === task.priority)?.label || task.priority}
                                </span>
                                {task.dueDate && (
                                  <span className={`task-badge task-badge--date${isOverdue ? ' task-badge--overdue' : ''}`}>
                                    Due {formatDisplayDate(task.dueDate)}
                                  </span>
                                )}
                                {originBadge && (
                                  <span
                                    className={`task-badge ${originBadge.className}`}
                                    data-testid={`kanban-origin-badge-${task._id}`}
                                  >
                                    {originBadge.label}
                                  </span>
                                )}
                              </div>

                              <h4 className="kanban-card__title">{task.title}</h4>

                              {task.description && (
                                <p className="kanban-card__description">{task.description}</p>
                              )}

                              <div className="kanban-card__meta">
                                <span>{assigneeName || 'Unassigned'}</span>
                              </div>

                              <div className="kanban-card__actions">
                                <select
                                  className="workspace-select workspace-select--sm"
                                  value={task.status}
                                  aria-label={`Move ${task.title} to status`}
                                  onChange={(e) => handleQuickStatusChange(task._id, e.target.value)}
                                  data-testid={`kanban-move-select-${task._id}`}
                                >
                                  {STATUS_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>

                                <button
                                  className="workspace-btn-outline-sm"
                                  type="button"
                                  onClick={() => handleStartEdit(task)}
                                >
                                  Edit
                                </button>

                                {canDelete(task) && confirmDeleteId !== task._id && (
                                  <button
                                    className="workspace-btn-danger-outline"
                                    type="button"
                                    onClick={() => setConfirmDeleteId(task._id)}
                                  >
                                    Delete
                                  </button>
                                )}

                                {confirmDeleteId === task._id && (
                                  <div className="workspace-confirm-box">
                                    <span>Delete?</span>
                                    <button
                                      className="workspace-btn-danger-sm"
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => handleDeleteTask(task._id)}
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
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

