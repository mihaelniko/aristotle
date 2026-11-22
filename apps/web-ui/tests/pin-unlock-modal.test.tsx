import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/AppShell.js';
import { PinUnlockModal } from '../src/components/PinUnlockModal.js';
import { ApiError, apiClient } from '../src/lib/api-client.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Task 4.4: PinUnlockModal & AppShell Tablet Access Guard UI', () => {
  it('submits PIN or access token and renders calm error messages on 401 and 429 rate-limit', async () => {
    const user = userEvent.setup();
    const onUnlocked = vi.fn();

    const unlockSpy = vi
      .spyOn(apiClient, 'unlockAccess')
      .mockRejectedValueOnce(
        new ApiError(401, 'ERR_INVALID_CREDENTIALS', 'Invalid access PIN or token.')
      )
      .mockRejectedValueOnce(
        new ApiError(
          429,
          'ERR_AUTH_RATE_LIMITED',
          'Too many failed unlock attempts. Please wait 900 seconds.'
        )
      )
      .mockResolvedValueOnce({
        authenticated: true,
        expiresAt: '2026-11-23T15:00:00.000Z',
      });

    render(
      <PinUnlockModal
        open={true}
        bindHost="100.64.10.9"
        authMode="pin_or_token"
        onUnlocked={onUnlocked}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText(/100\.64\.10\.9/)).toBeInTheDocument();

    const input = screen.getByLabelText(/Access PIN or token/i);
    const unlockBtn = screen.getByRole('button', { name: /Unlock Study Desk/i });

    // 1. Bad PIN -> shows 401 error
    await user.type(input, '000000');
    await user.click(unlockBtn);
    expect(unlockSpy).toHaveBeenNthCalledWith(1, { pin: '000000' });
    expect(await screen.findByText(/Invalid access PIN or token/i)).toBeInTheDocument();
    expect(onUnlocked).not.toHaveBeenCalled();

    // 2. Rate-limited -> shows 429 message
    await user.clear(input);
    await user.type(input, '111111');
    await user.click(unlockBtn);
    expect(await screen.findByText(/Too many failed unlock attempts/i)).toBeInTheDocument();

    // 3. Valid PIN -> calls onUnlocked
    await user.clear(input);
    await user.type(input, '654321');
    await user.click(unlockBtn);
    expect(unlockSpy).toHaveBeenNthCalledWith(3, { pin: '654321' });
    await waitFor(() => {
      expect(onUnlocked).toHaveBeenCalledTimes(1);
    });
  });

  it('shows PinUnlockModal in LiveAppShell when authRequired && !authenticated, then reveals Lock Session button once unlocked', async () => {
    const user = userEvent.setup();
    let isAuthenticated = false;

    vi.spyOn(apiClient, 'getAuthStatus').mockImplementation(async () => ({
      authRequired: true,
      authenticated: isAuthenticated,
      bindHost: '100.64.0.7',
      authMode: 'pin',
    }));

    vi.spyOn(apiClient, 'getHealth').mockResolvedValue({
      ok: true,
      db: { journalMode: 'wal', walEnabled: true },
      runtime: { ready: true, authState: 'authenticated', runtimeKind: 'mock' },
      tools: { poppler: true, bwrap: true, javac: true },
      cache: {},
    });

    vi.spyOn(apiClient, 'listQuartiles').mockResolvedValue([]);

    const unlockSpy = vi.spyOn(apiClient, 'unlockAccess').mockImplementation(async () => {
      isAuthenticated = true;
      return {
        authenticated: true,
        expiresAt: '2026-11-23T15:00:00.000Z',
      };
    });

    const logoutSpy = vi.spyOn(apiClient, 'logoutAccess').mockImplementation(async () => {
      isAuthenticated = false;
      return { authenticated: false };
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AppShell>
          <div>Protected Study Desk Content</div>
        </AppShell>
      </QueryClientProvider>
    );

    // Initially locked -> modal appears
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    const input = screen.getByLabelText(/Access PIN or token/i);
    await user.type(input, '246810');
    await user.click(screen.getByRole('button', { name: /Unlock Study Desk/i }));

    expect(unlockSpy).toHaveBeenCalledWith({ pin: '246810' });

    // Modal closes and Lock Session button appears in header
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const lockBtn = await screen.findByRole('button', { name: /Lock Session/i });
    expect(lockBtn).toBeInTheDocument();

    // Clicking Lock Session logs out and re-opens the PinUnlockModal
    await user.click(lockBtn);
    expect(logoutSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
