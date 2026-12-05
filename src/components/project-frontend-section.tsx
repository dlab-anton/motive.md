import { Link } from 'react-router-dom';
import { ArrowUpRight, Globe, Monitor, Radio, Terminal } from 'lucide-react';
import { Button } from './ui/button';
import type { Project, ProjectFrontend } from '@/lib/projects';

export function ProjectFrontendSection({ frontend }: { frontend: ProjectFrontend }) {
  return <section id="project-frontend" className="project-frontend-section" aria-labelledby="project-frontend-title">
    <div className="project-frontend-layout">
      <div className="project-frontend-copy">
        <div className="project-frontend-head">
          <p className="eyebrow"><Monitor aria-hidden="true" />Official project frontend · live on motive.md</p>
          <h2 id="project-frontend-title">{frontend.title}</h2>
          <p>{frontend.tagline}</p>
        </div>
        <div className="project-frontend-actions">
          <Button asChild size="default" className="frontend-launch-btn">
            <a href={frontend.href} target="_blank" rel="noreferrer">Launch live frontend <ArrowUpRight /></a>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={frontend.guideHref} target="_blank" rel="noreferrer">Read FRONTEND.md <ArrowUpRight /></a>
          </Button>
          {frontend.cliHref ? <Button variant="ghost" size="sm" asChild>
            <a href={frontend.cliHref} download><Terminal aria-hidden="true" />Local stream CLI</a>
          </Button> : null}
        </div>
        <div className="project-frontend-planes" aria-label="Public data and local real-time stream architecture">
          <div className="frontend-plane is-public">
            <div className="frontend-plane-head"><span className="plane-dot" aria-hidden="true" /><Globe aria-hidden="true" /><strong>Public on motive.md</strong></div>
            <p>{frontend.publicDataSummary}</p>
          </div>
          <div className="frontend-plane is-local">
            <div className="frontend-plane-head"><span className="plane-dot" aria-hidden="true" /><Radio aria-hidden="true" /><strong>Local real-time stream (optional)</strong></div>
            <p>{frontend.localStreamSummary}</p>
          </div>
        </div>
      </div>

      {frontend.previewImage ? <a className="project-frontend-stage" href={frontend.href} target="_blank" rel="noreferrer" aria-label={`Launch ${frontend.title}`}>
        <img src={frontend.previewImage} alt={`${frontend.title} preview showing TESS light curves, 11×11 TPF difference image, 8-gate vetting, and BLS periodogram`} />
        <span className="project-frontend-stage-cta"><span>Open live frontend</span><ArrowUpRight aria-hidden="true" /></span>
      </a> : null}
    </div>

    <ul className="project-frontend-highlights">
      {frontend.highlights.map(item => <li key={item}>{item}</li>)}
    </ul>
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
