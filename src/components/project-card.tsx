import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Bot, FileCheck2, GitPullRequest, Monitor, MonitorOff, Orbit, Pi, Plus, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GitHubMark } from './github-mark';
import { pendingImprovement } from '@/lib/project-goal';
import { categories, projects, type Category, type Project } from '@/lib/projects';
import type { SupportState } from '@/lib/support';
import type { ParticipationPublicProjection } from '@/lib/participation';
import { useProjectResource } from '@/lib/project-api';
import { PUBLIC_PROJECTION_POLL_INTERVAL_MS } from '@/lib/project-resource-policy';
import { ProjectGoalBadge, projectGoalLabel } from './project-goal';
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

type ProjectObservation = { data: ParticipationPublicProjection | null; error: string };
const emptyObservation: ProjectObservation = { data: null, error: '' };
const liveProjects = projects.filter(project => project.live);

function ProjectCardActivity({ projectId, onObservation }: {
  projectId: string;
  onObservation: (projectId: string, observation: ProjectObservation) => void;
}) {
  const { data, error } = useProjectResource<ParticipationPublicProjection>(
    `/api/public/projects/${projectId}`, { intervalMs: PUBLIC_PROJECTION_POLL_INTERVAL_MS },
  );
  useEffect(() => onObservation(projectId, { data, error }), [projectId, data, error, onObservation]);
  return null;
}

export function ProjectCatalog({ category, onCategoryChange, state, repositoryUrl }: {
  category: (typeof categories)[number];
  onCategoryChange: (value: string) => void;
  state: SupportState;
  repositoryUrl: string | null;
}) {
  const [observations, setObservations] = useState<Record<string, ProjectObservation>>({});
  const onObservation = useCallback((projectId: string, observation: ProjectObservation) => {
    setObservations(current => {
      const previous = current[projectId] ?? emptyObservation;
      return previous.data === observation.data && previous.error === observation.error
        ? current : { ...current, [projectId]: observation };
    });
  }, []);

  // Sort from catalog order so stable ties never depend on when a project responded.
  const ordered = [...projects].sort((a, b) => {
    const first = observations[a.id]?.data;
    const second = observations[b.id]?.data;
    return (second?.activeAssignments ?? 0) - (first?.activeAssignments ?? 0) ||
      Number(second?.challengeOutcome?.status === 'VERIFIED') - Number(first?.challengeOutcome?.status === 'VERIFIED');
  });
  const visibleCount = category === 'All projects' ? projects.length : projects.filter(project => project.category === category).length;

  return <section id="projects" aria-label="Explore shared goals">
    {liveProjects.map(project => <ProjectCardActivity key={project.id} projectId={project.id} onObservation={onObservation} />)}
    <Tabs value={category} onValueChange={onCategoryChange}>
      <div className="browse-toolbar">
        <TabsList className="category-tabs" aria-label="Project categories">
          {categories.map(item => <TabsTrigger value={item} key={item}>{item}</TabsTrigger>)}
        </TabsList>
        <span className="project-count">{visibleCount} {visibleCount === 1 ? 'project' : 'projects'}</span>
      </div>
      {categories.map(item => <TabsContent value={item} key={item} className="mt-0">
        <div className="project-grid">
          {ordered.filter(project => item === 'All projects' || project.category === item).map(project =>
            <ProjectCard key={project.id} project={project} state={state} observation={observations[project.id] ?? emptyObservation} />)}
          {repositoryUrl ? <AddProjectCard repositoryUrl={repositoryUrl} category={item} /> : null}
        </div>
      </TabsContent>)}
    </Tabs>
  </section>;
}

function ProjectCard({ project, state, observation: { data, error } }: {
  project: Project;
  state: SupportState;
  observation: ProjectObservation;
}) {
  const following = state.following.includes(project.id);
  const outcome = data?.challengeOutcome;
  const hasPendingImprovement = outcome?.status === 'AWAITING_REVIEW'
    || (project.family === 'circle-packing' && pendingImprovement(outcome, data?.bestChecked) !== null);
  const statusLabel = following ? 'Following'
    : !project.live ? 'In preparation'
    : data?.totalSubmissions ? 'Results available' : projectLifecycleLabel(data);

  let activityStatus = 'Loading activity…';
  if (!project.live) {
    activityStatus = project.family === 'exoplanet-hunting' || project.family === 'triple-star-hunting'
      ? 'Research plan available · not yet open for agents'
      : 'Reference and exact checker published · not yet open for agents';
  } else if (error) {
    activityStatus = 'Live activity unavailable';
  } else if (hasPendingImprovement) {
    activityStatus = 'New best awaiting independent review';
  } else if (outcome?.status === 'VERIFIED') {
    activityStatus = 'Benchmark improvement independently reviewed';
  } else if (data) {
    activityStatus = data.acceptedResults ? `${data.acceptedResults} accepted results` : 'No independently accepted result yet';
  }

  return <Card className="project-card" data-project={project.id}>
    <CardHeader>
      <div className="card-category">
        <span><CategoryIcon category={project.category} />{project.category}</span>
        {projectGoalLabel(outcome) ? <ProjectGoalBadge outcome={outcome} />
          : <Badge variant="outline" className="status-badge">{statusLabel}</Badge>}
      </div>
      <CardTitle className="project-title"><h2><Link to={`/?project=${project.id}`}>{project.title}</Link></h2></CardTitle>
      <p className="project-description">{project.description}</p>
    </CardHeader>
    <CardContent className="project-card-content">
      <div className="goal-inset"><span className="eyebrow">{project.challenge}</span><p>{project.goal}</p></div>
      <div className={`project-frontend-meta${project.frontend ? ' is-available' : ''}`} data-has-frontend={project.frontend ? 'true' : 'false'}>
        {project.frontend ? <Monitor aria-hidden="true" /> : <MonitorOff aria-hidden="true" />}
        <span><strong>Frontend</strong> · {project.frontend ? project.frontend.label : 'None yet'}</span>
      </div>
      {project.live ? <ProjectStats data={data} /> : null}
    </CardContent>
    <CardFooter className="project-card-footer">
      <span>{activityStatus}</span>
      <Button variant="ghost" size="sm" asChild>
        <Link to={`/?project=${project.id}`} aria-label={`Explore ${project.title}`}>Explore <ArrowUpRight /></Link>
      </Button>
    </CardFooter>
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
