import type { Metadata } from "next";
import Link from "next/link";
import { PublicPage } from "@/components/public-page";
import { ContactBlock } from "@/components/contact-block";
import { getLocale, getT } from "@/lib/i18n/server";
import { marketingMetadata } from "@/lib/seo";
import { WebPageStructuredData } from "@/components/site/structured-data";
import type { MessageKey } from "@/lib/i18n/index";
import { rich } from "@/components/i18n/rich";

export async function generateMetadata(): Promise<Metadata> {
  const [t, locale] = [await getT(), await getLocale()];
  return marketingMetadata({ path: "/support", locale, title: t("support.metaTitle"), description: t("support.metaDescription") });
}

const ITEMS: { id: string; href?: string }[] = [
  { id: "code" }, { id: "address" }, { id: "old" }, { id: "paused" }, { id: "offline" }, { id: "video" },
  { id: "password", href: "/forgot-password" },
  { id: "delete", href: "/account-deletion" },
];

export default async function Support() {
  const [t, locale] = [await getT(), await getLocale()];
  return (
    <PublicPage theme="dark">
      <WebPageStructuredData path="/support" locale={locale} name={t("support.metaTitle")} description={t("support.metaDescription")} />
      <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight"><span className="mk-gradient-text">{t("support.title")}</span></h1>
      <p className="text-muted mt-3 text-lg">{t("support.lede")}</p>
      <div className="mt-6 grid gap-3">
        {ITEMS.map((f) => (
          <details key={f.id} className="card p-4">
            <summary className="font-semibold cursor-pointer">{t(`support.${f.id}.q` as MessageKey)}</summary>
            <p className="mt-2 text-sm leading-relaxed">
              {rich(t(`support.${f.id}.a` as MessageKey), { link: (c) => <Link className="underline" href={f.href ?? "/support"}>{c}</Link> })}
            </p>
          </details>
        ))}
      </div>
      <ContactBlock />
    </PublicPage>
  );
}
