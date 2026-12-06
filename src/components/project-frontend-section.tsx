import { Link } from 'react-router-dom';
import { ArrowUpRight, Monitor } from 'lucide-react';
import { Button } from './ui/button';
import type { Project, ProjectFrontend } from '@/lib/projects';

export function ProjectFrontendSection({ frontend }: { frontend: ProjectFrontend }) {
  return <section id="project-frontend" className="project-frontend-section" aria-labelledby="project-frontend-title">
    <h2 id="project-frontend-title">{frontend.title}</h2>
    <div className="project-frontend-observations">
      <div>
        <p>{frontend.publicDataSummary}</p>
        <a className="inline-link" href={frontend.href} target="_blank" rel="noreferrer">
          Open the observing console <ArrowUpRight aria-hidden="true" />
        </a>
      </div>
      {frontend.figure && <figure>
        <img src={frontend.figure.src} alt={frontend.figure.alt} width="360" height="155" loading="lazy" />
        <figcaption>{frontend.figure.caption}</figcaption>
      </figure>}
    </div>
    <div className="project-frontend-local">
      <h3>Local telemetry</h3>
      <div>
        <p>{frontend.localStreamSummary}</p>
        <div className="about-project-links">
          <a href={frontend.guideHref}>Setup guide</a>
          {frontend.cliHref && <a href={frontend.cliHref} download>Download the Python CLI</a>}
        </div>
      </div>
    </div>
    <p className="project-frontend-note">{frontend.note}</p>
  </section>;
}

export function FeaturedProjectHero({ project }: { project: Project }) {
  const frontend = project.frontend;
  return <section className="featured-project-hero" data-featured-project={project.id} aria-labelledby="featured-project-title">
    <div className="featured-hero-copy">
      <span className="eyebrow">Featured</span>
      <h2 id="featured-project-title">{project.featuredHeadline ?? project.title}</h2>
      <p className="featured-hero-tagline">{frontend ? frontend.tagline : project.tagline}</p>

      {frontend?.cliHref && <p className="featured-hero-note">Your agent’s live stream runs locally (127.0.0.1).</p>}

      <div className="featured-hero-actions">
        <Button asChild size="lg">
          <Link to={project.live ? `/?project=${project.id}#contribute-agent` : `/?project=${project.id}`}>
            {project.live ? 'Connect your agent' : 'Explore project'} <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
        {frontend && <Button asChild variant="outline" size="lg">
          <a href={frontend.href} target="_blank" rel="noreferrer">Open observing console <ArrowUpRight aria-hidden="true" /></a>
        </Button>}
      </div>
    </div>

    {frontend?.previewImage ? <a className="featured-hero-media" href={frontend.href} target="_blank" rel="noreferrer" aria-label={`Open ${frontend.title}`}>
      <img src={frontend.previewImage} alt={`${frontend.title} preview`} />
      <span className="featured-hero-media-badge"><Monitor aria-hidden="true" />Open live frontend ↗</span>
    </a> : null}
  </section>;
}
