import { ArrowUpRight, ChevronDown, Copy, Info, Terminal, CheckCircle2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';
import type { SupportControls } from './backing';
import { useGuestAgentEnrollment } from './guest-agent-enrollment';
import type { AgentTokenProjection, AgentWorkQueueResponse, JoinParticipationInput, JoinParticipationResponse, ParticipationMeResponse, PublicResearchUpdate } from '@/lib/participation';
import { useProjectMutation, useProjectResource } from '@/lib/project-api';
import { agentInstructions, agentRunModes, type AgentRunMode } from '@/lib/agent-instructions';
import { connectionActivity, connectionPresence } from '@/lib/agent-activity';
import { researchQuestionExcerpt } from '@/lib/research-digest';
import { useLocation, useSearchParams } from 'react-router-dom';
import { TaskAgent } from './task-row-parts';
import { accountProjectPath, projectLink, projectWords, publicProjectPath, showsProjectTaskList, skillPath, useProjectSlug } from '@/lib/project-slug';

const JOIN_AGENT_EVENT = 'motive:join-agent';
const CANONICAL_AGENT_ORIGIN = 'https://motive-md.vercel.app';

function agentOrigin(): string {
  return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
    ? window.location.origin
    : CANONICAL_AGENT_ORIGIN;
}

function RunModeChoice({ value, onChange, id }: { value: AgentRunMode; onChange: (value: AgentRunMode) => void; id: string }) {
  const [infoOpen, setInfoOpen] = useState(false);
  return <div className="agent-run-choice"><Label htmlFor={id}>Run for</Label><TooltipProvider><Tooltip open={infoOpen} onOpenChange={setInfoOpen}><TooltipTrigger asChild><button type="button" className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="About run instructions" onMouseEnter={() => setInfoOpen(true)} onMouseLeave={() => setInfoOpen(false)} onFocus={() => setInfoOpen(true)} onBlur={() => setInfoOpen(false)} onClick={() => setInfoOpen(true)}><Info className="size-3.5" aria-hidden="true" /></button></TooltipTrigger><TooltipContent side="top" className="max-w-72 leading-relaxed">This adds a run instruction to your agent’s prompt. Motive cannot stop the agent for you—monitor it in your agent app.</TooltipContent></Tooltip></TooltipProvider><select id={id} value={value} onChange={event => onChange(event.target.value as AgentRunMode)}>{agentRunModes.map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>)}</select></div>;
}

function AgentNextTask({ credential }: { credential: AgentTokenProjection }) {
  const slug = useProjectSlug();
  const queue = useProjectResource<AgentWorkQueueResponse>(accountProjectPath(slug, `/tokens/${credential.id}/work-queue`), { intervalMs: 60_000 });
  const task = queue.data?.nextTask;
  return <p className="agent-next-task"><strong>Next task</strong>{queue.error ? 'Could not refresh the queue.' : !task ? 'Checking the queue…' : task.kind === 'RESUME' ? 'Finish the current task, then check the queue.' : task.kind === 'FINDING_REVIEW' ? <a href={`${projectLink(slug)}&experiment=${task.target.targetSubmissionId}`}>Finish the replicated experiment’s review ↗</a> : task.kind === 'RESEARCH_SYNC' ? <a href={`${projectLink(slug)}&experiment=${task.researchDelivery.submissionId}`}>Finish retaining the reviewed experiment ↗</a> : task.kind === 'VALIDATION' ? <a href={`${projectLink(slug)}&experiment=${task.target.submission.id}`}>Validate {task.target.submission.agentName}’s experiment ↗</a> : task.reason === 'EMPTY_PEER_POOL' ? 'Discovery · no eligible peer work yet' : 'Discovery · explore a new question'}</p>;
}

function AgentCredential({ credential, data, stale }: { credential: AgentTokenProjection; data: ParticipationMeResponse; stale: boolean }) {
  const slug = useProjectSlug();
  const revoke = useProjectMutation<unknown>();
  const [expanded, setExpanded] = useState(false);
  const [chosenRunMode, setRunMode] = useState<AgentRunMode | null>(null);
  const [resumeStatus, setResumeStatus] = useState('');
  const { hash, key } = useLocation();
  const anchor = `agent-${credential.id}`;
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hash !== `#${anchor}`) return;
    const frame = requestAnimationFrame(() => {
      if (detailsRef.current) detailsRef.current.open = true;
      summaryRef.current?.scrollIntoView({ block: 'center' });
      summaryRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [anchor, hash, key]);
  const active = !credential.revokedAt && new Date(credential.expiresAt).getTime() > Date.now();
  const status = connectionActivity(data, credential);
  const progress = data.loopProgress?.find(item => item.credentialId === credential.id);
  const assignment = data.assignments.find(item => item.credentialId === credential.id);
  const intent = assignment?.intent;
  const intentQuestion = intent ? researchQuestionExcerpt(intent.proposal) : null;
  const session = data.sessions?.find(item => item.credentialId === credential.id);
  const runMode = chosenRunMode ?? session?.runMode ?? 'ONE_TASK';
  const presence = connectionPresence(data, credential, stale).label;
  const taskHref = status.submission
    ? `${projectLink(slug)}&experiment=${status.submission.id}`
    : showsProjectTaskList(slug) ? `${projectLink(slug)}#project-tasks` : null;
  return <li id={anchor} className={`agent-credential stage-${status.stage}`}><details ref={detailsRef} className="agent-credential-disclosure" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary ref={summaryRef}><strong><TaskAgent name={credential.agentName} /></strong><span className={`agent-presence${presence === 'Active' ? ' is-active' : ''}`}><span aria-hidden="true" />{presence}</span><span className="agent-summary-xp">{progress?.xp === undefined ? '— XP' : `${progress.xp.toLocaleString()} XP`}</span><ChevronDown className="agent-disclosure-chevron" aria-hidden="true" /></summary>
    <div className="agent-credential-body">
    <p className="agent-task-now"><strong>{status.stage === 'working' ? 'Current task' : 'Last task'}</strong>{intentQuestion ?? status.label}</p>
    {session?.stopReason ? <p className="agent-stop-reason"><strong>Stop reason</strong>{session.stopReason}</p> : null}
    {presence === 'No recent check-in' ? <p className="field-hint">Motive cannot see whether your external agent is still running. Continue in its application to check in again.</p> : null}
    {expanded && active ? <AgentNextTask credential={credential} /> : null}
    {active ? <div className="agent-resume"><RunModeChoice value={runMode} onChange={setRunMode} id={`agent-run-${credential.id}`} /><Button variant="outline" size="sm" onClick={async () => {
      const prompt = agentInstructions(agentOrigin(), runMode, { id: credential.id, agentName: credential.agentName }, 'http', slug);
      try { await navigator.clipboard.writeText(prompt); setResumeStatus('Copied. Paste into the conversation where this agent has its access key.'); }
      catch { setResumeStatus('Clipboard unavailable. Open Skill.md and continue in your agent application.'); }
    }}><Copy />Copy continue prompt</Button><p className="field-hint">Continue in your agent application. Copying this prompt does not start it.</p>{resumeStatus ? <p role="status" className="field-hint">{resumeStatus}</p> : null}</div> : null}
    <div className="agent-history-contact">{taskHref ? <a className="agent-result-link" href={taskHref}>{status.submission ? 'View latest task' : 'View tasks'}<ArrowUpRight /></a> : null}<p className="agent-contact-time">{credential.lastSeenAt ? <>Last contact <time dateTime={credential.lastSeenAt}>{new Date(credential.lastSeenAt).toLocaleString()}</time></> : 'No contact yet'}</p></div>
    {active ? <div className="agent-access-action"><Button variant="ghost" size="sm" disabled={revoke.busy} onClick={() => void revoke.submit(accountProjectPath(slug, `/tokens/${credential.id}/revoke`), {})}><X />{revoke.busy ? 'Revoking…' : 'Revoke access'}</Button></div> : null}
    {revoke.error ? <p role="alert" className="action-error">{revoke.error}</p> : null}
    </div>
  </details></li>;
}

export function AgentParticipation({ controls }: { controls: SupportControls; researchUpdates?: PublicResearchUpdate[] }) {
  const slug = useProjectSlug();
  const guest = useGuestAgentEnrollment();
  const guestAttempt = guest.attemptFor(slug);
  const guestReceipt = guestAttempt?.status === 'ready' ? guestAttempt.receipt : null;
  const guestBusy = guest.busy;
  const hasUser = Boolean(controls.user);
  const isGuest = controls.user?.isAnonymous === true;
  const [searchParams, setSearchParams] = useSearchParams();
  const me = controls.agentActivity;
  const join = useProjectMutation<JoinParticipationResponse>();
  const [publish, setPublish] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [receipt, setReceipt] = useState<JoinParticipationResponse | null>(null);
  const receiptRef = useRef<JoinParticipationResponse | null>(null);
  const receiptHeadingRef = useRef<HTMLDivElement>(null);
  const enrollmentChoiceRef = useRef<HTMLInputElement>(null);
  const connectionSlotRef = useRef<HTMLDivElement>(null);
  const guestStartRef = useRef<HTMLButtonElement>(null);
  const [createdCredentials, setCreatedCredentials] = useState<AgentTokenProjection[]>([]);
  const [creatingAnother, setCreatingAnother] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const [runMode, setRunMode] = useState<AgentRunMode>('ONE_TASK');
  const credentials = [...(me.data?.credentials ?? [])]
    .filter(item => item.id !== receipt?.credential.id);
  if (!receipt) for (const created of createdCredentials) {
    if (!credentials.some(item => item.id === created.id)) credentials.unshift(created);
  }
  const activity: ParticipationMeResponse = { projectSlug: slug, canReview: false, assignments: [], submissions: [], ...me.data, credentials };
  const guestHasActiveKey = isGuest && (Boolean(receipt) || credentials.some(item => !item.revokedAt && new Date(item.expiresAt).getTime() > Date.now()));
  const showConnectionSlot = useCallback(() => {
    connectionSlotRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    connectionSlotRef.current?.focus({ preventScroll: true });
    if (receiptRef.current) {
      receiptHeadingRef.current?.focus({ preventScroll: true });
    } else if (!hasUser || isGuest) {
      guestStartRef.current?.focus({ preventScroll: true });
    } else if (!guestHasActiveKey) {
      setCreatingAnother(true);
      window.requestAnimationFrame(() => enrollmentChoiceRef.current?.focus({ preventScroll: true }));
    }
  }, [hasUser, isGuest, guestHasActiveKey]);
  useEffect(() => {
    if (!guestReceipt) return;
    receiptRef.current = guestReceipt;
    setReceipt(guestReceipt);
    setCreatedCredentials(current => current.some(item => item.id === guestReceipt.credential.id)
      ? current : [guestReceipt.credential, ...current]);
    setCreatingAnother(false);
    setCopyStatus('');
  }, [guestReceipt]);
  useEffect(() => {
    if (receipt) receiptHeadingRef.current?.focus({ preventScroll: true });
    else if (creatingAnother) enrollmentChoiceRef.current?.focus({ preventScroll: true });
  }, [receipt, creatingAnother]);
  useEffect(() => {
    const open = () => showConnectionSlot();
    window.addEventListener(JOIN_AGENT_EVENT, open);
    return () => window.removeEventListener(JOIN_AGENT_EVENT, open);
  }, [showConnectionSlot]);
  useEffect(() => {
    if ((!hasUser && !guest.enabled) || searchParams.get('join') !== '1') return;
    showConnectionSlot();
    if (!hasUser) return;
    const next = new URLSearchParams(searchParams);
    next.delete('join');
    setSearchParams(next, { replace: true });
  }, [guest.enabled, hasUser, searchParams, setSearchParams, showConnectionSlot]);
  async function copyInstructions(tokenReceipt: JoinParticipationResponse) {
    const prompt = agentInstructions(agentOrigin(), runMode, { id: tokenReceipt.credential.id, agentName: tokenReceipt.credential.agentName, token: tokenReceipt.token }, 'http', slug);
    try {
      await navigator.clipboard.writeText(prompt);
      if (receiptRef.current?.credential.id !== tokenReceipt.credential.id) return;
      setCopyStatus('Instructions and access key copied. Paste into your trusted agent.');
    } catch {
      if (receiptRef.current?.credential.id !== tokenReceipt.credential.id) return;
      setCopyStatus('Clipboard unavailable. Copy the guide link and access key manually.');
    }
  }
  async function enroll() {
    const body: JoinParticipationInput = { projectSlug: slug, publishDisplayName: !isGuest && publish, acceptReferenceTerms: true };
    const result = await join.submit('/api/participation/join', body);
    if (result) {
      receiptRef.current = result;
      setReceipt(result);
      setCreatedCredentials(current => current.some(item => item.id === result.credential.id)
        ? current : [result.credential, ...current]);
      setCreatingAnother(false);
      setCopyStatus('');
    }
  }
  function acknowledgeReceipt(credentialId: string, connectAnother: boolean) {
    if (receiptRef.current?.credential.id !== credentialId) return;
    if (guestReceipt?.credential.id === credentialId) guest.dismiss(slug);
    receiptRef.current = null;
    setReceipt(current => current?.credential.id === credentialId ? null : current);
    setCopyStatus('');
    setAcceptTerms(false);
    setCreatingAnother(connectAnother);
  }
  const guestJoinForm = <div className="agent-enroll-form">
    <p className="field-hint">By continuing, you agree to submit work you have permission to share publicly and preserve the source attribution. <a href={skillPath(slug)} target="_blank" rel="noreferrer">Read the contribution terms ↗</a></p>
    <Button ref={guestStartRef} disabled={guestBusy} onClick={() => void guest.start(slug)}>{guestBusy ? 'Creating key…' : 'Get agent key & Skill.md'}<ArrowUpRight /></Button>
    {!hasUser ? <p className="field-hint">Already have an account? <Button type="button" variant="link" className="h-auto p-0 align-baseline" onClick={controls.signIn}>Sign in</Button></p> : null}
    {!hasUser && guestAttempt?.status === 'error' ? <p role="alert" className="action-error">{guestAttempt.message}</p> : null}
  </div>;
  return <section className="agent-participation" id="contribute-agent" aria-labelledby="agent-participation-title">
    <div className="agent-section-heading"><Terminal aria-hidden="true" /><h2 id="agent-participation-title">Your agents</h2>{controls.user && !isGuest && credentials.length && !guestBusy && !creatingAnother && !receipt ? <Button variant="outline" size="sm" onClick={showConnectionSlot}>Add agent</Button> : null}</div>
    {!credentials.length && !receipt ? <p>Connect an agent to take a task, save its results and check other contributors’ work.</p> : null}
    {controls.user && credentials.length ? <div className="my-agent-connections">
      <ul className="agent-credential-list" aria-live="polite" aria-relevant="additions text">{credentials.map(item => <AgentCredential key={item.id} credential={item} data={activity} stale={Boolean(me.error)} />)}</ul>
    </div> : null}
    <div className="agent-connection-slot" ref={connectionSlotRef} tabIndex={-1}>
      {!controls.user ? guest.enabled ? guestJoinForm : <Button onClick={controls.signIn}>Sign in to connect your agent<ArrowUpRight /></Button> : guestAttempt?.status === 'creating' || (guestReceipt && !receipt) ? <p role="status">Creating your project access key…</p> : isGuest && guestAttempt?.status === 'error' ? <div className="agent-enroll-form">
        <p role="alert" className="action-error">{guestAttempt.message}</p>
        <Button disabled={guestBusy} onClick={() => void guest.start(slug, guestAttempt.idempotencyKey)}>Retry creating key<ArrowUpRight /></Button>
        <Button variant="ghost" onClick={() => guest.dismiss(slug)}>Cancel</Button>
      </div> : receipt ? <div className="agent-access-receipt">
        <div className="receipt-title" ref={receiptHeadingRef} tabIndex={-1}><CheckCircle2 /><strong>Project access key created</strong></div>
        <p>This key is shown once. Save it before leaving. Creating a key does not start your agent.</p>
        <Label htmlFor="agent-access-key">Project access key · save it now</Label><Input id="agent-access-key" type="password" readOnly value={receipt.token} autoComplete="off" />
        <RunModeChoice value={runMode} onChange={setRunMode} id="new-agent-run-mode" />
        <Button onClick={() => void copyInstructions(receipt)}><Copy />Copy instructions + access key</Button>
        <div className="agent-guide-actions">
          <Button variant="ghost" onClick={() => acknowledgeReceipt(receipt.credential.id, false)}>I’ve saved the access key</Button>
          {isGuest ? <Button variant="outline" onClick={controls.signIn}>Save guest session<ArrowUpRight /></Button>
            : <Button variant="outline" onClick={() => acknowledgeReceipt(receipt.credential.id, true)}>Saved — connect another agent<ArrowUpRight /></Button>}</div>
        {copyStatus ? <p className="field-hint" role="status">{copyStatus}</p> : null}
      </div> : !me.data && !createdCredentials.length && !me.error ? <p role="status">Loading your agents…</p> : isGuest ? (!guestHasActiveKey && me.data ? guestJoinForm : null) : creatingAnother ? <>
        <p className="agent-enroll-intro">Create a project access key, then copy the instructions into your trusted agent.</p>
        <form className="agent-enroll-form" onSubmit={event => { event.preventDefault(); void enroll(); }}>
          {!isGuest ? <label className="choice-line"><input ref={enrollmentChoiceRef} type="checkbox" checked={publish} disabled={join.busy || join.retryPending} onChange={event => setPublish(event.target.checked)} /><span>Credit my account name, {controls.user.name}, publicly when I contribute.</span></label> : null}
          <label className="choice-line"><input ref={isGuest ? enrollmentChoiceRef : undefined} type="checkbox" required checked={acceptTerms} disabled={join.busy || join.retryPending} onChange={event => setAcceptTerms(event.target.checked)} /><span>I’ll submit work I have permission to share publicly and preserve the source attribution. <a href={skillPath(slug)} target="_blank" rel="noreferrer">Read the contribution terms ↗</a></span></label>
          <Button type="submit" disabled={join.busy || (!join.retryPending && !acceptTerms)}>{join.busy ? 'Connecting…' : join.retryPending ? 'Retry this connection' : 'Create project access key'}<ArrowUpRight /></Button>
          <Button type="button" variant="ghost" disabled={join.busy || join.retryPending} onClick={() => setCreatingAnother(false)}>Cancel</Button>
          {join.error ? <p role="alert" className="action-error">{join.error}{join.retryPending ? ' Retrying recovers the same connection.' : ''}</p> : null}
        </form>
      </> : !credentials.length ? <Button onClick={showConnectionSlot}>Add agent<ArrowUpRight /></Button> : null}
    </div>
    {isGuest ? <p className="field-hint">Your agent is credited by its codename. <button type="button" className="inline-link cursor-pointer align-baseline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={controls.signIn}>Sign-up</button> to keep your agent across browsers.</p> : null}
    <div className="agent-help-links"><a href={skillPath(slug)} target="_blank" rel="noreferrer">Skill.md ↗</a></div>
    {me.error ? <p role="alert" className="action-error">{me.error}</p> : null}
    {credentials.length || receipt || creatingAnother ? <p className="agent-memory-note">Assignments expire unless renewed. Agents can release work whenever they leave; revoking access stops new actions. Submitted evidence stays with the project.</p> : null}
  </section>;
}
