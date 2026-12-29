import Link from "next/link";
import { Arrow, PeekPage } from "@/components/site/peek/shell";
import { TrialLink } from "@/components/site/marketing/home-b-client";
import { GuideArticleStructuredData } from "@/components/site/structured-data";
import { GUIDE_MODIFIED, GUIDE_PUBLISHED, GUIDES } from "@/lib/guides";
import { localizedPath, type GuidePath } from "@/lib/seo";
import type { Locale } from "@/lib/i18n/locales";

/**
 * Public SEO setup guide page rendered inside the live Peek marketing shell (cream #FFF8EC, purple #4A2FBD, yellow #FFC53D).
 * Includes Article JSON-LD, verified product screenshots, device compatibility cards, and tracked CTAs.
 */
export function PeekGuidePage({ path, locale }: { path: GuidePath; locale: Locale }) {
  const g = GUIDES[path][locale];
  const relatedUrl = localizedPath(g.relatedHref, locale);

  return (
    <PeekPage base={path}>
      <GuideArticleStructuredData
        path={path}
        locale={locale}
        headline={g.h1}
        description={g.metaDescription}
        datePublished={GUIDE_PUBLISHED}
        dateModified={GUIDE_MODIFIED}
        image={g.heroImage}
      />

      <article className="pkm-guide">
        {/* Hero */}
        <section className="pkm-wrap">
          <div className="pkm-page-head pkm-guide-head">
            <p className="pkm-eyebrow">{g.eyebrow}</p>
            <h1 data-testid="guide-h1">{g.h1}</h1>
            <p className="pkm-lede" data-testid="guide-definition">{g.definition}</p>
            <div className="pkm-cta-zone">
              <TrialLink
                href={g.heroCtaHref}
                location="hero"
                className="pkm-cta pkm-cta-block"
                testId="guide-hero-cta"
              >
                {g.heroCtaLabel}
                <Arrow />
              </TrialLink>
              <p className="pkm-trial">{g.heroCtaNote}</p>
            </div>
          </div>
        </section>

        {/* Practical business use cases (General setup guide) */}
        {g.useCases && g.useCases.length > 0 ? (
          <section className="pkm-wrap pkm-sec" aria-labelledby="guide-usecases-title">
            <h2 id="guide-usecases-title" className="pkm-h2">{g.useCasesHeading}</h2>
            {g.useCasesIntro ? <p className="pkm-lede">{g.useCasesIntro}</p> : null}
            <div className="pkm-guide-grid pkm-guide-grid-2">
              {g.useCases.map((u) => (
                <div key={u.title} className="pkm-card pkm-guide-card">
                  <span className="pkm-guide-badge">{u.badge}</span>
                  <h3 className="pkm-guide-h3">{u.title}</h3>
                  <p className="pkm-muted">{u.body}</p>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Step-by-step walkthrough */}
        <section className="pkm-wrap pkm-sec" aria-labelledby="guide-steps-title">
          <h2 id="guide-steps-title" className="pkm-h2">{g.stepsHeading}</h2>
          <p className="pkm-lede">{g.stepsIntro}</p>
          <ol className="pkm-guide-steps">
            {g.steps.map((step) => (
              <li key={step.number} className="pkm-card pkm-guide-step">
                <div className="pkm-guide-step-copy">
                  <span className="pkm-guide-num" aria-hidden="true">{step.number}</span>
                  <h3 className="pkm-guide-h3">{step.title}</h3>
                  <p className="pkm-muted">{step.body}</p>
                  {step.bullets && step.bullets.length > 0 ? (
                    <ul className="pkm-facts pkm-guide-bullets">
                      {step.bullets.map((b) => (
                        <li key={b} className="pkm-check">{b}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                {step.image ? (
                  <div className="pkm-guide-media">
                    {[step.image, ...(step.extraImages ?? [])].map((image) => {
                      const portrait = image.height > image.width && image.src.includes("/phone-");
                      return (
                        <figure key={image.src} className={`pkm-guide-figure${portrait ? " is-phone" : ""}`}>
                          <div className="pkm-shot">
                            <img
                              src={image.src}
                              alt={image.alt}
                              width={image.width}
                              height={image.height}
                              loading="lazy"
                              decoding="async"
                            />
                          </div>
                          <figcaption className="pkm-guide-caption">{image.caption}</figcaption>
                        </figure>
                      );
                    })}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </section>

        {/* Device compatibility */}
        <section className="pkm-wrap pkm-sec" aria-labelledby="guide-devices-title">
          <h2 id="guide-devices-title" className="pkm-h2">{g.devicesHeading}</h2>
          <p className="pkm-lede">{g.devicesIntro}</p>
          <div className="pkm-guide-grid pkm-guide-grid-3">
            {g.devices.map((d) => (
              <div key={d.title} className="pkm-card pkm-guide-card">
                <span className="pkm-guide-badge pkm-guide-badge-yellow">{d.badge}</span>
                <h3 className="pkm-guide-h3">{d.title}</h3>
                <p className="pkm-muted"><strong>{d.when}</strong></p>
                <p className="pkm-muted">{d.how}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Cross-link to companion guide */}
        <section className="pkm-wrap pkm-sec" aria-labelledby="guide-related-title">
          <div className="pkm-card pkm-guide-related">
            <div>
              <h2 id="guide-related-title" className="pkm-guide-h3">{g.relatedHeading}</h2>
              <p className="pkm-muted">{g.relatedBody}</p>
            </div>
            <Link href={relatedUrl} className="pkm-btn-line pkm-guide-related-link" data-testid="guide-related-link">
              {g.relatedLinkLabel} →
            </Link>
          </div>
        </section>

        {/* Final CTA */}
        <section className="pkm-wrap pkm-sec" aria-labelledby="guide-final-title">
          <div className="pkm-final">
            <h2 id="guide-final-title">{g.finalTitle}</h2>
            <p>{g.finalBody}</p>
            <div className="pkm-cta-zone">
              <TrialLink
                href={g.finalCtaHref}
                location="final"
                className="pkm-cta pkm-cta-yellow"
                testId="guide-final-cta"
              >
                {g.finalCtaLabel}
                <Arrow />
              </TrialLink>
            </div>
          </div>
        </section>
      </article>
    </PeekPage>
  );
}
