import type { Metadata } from "next";
import { PublicPage } from "@/components/public-page";
import { marketingPeek } from "@/lib/home-variant";
import { PeekPage } from "@/components/site/peek/shell";
import { PeekChangelogPage } from "@/components/site/peek/changelog";
import { getLocale, getT } from "@/lib/i18n/server";
import { marketingMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const [t, locale] = [await getT(), await getLocale()];
  return marketingMetadata({ path: "/changelog", locale, title: t("changelog.metaTitle"), description: t("changelog.metaDescription") });
}

export default async function Changelog() {
  if (marketingPeek()) {
    return (
      <PeekPage base="/changelog">
        <PeekChangelogPage />
      </PeekPage>
    );
  }
  return (
    <PublicPage bare theme="dark">
      <PeekChangelogPage />
    </PublicPage>
  );
}
