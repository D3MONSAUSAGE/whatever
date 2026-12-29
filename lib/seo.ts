import type { Metadata } from "next";
import { publicAppOrigin } from "@/lib/public-url";
import type { Locale } from "@/lib/i18n/locales";
import { CHANGELOG } from "@/lib/changelog";

/**
 * Search-engine helpers for the public marketing site.
 *
 * Spanish marketing pages have real, crawlable URLs under /es (for example /es/pricing). middleware.ts
 * rewrites them to the same page with the Spanish locale, so Google can index both languages; the
 * pekko_locale cookie still works for visitors as before. Legal pages keep their own ?lang handling.
 */
export const SITE_NAME = "Pekko";

/** Public setup guides that exist in English and under /es. */
export const GUIDE_PATHS = [
  "/guides/display-content-on-smart-tv",
  "/guides/put-menu-on-smart-tv-without-usb",
] as const;
export type GuidePath = (typeof GUIDE_PATHS)[number];

/** Marketing pages that exist in English and under /es. Order is the sitemap order. */
export const MARKETING_PATHS = [
  "/",
  "/features",
  "/pricing",
  "/faq",
  "/support",
  "/contact",
  "/about",
  "/changelog",
  ...GUIDE_PATHS,
] as const;
export type MarketingPath = (typeof MARKETING_PATHS)[number];

/** English-only public pages that are still worth indexing. */
export const ENGLISH_ONLY_PUBLIC_PATHS = ["/terms", "/privacy", "/account-deletion"] as const;

export const SPANISH_PREFIX = "/es";

/**
 * Real last-modified ISO dates (YYYY-MM-DD, Pacific Time) for meaningful public page updates,
 * derived from git history and release dates. Never use build time / new Date().
 */
export const PAGE_LASTMOD: Readonly<Record<string, string>> = {
  "/": "2026-11-28",
  "/es": "2026-12-28",
  "/features": "2026-12-28",
  "/es/features": "2026-12-28",
  "/pricing": "2026-11-28",
  "/es/pricing": "2026-12-28",
  "/faq": "2026-11-28",
  "/es/faq": "2026-12-28",
  "/support": "2026-12-28",
  "/es/support": "2026-12-28",
  "/contact": "2026-12-28",
  "/es/contact": "2026-12-28",
  "/about": "2026-11-28",
  "/es/about": "2026-12-28",
  "/changelog": CHANGELOG[0]?.date ?? "2026-11-28",
  "/es/changelog": "2026-12-28",
  "/guides/display-content-on-smart-tv": "2026-12-28",
  "/es/guides/display-content-on-smart-tv": "2026-12-28",
  "/guides/put-menu-on-smart-tv-without-usb": "2026-12-28",
  "/es/guides/put-menu-on-smart-tv-without-usb": "2026-12-28",
  "/terms": "2026-11-29",
  "/privacy": "2026-11-29",
  "/account-deletion": "2026-12-28",
};

export function siteOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return publicAppOrigin(env);
}

export function isMarketingPath(path: string): path is MarketingPath {
  return (MARKETING_PATHS as readonly string[]).includes(path);
}

/** /es/pricing → { base: "/pricing" }. Anything else that is not a localized marketing URL → null. */
export function parseSpanishPath(pathname: string): { base: MarketingPath } | null {
  if (pathname === SPANISH_PREFIX || pathname === `${SPANISH_PREFIX}/`) return { base: "/" };
  if (!pathname.startsWith(`${SPANISH_PREFIX}/`)) return null;
  const base = pathname.slice(SPANISH_PREFIX.length).replace(/\/+$/, "") || "/";
  return isMarketingPath(base) && base !== "/" ? { base } : null;
}

/** The URL of a marketing page in a language: "/pricing" + es → "/es/pricing", "/" + es → "/es". */
export function localizedPath(base: MarketingPath, locale: Locale): string {
  if (locale !== "es") return base;
  return base === "/" ? SPANISH_PREFIX : `${SPANISH_PREFIX}${base}`;
}

/** Href for a link to a marketing page from a page in `locale`. Non-marketing hrefs are returned unchanged. */
export function marketingHref(href: string, locale: Locale): string {
  const [path, hash = ""] = href.split("#");
  if (!isMarketingPath(path)) return href;
  return localizedPath(path, locale) + (hash ? `#${hash}` : "");
}

/** The marketing page a browser path shows, in either language. */
export function marketingBaseOf(pathname: string): MarketingPath | null {
  const es = parseSpanishPath(pathname);
  if (es) return es.base;
  const trimmed = pathname.replace(/\/+$/, "") || "/";
  return isMarketingPath(trimmed) ? trimmed : null;
}

const OG_LOCALE: Record<Locale, string> = { en: "en_US", es: "es_US" };

/** Default share image (app/opengraph-image.png). Set explicitly so Open Graph objects do not drop it. */
export const OG_IMAGE_PATH = "/opengraph-image.png";

function ogImages(): { url: string }[] {
  return [{ url: OG_IMAGE_PATH }];
}

/**
 * Title, description, canonical, hreflang alternates, Open Graph and Twitter tags for a marketing page.
 * Canonical is the page's own language URL; both languages and x-default (English) are listed as alternates.
 * The share image comes from app/opengraph-image.png and is included on every marketing page.
 */
export function marketingMetadata({ path, locale, title, description }: {
  path: MarketingPath; locale: Locale; title: string; description: string;
}): Metadata {
  const url = localizedPath(path, locale);
  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: url,
      languages: { en: localizedPath(path, "en"), es: localizedPath(path, "es"), "x-default": localizedPath(path, "en") },
    },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title,
      description,
      url,
      locale: OG_LOCALE[locale],
      alternateLocale: [OG_LOCALE[locale === "es" ? "en" : "es"]],
      images: ogImages(),
    },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE_PATH] },
  };
}

/**
 * Title, description, self-canonical, reciprocal hreflang, and Article Open Graph tags for a public guide.
 */
export function articleMetadata({ path, locale, title, description, publishedTime, modifiedTime }: {
  path: GuidePath; locale: Locale; title: string; description: string; publishedTime: string; modifiedTime: string;
}): Metadata {
  const url = localizedPath(path, locale);
  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: url,
      languages: { en: localizedPath(path, "en"), es: localizedPath(path, "es"), "x-default": localizedPath(path, "en") },
    },
    openGraph: {
      type: "article",
      siteName: SITE_NAME,
      title,
      description,
      url,
      locale: OG_LOCALE[locale],
      alternateLocale: [OG_LOCALE[locale === "es" ? "en" : "es"]],
      publishedTime,
      modifiedTime,
      images: ogImages(),
    },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE_PATH] },
  };
}

/**
 * Metadata for English-only legal pages (/terms, /privacy, /account-deletion).
 * Spanish is a courtesy translation on the same URL (?lang / locale), so the canonical is always the clean path.
 */
export function legalMetadata({ path, locale, title, description }: {
  path: (typeof ENGLISH_ONLY_PUBLIC_PATHS)[number]; locale: Locale; title: string; description: string;
}): Metadata {
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title,
      description,
      url: path,
      locale: OG_LOCALE[locale],
      images: ogImages(),
    },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE_PATH] },
  };
}

export const LEGAL_META = {
  terms: {
    en: {
      title: "Pekko Terms of Service | Digital Signage",
      description: "Terms for using Pekko digital signage, including plans, the 14-day trial, billing, cancellation and account deletion. The English terms are official.",
    },
    es: {
      title: "Términos del servicio de Pekko | Señalización",
      description: "Términos para usar Pekko, incluidos los planes, la prueba de 14 días, la facturación, la cancelación y cómo eliminar la cuenta. El inglés es la versión oficial.",
    },
  },
  privacy: {
    en: {
      title: "Pekko Privacy Policy | Digital Signage",
      description: "How Pekko handles information about your account, screens and visits, including analytics and, if you allow them, marketing cookies.",
    },
    es: {
      title: "Política de privacidad de Pekko | Señalización",
      description: "Cómo Pekko trata la información de su cuenta, pantallas y visitas, incluidos los análisis y, si usted lo permite, las cookies de marketing.",
    },
  },
  "account-deletion": {
    en: {
      title: "How to Delete Your Pekko Account",
      description: "Steps to delete your Pekko account from Settings, what is removed, what is kept and for how long, and the 7-day window to cancel the request.",
    },
    es: {
      title: "Cómo eliminar su cuenta de Pekko",
      description: "Pasos para eliminar su cuenta de Pekko desde Ajustes, qué se borra, qué se conserva y durante cuánto tiempo, y el plazo de 7 días para cancelar la solicitud.",
    },
  },
} as const;
