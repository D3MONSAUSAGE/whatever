import type { Locale } from "@/lib/i18n/locales";

/**
 * Customer-visible product updates. Every `date` is the calendar day the change landed on
 * origin/main, taken from git (Pacific Time, America/Los_Angeles). No invented dates.
 */
export type ChangelogEntry = {
  /** YYYY-MM-DD in America/Los_Angeles, from git committer dates on origin/main. */
  date: string;
  /** Git commit or merged PR used as the source of the date. */
  source: string;
  title: Record<Locale, string>;
  body: Record<Locale, string>;
};

export const CHANGELOG: ChangelogEntry[] = [
  {
    date: "2026-11-28",
    source: "27c404f (#216)",
    title: {
      en: "About page and founder note",
      es: "Página Acerca de y nota del fundador",
    },
    body: {
      en: "The About page and a short founder note were published in English and Spanish (#216).",
      es: "Se publicaron la página Acerca de y una breve nota del fundador en inglés y en español (#216).",
    },
  },
  {
    date: "2026-11-28",
    source: "139c55b (#213)",
    title: {
      en: "Guest menu designer",
      es: "Diseñador de menús para visitantes",
    },
    body: {
      en: "Visitors can start a menu in the real editor before creating an account (#213).",
      es: "Los visitantes pueden empezar un menú en el editor real antes de crear una cuenta (#213).",
    },
  },
  {
    date: "2026-11-26",
    source: "b11a52f (#204)",
    title: {
      en: "Peek look on pekkotv.com",
      es: "Apariencia Peek en pekkotv.com",
    },
    body: {
      en: "The Peek look went live on the Pekko website (#204).",
      es: "La apariencia Peek se publicó en el sitio web de Pekko (#204).",
    },
  },
  {
    date: "2026-11-22",
    source: "#183 #184 #185",
    title: {
      en: "Vertical (9:16) boards",
      es: "Menús verticales (9:16)",
    },
    body: {
      en: "Vertical boards can be edited and played on the TV (#183, #184, #185).",
      es: "Los menús verticales se pueden editar y reproducir en la TV (#183, #184 y #185).",
    },
  },
  {
    date: "2026-11-21",
    source: "c5938d9 (#175)",
    title: {
      en: "Trial billing and playback grace",
      es: "Facturación de la prueba y periodo de gracia",
    },
    body: {
      en: "The first subscription charge waits until the 14-day trial ends, and screens keep playing for 3 days after the trial or a missed payment (#175).",
      es: "El primer cargo de la suscripción espera a que termine la prueba de 14 días, y las pantallas siguen reproduciendo durante 3 días después de la prueba o de un pago no realizado (#175).",
    },
  },
  {
    date: "2026-11-18",
    source: "#151 #153",
    title: {
      en: "Menu designer for every customer",
      es: "Diseñador de menús para todos los clientes",
    },
    body: {
      en: "The menu designer and item photos were released to every customer (#151, #153).",
      es: "El diseñador de menús y las fotos de productos se publicaron para todos los clientes (#151 y #153).",
    },
  },
  {
    date: "2026-11-16",
    source: "#136 #137",
    title: {
      en: "Spanish marketing URLs and site redesign",
      es: "URLs de marketing en español y rediseño del sitio",
    },
    body: {
      en: "English and Spanish marketing pages became available at crawlable /es URLs, and the marketing site was redesigned with realistic sample signage (#136, #137).",
      es: "Las páginas de marketing en inglés y en español quedaron disponibles en URLs /es rastreables, y el sitio de marketing se rediseñó con señalización de ejemplo realista (#136 y #137).",
    },
  },
  {
    date: "2026-11-09",
    source: "948ec5a",
    title: {
      en: "Section editor media uploads",
      es: "Carga de media en el editor de secciones",
    },
    body: {
      en: "In the board editor, a tapped zone can upload its own image or video (948ec5a).",
      es: "En el editor de menús, una zona seleccionada puede cargar su propia imagen o video (948ec5a).",
    },
  },
  {
    date: "2026-11-08",
    source: "f2c5296",
    title: {
      en: "Layout Studio on signed-in menu pages",
      es: "Layout Studio en las páginas de menús con sesión iniciada",
    },
    body: {
      en: "Layout Studio became available from the signed-in menu pages (f2c5296).",
      es: "Layout Studio quedó disponible desde las páginas de menús con sesión iniciada (f2c5296).",
    },
  },
  {
    date: "2026-11-06",
    source: "758cafb (#42)",
    title: {
      en: "PowerPoint and PDF presentations",
      es: "Presentaciones de PowerPoint y PDF",
    },
    body: {
      en: "Pekko can turn a PowerPoint or PDF into grouped slides for playlists (#42).",
      es: "Pekko puede convertir un PowerPoint o un PDF en diapositivas agrupadas para las listas de reproducción (#42).",
    },
  },
];

/** Format a date-only changelog day without shifting the calendar date across time zones. */
export function formatChangelogDate(date: string, locale: Locale): string {
  const d = new Date(`${date}T00:00:00Z`);
  return new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(d);
}
