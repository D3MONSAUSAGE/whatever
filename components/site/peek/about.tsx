import Link from "next/link";
import { getLocale, getT } from "@/lib/i18n/server";
import { localizedPath } from "@/lib/seo";
import { TRIAL } from "@/lib/plans";
import { PeekFinal, Icon } from "@/components/site/peek/sections";

/**
 * Founder credibility (HeyCatch quick win #2). Every fact here comes from the founder (Nov 29 2026): name, role at
 * Pekko and at a franchising company in Southern California (Chief Operations Officer, not the owner), working there since 2021, a Software Engineering
 * degree, and the founder story. No testimonials, customer numbers or achievements are stated.
 */
export const FOUNDER = {
  name: "Francisco Lopez",
  photo: { src: "/marketing/founder/francisco-lopez-720.webp", srcSet: "/marketing/founder/francisco-lopez-440.webp 440w, /marketing/founder/francisco-lopez-720.webp 720w", width: 720, height: 900 },
  square: { src: "/marketing/founder/francisco-lopez-sq-160.webp", srcSet: "/marketing/founder/francisco-lopez-sq-160.webp 1x, /marketing/founder/francisco-lopez-sq-320.webp 2x" },
} as const;

/** Home page: a short founder note that links to the About page. */
export async function PeekFounderNote() {
  const t = await getT();
  const locale = await getLocale();
  return (
    <section className="pkm-wrap pkm-sec" aria-labelledby="pkm-founder-title" data-testid="home-founder">
      <div className="pkm-card pkm-founder-note">
        <img className="pkm-founder-face" src={FOUNDER.square.src} srcSet={FOUNDER.square.srcSet} width={160} height={160} alt={t("about.photoAlt")} loading="lazy" decoding="async" />
        <div>
          <p className="pkm-eyebrow">{t("home2.founderEyebrow")}</p>
          <h2 id="pkm-founder-title" className="pkm-founder-title">{t("home2.founderTitle")}</h2>
          <p className="pkm-founder-body">{t("home2.founderBody")}</p>
          <p className="pkm-founder-sign"><b>{FOUNDER.name}</b> · {t("about.founderRole")}</p>
          <Link href={localizedPath("/about", locale)} className="pkm-link" data-testid="home-founder-link">{t("home2.founderLink")} →</Link>
        </div>
      </div>
    </section>
  );
}

/** /about and /es/about. */
export async function PeekAboutPage() {
  const t = await getT();
  return (
    <>
      <section className="pkm-wrap">
        <div className="pkm-page-head">
          <p className="pkm-eyebrow">{t("about.eyebrow")}</p>
          <h1>{t("about.title")}</h1>
          <p className="pkm-lede">{t("about.lede")}</p>
        </div>
      </section>

      <section className="pkm-wrap pkm-sec" aria-labelledby="pkm-about-founder" data-testid="about-founder">
        <div className="pkm-about-founder">
          <figure className="pkm-about-photo">
            <img src={FOUNDER.photo.src} srcSet={FOUNDER.photo.srcSet} sizes="(min-width: 900px) 360px, 88vw" width={FOUNDER.photo.width} height={FOUNDER.photo.height}
              alt={t("about.photoAlt")} fetchPriority="high" decoding="async" />
          </figure>
          <div className="pkm-about-text">
            <p className="pkm-eyebrow">{t("about.founderEyebrow")}</p>
            <h2 id="pkm-about-founder" className="pkm-h2">{FOUNDER.name}</h2>
            <p className="pkm-about-role">{t("about.founderRole")}</p>
            <p className="pkm-about-p">{t("about.founderIntro")}</p>
            <blockquote className="pkm-about-quote">
              <p>“{t("about.founderStory")}”</p>
              <p>“{t("about.founderGoal")}”</p>
              <footer>— {FOUNDER.name}</footer>
            </blockquote>
          </div>
        </div>
      </section>

      <section className="pkm-wrap pkm-sec" aria-labelledby="pkm-about-what">
        <h2 id="pkm-about-what" className="pkm-h2">{t("about.whatTitle")}</h2>
        <ul className="pkm-about-what">
          <li className="pkm-card"><Icon name="tv" /><span>{t("about.what1")}</span></li>
          <li className="pkm-card"><Icon name="phone" /><span>{t("about.what2")}</span></li>
          <li className="pkm-card"><Icon name="screens" /><span>{t("about.what3")}</span></li>
        </ul>
      </section>

      <PeekFinal title={t("mk.cta.title")} body={t("mk.cta.body", { days: TRIAL.days, screens: TRIAL.screens })} />
    </>
  );
}
