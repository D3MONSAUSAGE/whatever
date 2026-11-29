import type { Metadata } from "next";
import { PublicPage } from "@/components/public-page";
import { marketingPeek } from "@/lib/home-variant";
import { PeekPage } from "@/components/site/peek/shell";
import { FOUNDER, PeekAboutPage } from "@/components/site/peek/about";
import { AboutStructuredData } from "@/components/site/structured-data";
import { TrialCta } from "@/components/site/sections";
import { getLocale, getT } from "@/lib/i18n/server";
import { marketingMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const [t, locale] = [await getT(), await getLocale()];
  return marketingMetadata({ path: "/about", locale, title: t("about.metaTitle"), description: t("about.metaDescription") });
}

/** About Pekko and its founder (HeyCatch quick win #2). /es/about through the Spanish marketing rewrite. */
export default async function About() {
  const t = await getT();
  const locale = await getLocale();
  if (marketingPeek()) {
    return (
      <PeekPage base="/about">
        <AboutStructuredData locale={locale} t={t} />
        <PeekAboutPage />
      </PeekPage>
    );
  }
  // Option B rollback site: the same facts in its dark shell.
  return (
    <PublicPage bare theme="dark">
      <AboutStructuredData locale={locale} t={t} />
      <section className="px-5 pt-16 md:pt-24 pb-10 mx-auto max-w-3xl">
        <p className="mk-eyebrow">{t("about.eyebrow")}</p>
        <h1 className="mt-4 text-4xl md:text-5xl font-extrabold tracking-tight text-balance">{t("about.title")}</h1>
        <p className="mt-5 text-muted text-lg">{t("about.lede")}</p>
        <div className="mt-10 grid gap-6 md:grid-cols-[220px_1fr] items-start" data-testid="about-founder">
          <img src={FOUNDER.photo.src} srcSet={FOUNDER.photo.srcSet} sizes="220px" width={FOUNDER.photo.width} height={FOUNDER.photo.height} alt={t("about.photoAlt")} className="rounded-2xl w-full h-auto" />
          <div>
            <p className="mk-eyebrow">{t("about.founderEyebrow")}</p>
            <h2 className="mt-2 text-2xl font-bold">{FOUNDER.name}</h2>
            <p className="text-muted mt-1">{t("about.founderRole")}</p>
            <p className="mt-4">{t("about.founderIntro")}</p>
            <p className="mt-4">“{t("about.founderStory")}”</p>
            <p className="mt-4">“{t("about.founderGoal")}”</p>
          </div>
        </div>
      </section>
      <TrialCta />
    </PublicPage>
  );
}
