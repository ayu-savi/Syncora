import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Sidebar from '../components/Sidebar.jsx';
import { AuthProvider } from '../state/AuthContext.jsx';

describe('Sidebar Layout & Navigation Accessibility', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: {} }),
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function renderSidebar(initialPath = '/workspaces/507f1f77bcf86cd799439011') {
    return render(
      <MemoryRouter initialEntries={[initialPath]}>
        <AuthProvider>
          <Sidebar />
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  it('renders top brand mark and workspace switcher', () => {
    const { container } = renderSidebar();

    const sidebar = container.querySelector('.sidebar');
    expect(sidebar).toBeInTheDocument();

    // Top logo & brand
    expect(screen.getByLabelText('Syncora')).toBeInTheDocument();
    expect(screen.getByText('syncora')).toBeInTheDocument();

    // Workspace switcher link
    const switcher = container.querySelector('.workspace-switcher');
    expect(switcher).toBeInTheDocument();
    expect(switcher).toHaveAttribute('href', '/workspaces');
  });

  it('renders all navigation items from top to bottom including Notes and Meetings', () => {
    renderSidebar();

    // Top navigation items
    expect(screen.getByRole('link', { name: /^overview$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^workspaces$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /workspace chat/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /workspace tasks/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /workspace files/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /workspace whiteboard/i })).toBeInTheDocument();

    // Lower navigation items
    expect(screen.getByRole('link', { name: /workspace meetings/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /workspace notes/i })).toBeInTheDocument();
    expect(screen.getByText('Meetings')).toBeInTheDocument();
    expect(screen.queryByText('SOON')).not.toBeInTheDocument();
  });

  it('renders bottom profile section and sign out button', () => {
    const { container } = renderSidebar();

    const sidebarBottom = container.querySelector('.sidebar-bottom');
    expect(sidebarBottom).toBeInTheDocument();

    expect(screen.getByText('A calmer way to work together.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
  });

  it('preserves top and bottom items accessibility within the aside container', () => {
    const { container } = renderSidebar();

    const aside = container.querySelector('aside.sidebar');
    expect(aside).toBeInTheDocument();

    // Verify aside contains brand, nav, and bottom items
    const brand = aside.querySelector('.sidebar-brand');
    const nav = aside.querySelector('.side-nav');
    const bottom = aside.querySelector('.sidebar-bottom');

    expect(brand).toBeInTheDocument();
    expect(nav).toBeInTheDocument();
    expect(bottom).toBeInTheDocument();

    // Verify ordering: brand -> nav -> bottom
    expect(brand.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nav.compareDocumentPosition(bottom) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps top and bottom items accessible across standard and short viewport heights', () => {
    // 1. Test at standard desktop viewport height (900px)
    window.innerHeight = 900;
    const { unmount } = renderSidebar();

    expect(screen.getByLabelText('Syncora')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^overview$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /workspace notes/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
    unmount();

    // 2. Test at short viewport height (480px)
    window.innerHeight = 480;
    renderSidebar();

    // Top items accessible
    expect(screen.getByLabelText('Syncora')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^overview$/i })).toBeInTheDocument();

    // Middle items accessible
    expect(screen.getByRole('link', { name: /workspace chat/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /workspace whiteboard/i })).toBeInTheDocument();

    // Bottom navigation items & profile accessible
    expect(screen.getByRole('link', { name: /workspace notes/i })).toBeInTheDocument();
    expect(screen.getByText('Meetings')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
  });
});
