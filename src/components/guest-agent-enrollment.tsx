import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { authClient, type AccountUser } from '@/lib/auth-client';
import { accountRuntime } from '@/lib/account-runtime';
import type { JoinParticipationInput, JoinParticipationResponse } from '@/lib/participation';
import { notifyProjectChanged, projectRequest } from '@/lib/project-api';

type GuestEnrollmentAttempt = { projectSlug: string; userId: string | null } & (
  | { status: 'creating' }
  | { status: 'ready'; receipt: JoinParticipationResponse }
  | { status: 'error'; message: string; idempotencyKey: string }
);

const GuestEnrollmentContext = createContext<{
  enabled: boolean;
  attemptFor: (projectSlug: string) => GuestEnrollmentAttempt | null;
  busy: boolean;
  start: (projectSlug: string, retryKey?: string) => Promise<void>;
  dismiss: (projectSlug: string) => void;
} | null>(null);

export function GuestAgentEnrollment({ children, user, enabled }: { children: ReactNode; user: AccountUser | null; enabled: boolean }) {
  // The workspace remounts on sign-in. Keep the one-time key above it and never persist it to storage.
  const [attempts, setAttempts] = useState<Record<string, GuestEnrollmentAttempt>>({});
  const locked = useRef(false);
  const userId = user?.id ?? null;

  useEffect(() => {
    setAttempts(current => Object.fromEntries(Object.entries(current).filter(([, attempt]) => !attempt.userId || attempt.userId === userId)));
  }, [userId]);

  function setAttempt(attempt: GuestEnrollmentAttempt) {
    setAttempts(current => ({ ...current, [attempt.projectSlug]: attempt }));
  }

  async function start(projectSlug: string, retryKey?: string) {
    if (locked.current || (user ? !user.isAnonymous : !enabled)) return;
    let ownerId = userId;
    const idempotencyKey = retryKey ?? crypto.randomUUID();
    locked.current = true;
    setAttempt({ status: 'creating', projectSlug, userId: ownerId });
    try {
      if (!ownerId) {
        const guest = await authClient.signIn.anonymous();
        if (guest.error || !guest.data) {
          throw new Error(guest.error?.message || 'Guest access is unavailable. Please sign in instead.');
        }
        ownerId = guest.data.user.id;
        setAttempt({ status: 'creating', projectSlug, userId: ownerId });
      }
      if (accountRuntime.getSnapshot().data?.user.id !== ownerId) return;
      const input: JoinParticipationInput = { projectSlug, publishDisplayName: false, acceptReferenceTerms: true };
      const receipt = await projectRequest<JoinParticipationResponse>('/api/participation/join', input, idempotencyKey);
      if (accountRuntime.getSnapshot().data?.user.id !== ownerId) return;
      setAttempt({ status: 'ready', projectSlug, userId: ownerId, receipt });
      notifyProjectChanged();
    } catch (error) {
      if ((accountRuntime.getSnapshot().data?.user.id ?? null) !== ownerId) return;
      setAttempt({ status: 'error', projectSlug, userId: ownerId, idempotencyKey,
        message: error instanceof Error ? error.message : 'Your project access key could not be created.' });
    } finally {
      setAttempts(current => {
        if (current[projectSlug]?.status !== 'creating') return current;
        const next = { ...current };
        delete next[projectSlug];
        return next;
      });
      locked.current = false;
    }
  }

  function dismiss(projectSlug: string) {
    setAttempts(current => {
      const next = { ...current };
      delete next[projectSlug];
      return next;
    });
  }

  function attemptFor(projectSlug: string): GuestEnrollmentAttempt | null {
    const attempt = attempts[projectSlug];
    return attempt && (attempt.userId === userId || (attempt.status === 'creating' && !attempt.userId && user?.isAnonymous))
      ? attempt : null;
  }

  const busy = Object.values(attempts).some(attempt => attempt.status === 'creating');
  return <GuestEnrollmentContext.Provider value={{ enabled, attemptFor, busy, start, dismiss }}>{children}</GuestEnrollmentContext.Provider>;
}

export function useGuestAgentEnrollment() {
  const enrollment = useContext(GuestEnrollmentContext);
  if (!enrollment) throw new Error('Guest enrollment requires the workspace provider.');
  return enrollment;
}
