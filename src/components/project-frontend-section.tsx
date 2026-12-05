import { Link } from 'react-router-dom';
import { ArrowUpRight, Globe, Monitor, Radio } from 'lucide-react';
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
      <div className="featured-hero-eyebrow">
        <span className="plane-dot" aria-hidden="true" />
        <span>Featured project · {frontend ? frontend.label : project.category}</span>
      </div>
      <h2 id="featured-project-title">{project.title}</h2>
      <p className="featured-hero-tagline">{frontend ? frontend.tagline : project.tagline}</p>

      {frontend ? <div className="featured-hero-planes">
        <span className="featured-plane-pill is-public"><Globe aria-hidden="true" />Public TESS data &amp; fleet live on motive.md</span>
        <span className="featured-plane-pill is-local"><Radio aria-hidden="true" />Real-time agent stream runs locally (127.0.0.1)</span>
      </div> : null}

      <div className="featured-hero-actions">
        {frontend ? <Button asChild size="lg" className="frontend-launch-btn">
          <a href={frontend.href} target="_blank" rel="noreferrer">Launch live frontend <ArrowUpRight /></a>
        </Button> : null}
        <Button variant={frontend ? 'outline' : 'default'} size="lg" asChild>
          <Link to={`/?project=${project.id}`}>Explore project <ArrowUpRight /></Link>
        </Button>
      </div>
    </div>

    {frontend?.previewImage ? <a className="featured-hero-media" href={frontend.href} target="_blank" rel="noreferrer" aria-label={`Open ${frontend.title}`}>
      <img src={frontend.previewImage} alt={`${frontend.title} preview`} />
      <span className="featured-hero-media-badge"><Monitor aria-hidden="true" />Open live frontend ↗</span>
    </a> : null}
  </section>;
}
