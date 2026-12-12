export function resolveApiBaseUrl() {
  const envUrl = typeof import.meta !== 'undefined' ? import.meta.env?.VITE_API_BASE_URL : undefined;
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const protocol = window.location.protocol || 'http:';
    return `${protocol}//${window.location.hostname}:5000/api`;
  }
  return 'http://localhost:5000/api';
}
const apiBaseUrl = resolveApiBaseUrl();
let accessToken = null;
let onAuthExpired = () => {};
let onSessionRefreshed = () => {};
let refreshPromise = null;
let restorePromise = null;

export class ApiError extends Error {
  constructor(message, status, code, data = undefined, details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.details = details;
  }
}

export function setAccessToken(token) {
  accessToken = token;
}

export function setAuthCallbacks({ onExpired, onRefreshed }) {
  onAuthExpired = onExpired ?? (() => {});
  onSessionRefreshed = onRefreshed ?? (() => {});
}

export async function apiRequest(path, options = {}) {
  const {
    authenticated = true,
    retryAfterRefresh = true,
    ...fetchOptions
  } = options;
  let response;

  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...fetchOptions,
      credentials: fetchOptions.credentials ?? (path.startsWith('/auth/') ? 'include' : 'omit'),
      headers: {
        Accept: 'application/json',
        ...(authenticated && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...fetchOptions.headers,
      },
    });
  } catch (error) {
    throw new ApiError(error.message, 0, 'NETWORK_ERROR');
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError('The API returned an invalid response', response.status, 'INVALID_RESPONSE');
  }

  const isAuthEndpoint = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout']
    .includes(path);
  if (response.status === 401 && authenticated && !retryAfterRefresh && !isAuthEndpoint) {
    setAccessToken(null);
    onAuthExpired();
  }
  if (
    response.status === 401
    && authenticated
    && retryAfterRefresh
    && !isAuthEndpoint
  ) {
    try {
      const refreshed = await refreshAccessToken();
      onSessionRefreshed(refreshed);
      return apiRequest(path, { ...options, retryAfterRefresh: false });
    } catch {
      setAccessToken(null);
      onAuthExpired();
    }
  }

  if (!response.ok || payload.success === false) {
    throw new ApiError(
      payload.error?.message || `API request failed (${response.status})`,
      response.status,
      payload.error?.code || 'API_ERROR',
      payload.data,
      payload.error?.details,
    );
  }

  return payload.data;
}

export function restoreSession() {
  if (!restorePromise) {
    restorePromise = apiRequest('/auth/refresh', {
      method: 'POST',
      authenticated: false,
      retryAfterRefresh: false,
    }).finally(() => {
      restorePromise = null;
    });
  }
  return restorePromise;
}

export function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = apiRequest('/auth/refresh', {
      method: 'POST',
      authenticated: false,
      retryAfterRefresh: false,
    }).then((data) => {
      setAccessToken(data.accessToken);
      return data;
    }).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export async function login(credentials) {
  return apiRequest('/auth/login', {
    method: 'POST',
    authenticated: false,
    retryAfterRefresh: false,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
}

export async function register(details) {
  return apiRequest('/auth/register', {
    method: 'POST',
    authenticated: false,
    retryAfterRefresh: false,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  });
}

export async function logout() {
  try {
    return await apiRequest('/auth/logout', {
      method: 'POST',
      authenticated: false,
      retryAfterRefresh: false,
    });
  } finally {
    setAccessToken(null);
  }
}

export function getApiHealth() {
  return apiRequest('/health', { authenticated: false });
}

export async function listWorkspaces() {
  const data = await apiRequest('/workspaces');
  return data.workspaces;
}

export async function createWorkspace(workspace) {
  const data = await apiRequest('/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(workspace),
  });
  return data.workspace;
}

export async function getWorkspace(workspaceId) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}`);
  return data.workspace;
}

export async function updateWorkspace(workspaceId, updates) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  return data.workspace;
}

export async function deleteWorkspace(workspaceId) {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: 'DELETE',
  });
}

export async function listWorkspaceMembers(workspaceId) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/members`);
  return data.members;
}

export async function addWorkspaceMember(workspaceId, memberData) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(memberData),
  });
  return data.member;
}

export async function updateWorkspaceMemberRole(workspaceId, memberId, role) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    },
  );
  return data.member;
}

export async function removeWorkspaceMember(workspaceId, memberId) {
  return apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function listWorkspaceMessages(workspaceId, options = {}) {
  const query = new URLSearchParams();
  if (options.channel) query.set('channel', options.channel);
  if (options.limit) query.set('limit', String(options.limit));
  if (options.before) query.set('before', options.before);

  const queryString = query.toString();
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/messages${queryString ? `?${queryString}` : ''}`;
  const data = await apiRequest(path);
  return data.messages;
}

export async function sendWorkspaceMessage(workspaceId, messageData) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(messageData),
  });
  return data.message;
}

export async function listWorkspaceNotes(workspaceId, options = {}) {
  const query = new URLSearchParams();
  if (options.limit) query.set('limit', String(options.limit));
  if (options.search) query.set('search', options.search);
  if (options.tag) query.set('tag', options.tag);
  if (options.sourceMeetingId) query.set('sourceMeetingId', options.sourceMeetingId);

  const queryString = query.toString();
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/notes${queryString ? `?${queryString}` : ''}`;
  const data = await apiRequest(path);
  return data.notes;
}

export async function getWorkspaceNote(workspaceId, noteId) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/notes/${encodeURIComponent(noteId)}`,
  );
  return data.note;
}

export async function createWorkspaceNote(workspaceId, noteData) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(noteData),
  });
  return data.note;
}

export async function updateWorkspaceNote(workspaceId, noteId, updates) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/notes/${encodeURIComponent(noteId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    },
  );
  return data.note;
}

export async function deleteWorkspaceNote(workspaceId, noteId) {
  return apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/notes/${encodeURIComponent(noteId)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function listWorkspaceTasks(workspaceId, options = {}) {
  const query = new URLSearchParams();
  if (options.status) query.set('status', options.status);
  if (options.priority) query.set('priority', options.priority);
  if (options.assigneeId) query.set('assigneeId', options.assigneeId);
  if (options.sourceMeetingId) query.set('sourceMeetingId', options.sourceMeetingId);
  if (options.limit) query.set('limit', String(options.limit));

  const queryString = query.toString();
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/tasks${queryString ? `?${queryString}` : ''}`;
  const data = await apiRequest(path);
  return data.tasks;
}

export async function getWorkspaceTask(workspaceId, taskId) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/tasks/${encodeURIComponent(taskId)}`,
  );
  return data.task;
}

export async function createWorkspaceTask(workspaceId, taskData) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(taskData),
  });
  return data.task;
}

export async function updateWorkspaceTask(workspaceId, taskId, updates) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    },
  );
  return data.task;
}

export async function deleteWorkspaceTask(workspaceId, taskId) {
  return apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function listWorkspaceFiles(workspaceId, options = {}) {
  const query = new URLSearchParams();
  if (options.limit) query.set('limit', String(options.limit));
  if (options.search) query.set('search', options.search);
  if (options.sourceMeetingId) query.set('sourceMeetingId', options.sourceMeetingId);

  const queryString = query.toString();
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/files${queryString ? `?${queryString}` : ''}`;
  const data = await apiRequest(path);
  return data.files;
}

export async function getWorkspaceFile(workspaceId, fileId) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/files/${encodeURIComponent(fileId)}`,
  );
  return data.file;
}

export async function uploadWorkspaceFile(workspaceId, file, options = {}) {
  const formData = new FormData();
  formData.append('file', file);
  if (options.sourceMeetingId) {
    formData.append('sourceMeetingId', options.sourceMeetingId);
  }

  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/files`, {
    method: 'POST',
    body: formData,
  });
  return data.file;
}

export async function downloadWorkspaceFile(workspaceId, fileId, filename = 'download') {
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/files/${encodeURIComponent(fileId)}/download`;
  const url = `${apiBaseUrl}${path}`;

  const headers = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(url, {
    method: 'GET',
    headers,
  });

  if (!response.ok) {
    let message = 'Failed to download file';
    try {
      const errJson = await response.json();
      message = errJson.error?.message || message;
    } catch {
      // Ignore
    }
    throw new ApiError(message, response.status, 'DOWNLOAD_FAILED');
  }

  const blob = await response.blob();
  if (typeof window !== 'undefined' && window.URL && window.document) {
    const objectUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(objectUrl);
  }
  return blob;
}

export async function deleteWorkspaceFile(workspaceId, fileId) {
  return apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function getWorkspaceWhiteboard(workspaceId) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/whiteboard`);
  return data.whiteboard;
}

export async function saveWorkspaceWhiteboardState(workspaceId, whiteboardId, state, version) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/whiteboards/${encodeURIComponent(whiteboardId)}/state`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, version }),
    },
  );
  return data.whiteboard;
}

export async function clearWorkspaceWhiteboard(workspaceId, whiteboardId) {
  const data = await apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/whiteboards/${encodeURIComponent(whiteboardId)}/clear`,
    {
      method: 'POST',
    },
  );
  return data.whiteboard;
}




export async function listWorkspaceActivities(workspaceId, { page = 1, limit = 20, type = '' } = {}) {
  const params = new URLSearchParams();
  if (page) params.set('page', String(page));
  if (limit) params.set('limit', String(limit));
  if (type) params.set('type', String(type));
  const queryString = params.toString();
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/activity${queryString ? `?${queryString}` : ''}`;
  return apiRequest(path);
}

export async function createMeeting(workspaceId, payload) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/meetings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return data.meeting;
}

export async function listMeetings(workspaceId, query = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', String(query.status));
  if (query.from) params.set('from', String(query.from));
  if (query.to) params.set('to', String(query.to));
  const queryString = params.toString();
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/meetings${queryString ? `?${queryString}` : ''}`;
  return apiRequest(path);
}

export async function getMeeting(meetingId) {
  const data = await apiRequest(`/meetings/${encodeURIComponent(meetingId)}`);
  return data.meeting;
}

export async function updateMeeting(meetingId, payload) {
  const data = await apiRequest(`/meetings/${encodeURIComponent(meetingId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return data.meeting;
}

export async function deleteMeeting(meetingId) {
  return apiRequest(`/meetings/${encodeURIComponent(meetingId)}`, {
    method: 'DELETE',
  });
}

export async function getMeetingParticipants(meetingId) {
  const data = await apiRequest(`/meetings/${encodeURIComponent(meetingId)}/participants`);
  return data.participants;
}

export async function getMeetingArtifacts(meetingId) {
  return apiRequest(`/meetings/${encodeURIComponent(meetingId)}/artifacts`);
}

export async function joinMeeting(meetingId) {
  const data = await apiRequest(`/meetings/${encodeURIComponent(meetingId)}/join`, {
    method: 'POST',
  });
  return data;
}

export async function leaveMeeting(meetingId) {
  const data = await apiRequest(`/meetings/${encodeURIComponent(meetingId)}/leave`, {
    method: 'POST',
  });
  return data;
}

export async function listMeetingTranscriptSegments(meetingId, options = {}) {
  const query = new URLSearchParams();
  if (options.page) query.set('page', String(options.page));
  if (options.limit) query.set('limit', String(options.limit));
  const queryString = query.toString();
  return apiRequest(
    `/meetings/${encodeURIComponent(meetingId)}/transcript/segments${queryString ? `?${queryString}` : ''}`,
  );
}

export async function addMeetingTranscriptSegments(meetingId, payload) {
  return apiRequest(`/meetings/${encodeURIComponent(meetingId)}/transcript/segments`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function uploadMeetingAudioForTranscript(meetingId, file, options = {}) {
  const formData = new FormData();
  formData.append('audio', file);
  if (options.speakerName) formData.append('speakerName', options.speakerName);
  if (options.timestampMs !== undefined) formData.append('timestampMs', String(options.timestampMs));
  if (options.language) formData.append('language', options.language);

  return apiRequest(`/meetings/${encodeURIComponent(meetingId)}/transcript/segments`, {
    method: 'POST',
    body: formData,
  });
}

export async function getMeetingIntelligence(meetingId) {
  return apiRequest(`/meetings/${encodeURIComponent(meetingId)}/intelligence`);
}

export async function generateMeetingIntelligence(meetingId, options = {}) {
  return apiRequest(`/meetings/${encodeURIComponent(meetingId)}/intelligence/generate`, {
    method: 'POST',
    body: JSON.stringify({ force: Boolean(options.force) }),
  });
}

export async function approveMeetingActionItems(meetingId, items) {
  return apiRequest(`/meetings/${encodeURIComponent(meetingId)}/action-items/approve`, {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
}

export async function dismissMeetingActionItem(meetingId, itemId) {
  return apiRequest(
    `/meetings/${encodeURIComponent(meetingId)}/action-items/${encodeURIComponent(itemId)}/dismiss`,
    { method: 'POST' },
  );
}

export async function getWorkspaceInsights(workspaceId) {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/insights`);
}

export async function searchWorkspace(workspaceId, query) {
  const params = new URLSearchParams({ q: query });
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/search?${params.toString()}`);
}

export async function getMyProfile() {
  const data = await apiRequest('/users/me');
  return data.user;
}

export async function updateMyProfile(payload) {
  const data = await apiRequest('/users/me/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.user;
}

export async function listNotifications(options = {}) {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.unreadOnly) params.set('unreadOnly', 'true');
  const query = params.toString();
  return apiRequest(`/notifications${query ? `?${query}` : ''}`);
}

export async function markNotificationRead(notificationId) {
  const data = await apiRequest(`/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'PATCH',
  });
  return data.notification;
}

export async function markAllNotificationsRead() {
  return apiRequest('/notifications/read-all', {
    method: 'PATCH',
  });
}

export async function inviteWorkspaceMember(workspaceId, payload) {
  const data = await apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/invitations`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.invitation;
}

export async function listMyWorkspaceInvitations() {
  const data = await apiRequest('/workspaces/invitations');
  return data.invitations;
}

export async function respondWorkspaceInvitation(workspaceId, action) {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/invitations/respond`, {
    method: 'POST',
    body: JSON.stringify({ action }),
  });
}
