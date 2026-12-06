import { useState } from 'react';
import { GitHubMark } from './github-mark';
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { authClient, useAccountProvider } from '@/lib/auth-client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';


export type AccountDialogIntent = 'sign-in' | 'save-guest';

export function AuthDialog({ open, onOpenChange, intent = 'sign-in' }: {
  open: boolean; onOpenChange: (open: boolean) => void; intent?: AccountDialogIntent;
}) {
  const account = useAccountProvider();
  const isGuest = account.data?.user.isAnonymous === true;
  const [confirmationEmail, setConfirmationEmail] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup' | 'email-link'>('signin');
  const [switchAccount, setSwitchAccount] = useState(intent === 'sign-in');
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [socialBusy, setSocialBusy] = useState(false); const [guestBusy, setGuestBusy] = useState(false);
  const upgradingGuest = isGuest && !switchAccount;
  const signup = !upgradingGuest && mode === 'signup';
  const emailLink = !upgradingGuest && mode === 'email-link';
  const anyBusy = busy || socialBusy || guestBusy;
  return <Dialog open={open} onOpenChange={value => { if (!anyBusy) { onOpenChange(value); setError(''); setPassword(''); setVisible(false); if (!value) { setConfirmationEmail(''); setSwitchAccount(intent === 'sign-in'); } } }}><DialogContent className="auth-dialog"><DialogHeader><p className="eyebrow">motive.md</p><DialogTitle>{confirmationEmail ? 'Check your email.' : upgradingGuest ? 'Save your guest session.' : signup ? 'Become part of the work.' : 'Welcome back.'}</DialogTitle><DialogDescription>{confirmationEmail ? (upgradingGuest ? 'Confirm your email address to link it to this guest session.' : emailLink ? 'Open the sign-in link to access your account.' : 'Confirm your email address to finish joining Motive.') : upgradingGuest ? 'Link GitHub or an email to keep your agent keys and claim 10 welcome Motive credits.' : signup ? 'Create an account to keep your contributions and profile together.' : 'Sign in to the goals you’re helping move forward.'}</DialogDescription></DialogHeader>{confirmationEmail ? <div className="account-form" role="status"><p>Look for a {emailLink ? 'sign-in' : 'confirmation'} link at <strong>{confirmationEmail}</strong>. Open it to continue{upgradingGuest ? ' with your saved session.' : emailLink ? '.' : ', or return here to sign in after confirming.'}</p>{!emailLink ? <p className="field-hint">Your 10 welcome Motive credits will be available after you confirm{upgradingGuest ? ' your email.' : ' and sign in.'}</p> : null}<Button size="lg" onClick={() => { setConfirmationEmail(''); if (upgradingGuest || emailLink) onOpenChange(false); else setMode('signin'); }}>{upgradingGuest || emailLink ? 'Done' : 'Back to sign in'}<ArrowRight /></Button></div> : <form className="account-form" onSubmit={async event => {
    event.preventDefault(); if (anyBusy || account.isPending || !account.provider || account.error) return; setBusy(true); setError('');
    try {
      const result = upgradingGuest
        ? await authClient.upgradeEmail({ name: name.trim(), email: email.trim() })
        : signup
          ? await authClient.signUp.email({ name: name.trim(), email: email.trim(), password })
          : emailLink
            ? await authClient.signIn.emailLink(email.trim())
            : await authClient.signIn.email({ email: email.trim(), password });
      if (result.error) setError(result.error.message || 'Please check your details and try again.');
      else if (emailLink || ('requiresEmailConfirmation' in result && result.requiresEmailConfirmation)) {
        setConfirmationEmail(email.trim()); setPassword(''); setVisible(false);
      } else { setPassword(''); setVisible(false); onOpenChange(false); }
    }
    catch { setError('The account service is unavailable. Please try again.'); } finally { setBusy(false); }
  }}>
    {account.oauthProviders.includes('github') ? <>
      <Button type="button" size="lg" variant="outline" disabled={anyBusy || account.isPending || Boolean(account.error)} onClick={async () => {
        if (anyBusy) return;
        setSocialBusy(true); setError('');
        try {
          const result = upgradingGuest
            ? await authClient.linkSocial({ provider: 'github' })
            : await authClient.signIn.social({ provider: 'github' });
          if (result.error) setError(result.error.message);
        } catch { setError('GitHub sign-in could not be started. Please try again.'); }
        finally { setSocialBusy(false); }
      }}>{socialBusy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <GitHubMark />}{socialBusy ? 'Connecting to GitHub…' : upgradingGuest ? 'Link GitHub account' : 'Continue with GitHub'}</Button>
      <div className="auth-divider"><span>{upgradingGuest ? 'or link an email' : 'or use email'}</span></div>
    </> : null}
    {signup || upgradingGuest ? <div className="form-field"><Label htmlFor="account-name">Name</Label><Input id="account-name" autoComplete="name" required maxLength={60} value={name} onChange={event => setName(event.target.value)} /></div> : null}
    <div className="form-field"><Label htmlFor="account-email">Email</Label><Input id="account-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></div>
    {!upgradingGuest && !emailLink ? <div className="form-field"><Label htmlFor="account-password">Password</Label><div className="password-input"><Input id="account-password" type={visible ? 'text' : 'password'} autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 10 : 1} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} /><Button type="button" variant="ghost" size="icon" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff /> : <Eye />}</Button></div>{signup ? <p className="field-hint">At least 10 characters.</p> : null}</div> : upgradingGuest ? <p className="field-hint">We’ll email a confirmation link to upgrade this guest session in place.</p> : null}
    {error || account.error ? <p role="alert" className="form-error">{error || 'Sign-in is temporarily unavailable. Please reload to try again.'}</p> : null}
    <Button size="lg" type="submit" disabled={anyBusy || account.isPending || !account.provider || Boolean(account.error) || ((signup || upgradingGuest) && !name.trim())}>{busy ? <Loader2 className="animate-spin" /> : <ArrowRight />}{busy ? 'Please wait…' : upgradingGuest ? 'Send confirmation link' : signup ? 'Create account' : emailLink ? 'Send sign-in link' : 'Sign in'}</Button>
    {account.provider === 'supabase' && !signup && !upgradingGuest ? <Button type="button" variant="link" className="justify-self-start px-0" disabled={anyBusy} onClick={() => { setMode(emailLink ? 'signin' : 'email-link'); setError(''); setPassword(''); setVisible(false); }}>{emailLink ? 'Use a password' : 'Email me a sign-in link'}</Button> : null}
    {!isGuest && account.anonymousEnabled ? <Button type="button" size="lg" variant="ghost" disabled={anyBusy || account.isPending || Boolean(account.error)} onClick={async () => {
      if (anyBusy) return;
      setGuestBusy(true); setError('');
      try {
        const result = await authClient.signIn.anonymous();
        if (result.error) setError(result.error.message);
        else onOpenChange(false);
      } catch { setError('Guest access could not be started. Please try again.'); }
      finally { setGuestBusy(false); }
    }}>{guestBusy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}{guestBusy ? 'Starting guest session…' : 'Continue as guest'}</Button> : null}
    {isGuest ? <p className="auth-switch">{upgradingGuest ? 'Already have a Motive account?' : 'Want to keep your guest agent keys?'} <Button type="button" variant="link" disabled={anyBusy} onClick={() => { setSwitchAccount(value => !value); setMode('signin'); setError(''); setPassword(''); setVisible(false); }}>{upgradingGuest ? 'Sign in instead' : 'Save guest session'}</Button></p>
      : <p className="auth-switch">{signup ? 'Already have an account?' : 'New to motive.md?'} <Button type="button" variant="link" disabled={anyBusy} onClick={() => { setMode(signup ? 'signin' : 'signup'); setError(''); setPassword(''); setVisible(false); }}>{signup ? 'Sign in' : 'Create account'}</Button></p>}
  </form>}<p className="account-local-note">{account.provider === 'supabase' ? (account.anonymousEnabled || isGuest ? 'Every confirmed account starts with 10 Motive credits. A guest session can connect one agent per project. Link GitHub or confirm an email to claim credits.' : 'Every confirmed account starts with 10 Motive credits to support a project. These are community credits. Funding AI usage is a separate contribution.') : account.provider === 'local-better-auth' ? 'Your account includes 10 welcome Motive credits, issued once. Accounts are saved on this local instance; email verification and password recovery aren’t connected yet. Guest follows stay in this browser.' : 'Your account keeps your profile and contributions together.'}</p></DialogContent></Dialog>;
}
