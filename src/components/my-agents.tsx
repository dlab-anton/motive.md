import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Plus, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import type { ParticipationMeResponse } from '@/lib/participation';
import { connectionActivity, connectionPresence } from '@/lib/agent-activity';
import { DEFAULT_PROJECT_SLUG, accountProjectPath, projectLink } from '@/lib/project-slug';
import { useProjectResource } from '@/lib/project-api';
import { projects, type Project } from '@/lib/projects';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu';

type AgentActivity = { data: ParticipationMeResponse | null; error: string };
const liveProjects = projects.filter(project => project.live);

function ProjectAgents({ project, activity, onNavigate }: { project: Project; activity?: AgentActivity; onNavigate: () => void }) {
  const resource = useProjectResource<ParticipationMeResponse>(activity ? null : accountProjectPath(project.id, '/me'));
  const { data, error } = activity ?? resource;
  const ownCredentials = data?.credentials.filter(credential => credential.projectSlug === project.id) ?? [];
  const now = Date.now();
  const canConnect = Boolean(data && !error && !ownCredentials.some(credential => !credential.revokedAt && Date.parse(credential.expiresAt) > now));
  return <DropdownMenuGroup aria-label={project.title}>
    <DropdownMenuLabel className="text-xs text-muted-foreground">{project.title}</DropdownMenuLabel>
    {error ? <p className="px-1.5 py-1 text-xs text-muted-foreground" role="status">Agent status unavailable.</p> : null}
    {!data && !error ? <p className="px-1.5 py-1 text-xs text-muted-foreground" role="status">Checking agents…</p> : null}
    {data && !error && !ownCredentials.length ? <p className="px-1.5 py-1 text-xs text-muted-foreground">No agents connected.</p> : null}
    {data ? ownCredentials.map(credential => <DropdownMenuItem asChild key={credential.id} onSelect={onNavigate}>
      <Link to={projectLink(project.id, `#agent-${credential.id}`)} className="min-w-0 justify-between">
        <span className="min-w-0 break-words">{credential.agentName}</span>
        <small className="shrink-0 text-xs text-muted-foreground">{connectionPresence(data, credential, Boolean(error), now).label}</small>
      </Link>
    </DropdownMenuItem>) : null}
    {canConnect ? <DropdownMenuItem asChild onSelect={onNavigate}>
      <Link aria-label={`Connect an agent to ${project.title}`} to={projectLink(project.id, '&join=1#contribute-agent')}>
        <Plus aria-hidden="true" />Connect an agent
      </Link>
    </DropdownMenuItem> : null}
  </DropdownMenuGroup>;
}

export function MyAgents({ activity, guest, project, projectActivity }: {
  activity: AgentActivity; guest: boolean; project?: Project; projectActivity: AgentActivity;
}) {
  const [open, setOpen] = useState(false);
  const navigating = useRef(false);
  const previous = useRef<Map<string, {stage:string; cycles:number | undefined}> | null>(null);
  const states = activity.data?.credentials.map(credential => connectionPresence(activity.data!, credential, Boolean(activity.error))) ?? [];
  useEffect(() => {
    if (!activity.data || activity.error) return;
    const next = new Map<string, {stage:string; cycles:number | undefined}>();
    for (const credential of activity.data.credentials) {
      const { stage } = connectionActivity(activity.data, credential);
      const cycles = activity.data.loopProgress?.find(item => item.credentialId === credential.id)?.completedCycles;
      next.set(credential.id, {stage, cycles});
      const prior = previous.current?.get(credential.id);
      if (prior && cycles !== undefined && prior.cycles !== undefined && cycles > prior.cycles) {
        toast(`${credential.agentName} completed a task`, {description:'Its checked result and assessment are ready to read.'});
      } else if (prior && prior.stage !== stage && (['working', 'submitted'].includes(stage)
        || prior.stage === 'waiting' && ['connected', 'capacity_waiting'].includes(stage))) {
        toast(stage === 'working' ? `${credential.agentName} started an assignment` : stage === 'submitted'
          ? `${credential.agentName} returned a result` : `${credential.agentName} has connected`,
        { description: stage === 'capacity_waiting' ? 'It is waiting for checking capacity before taking new work.' : 'See My agents for its latest recorded progress.' });
      }
    }
    previous.current = next;
  }, [activity.data, activity.error]);
  const working = states.filter(item => item.kind === 'ACTIVE').length;
  const paused = states.filter(item => item.kind === 'PAUSED').length;
  const waiting = states.filter(item => item.kind === 'READY').length;
  const label = activity.error ? 'Status unavailable' : !activity.data ? 'Checking…' : working ? `${working} active${paused ? ` · ${paused} paused` : ''}`
    : paused ? `${paused} paused` : waiting ? `${waiting} ready to start` : states.length ? 'No recent activity' : '';
  if (guest) {
    return <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button className={`my-agents-link${working && !activity.error ? ' has-work' : ''}`} type="button">
          <Terminal aria-hidden="true" /><span>My agents</span><ChevronDown aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-72 max-w-[calc(100vw-1rem)]"
        onCloseAutoFocus={event => {
          if (navigating.current) event.preventDefault();
          navigating.current = false;
        }}>
        {open ? liveProjects.map(item => <ProjectAgents key={item.id} project={item}
          activity={item.id === DEFAULT_PROJECT_SLUG ? activity : item.id === project?.id ? projectActivity : undefined}
          onNavigate={() => { navigating.current = true; }} />) : null}
      </DropdownMenuContent>
    </DropdownMenu>;
  }
  return <Link className={`my-agents-link${working && !activity.error ? ' has-work' : ''}`} to="/?project=circle-packing#contribute-agent"
    aria-label={`My agents${label ? ` · ${label}` : ''}`}><Terminal aria-hidden="true" /><span>My agents{label ? <small>{label}</small> : null}</span></Link>;
}
