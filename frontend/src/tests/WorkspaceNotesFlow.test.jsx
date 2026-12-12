import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { setAccessToken, setAuthCallbacks } from '../api/client.js';
import { AuthProvider } from '../state/AuthContext.jsx';

const mockSocket = {
  connected: true,
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('../api/socket.js', () => ({
  createAuthenticatedSocket: () => mockSocket,
}));

const workspace = {
  _id: '507f1f77bcf86cd799439011',
  name: 'Notes Workspace',
  description: 'Team notes workspace',
  role: 'owner',
};

const initialNotes = [
  {
    _id: 'note-1',
    workspaceId: '507f1f77bcf86cd799439011',
    title: 'Sprint Planning',
    content: 'Review sprint deliverables and backlog.',
    tags: ['sprint', 'planning'],
    createdBy: 'user-1',
    creator: {
      _id: 'user-1',
      name: 'Morgan Lee',
      email: 'morgan@example.com',
    },
    updatedBy: 'user-1',
    createdAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
    updatedAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
  },
];

function success(data, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ success: true, data }),
  });
}

function failure(status, code, message) {
  return Promise.resolve({
    ok: false,
    status,
    json: async () => ({ success: false, error: { code, message, details: [] } }),
  });
}

function installApi(notes = initialNotes) {
  let currentNotes = [...notes];

  fetch.mockImplementation((url, options = {}) => {
    const requestUrl = String(url);
    const method = options.method ? options.method.toUpperCase() : 'GET';

    if (requestUrl.endsWith('/auth/refresh')) {
      return success({
        accessToken: 'valid-notes-token',
        user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
      });
    }

    if (requestUrl.endsWith('/health')) {
      return success({ status: 'ok', service: 'syncora-api', database: 'connected' });
    }

    if (requestUrl.endsWith('/workspaces')) {
      return success({ workspaces: [workspace] });
    }

    if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
      return success({ workspace });
    }

    if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
      return success({
        members: [
          {
            _id: 'member-1',
            workspaceId: workspace._id,
            userId: 'user-1',
            role: 'owner',
            user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
          },
        ],
      });
    }

    // Notes listing
    if (requestUrl.includes(`/workspaces/${workspace._id}/notes`) && method === 'GET' && !requestUrl.match(/\/notes\/[^?]+/)) {
      return success({ notes: currentNotes });
    }

    // Note creation
    if (requestUrl.endsWith(`/workspaces/${workspace._id}/notes`) && method === 'POST') {
      const payload = JSON.parse(options.body);
      const newNote = {
        _id: `note-${Date.now()}`,
        workspaceId: workspace._id,
        title: payload.title,
        content: payload.content || '',
        tags: payload.tags || [],
        createdBy: 'user-1',
        creator: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        updatedBy: 'user-1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      currentNotes = [newNote, ...currentNotes];
      return success({ note: newNote }, 201);
    }

    // Single Note GET
    const noteMatch = requestUrl.match(/\/notes\/([a-zA-Z\d-]+)$/);
    if (noteMatch && method === 'GET') {
      const found = currentNotes.find((n) => n._id === noteMatch[1]);
      if (!found) return failure(404, 'NOT_FOUND', 'Note was not found');
      return success({ note: found });
    }

    // Note update PATCH
    if (noteMatch && method === 'PATCH') {
      const payload = JSON.parse(options.body);
      const foundIndex = currentNotes.findIndex((n) => n._id === noteMatch[1]);
      if (foundIndex === -1) return failure(404, 'NOT_FOUND', 'Note was not found');
      const updated = {
        ...currentNotes[foundIndex],
        ...payload,
        updatedAt: new Date().toISOString(),
      };
      currentNotes[foundIndex] = updated;
      return success({ note: updated });
    }

    // Note delete DELETE
    if (noteMatch && method === 'DELETE') {
      currentNotes = currentNotes.filter((n) => n._id !== noteMatch[1]);
      return success({ message: 'Note deleted successfully' });
    }

    // Chat messages fallback
    if (requestUrl.includes(`/workspaces/${workspace._id}/messages`)) {
      return success({ messages: [] });
    }

    return failure(404, 'NOT_FOUND', `Unhandled test URL: ${requestUrl}`);
  });
}

describe('Workspace Notes flow', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setAccessToken(null);
    setAuthCallbacks({});
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders Notes tab and opens Notes when clicking Notes card on overview', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Notes Workspace')).toBeInTheDocument();
    });

    // Notes tab button is present
    const notesTab = screen.getByRole('tab', { name: /^notes$/i });
    expect(notesTab).toBeInTheDocument();

    // Notes feature card on Overview is clickable
    const notesCard = screen.getByRole('button', { name: /open workspace notes/i });
    expect(notesCard).toBeInTheDocument();
    await user.click(notesCard);

    // Notes section opens
    await waitFor(() => {
      expect(screen.getByTestId('workspace-notes')).toBeInTheDocument();
      expect(notesTab).toHaveClass('workspace-tab--active');
      expect(screen.getByRole('heading', { level: 3, name: 'Sprint Planning' })).toBeInTheDocument();
      expect(screen.getAllByText('Review sprint deliverables and backlog.').length).toBeGreaterThan(0);
    });
  });

  it('displays empty state when workspace has no notes, and allows creating a first note', async () => {
    installApi([]);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/notes`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('workspace-notes-empty')).toBeInTheDocument();
      expect(screen.getByText('No notes yet')).toBeInTheDocument();
    });

    // Click "Create your first note"
    const createBtn = screen.getByRole('button', { name: /create your first note/i });
    await user.click(createBtn);

    // Form appears
    expect(screen.getByRole('heading', { name: /create a new note/i })).toBeInTheDocument();
    const titleInput = screen.getByLabelText(/title/i);
    const contentInput = screen.getByLabelText(/content/i);

    await user.type(titleInput, 'First Note Title');
    await user.type(contentInput, 'First note content text.');

    const submitBtn = screen.getByRole('button', { name: /create note/i });
    await user.click(submitBtn);

    // Note is saved and displayed
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'First Note Title' })).toBeInTheDocument();
      expect(screen.getAllByText('First note content text.').length).toBeGreaterThan(0);
      expect(screen.getByText(/note created successfully/i)).toBeInTheDocument();
    });
  });

  it('allows opening, editing, and saving an existing note', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/notes`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Sprint Planning' })).toBeInTheDocument();
      expect(screen.getAllByText('Review sprint deliverables and backlog.').length).toBeGreaterThan(0);
    });

    // Click Edit
    const editBtn = screen.getByRole('button', { name: /^edit$/i });
    await user.click(editBtn);

    expect(screen.getByRole('heading', { name: /edit note/i })).toBeInTheDocument();
    const titleInput = screen.getByLabelText(/title/i);
    const contentInput = screen.getByLabelText(/content/i);

    expect(titleInput).toHaveValue('Sprint Planning');

    await user.clear(titleInput);
    await user.type(titleInput, 'Sprint 42 Retrospective');
    await user.clear(contentInput);
    await user.type(contentInput, 'What went well and what could be improved.');

    const saveBtn = screen.getByRole('button', { name: /save changes/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Sprint 42 Retrospective' })).toBeInTheDocument();
      expect(screen.getAllByText('What went well and what could be improved.').length).toBeGreaterThan(0);
      expect(screen.getByText(/note updated successfully/i)).toBeInTheDocument();
    });
  });

  it('allows deleting a note with confirmation', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/notes`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Sprint Planning' })).toBeInTheDocument();
    });

    // Click Delete
    const deleteBtn = screen.getByRole('button', { name: /^delete$/i });
    await user.click(deleteBtn);

    // Confirmation box is shown
    expect(screen.getByText('Delete this note?')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: /confirm/i });
    await user.click(confirmBtn);

    // Note is removed, empty state displayed
    await waitFor(() => {
      expect(screen.getByTestId('workspace-notes-empty')).toBeInTheDocument();
      expect(screen.getByText(/note deleted/i)).toBeInTheDocument();
    });
  });

  it('validates required title and blocks saving empty title', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/notes`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'Sprint Planning' })).toBeInTheDocument();
    });

    const newBtn = screen.getByRole('button', { name: /\+ new note/i });
    await user.click(newBtn);

    const submitBtn = screen.getByRole('button', { name: /create note/i });
    await user.click(submitBtn);

    // Form error appears
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/note title is required/i);
    });
  });

  it('sidebar Notes icon navigates to workspace notes when inside a workspace', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Notes Workspace')).toBeInTheDocument();
    });

    // In Overview tab initially
    expect(screen.getByRole('tab', { name: /^overview$/i })).toHaveClass('workspace-tab--active');

    // Click sidebar Notes link
    const sidebarNotesLink = screen.getByRole('link', { name: /workspace notes/i });
    expect(sidebarNotesLink).toBeInTheDocument();
    await user.click(sidebarNotesLink);

    // Notes view is displayed and Notes tab is active
    await waitFor(() => {
      expect(screen.getByTestId('workspace-notes')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^notes$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('sidebar Notes icon guides user to select workspace when none is active', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /make space/i })).toBeInTheDocument();
    });

    // Click sidebar Notes link while on Dashboard
    const sidebarNotesLink = screen.getByRole('link', { name: /workspace notes/i });
    await user.click(sidebarNotesLink);

    // Navigates to workspace list with notes selection notice
    await waitFor(() => {
      expect(screen.getByText('Select a workspace to open its notes.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Notes Workspace' })).toBeInTheDocument();
    });

    // Clicking the workspace card opens its Notes
    const workspaceCard = screen.getByRole('heading', { name: 'Notes Workspace' }).closest('a');
    await user.click(workspaceCard);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-notes')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^notes$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('displays API error message when notes endpoint fails', async () => {
    fetch.mockImplementation((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-notes-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({
          members: [
            {
              _id: 'member-1',
              workspaceId: workspace._id,
              userId: 'user-1',
              role: 'owner',
            },
          ],
        });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/notes`)) {
        return failure(404, 'NOT_FOUND', 'The requested resource was not found');
      }
      return failure(404, 'NOT_FOUND', 'Not found');
    });

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/notes`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('The requested resource was not found');
    });
  });
});

