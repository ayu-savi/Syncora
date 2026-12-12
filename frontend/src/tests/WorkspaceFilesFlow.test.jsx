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
  name: 'Files Workspace',
  description: 'Team files workspace',
  role: 'owner',
};

const initialMembers = [
  {
    _id: 'member-1',
    workspaceId: workspace._id,
    userId: 'user-1',
    role: 'owner',
    user: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
  },
];

const initialFiles = [
  {
    _id: 'file-1',
    workspaceId: workspace._id,
    filename: 'design-specification.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1024 * 250, // 250 KB
    visibility: 'workspace',
    uploadedBy: 'user-1',
    uploader: {
      _id: 'user-1',
      name: 'Morgan Lee',
      email: 'morgan@example.com',
    },
    createdAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
    updatedAt: new Date('2026-10-18T10:00:00.000Z').toISOString(),
  },
];

function success(data, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ success: true, data }),
    blob: async () => new Blob(['fake-file-content'], { type: 'application/pdf' }),
  });
}

function failure(status, code, message) {
  return Promise.resolve({
    ok: false,
    status,
    json: async () => ({ success: false, error: { code, message, details: [] } }),
  });
}

function installApi(files = initialFiles) {
  let currentFiles = [...files];

  fetch.mockImplementation((url, options = {}) => {
    const requestUrl = String(url);
    const method = options.method ? options.method.toUpperCase() : 'GET';

    if (requestUrl.endsWith('/auth/refresh')) {
      return success({
        accessToken: 'valid-files-token',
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
      return success({ members: initialMembers });
    }

    // File listing
    if (requestUrl.includes(`/workspaces/${workspace._id}/files`) && method === 'GET' && !requestUrl.match(/\/files\/[^?]+/)) {
      return success({ files: currentFiles });
    }

    // File upload
    if (requestUrl.endsWith(`/workspaces/${workspace._id}/files`) && method === 'POST') {
      const newFile = {
        _id: `file-${Date.now()}`,
        workspaceId: workspace._id,
        filename: 'uploaded-document.txt',
        mimeType: 'text/plain',
        sizeBytes: 1024,
        visibility: 'workspace',
        uploadedBy: 'user-1',
        uploader: { _id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      currentFiles = [newFile, ...currentFiles];
      return success({ file: newFile }, 201);
    }

    // Single File metadata
    const fileMatch = requestUrl.match(/\/files\/([a-zA-Z\d-]+)$/);
    if (fileMatch && method === 'GET') {
      const found = currentFiles.find((f) => f._id === fileMatch[1]);
      if (!found) return failure(404, 'NOT_FOUND', 'File was not found');
      return success({ file: found });
    }

    // File download
    const downloadMatch = requestUrl.match(/\/files\/([a-zA-Z\d-]+)\/download$/);
    if (downloadMatch && method === 'GET') {
      const found = currentFiles.find((f) => f._id === downloadMatch[1]);
      if (!found) return failure(404, 'NOT_FOUND', 'File was not found');
      return success({ file: found });
    }

    // File delete
    if (fileMatch && method === 'DELETE') {
      currentFiles = currentFiles.filter((f) => f._id !== fileMatch[1]);
      return success({ message: 'File deleted successfully' });
    }

    // Fallbacks
    if (requestUrl.includes(`/workspaces/${workspace._id}/notes`)) {
      return success({ notes: [] });
    }
    if (requestUrl.includes(`/workspaces/${workspace._id}/tasks`)) {
      return success({ tasks: [] });
    }
    if (requestUrl.includes(`/workspaces/${workspace._id}/messages`)) {
      return success({ messages: [] });
    }

    return failure(404, 'NOT_FOUND', `Unhandled test URL: ${requestUrl}`);
  });
}

describe('Workspace Files flow', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setAccessToken(null);
    setAuthCallbacks({});
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
    // Mock URL.createObjectURL and revokeObjectURL
    if (typeof window !== 'undefined') {
      window.URL.createObjectURL = vi.fn(() => 'blob:http://localhost/mock-file-url');
      window.URL.revokeObjectURL = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders Files tab and opens Files when clicking Files card on overview', async () => {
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
      expect(screen.getByText('Files Workspace')).toBeInTheDocument();
    });

    const filesTab = screen.getByRole('tab', { name: /^files$/i });
    expect(filesTab).toBeInTheDocument();

    const filesCard = screen.getByRole('button', { name: /open workspace files/i });
    expect(filesCard).toBeInTheDocument();
    await user.click(filesCard);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-files')).toBeInTheDocument();
      expect(filesTab).toHaveClass('workspace-tab--active');
      expect(screen.getByRole('heading', { level: 3, name: 'design-specification.pdf' })).toBeInTheDocument();
      expect(screen.getByText(/250\.0 KB/)).toBeInTheDocument();
      expect(screen.getByText(/uploaded by morgan lee/i)).toBeInTheDocument();
    });
  });

  it('displays empty state when workspace has no files, and allows uploading a file', async () => {
    installApi([]);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/files`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('workspace-files-empty')).toBeInTheDocument();
      expect(screen.getByText('No files yet')).toBeInTheDocument();
    });

    const fileInput = screen.getByTestId('file-upload-input');
    const fakeFile = new File(['Hello Syncora file upload'], 'uploaded-document.txt', {
      type: 'text/plain',
    });

    await user.upload(fileInput, fakeFile);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'uploaded-document.txt' })).toBeInTheDocument();
      expect(screen.getByText(/uploaded successfully/i)).toBeInTheDocument();
    });
  });

  it('allows downloading a file', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/files`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'design-specification.pdf' })).toBeInTheDocument();
    });

    const downloadBtn = screen.getByRole('button', { name: /download design-specification\.pdf/i });
    await user.click(downloadBtn);

    await waitFor(() => {
      expect(window.URL.createObjectURL).toHaveBeenCalled();
    });
  });

  it('allows deleting a file with confirmation', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/files`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'design-specification.pdf' })).toBeInTheDocument();
    });

    const deleteBtn = screen.getByRole('button', { name: /delete design-specification\.pdf/i });
    await user.click(deleteBtn);

    expect(screen.getByText('Delete this file?')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: /confirm/i });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-files-empty')).toBeInTheDocument();
      expect(screen.getByText(/file deleted/i)).toBeInTheDocument();
    });
  });

  it('validates against empty file uploads client-side', async () => {
    installApi();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/files`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'design-specification.pdf' })).toBeInTheDocument();
    });

    const fileInput = screen.getByTestId('file-upload-input');
    const emptyFile = new File([], 'empty.txt', { type: 'text/plain' });

    await user.upload(fileInput, emptyFile);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/cannot upload an empty file/i);
    });
  });

  it('filters files list by search query', async () => {
    const files = [
      {
        _id: 'file-1',
        workspaceId: workspace._id,
        filename: 'architecture-diagram.png',
        mimeType: 'image/png',
        sizeBytes: 1024 * 50,
        uploadedBy: 'user-1',
        uploader: { _id: 'user-1', name: 'Morgan Lee' },
      },
      {
        _id: 'file-2',
        workspaceId: workspace._id,
        filename: 'budget-report.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 1024 * 80,
        uploadedBy: 'user-1',
        uploader: { _id: 'user-1', name: 'Morgan Lee' },
      },
    ];

    installApi(files);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/files`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 3, name: 'architecture-diagram.png' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 3, name: 'budget-report.xlsx' })).toBeInTheDocument();
    });

    const searchInput = screen.getByLabelText(/search files by name/i);
    await user.type(searchInput, 'diagram');

    expect(screen.getByRole('heading', { level: 3, name: 'architecture-diagram.png' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'budget-report.xlsx' })).not.toBeInTheDocument();
  });

  it('sidebar Files icon navigates inside workspace and guides when none is active', async () => {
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
      expect(screen.getByText('Files Workspace')).toBeInTheDocument();
    });

    const sidebarFilesLink = screen.getByRole('link', { name: /workspace files/i });
    expect(sidebarFilesLink).toBeInTheDocument();
    await user.click(sidebarFilesLink);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-files')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^files$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('sidebar Files icon guides user to select workspace when on dashboard', async () => {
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

    const sidebarFilesLink = screen.getByRole('link', { name: /workspace files/i });
    await user.click(sidebarFilesLink);

    await waitFor(() => {
      expect(screen.getByText('Select a workspace to open its files.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Files Workspace' })).toBeInTheDocument();
    });

    const workspaceCard = screen.getByRole('heading', { name: 'Files Workspace' }).closest('a');
    await user.click(workspaceCard);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-files')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^files$/i })).toHaveClass('workspace-tab--active');
    });
  });

  it('displays API error message when files endpoint fails', async () => {
    fetch.mockImplementation((url) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/refresh')) {
        return success({
          accessToken: 'valid-files-token',
          user: { _id: 'user-1', id: 'user-1', name: 'Morgan Lee', email: 'morgan@example.com' },
        });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}`)) {
        return success({ workspace });
      }
      if (requestUrl.endsWith(`/workspaces/${workspace._id}/members`)) {
        return success({ members: initialMembers });
      }
      if (requestUrl.includes(`/workspaces/${workspace._id}/files`)) {
        return failure(500, 'SERVER_ERROR', 'Failed to load files');
      }
      return failure(404, 'NOT_FOUND', 'Not found');
    });

    render(
      <MemoryRouter initialEntries={[`/workspaces/${workspace._id}/files`]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to load files');
    });
  });
});

