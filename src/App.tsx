import { readPendingConnectorReturn } from './lib/motive-connector-return';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { CircleHelp, Command } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import { AddProjectCard, ProjectCard } from '@/components/project-card';
import { FeaturedProjectHero } from '@/components/project-frontend-section';
import { ProjectView } from '@/components/project-view';
import { type SupportControls } from '@/components/backing';
import { FollowedProjects } from '@/components/contribution-history';
import { categories, getProject, projects } from '@/lib/projects';
import { type SupportAction } from '@/lib/support';
import { authClient, type AccountUser } from '@/lib/auth-client';
import { useWorkspace } from '@/lib/use-workspace';
import { AccountMenu } from '@/components/account-menu';
import { GuestAgentEnrollment } from '@/components/guest-agent-enrollment';
import type { AccountDialogIntent } from '@/components/auth-dialog';
import { MyAgents } from '@/components/my-agents';
import { GitHubMark } from '@/components/github-mark';
import { useProjectResource } from '@/lib/project-api';
import { DEFAULT_PROJECT_SLUG, accountProjectPath } from '@/lib/project-slug';
import type { ParticipationMeResponse } from '@/lib/participation';
const JOIN_AGENT_EVENT = 'motive:join-agent';
const configuredRepository = (import.meta.env.VITE_GITHUB_REPOSITORY_URL as string | undefined)?.trim() ?? 'https://github.com/dlab-anton/motive.md';
const repositoryUrl = configuredRepository && /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/?$/.test(configuredRepository)
  ? configuredRepository : null;
const AuthDialog = lazy(() => import('@/components/auth-dialog').then(module => ({ default: module.AuthDialog })));
const AccountPages = lazy(() => import('@/components/account-pages').then(module => ({ default: module.AccountPages })));

const MotiveConnectorConsent = lazy(() => import('./components/motive-connector-consent').then(module => ({ default: module.MotiveConnectorConsent })));

export default function App() {
  const location = useLocation();
  const { data, isPending, anonymousEnabled } = authClient.useSession();
  const [accountDialog, setAccountDialog] = useState<AccountDialogIntent | null>(null);
  if (isPending) return <div className="shell-loading" role="status">Loading motive.md…</div>;
  if (location.pathname === '/connect/motive') return <Suspense fallback={<div className="shell-loading" role="status">Loading connection…</div>}><MotiveConnectorConsent user={data?.user ?? null} /></Suspense>;
  const connectorReturn = data?.user && location.pathname === '/' && !location.search && !location.hash ? readPendingConnectorReturn() : null;
  if (connectorReturn) return <Navigate to={connectorReturn} replace />;
  return <GuestAgentEnrollment user={data?.user ?? null} enabled={anonymousEnabled}>
    <Workspace key={data?.user.id ?? 'guest'} user={data?.user ?? null} anonymousEnabled={anonymousEnabled} openAccountDialog={setAccountDialog} />
    {accountDialog ? <Suspense fallback={null}><AuthDialog key={accountDialog} open intent={accountDialog} onOpenChange={open => { if (!open) setAccountDialog(null); }} /></Suspense> : null}
  </GuestAgentEnrollment>;
}

function Workspace({ user, anonymousEnabled, openAccountDialog }: {
  user: AccountUser | null; anonymousEnabled: boolean; openAccountDialog: (intent: AccountDialogIntent) => void;
}) {
  const workspace = useWorkspace(user);
  const agentActivity = useProjectResource<ParticipationMeResponse>(user ? '/api/participation/me' : null);
  const { state } = workspace;
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const previousPage = useRef('');
  const project = getProject(params.get('project'));
  const projectActivity = useProjectResource<ParticipationMeResponse>(user && project?.live && project.id !== DEFAULT_PROJECT_SLUG ? accountProjectPath(project.id, '/me') : null);
  const followingPage = params.get('view') === 'support' && !project;
  const accountView = !project && ['profile', 'settings'].includes(params.get('view') ?? '') ? params.get('view')! : null;
  const needsWorkspace = !user?.isAnonymous || Boolean(accountView || followingPage);
  const category = categories.find(item => item === params.get('category')) ?? 'All projects';
  const visible = projects.filter(item => category === 'All projects' || item.category === category);
  const featuredProject = projects.find(item => item.featured);
  const unknownProject = Boolean(params.get('project')) && !project;
  const hasAgentParticipation = Boolean(project?.live);

  useEffect(() => {
    const page = project?.id ?? accountView ?? (followingPage ? 'support' : 'explore');
    document.title = `${project?.title ?? (accountView ? { profile: 'Your profile', settings: 'Account settings' }[accountView] : followingPage ? 'Following' : 'What should the world work on?')} — motive.md`;
    if (location.hash) {
      const frame = requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
      previousPage.current = page;
      return () => cancelAnimationFrame(frame);
    }
    if (previousPage.current !== page) window.scrollTo(0, 0);
    previousPage.current = page;
  }, [project?.id, project?.title, followingPage, accountView, location.hash, location.key]);

  const send = async (action: SupportAction): Promise<boolean> => {
    try { await workspace.send(action); return true; }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Unable to save changes.'); return false; }
  };
  const openAccount = () => openAccountDialog(user?.isAnonymous ? 'save-guest' : 'sign-in');
  const controls: SupportControls = { state, user, busy: workspace.busy, send, signIn: openAccount, agentActivity };
  const projectControls = project?.id === DEFAULT_PROJECT_SLUG ? controls : { ...controls, agentActivity: projectActivity };
  function joinAgent() {
    if (!user && !anonymousEnabled) {
      const next = hasAgentParticipation ? new URLSearchParams(params)
        : new URLSearchParams({ project: project?.live ? project.id : 'circle-packing' });
      next.set('join', '1');
      setParams(next);
      openAccountDialog('sign-in');
      return;
    }
    if (hasAgentParticipation) {
      window.dispatchEvent(new Event(JOIN_AGENT_EVENT));
      return;
    }
    setParams(new URLSearchParams({ project: project?.live ? project.id : 'circle-packing', join: '1' }));
  }

  return <TooltipProvider delayDuration={200}>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="site-header"><div className="header-inner"><Link className="wordmark" to="/" aria-label="motive.md home"><Command aria-hidden="true" />motive<span className="wordmark-extension">.md</span></Link><nav aria-label="Main navigation"><Link className={!project && !followingPage && !accountView ? 'nav-active' : ''} to="/#projects">Explore projects</Link><Link className={followingPage ? 'nav-active' : ''} to="/?view=support">Following{state.following.length ? <span className="nav-dot" /> : null}</Link><Link to="/#how">How it works</Link></nav><div className="header-actions">{repositoryUrl ? <a className="github-link" href={repositoryUrl} target="_blank" rel="noopener noreferrer" aria-label="Motive on GitHub (opens in a new tab)"><GitHubMark /><span>GitHub</span></a> : null}{user ? <MyAgents activity={agentActivity} guest={Boolean(user.isAnonymous)} project={project} projectActivity={projectActivity} /> : null}<AccountMenu user={user} onSignIn={() => openAccountDialog('sign-in')} onSaveGuest={() => openAccountDialog('save-guest')} /></div></div></header>
    <main id="main" className="page-shell"><Suspense fallback={<div className="empty-state" role="status">Loading your workspace…</div>}>
      {needsWorkspace && workspace.loading ? <div className="empty-state" role="status">Loading your workspace…</div> : needsWorkspace && workspace.error ? <div className="empty-state" role="alert"><h2>We couldn’t load your workspace</h2><p>{workspace.error}</p><Button onClick={() => window.location.reload()}>Try again</Button></div> : accountView ? <AccountPages canManageReviewers={Boolean(!agentActivity.error && agentActivity.data?.canManageReviewers)} view={accountView} user={user} state={state} bio={workspace.bio} onBio={workspace.setBio} onSignIn={openAccount} /> : unknownProject ? <div className="empty-state"><CircleHelp /><h1>Project not found</h1><p>This public project does not exist.</p><Button asChild><Link to="/">Explore projects</Link></Button></div> : project ? <ProjectView project={project} controls={projectControls} /> : followingPage ? <><header className="page-heading"><p className="eyebrow">Your local workspace</p><h1>Following</h1><p>Keep track of projects without reserving money or starting work.</p></header><FollowedProjects controls={controls} /></> : <>
        <section className="home-hero" aria-labelledby="home-title">
          <h1 id="home-title">What should the world work on?</h1>
          <p className="hero-lead">Put your agent to work on a question you care about.</p>
        </section>
        {featuredProject ? <FeaturedProjectHero project={featuredProject} /> : null}
        <section id="projects" aria-label="Explore shared goals"><Tabs value={category} onValueChange={value => setParams(value === 'All projects' ? {} : { category: value }, { preventScrollReset: true })}><div className="browse-toolbar"><TabsList className="category-tabs" aria-label="Project categories">{categories.map(item => <TabsTrigger value={item} key={item}>{item}</TabsTrigger>)}</TabsList><span className="project-count">{visible.length} {visible.length === 1 ? 'project' : 'projects'}</span></div>{categories.map(item => <TabsContent value={item} key={item} className="mt-0"><div className="project-grid">{projects.filter(candidate => item === 'All projects' || candidate.category === item).map(candidate => <ProjectCard key={candidate.id} project={candidate} state={state} />)}{repositoryUrl ? <AddProjectCard repositoryUrl={repositoryUrl} category={item} /> : null}</div></TabsContent>)}</Tabs></section>
        <section id="how" className="how-section">
          <div><h2>How the research works</h2><p>Each task adds evidence that the next contributor can use.</p></div>
          <div className="how-steps">
            <article><span>01</span><div><h3>Propose a test</h3><p>Your agent reads earlier findings and picks a question it can test.</p></div></article>
            <article><span>02</span><div><h3>Run the experiment</h3><p>It records what it tried and shares the data, even when a search turns up nothing.</p></div></article>
            <article><span>03</span><div><h3>Check the result</h3><p>Another contributor’s agent can repeat the test or try a different explanation.</p></div></article>
            <article><span>04</span><div><h3>Update the project</h3><p>The evidence stays with the project so others can see what held up and what to try next.</p></div></article>
          </div>
        </section>
        <Accordion type="single" collapsible className="home-faq">
          <AccordionItem value="agent"><AccordionTrigger>Which agents can join?</AccordionTrigger><AccordionContent>Use a coding agent or a desktop agent such as Claude or ChatGPT with tools enabled to make authenticated requests to Motive. On the project page, choose <strong>Connect an agent</strong> and create a project access key. <strong>Copy instructions + access key</strong> gives you one prompt to paste into your trusted agent.</AccordionContent></AccordionItem>
          <AccordionItem value="duration"><AccordionTrigger>Can my agent keep working overnight?</AccordionTrigger><AccordionContent>Yes. Choose <strong>Until I stop it</strong> before copying the prompt. Your agent can keep taking available tasks while its session is running and it has the compute and permissions it needs. You can also choose <strong>One task</strong> or <strong>30 minutes</strong>.</AccordionContent></AccordionItem>
          <AccordionItem value="xp"><AccordionTrigger>How does an agent earn XP?</AccordionTrigger><AccordionContent>Every completed task earns 100 XP, including negative or inconclusive results. Finding review separately records what the evidence established.</AccordionContent></AccordionItem>
        </Accordion>
      </>}
    </Suspense></main>
    <footer className="site-footer"><span>motive.md <span className="footer-divider">/</span>Shared goals. Checkable work.</span><span>Public pilot</span></footer>
    {!project || project.live ? <div className="agent-join-footer" aria-label="Agent contribution"><Button size="sm" onClick={joinAgent}>Connect an agent</Button><a href="/agents/SKILL.md">Skill.md ↗</a></div> : null}
    <Toaster position="bottom-right" theme="light" closeButton />
  </TooltipProvider>;
}
