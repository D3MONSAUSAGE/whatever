import { getLocale, getT } from "@/lib/i18n/server";
import { CHANGELOG, formatChangelogDate } from "@/lib/changelog";
import "@/components/site/peek/peek-marketing.css";

/** Dated product updates. Dates come from git history on origin/main; see lib/changelog.ts. */
export async function PeekChangelogPage() {
  const t = await getT();
  const locale = await getLocale();
  return (
    <section className="pkm pkm-wrap">
      <div className="pkm-page-head">
        <p className="pkm-eyebrow">{t("changelog.eyebrow")}</p>
        <h1>{t("changelog.title")}</h1>
        <p className="pkm-lede">{t("changelog.lede")}</p>
      </div>
      <ol className="pkm-sec" style={{ listStyle: "none", padding: 0, display: "grid", gap: 16 }} data-testid="changelog-list">
        {CHANGELOG.map((entry) => (
          <li key={`${entry.date}-${entry.source}`} className="pkm-card" data-testid="changelog-entry">
            <p className="pkm-eyebrow"><time dateTime={entry.date}>{formatChangelogDate(entry.date, locale)}</time></p>
            <h2 className="pkm-h2">{entry.title[locale]}</h2>
            <p>{entry.body[locale]}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
