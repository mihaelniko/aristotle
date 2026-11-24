import { useState, type FormEvent } from 'react';
import { AlertTriangle, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { apiClient, type LocalAccessAuthMode } from '../lib/api-client.js';
import { BrandMark } from './BrandMark.js';
import { ModalShell } from './ModalShell.js';

export interface PinUnlockModalProps {
  open: boolean;
  bindHost?: string;
  authMode?: LocalAccessAuthMode;
  onUnlocked: () => void;
}

export function PinUnlockModal({
  open,
  bindHost = 'LAN / Tailscale',
  authMode = 'pin_or_token',
  onUnlocked,
}: PinUnlockModalProps) {
  const [credential, setCredential] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isPinOnly = authMode === 'pin';
  const isTokenOnly = authMode === 'token';
  const promptText = isPinOnly
    ? 'Enter your 6+ digit local access PIN to unlock the Study Desk on this device.'
    : isTokenOnly
      ? 'Enter your local access token (12+ characters) to unlock the Study Desk on this device.'
      : 'Enter your 6+ digit access PIN or local access token to unlock the Study Desk for tablet whiteboard sketching.';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = credential.trim();
    if (!trimmed) {
      setErrorMessage('Please enter your access PIN or token.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const payload =
        isPinOnly || (!isTokenOnly && /^\d{6,32}$/.test(trimmed))
          ? { pin: trimmed }
          : { token: trimmed };
      await apiClient.unlockAccess(payload);
      setCredential('');
      setErrorMessage(null);
      onUnlocked();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to unlock the Study Desk right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      open={open}
      titleId="pin-unlock-modal-title"
      maxWidthClass="max-w-md"
      zIndexClass="z-[60]"
      closeOnEscape={false}
      closeOnBackdrop={false}
      showCloseButton={false}
    >
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div
              className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--accent-primary-soft)',
                color: 'var(--accent-primary)',
              }}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Access Guard ({bindHost})</span>
            </div>
            <h2
              id="pin-unlock-modal-title"
              className="text-lg font-semibold tracking-tight m-0"
              style={{ color: 'var(--ink-primary)' }}
            >
              Unlock Aristotle Study Desk
            </h2>
            <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
              {promptText}
            </p>
          </div>
          <BrandMark size={34} />
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md px-3 py-2.5 text-xs flex items-start gap-2"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              color: 'var(--ink-primary)',
              border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            }}
          >
            <AlertTriangle
              className="w-4 h-4 shrink-0 mt-0.5"
              style={{ color: 'var(--accent-amber)' }}
              aria-hidden="true"
            />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <label className="block space-y-1.5 text-xs">
            <span className="font-medium" style={{ color: 'var(--ink-secondary)' }}>
              Access PIN or token
            </span>
            <div className="relative">
              <KeyRound
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--ink-muted)' }}
                aria-hidden="true"
              />
              <input
                aria-label="Access PIN or token"
                type="password"
                inputMode={isPinOnly ? 'numeric' : 'text'}
                autoComplete="current-password"
                autoFocus
                placeholder={isPinOnly ? '6+ digit PIN' : '6+ digit PIN or 12+ char token'}
                value={credential}
                onChange={(e) => setCredential(e.target.value)}
                disabled={submitting}
                className="desk-input w-full pl-9 pr-3 py-2 text-sm font-mono-code"
              />
            </div>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="desk-btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            {submitting ? 'Unlocking…' : 'Unlock Study Desk'}
          </button>
        </form>
      </div>
    </ModalShell>
  );
}
