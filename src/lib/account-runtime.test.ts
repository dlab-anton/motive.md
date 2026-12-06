import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { BrowserAccountRuntime } from './account-runtime';

const confirmedUser = { id: '5df1c53e-0580-4fe6-8383-a1b7b0bb61d6', email: 'member@example.test',
  email_confirmed_at: '2026-09-07T10:00:00.000Z', created_at: '2026-09-01T10:00:00.000Z', user_metadata: { name: 'Member Name' }, is_anonymous: false };
const guestUser = { id: '6ef1c53e-0580-4fe6-8383-a1b7b0bb61d7', email: '',
  email_confirmed_at: undefined, created_at: '2026-09-02T10:00:00.000Z', user_metadata: {}, is_anonymous: true };
const session = { access_token: 'session-access-token', user: confirmedUser } as unknown as Session;
const guestSession = { access_token: 'guest-access-token', user: guestUser } as unknown as Session;

function localClient() {
  const user = { id: 'local-user', name: 'Local Member', email: 'local@example.test',
    createdAt: '2026-09-01T10:00:00.000Z', emailVerified: false };
  return {
    getSession: vi.fn(async () => ({ data: { user }, error: null })),
    signIn: { email: vi.fn(async () => ({ data: { user }, error: null })) },
    signUp: { email: vi.fn(async () => ({ data: { user }, error: null })) },
    signOut: vi.fn(async () => ({ data: null, error: null })),
    updateUser: vi.fn(async () => ({ data: { user }, error: null })),
    changePassword: vi.fn(async () => ({ data: null, error: null })),
    revokeOtherSessions: vi.fn(async () => ({ data: null, error: null })),
    deleteUser: vi.fn(async (_input: { password: string }) => ({
      data: null,
      error: null as { message: string } | null,
    })),
  };
}

function supabaseClient(initialSession: Session | null = session, storage = { session: initialSession }) {
  let listener: ((event: string, session: Session | null) => void) | null = null;
  const auth = {
    onAuthStateChange: vi.fn(callback => { listener = callback; return { data: { subscription: { unsubscribe() {} } } }; }),
    getSession: vi.fn(async () => ({ data: { session: storage.session }, error: null as { message: string } | null })),
    signUp: vi.fn(async () => ({ data: { user: confirmedUser, session: null }, error: null })),
    signInWithPassword: vi.fn(async () => { storage.session = session; return { data: { user: confirmedUser, session }, error: null }; }),
    signInWithOAuth: vi.fn(async () => ({ data: { provider: 'github', url: 'https://project.supabase.co/auth/v1/authorize' }, error: null })),
    signInWithOtp: vi.fn(async () => ({ data: { user: null, session: null }, error: null })),
    signInAnonymously: vi.fn(async () => { storage.session = guestSession; return { data: { user: guestUser, session: guestSession }, error: null }; }),
    linkIdentity: vi.fn(async () => ({ data: { provider: 'github', url: 'https://project.supabase.co/auth/v1/authorize' }, error: null })),
    updateUser: vi.fn(async () => ({ data: { user: confirmedUser as typeof confirmedUser | typeof guestUser }, error: null })),
    signOut: vi.fn(async ({ scope }: { scope: string }) => { if (scope === 'local') storage.session = null; return { error: null }; }),
  };
  return { client: { auth } as unknown as SupabaseClient, auth,
    emit(next: Session | null) { storage.session = next; listener?.(next ? 'SIGNED_IN' : 'SIGNED_OUT', next); } };
}

function guestRuntime(supabase: ReturnType<typeof supabaseClient>, overrides: Partial<ConstructorParameters<typeof BrowserAccountRuntime>[0]> = {}) {
  return new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
    supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
    localClient: localClient(), createSupabase: () => supabase.client,
    fetch: vi.fn(async () => Response.json({ external: { github: true, anonymous_users: true } })) as unknown as typeof fetch,
    browserOrigin: () => 'https://motive.example', browserUrl: () => new URL('https://motive.example/'), ...overrides });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}

describe('browser account runtime', () => {
  it('preserves local BetterAuth sessions and method behavior', async () => {
    const local = localClient();
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'local-better-auth' }),
      localClient: local, createSupabase: vi.fn(), fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'http://127.0.0.1:4317' });
    await runtime.initialize();
    expect(runtime.getSnapshot()).toMatchObject({ provider: 'local-better-auth', isPending: false,
      data: { user: { id: 'local-user', name: 'Local Member', createdAt: expect.any(Date) } } });
    expect(await runtime.accountAuthorization()).toEqual({ provider: 'local-better-auth', accessToken: null });
    await runtime.revokeOtherSessions(); expect(local.revokeOtherSessions).toHaveBeenCalledOnce();
    await runtime.deleteUser({ password: 'current-password' });
    expect(local.deleteUser).toHaveBeenCalledWith({ password: 'current-password' });
    expect(runtime.getSnapshot()).toMatchObject({ provider: 'local-better-auth', data: null, isPending: false, error: null });
  });

  it('preserves the local session when account deletion fails', async () => {
    const local = localClient();
    local.deleteUser.mockResolvedValueOnce({ data: null, error: { message: 'Password confirmation failed.' } });
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'local-better-auth' }),
      localClient: local, createSupabase: vi.fn(), fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'http://127.0.0.1:4317' });
    await runtime.initialize();
    await expect(runtime.deleteUser({ password: 'wrong-password' })).resolves.toEqual({
      data: null, error: { message: 'Password confirmation failed.' },
    });
    expect(runtime.getSnapshot()).toMatchObject({ provider: 'local-better-auth',
      data: { user: { id: 'local-user' } }, isPending: false, error: null });
  });

  it('deduplicates focus refresh and prevents its stale session from undoing a newer sign-out', async () => {
    const local = localClient(); let finishRefresh!: (value: Awaited<ReturnType<typeof local.getSession>>) => void;
    local.getSession.mockImplementationOnce(async () => ({ data: { user: { id: 'local-user', name: 'Local Member',
      email: 'local@example.test', createdAt: '2026-09-01T10:00:00.000Z', emailVerified: false } }, error: null }))
      .mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'local-better-auth' }),
      localClient: local, createSupabase: vi.fn(), fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'http://127.0.0.1:4317' });
    await runtime.initialize();
    const first = runtime.refreshSession(); const second = runtime.refreshSession();
    await Promise.resolve();
    await runtime.signOut();
    finishRefresh({ data: { user: { id: 'local-user', name: 'Stale Member', email: 'local@example.test',
      createdAt: '2026-09-01T10:00:00.000Z', emailVerified: false } }, error: null });
    await Promise.all([first, second]);
    expect(local.getSession).toHaveBeenCalledTimes(2);
    expect(runtime.getSnapshot().data).toBeNull();
  });

  it('reports confirmation, maintains the Supabase session, and uses a fixed same-origin redirect', async () => {
    const local = localClient(); const supabase = supabaseClient();
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
      supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
      localClient: local, createSupabase: () => supabase.client, fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'https://motive.example' });
    await runtime.initialize();
    expect(local.getSession).not.toHaveBeenCalled();
    expect(runtime.getSnapshot()).toMatchObject({ provider: 'supabase', data: { user: {
      id: confirmedUser.id, name: 'Member Name', emailVerified: true, createdAt: expect.any(Date) } } });
    const signup = await runtime.signUpEmail({ name: 'New Member', email: 'new@example.test', password: 'long-password' });
    expect(signup).toMatchObject({ error: null, requiresEmailConfirmation: true });
    expect(supabase.auth.signUp).toHaveBeenCalledWith(expect.objectContaining({ options: {
      data: { name: 'New Member' }, emailRedirectTo: 'https://motive.example/' } }));
    supabase.emit(session); expect((await runtime.accountAuthorization()).accessToken).toBe('session-access-token');
  });

  it('discovers GitHub independently and starts OAuth with the fixed same-origin redirect', async () => {
    const supabase = supabaseClient();
    const fetcher = vi.fn(async () => Response.json({ external: { github: true, google: false } })) as unknown as typeof fetch;
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
      supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
      localClient: localClient(), createSupabase: () => supabase.client, fetch: fetcher,
      browserOrigin: () => 'https://motive.example' });
    await runtime.initialize();
    await vi.waitFor(() => expect(runtime.getSnapshot().oauthProviders).toEqual(['github']));
    expect(fetcher).toHaveBeenCalledWith(new URL('https://project.supabase.co/auth/v1/settings'),
      expect.objectContaining({ method: 'GET', credentials: 'omit', redirect: 'error',
        headers: { apikey: 'sb_publishable_abcdefghijklmnop', Accept: 'application/json' } }));
    await expect(runtime.signInSocial({ provider: 'github' })).resolves.toMatchObject({ error: null });
    expect(supabase.auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'github',
      options: { redirectTo: 'https://motive.example/' } });
  });

  it('still discovers providers when the initial auth callback supersedes getSession', async () => {
    const supabase = supabaseClient();
    let finishSession!: (value: { data: { session: Session | null }; error: null }) => void;
    supabase.auth.getSession.mockImplementationOnce(() => new Promise(resolve => { finishSession = resolve; }));
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
      supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
      localClient: localClient(), createSupabase: () => supabase.client,
      fetch: vi.fn(async () => Response.json({ external: { github: true } })) as unknown as typeof fetch,
      browserOrigin: () => 'https://motive.example' });
    const initialization = runtime.initialize();
    await vi.waitFor(() => expect(supabase.auth.onAuthStateChange).toHaveBeenCalledOnce());
    supabase.emit(session);
    finishSession({ data: { session }, error: null });
    await initialization;
    await vi.waitFor(() => expect(runtime.getSnapshot().oauthProviders).toEqual(['github']));
  });

  it('keeps email auth available when provider discovery fails and refuses disabled or local social sign-in', async () => {
    const supabase = supabaseClient();
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
      supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
      localClient: localClient(), createSupabase: () => supabase.client,
      fetch: vi.fn(async () => { throw new Error('settings unavailable'); }) as unknown as typeof fetch,
      browserOrigin: () => 'https://motive.example' });
    await runtime.initialize();
    await Promise.resolve();
    expect(runtime.getSnapshot()).toMatchObject({ provider: 'supabase', oauthProviders: [], error: null });
    await expect(runtime.signInEmail({ email: confirmedUser.email, password: 'password' })).resolves.toMatchObject({ error: null });
    await expect(runtime.signInSocial({ provider: 'github' })).resolves.toEqual({ data: null,
      error: { message: 'This sign-in provider is unavailable.' } });
    expect(supabase.auth.signInWithOAuth).not.toHaveBeenCalled();

    const local = localClient();
    const localRuntime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'local-better-auth' }),
      localClient: local, createSupabase: vi.fn(), fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'http://127.0.0.1:4317' });
    await localRuntime.initialize();
    await expect(localRuntime.signInSocial({ provider: 'github' })).resolves.toMatchObject({ error: expect.any(Object) });
    expect(localRuntime.getSnapshot().oauthProviders).toEqual([]);
  });

  it('verifies the current password before changing it and revokes only other Supabase sessions', async () => {
    const supabase = supabaseClient();
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
      supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
      localClient: localClient(), createSupabase: () => supabase.client, fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'https://motive.example' });
    await runtime.initialize();
    await expect(runtime.changePassword({ currentPassword: 'old-password', newPassword: 'new-password-long', revokeOtherSessions: true }))
      .resolves.toMatchObject({ error: null });
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email: confirmedUser.email, password: 'old-password' });
    expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: 'new-password-long' });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'others' });
    await runtime.revokeOtherSessions();
    expect(supabase.auth.signOut).toHaveBeenLastCalledWith({ scope: 'others' });
  });

  it('sends account deletion to the fixed API with the current bearer, then clears only this browser session', async () => {
    const supabase = supabaseClient();
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/auth/v1/settings')
      ? Response.json({ external: { github: false } }) : new Response(null, { status: 204 })) as unknown as typeof fetch;
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
      supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
      localClient: localClient(), createSupabase: () => supabase.client, fetch: fetcher,
      browserOrigin: () => 'https://motive.example' });
    await runtime.initialize();
    await expect(runtime.deleteUser({ password: 'current-password' })).resolves.toMatchObject({ error: null });
    const [, [url, init]] = Array.from((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls.entries())
      .find(([, call]) => String(call[0]).endsWith('/api/account/delete'))!;
    expect(String(url)).toBe('https://motive.example/api/account/delete');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer session-access-token');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', body: '{"password":"current-password"}' });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('starts a guest session automatically and links GitHub or email in place', async () => {
    const supabase = supabaseClient(null);
    supabase.auth.updateUser.mockResolvedValueOnce({ data: { user: { ...guestUser, email: 'guest@example.test', email_confirmed_at: undefined } }, error: null });
    const runtime = guestRuntime(supabase);
    await runtime.initialize();
    await vi.waitFor(() => expect(runtime.getSnapshot().data?.user.id).toBe(guestUser.id));

    const guest = await runtime.signInAnonymous();
    expect(supabase.auth.signInAnonymously).toHaveBeenCalledOnce();
    expect(guest).toMatchObject({ error: null, data: { user: { id: guestUser.id, name: 'Guest', email: '', emailVerified: false, isAnonymous: true } } });
    expect(runtime.getSnapshot().data?.user).toMatchObject({ id: guestUser.id, isAnonymous: true, emailVerified: false });
    expect((await runtime.accountAuthorization()).accessToken).toBe('guest-access-token');

    await expect(runtime.linkSocial({ provider: 'github' })).resolves.toMatchObject({ error: null });
    expect(supabase.auth.linkIdentity).toHaveBeenCalledWith({ provider: 'github',
      options: { redirectTo: 'https://motive.example/' } });

    const upgrade = await runtime.upgradeEmail({ name: 'Ada', email: 'guest@example.test' });
    expect(upgrade).toMatchObject({ error: null, requiresEmailConfirmation: true });
    expect(supabase.auth.updateUser).toHaveBeenCalledWith(
      { email: 'guest@example.test', data: { name: 'Ada' } },
      { emailRedirectTo: 'https://motive.example/' },
    );

    await expect(runtime.signInEmailLink('guest@example.test')).resolves.toMatchObject({ error: null });
    expect(supabase.auth.signInWithOtp).toHaveBeenCalledWith({ email: 'guest@example.test', options: {
      emailRedirectTo: 'https://motive.example/', shouldCreateUser: false,
    } });

    const deletion = await runtime.deleteUser({ password: 'any-password' });
    expect(deletion.error?.message).toContain('Guest sessions do not have a password');
  });

  it('does not wait for guest creation when browsing and shares an in-flight request with explicit guest sign-in', async () => {
    const supabase = supabaseClient(null);
    const guest = deferred<Awaited<ReturnType<typeof supabase.auth.signInAnonymously>>>();
    supabase.auth.signInAnonymously.mockReturnValueOnce(guest.promise);
    const runtime = guestRuntime(supabase);
    await Promise.all([runtime.initialize(), runtime.initialize()]);
    await vi.waitFor(() => expect(supabase.auth.signInAnonymously).toHaveBeenCalledOnce());
    expect(runtime.getSnapshot()).toMatchObject({ isPending: false, data: null, error: null });

    const explicit = [runtime.signInAnonymous(), runtime.signInAnonymous()];
    guest.resolve({ data: { user: guestUser, session: guestSession }, error: null });
    for (const result of await Promise.all(explicit)) expect(result.data?.user.id).toBe(guestUser.id);
    expect(supabase.auth.signInAnonymously).toHaveBeenCalledOnce();
  });

  it.each([session, guestSession])('keeps the restored session %s', async savedSession => {
    const supabase = supabaseClient(savedSession);
    const runtime = guestRuntime(supabase);
    await runtime.initialize();
    await vi.waitFor(() => expect(runtime.getSnapshot().anonymousEnabled).toBe(true));
    expect(runtime.getSnapshot().data?.user.id).toBe(savedSession.user.id);
    expect(supabase.auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it.each(['/connect/motive?request_id=sample', '/?code=oauth-code', '/?token_hash=confirm',
    '/#access_token=callback-token', '/#error=access_denied'])('skips automatic guest creation at %s', async path => {
    const supabase = supabaseClient(null);
    const runtime = guestRuntime(supabase, { browserUrl: () => new URL(path, 'https://motive.example') });
    await runtime.initialize();
    await vi.waitFor(() => expect(runtime.getSnapshot().anonymousEnabled).toBe(true));
    expect(runtime.getSnapshot().data).toBeNull();
    expect(supabase.auth.getSession).toHaveBeenCalledOnce();
    expect(supabase.auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('creates no guest if either stored-session lookup fails', async () => {
    const first = supabaseClient(null);
    first.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: { message: 'Session lookup failed' } });
    const firstRuntime = guestRuntime(first);
    await firstRuntime.initialize();
    expect(firstRuntime.getSnapshot()).toMatchObject({ isPending: false, data: null });
    expect(first.auth.signInAnonymously).not.toHaveBeenCalled();

    const second = supabaseClient(null);
    second.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: { message: 'Session lookup failed' } });
    const secondRuntime = guestRuntime(second);
    await secondRuntime.initialize();
    await vi.waitFor(() => expect(second.auth.getSession).toHaveBeenCalledTimes(2));
    expect(secondRuntime.getSnapshot()).toMatchObject({ isPending: false, data: null, error: null });
    expect(second.auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('leaves browsing available and allows manual guest sign-in after a failed background attempt', async () => {
    const supabase = supabaseClient(null);
    supabase.auth.signInAnonymously.mockRejectedValueOnce(new Error('Network unavailable'));
    const runtime = guestRuntime(supabase);
    await runtime.initialize();
    await vi.waitFor(() => expect(supabase.auth.signInAnonymously).toHaveBeenCalledOnce());
    expect(runtime.getSnapshot()).toMatchObject({ isPending: false, data: null, error: null });
    await expect(runtime.signInAnonymous()).resolves.toMatchObject({ data: { user: { id: guestUser.id } }, error: null });
    expect(supabase.auth.signInAnonymously).toHaveBeenCalledTimes(2);
  });

  it('lets an explicit member sign-in replace an already issued guest sign-in', async () => {
    const supabase = supabaseClient(null);
    const guest = deferred<Awaited<ReturnType<typeof supabase.auth.signInAnonymously>>>();
    supabase.auth.signInAnonymously.mockReturnValueOnce(guest.promise);
    const runtime = guestRuntime(supabase);
    await runtime.initialize();
    await vi.waitFor(() => expect(supabase.auth.signInAnonymously).toHaveBeenCalledOnce());
    const signIn = runtime.signInEmail({ email: confirmedUser.email, password: 'password' });
    await Promise.resolve();
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
    guest.resolve({ data: { user: guestUser, session: guestSession }, error: null });
    await signIn;
    expect(runtime.getSnapshot().data?.user.id).toBe(confirmedUser.id);
    expect((await runtime.accountAuthorization()).accessToken).toBe('session-access-token');
  });

  it('respects a sign-out during guest startup and across reloads while allowing explicit guest sign-in', async () => {
    const browserState = new Map<string, string>();
    const guestStorage = () => ({ getItem: (key: string) => browserState.get(key) ?? null,
      setItem: (key: string, value: string) => { browserState.set(key, value); } });
    const supabase = supabaseClient(null);
    const guest = deferred<Awaited<ReturnType<typeof supabase.auth.signInAnonymously>>>();
    supabase.auth.signInAnonymously.mockReturnValueOnce(guest.promise);
    const runtime = guestRuntime(supabase, { guestStorage });
    await runtime.initialize();
    await vi.waitFor(() => expect(supabase.auth.signInAnonymously).toHaveBeenCalledOnce());
    const signOut = runtime.signOut();
    supabase.emit(guestSession);
    guest.resolve({ data: { user: guestUser, session: guestSession }, error: null });
    await signOut;
    await runtime.refreshSession();
    expect(runtime.getSnapshot().data).toBeNull();
    await expect(runtime.accountAuthorization()).rejects.toThrow('Sign in');

    const reload = supabaseClient(null);
    const reloadedRuntime = guestRuntime(reload, { guestStorage });
    await reloadedRuntime.initialize();
    await vi.waitFor(() => expect(reload.auth.getSession).toHaveBeenCalledTimes(2));
    expect(reload.auth.signInAnonymously).not.toHaveBeenCalled();
    expect(reloadedRuntime.getSnapshot().data).toBeNull();
    await expect(reloadedRuntime.signInAnonymous()).resolves.toMatchObject({ data: { user: { id: guestUser.id } } });
  });

  it('shares a guest between tabs when the browser provides a lock and shared auth storage', async () => {
    const storage = { session: null as Session | null };
    const first = supabaseClient(null, storage);
    const second = supabaseClient(null, storage);
    let unlocked = Promise.resolve();
    function withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
      const result = unlocked.then(operation);
      unlocked = result.then(() => {}, () => {});
      return result;
    }
    const firstRuntime = guestRuntime(first, { withSessionLock });
    const secondRuntime = guestRuntime(second, { withSessionLock });
    await Promise.all([firstRuntime.initialize(), secondRuntime.initialize()]);
    await vi.waitFor(() => {
      expect(firstRuntime.getSnapshot().data?.user.id).toBe(guestUser.id);
      expect(secondRuntime.getSnapshot().data?.user.id).toBe(guestUser.id);
    });
    expect(first.auth.signInAnonymously.mock.calls.length + second.auth.signInAnonymously.mock.calls.length).toBe(1);
  });

  it('refuses anonymous sign-in when disabled on Supabase or using local auth', async () => {
    const supabase = supabaseClient(null);
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'supabase',
      supabaseUrl: 'https://project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnop' }),
      localClient: localClient(), createSupabase: () => supabase.client,
      fetch: vi.fn(async () => Response.json({ external: { github: false, anonymous_users: false } })) as unknown as typeof fetch,
      browserOrigin: () => 'https://motive.example' });
    await runtime.initialize();
    await Promise.resolve();
    expect(runtime.getSnapshot().anonymousEnabled).toBe(false);
    await expect(runtime.signInAnonymous()).resolves.toMatchObject({ data: null, error: expect.any(Object) });
    expect(supabase.auth.signInAnonymously).not.toHaveBeenCalled();

    const localRuntime = new BrowserAccountRuntime({ loadConfig: async () => ({ provider: 'local-better-auth' }),
      localClient: localClient(), createSupabase: vi.fn(), fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'http://127.0.0.1:4317' });
    await localRuntime.initialize();
    expect(localRuntime.getSnapshot().anonymousEnabled).toBe(false);
    await expect(localRuntime.signInAnonymous()).resolves.toMatchObject({ data: null, error: expect.any(Object) });
  });

  it('fails closed when runtime configuration cannot load and never calls local auth', async () => {
    const local = localClient();
    const runtime = new BrowserAccountRuntime({ loadConfig: async () => { throw new Error('offline'); },
      localClient: local, createSupabase: vi.fn(), fetch: vi.fn() as unknown as typeof fetch,
      browserOrigin: () => 'https://motive.example' });
    await runtime.initialize();
    expect(runtime.getSnapshot()).toMatchObject({ provider: null, isPending: false, data: null, error: expect.any(Error) });
    expect((await runtime.signInEmail({ email: 'x@example.test', password: 'password' })).error).toBeTruthy();
    expect(local.signIn.email).not.toHaveBeenCalled(); expect(local.getSession).not.toHaveBeenCalled();
  });
});
