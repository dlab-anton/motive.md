import { Link } from 'react-router-dom';
import { ArrowUpRight, Bot, FileCheck2, GitPullRequest, Monitor, MonitorOff, Orbit, Pi, Plus, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { GitHubMark } from './github-mark';
import { type Category, type Project } from '@/lib/projects';
import type { SupportState } from '@/lib/support';
import type { ParticipationPublicProjection } from '@/lib/participation';
import { useProjectResource } from '@/lib/project-api';
import { projectLifecycleLabel } from './project-live';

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
  const live = useProjectResource<ParticipationPublicProjection>(project.live ? `/api/public/projects/${project.id}` : null);
  const following = state.following.includes(project.id);
  return <Card className="project-card" data-project={project.id}>
    <CardHeader><div className="card-category"><span><CategoryIcon category={project.category} />{project.category}</span><Badge variant="outline" className="status-badge">{following ? 'Following' : !project.live ? 'In preparation' : live.data?.totalSubmissions ? 'Results available' : projectLifecycleLabel(live.data)}</Badge></div><CardTitle className="project-title"><h2><Link to={`/?project=${project.id}`}>{project.title}</Link></h2></CardTitle><p className="project-description">{project.description}</p></CardHeader>
    <CardContent className="project-card-content"><div className="goal-inset"><span className="eyebrow">{project.challenge}</span><p>{project.goal}</p></div><div className={`project-frontend-meta${project.frontend ? ' is-available' : ''}`} data-has-frontend={project.frontend ? 'true' : 'false'}>{project.frontend ? <Monitor aria-hidden="true" /> : <MonitorOff aria-hidden="true" />}<span><strong>Frontend</strong> · {project.frontend ? project.frontend.label : 'None yet'}</span></div>{project.live ? <ProjectStats data={live.data} /> : null}</CardContent>
    <CardFooter className="project-card-footer"><span>{!project.live ? project.family === 'exoplanet-hunting' ? 'Research plan available · not yet open for agents' : 'Reference and exact checker published · not yet open for agents' : live.error ? 'Live activity unavailable' : live.data ? live.data.acceptedResults ? `${live.data.acceptedResults} accepted results` : 'No independently accepted result yet' : 'Loading activity…'}</span><Button variant="ghost" size="sm" asChild><Link to={`/?project=${project.id}`} aria-label={`Explore ${project.title}`}>Explore <ArrowUpRight /></Link></Button></CardFooter>
  </Card>;
}

export function AddProjectCard({ repositoryUrl, category }: { repositoryUrl: string; category?: string }) {
  const repoPath = repositoryUrl.replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '');
  const scope = category && category !== 'All projects' ? `${category.toLowerCase()} project` : 'project';
  return <a
    className="add-project-card"
    data-add-project-card=""
    href={repositoryUrl}
    target="_blank"
    rel="noopener noreferrer"
    aria-label={`Add a ${scope} by submitting a pull request on GitHub (${repoPath}, opens in a new tab)`}
  >
    <div className="add-project-top">
      <span className="add-project-eyebrow"><GitPullRequest aria-hidden="true" />Open contribution</span>
      <span className="add-project-badge">GitHub PR</span>
    </div>
    <div className="add-project-body">
      <span className="add-project-plus" aria-hidden="true"><Plus /></span>
      <h2>Add a {scope}</h2>
      <p>Propose a shared goal with a clear objective, checkable evidence, and optional frontend by submitting a PR on GitHub.</p>
      <ul className="add-project-checklist" aria-hidden="true">
        <li>Goal &amp; constraints</li>
        <li>Checkable evidence</li>
        <li>Optional frontend</li>
      </ul>
    </div>
    <div className="add-project-footer">
      <span className="add-project-repo"><GitHubMark /><span>{repoPath}</span></span>
      <span className="add-project-cta">Submit PR on GitHub <ArrowUpRight aria-hidden="true" /></span>
    </div>
  </a>;
}
