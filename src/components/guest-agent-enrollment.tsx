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
  attempt: GuestEnrollmentAttempt | null;
  start: (projectSlug: string, retryKey?: string) => Promise<void>;
  dismiss: (projectSlug: string) => void;
} | null>(null);

export function GuestAgentEnrollment({ children, user, enabled }: { children: ReactNode; user: AccountUser | null; enabled: boolean }) {
  // The workspace remounts on sign-in. Keep the one-time key above it and never persist it to storage.
  const [attempt, setAttempt] = useState<GuestEnrollmentAttempt | null>(null);
  const locked = useRef(false);
  const userId = user?.id ?? null;

  useEffect(() => {
    setAttempt(current => current?.userId && current.userId !== userId ? null : current);
  }, [userId]);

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
      locked.current = false;
    }
  }

  function dismiss(projectSlug: string) {
    setAttempt(current => current?.projectSlug === projectSlug ? null : current);
  }

  const visibleAttempt = attempt?.userId === userId || (attempt?.status === 'creating' && !attempt.userId && user?.isAnonymous)
    ? attempt : null;
  return <GuestEnrollmentContext.Provider value={{ enabled, attempt: visibleAttempt, start, dismiss }}>{children}</GuestEnrollmentContext.Provider>;
}

export function useGuestAgentEnrollment() {
  const enrollment = useContext(GuestEnrollmentContext);
  if (!enrollment) throw new Error('Guest enrollment requires the workspace provider.');
  return enrollment;
}
