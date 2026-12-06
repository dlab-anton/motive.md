import { Link, useNavigate } from 'react-router-dom';
import { LogIn, LogOut, Settings2, UserPlus, UserRound, Heart } from 'lucide-react';
import { toast } from 'sonner';
import { authClient, type AccountUser } from '@/lib/auth-client';
import { Avatar, AvatarFallback } from './ui/avatar';
import { Button } from './ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'M';
export function AccountMenu({ user, onSignIn, onSaveGuest }: { user: AccountUser | null; onSignIn: () => void; onSaveGuest: () => void }) {
  const navigate = useNavigate();
  async function signOut() {
    try {
      const wasGuest = Boolean(user?.isAnonymous);
      const result = await authClient.signOut();
      if (result.error) throw new Error(result.error.message || 'Could not sign out.');
      navigate('/'); toast(wasGuest ? 'Guest session ended' : 'Signed out', { description: wasGuest ? 'Start a new guest session or sign in anytime.' : 'Your profile and followed projects are saved.' });
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not sign out. Please try again.'); }
  }
  if (!user) return <Button className="sign-in-trigger" variant="ghost" onClick={onSignIn}>Sign in</Button>;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      {user.isAnonymous
        ? <Button variant="ghost" className="sign-in-trigger" aria-label="Open account menu">Guest</Button>
        : <Button variant="ghost" className="account-trigger" aria-label="Open account menu"><Avatar className="size-8"><AvatarFallback>{initials(user.name)}</AvatarFallback></Avatar></Button>}
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="account-dropdown">
      <DropdownMenuLabel><strong>{user.name}</strong><span>{user.isAnonymous ? 'Guest session (this browser)' : user.email}</span></DropdownMenuLabel>
      <DropdownMenuSeparator />
      {user.isAnonymous ? <>
        <DropdownMenuItem onSelect={onSignIn}><LogIn />Sign in to an existing account</DropdownMenuItem>
        <DropdownMenuItem onSelect={onSaveGuest}><UserPlus />Save guest account</DropdownMenuItem>
      </> : null}
      {[[UserRound, 'Your profile', 'profile'], [Heart, 'Following', 'support'], [Settings2, 'Account settings', 'settings']].map(([Icon, label, view]) => {
        const Glyph = Icon as typeof UserRound;
        return <DropdownMenuItem asChild key={String(view)}><Link to={`/?view=${view}`}><Glyph />{String(label)}</Link></DropdownMenuItem>;
      })}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => void signOut()}><LogOut />{user.isAnonymous ? 'End guest session' : 'Sign out'}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}
