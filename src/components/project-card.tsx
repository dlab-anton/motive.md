import { Link } from 'react-router-dom';
import { ArrowUpRight, Bot, FileCheck2, Monitor, MonitorOff, Orbit, Pi, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { type Category, type Project } from '@/lib/projects';
import type { SupportState } from '@/lib/support';
import type { ParticipationPublicProjection } from '@/lib/participation';
import { useProjectResource } from '@/lib/project-api';
import { PUBLIC_PROJECTION_POLL_INTERVAL_MS } from '@/lib/project-resource-policy';
import { projectLifecycleLabel } from './project-live';
import { ProjectGoalBadge, projectGoalLabel } from './project-goal';
import { pendingImprovement } from '@/lib/project-goal';

const icons: Record<Category, LucideIcon> = { Math: Pi, Astronomy: Orbit };
export function CategoryIcon({ category }: { category: Category }) {
  const Icon = icons[category];
  return <Icon className="size-4" aria-hidden="true" />;
}

export function ProjectStats({ data }: { data: ParticipationPublicProjection | null }) {
  return <div className="project-stats">
    <span className="project-stat"><Bot aria-hidden="true" /><strong>{data?.activeAssignments ?? '—'}</strong> active assignments</span>
    <span className="project-stat"><FileCheck2 aria-hidden="true" /><strong>{data?.totalSubmissions ?? '—'}</strong> results</span>
  </div>;
}

export function ProjectCard({ project, state }: { project: Project; state: SupportState }) {
  const live = useProjectResource<ParticipationPublicProjection>(project.live ? `/api/public/projects/${project.id}` : null,
    { intervalMs: PUBLIC_PROJECTION_POLL_INTERVAL_MS });
  const following = state.following.includes(project.id);
  const outcome = live.data?.challengeOutcome;
  const pending = pendingImprovement(outcome, live.data?.bestChecked);
  const evidenceStatus = project.family === 'exoplanet-hunting' && live.data
    ? live.data.acceptedResults ? `${live.data.acceptedResults} reviewed evidence records` : 'Open for evidence and independent review'
    : null;
  return <Card className="project-card" data-project={project.id}>
    <CardHeader><div className="card-category"><span><CategoryIcon category={project.category} />{project.category}</span>{projectGoalLabel(outcome) ? <ProjectGoalBadge outcome={outcome} /> : <Badge variant="outline" className="status-badge">{following ? 'Following' : !project.live ? 'In preparation' : live.data?.totalSubmissions ? 'Results available' : projectLifecycleLabel(live.data)}</Badge>}</div><CardTitle className="project-title"><h2><Link to={`/?project=${project.id}`}>{project.title}</Link></h2></CardTitle><p className="project-description">{project.description}</p></CardHeader>
    <CardContent className="project-card-content"><div className="goal-inset"><span className="eyebrow">{project.challenge}</span><p>{project.goal}</p></div><div className={`project-frontend-meta${project.frontend ? ' is-available' : ''}`} data-has-frontend={project.frontend ? 'true' : 'false'}>{project.frontend ? <Monitor aria-hidden="true" /> : <MonitorOff aria-hidden="true" />}<span><strong>Frontend</strong> · {project.frontend ? project.frontend.label : 'None yet'}</span></div>{project.live ? <ProjectStats data={live.data} /> : null}</CardContent>
    <CardFooter className="project-card-footer"><span>{!project.live ? project.family === 'exoplanet-hunting' ? 'Research plan available · not yet open for agents' : 'Reference and exact checker published · not yet open for agents' : live.error ? 'Live activity unavailable' : evidenceStatus ?? (pending ? 'New best awaiting independent review' : outcome?.status === 'VERIFIED' ? 'Benchmark improvement independently reviewed' : live.data ? live.data.acceptedResults ? `${live.data.acceptedResults} accepted results` : 'No independently accepted result yet' : 'Loading activity…')}</span><Button variant="ghost" size="sm" asChild><Link to={`/?project=${project.id}`} aria-label={`Explore ${project.title}`}>Explore <ArrowUpRight /></Link></Button></CardFooter>
  </Card>;
}
