import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import DashboardPage from '../pages/dashboard/DashboardPage.jsx';

describe('Syncora dashboard foundation', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the dashboard and reports real backend health', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: { status: 'ok', service: 'syncora-api', database: 'connected' },
      }),
    });

    render(<BrowserRouter><DashboardPage /></BrowserRouter>);

    expect(screen.getByRole('heading', { name: /make space/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Backend connected')).toBeInTheDocument());
    expect(screen.getByText('connected')).toBeInTheDocument();
  });

  it('shows an explicit error when the API cannot be reached and retries on request', async () => {
    fetch
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: { status: 'ok', service: 'syncora-api', database: 'connected' },
        }),
      });

    render(<BrowserRouter><DashboardPage /></BrowserRouter>);

    await waitFor(() => expect(screen.getByText('Backend unreachable')).toBeInTheDocument());
    expect(screen.getByText('Failed to fetch')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /check connection/i }));
    await waitFor(() => expect(screen.getByText('Backend connected')).toBeInTheDocument());
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('distinguishes a reachable API with a degraded database from a network failure', async () => {
    fetch.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        success: false,
        data: { status: 'degraded', service: 'syncora-api', database: 'disconnected' },
      }),
    });

    render(<BrowserRouter><DashboardPage /></BrowserRouter>);

    await waitFor(() => expect(screen.getByText('Database unavailable')).toBeInTheDocument());
    expect(screen.getByText('Reachable')).toBeInTheDocument();
    expect(screen.getByText('disconnected')).toBeInTheDocument();
  });
});
