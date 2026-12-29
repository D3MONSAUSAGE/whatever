import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { languageSwitchRedirect, spanishMarketingRewrite } from "@/middleware";
import { localizedPath, marketingBaseOf, marketingHref, marketingMetadata, legalMetadata, LEGAL_META, MARKETING_PATHS, ENGLISH_ONLY_PUBLIC_PATHS, OG_IMAGE_PATH, parseSpanishPath } from "@/lib/seo";
import { softwareApplication } from "@/components/site/structured-data";
import { makeT, format, en, es } from "@/lib/i18n/index";
import { PLANS, TRIAL } from "@/lib/plans";
import { CHANGELOG, formatChangelogDate } from "@/lib/changelog";
import { INDEXNOW_KEY } from "@/lib/indexnow";

describe("SEO: Spanish marketing URLs", () => {
  it("maps /es URLs to the marketing pages and nothing else", () => {
    expect(parseSpanishPath("/es")).toEqual({ base: "/" });
    expect(parseSpanishPath("/es/")).toEqual({ base: "/" });
    expect(parseSpanishPath("/es/pricing")).toEqual({ base: "/pricing" });
    expect(parseSpanishPath("/es/faq/")).toEqual({ base: "/faq" });
    expect(parseSpanishPath("/es/changelog")).toEqual({ base: "/changelog" });
    for (const p of ["/es/dashboard", "/es/terms", "/es/api/health", "/es/player", "/escape", "/pricing", "/"]) expect(parseSpanishPath(p), p).toBeNull();
    expect(localizedPath("/", "es")).toBe("/es");
    expect(localizedPath("/pricing", "es")).toBe("/es/pricing");
    expect(localizedPath("/pricing", "en")).toBe("/pricing");
    expect(marketingHref("/faq", "es")).toBe("/es/faq");
    expect(marketingHref("/signup", "es")).toBe("/signup");
    expect(marketingHref("/terms#billing", "es")).toBe("/terms#billing");
    expect(marketingBaseOf("/es/features")).toBe("/features");
    expect(marketingBaseOf("/features")).toBe("/features");
    expect(marketingBaseOf("/dashboard")).toBeNull();
  });

  it("rewrites /es pages to the English route with the Spanish locale, and leaves other paths alone", () => {
    const res = spanishMarketingRewrite(new NextRequest("https://pekkotv.com/es/pricing", { headers: { cookie: "pekko_locale=en; other=1" } }));
    expect(res).not.toBeNull();
    expect(res!.headers.get("x-middleware-rewrite")).toBe("https://pekkotv.com/pricing");
    const forwarded = res!.headers.get("x-middleware-request-cookie") ?? "";
    expect(forwarded).toContain("pekko_locale=es");
    expect(forwarded).not.toContain("pekko_locale=en");
    expect(forwarded).toContain("other=1");
    expect(res!.headers.get("set-cookie")).toMatch(/^pekko_locale=es; Path=\/;.*Secure$/);
    // Background prefetch of an /es link renders Spanish but never changes the visitor's saved language.
    const prefetch = spanishMarketingRewrite(new NextRequest("https://pekkotv.com/es/faq?_rsc=abc", { headers: { rsc: "1", "next-router-prefetch": "1" } }));
    expect(prefetch!.headers.get("x-middleware-rewrite")).toContain("/faq");
    expect(prefetch!.headers.get("set-cookie")).toBeNull();
    for (const p of ["/pricing", "/es/dashboard", "/api/player/state", "/player", "/es/api/health"]) {
      expect(spanishMarketingRewrite(new NextRequest(`https://pekkotv.com${p}`)), p).toBeNull();
    }
  });
});

describe("Language switch on marketing pages", () => {
  it("saves the chosen language on the server and redirects to the clean URL in that language", () => {
    const toEs = languageSwitchRedirect(new NextRequest("https://pekkotv.com/pricing?lang=es"));
    expect(toEs!.status).toBe(307);
    expect(toEs!.headers.get("location")).toBe("https://pekkotv.com/es/pricing");
    expect(toEs!.headers.get("set-cookie")).toMatch(/^pekko_locale=es;/);
    const toEn = languageSwitchRedirect(new NextRequest("https://pekkotv.com/es/faq?lang=en"));
    expect(toEn!.headers.get("location")).toBe("https://pekkotv.com/faq");
    expect(toEn!.headers.get("set-cookie")).toMatch(/^pekko_locale=en;/);
    expect(languageSwitchRedirect(new NextRequest("https://pekkotv.com/es?lang=en"))!.headers.get("location")).toBe("https://pekkotv.com/");
    // Legal pages keep their own ?lang=en (English original); other values and paths are ignored.
    for (const u of ["/terms?lang=en", "/privacy?lang=es", "/dashboard?lang=es", "/pricing?lang=fr", "/pricing"]) {
      expect(languageSwitchRedirect(new NextRequest(`https://pekkotv.com${u}`)), u).toBeNull();
    }
  });
});

describe("SEO: robots, sitemap and metadata", () => {
  it("lets crawlers in, keeps private areas out, and points at the sitemap", () => {
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rule.allow).toBe("/");
    for (const d of ["/api/", "/dashboard", "/developer", "/player", "/pair", "/tv"]) expect(rule.disallow).toContain(d);
    expect(rule.disallow).not.toContain("/pricing");
    expect(r.sitemap).toBe("https://pekkotv.com/sitemap.xml");
  });

  it("lists every marketing page in both languages with hreflang alternates, and no invented dates", () => {
    const urls = sitemap();
    for (const p of MARKETING_PATHS) {
      expect(urls.some((u) => u.url === `https://pekkotv.com${p === "/" ? "/" : p}`), p).toBe(true);
      expect(urls.some((u) => u.url === `https://pekkotv.com${localizedPath(p, "es")}`), p).toBe(true);
    }
    const home = urls.find((u) => u.url === "https://pekkotv.com/")!;
    expect(home.alternates?.languages).toEqual({ en: "https://pekkotv.com/", es: "https://pekkotv.com/es", "x-default": "https://pekkotv.com/" });
    expect(urls.some((u) => u.url.includes("/dashboard") || u.url.includes("/login") || u.url.includes("/api"))).toBe(false);
    expect(urls.every((u) => typeof u.lastModified === "string" && /^\d{4}-\d{2}-\d{2}$/.test(u.lastModified))).toBe(true);
  });

  it("gives each language its own canonical and both hreflang alternates", () => {
    const esMeta = marketingMetadata({ path: "/pricing", locale: "es", title: "T", description: "D" });
    expect(esMeta.alternates?.canonical).toBe("/es/pricing");
    expect(esMeta.alternates?.languages).toEqual({ en: "/pricing", es: "/es/pricing", "x-default": "/pricing" });
    const enMeta = marketingMetadata({ path: "/", locale: "en", title: "T", description: "D" });
    expect(enMeta.alternates?.canonical).toBe("/");
    expect(enMeta.openGraph).toMatchObject({ url: "/", locale: "en_US" });
  });

  it("puts metadata in <head> for every crawler and keeps the old alias out of the index", () => {
    const config = readFileSync("next.config.ts", "utf8");
    expect(config).toContain("htmlLimitedBots: /.*/");
    expect(config).toMatch(/pantalla-chi\.vercel\.app[\s\S]{0,80}X-Robots-Tag[\s\S]{0,30}noindex/);
    for (const p of ["app/login/layout.tsx", "app/forgot-password/layout.tsx", "app/reset-password/layout.tsx"]) {
      expect(readFileSync(p, "utf8"), p).toContain("index: false");
    }
  });

  it("has meta titles and descriptions of search-friendly length in both languages", () => {
    for (const dict of [en, es]) {
      for (const page of ["home", "features", "pricing", "faq", "support", "contact", "about", "changelog"]) {
        const title = dict[`${page}.metaTitle` as keyof typeof en];
        const desc = format(dict[`${page}.metaDescription` as keyof typeof en], { days: TRIAL.days });
        expect(title.length, title).toBeGreaterThanOrEqual(30);
        expect(title.length, title).toBeLessThanOrEqual(60);
        expect(desc.length, desc).toBeGreaterThanOrEqual(110);
        expect(desc.length, desc).toBeLessThanOrEqual(160);
      }
    }
  });

  it("includes the default Open Graph image on marketing and legal metadata", () => {
    const marketing = marketingMetadata({ path: "/features", locale: "en", title: "T", description: "D" });
    expect(marketing.openGraph).toMatchObject({ images: [{ url: OG_IMAGE_PATH }] });
    expect(marketing.twitter).toMatchObject({ images: [OG_IMAGE_PATH] });
    const legal = legalMetadata({ path: "/terms", locale: "es", title: "T", description: "D" });
    expect(legal.alternates?.canonical).toBe("/terms");
    expect(legal.openGraph).toMatchObject({ images: [{ url: OG_IMAGE_PATH }], url: "/terms" });
  });

  it("gives legal pages unique titles and descriptions of search-friendly length", () => {
    for (const locale of ["en", "es"] as const) {
      for (const path of ENGLISH_ONLY_PUBLIC_PATHS) {
        const key = path.slice(1) as keyof typeof LEGAL_META;
        const copy = LEGAL_META[key][locale];
        expect(copy.title.length, copy.title).toBeGreaterThanOrEqual(30);
        expect(copy.title.length, copy.title).toBeLessThanOrEqual(60);
        expect(copy.description.length, copy.description).toBeGreaterThanOrEqual(110);
        expect(copy.description.length, copy.description).toBeLessThanOrEqual(160);
      }
    }
    const titles = Object.values(LEGAL_META).flatMap((page) => [page.en.title, page.es.title]);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe("SEO: structured data", () => {
  it("describes the real plans and never fabricates ratings or reviews", () => {
    const app = softwareApplication("en", makeT("en"));
    expect(app.offers.map((o) => [o.name, o.price, o.priceCurrency])).toEqual(PLANS.map((p) => [p.name, p.price.toFixed(2), "USD"]));
    const src = readFileSync("components/site/structured-data.tsx", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(JSON.stringify(app)).not.toMatch(/aggregateRating|ratingValue|reviewCount|"review"/i);
    expect(src).not.toMatch(/aggregateRating|ratingValue|reviewCount|Review"/);
  });
});


describe("SEO: changelog, llms.txt, IndexNow and layout count", () => {
  it("lists changelog entries with real ISO dates, newest first", () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    const dates = CHANGELOG.map((e) => e.date);
    expect(dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))).toBe(true);
    expect(dates).toEqual([...dates].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)));
    expect(formatChangelogDate("2026-11-08", "en")).toBe("November 8, 2026");
    expect(formatChangelogDate("2026-11-08", "es")).toMatch(/8/);
  });

  it("does not invent lastmod values, including for /changelog", () => {
    const urls = sitemap();
    expect(urls.some((u) => u.url === "https://pekkotv.com/changelog")).toBe(true);
    expect(urls.some((u) => u.url === "https://pekkotv.com/es/changelog")).toBe(true);
    expect(urls.every((u) => typeof u.lastModified === "string" && /^\d{4}-\d{2}-\d{2}$/.test(u.lastModified))).toBe(true);
  });

  it("serves a factual llms.txt and a public IndexNow key file", () => {
    const llms = readFileSync("public/llms.txt", "utf8");
    expect(llms).toContain("Pekko is digital signage for businesses");
    expect(llms).toContain("https://pekkotv.com/features");
    expect(llms).toContain("https://pekkotv.com/changelog");
    expect(llms).toContain("$19/month");
    expect(llms).toContain("46 designs");
    const keyPath = join("public", `${INDEXNOW_KEY}.txt`);
    expect(existsSync(keyPath)).toBe(true);
    expect(readFileSync(keyPath, "utf8").trim()).toBe(INDEXNOW_KEY);
    const ping = readFileSync("scripts/indexnow-ping.mjs", "utf8");
    expect(ping).toContain("--live");
    expect(ping).toContain('VERCEL_ENV');
    const pkg = readFileSync("package.json", "utf8");
    const nextConfig = readFileSync("next.config.ts", "utf8");
    expect(pkg).not.toMatch(/indexnow-ping/);
    expect(nextConfig).not.toMatch(/indexnow-ping/);
  });

  it("uses an all-business hero h1 and a flat-price line from real plan screen caps", () => {
    expect(en["home2.heroTitle"]).toBe("Beautiful digital signage on your TV <em>in minutes.</em>");
    expect(es["home2.heroTitle"]).toBe("Señalización digital atractiva en su TV <em>en minutos.</em>");
    const screens = Math.max(...PLANS.map((p) => p.screens));
    expect(screens).toBe(5);
    expect(format(en["pricing.flatNote"], { screens })).toBe("One price. Not per screen. Every plan is a flat monthly price, built for up to 5 screens.");
    expect(format(es["pricing.flatNote"], { screens })).toBe("Un precio. No por pantalla. Cada plan tiene un precio mensual fijo, pensado para hasta 5 pantallas.");
  });

  it("states the 46-design gallery count instead of eight layouts", () => {
    expect(en["mk.fx.menuBody"]).toContain("46 designs");
    expect(en["mk.fx.menuBody"]).not.toMatch(/eight layouts/i);
    expect(es["mk.fx.menuBody"]).toContain("46 diseños");
    expect(es["mk.fx.menuBody"]).not.toMatch(/ocho diseños/i);
  });
});

describe("SEO: organic guides, distinct auth titles, /es/create, and sameAs", () => {
  it("lists all four EN/ES guide pages in the sitemap with reciprocal hreflang and real lastmod", () => {
    const urls = sitemap();
    for (const p of [
      "https://pekkotv.com/guides/display-content-on-smart-tv",
      "https://pekkotv.com/es/guides/display-content-on-smart-tv",
      "https://pekkotv.com/guides/put-menu-on-smart-tv-without-usb",
      "https://pekkotv.com/es/guides/put-menu-on-smart-tv-without-usb",
    ]) {
      const entry = urls.find((u) => u.url === p);
      expect(entry, p).toBeDefined();
      expect(entry?.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry?.alternates?.languages?.en).toMatch(/^https:\/\/pekkotv\.com\/guides\//);
      expect(entry?.alternates?.languages?.es).toMatch(/^https:\/\/pekkotv\.com\/es\/guides\//);
    }
  });

  it("gives /login and /signup distinct titles, self-canonicals, and noindex", () => {
    const login = readFileSync("app/login/layout.tsx", "utf8");
    const signup = readFileSync("app/signup/layout.tsx", "utf8");
    expect(login).toContain('canonical: "/login"');
    expect(signup).toContain('canonical: "/signup"');
    expect(login).toContain("index: false");
    expect(signup).toContain("index: false");
    const loginTitle = login.match(/absolute:\s*"([^"]+)"/)?.[1];
    const signupTitle = signup.match(/absolute:\s*"([^"]+)"/)?.[1];
    expect(loginTitle).toBeTruthy();
    expect(signupTitle).toBeTruthy();
    expect(loginTitle).not.toBe(signupTitle);
  });

  it("includes verified Google Play and official social sameAs in Organization JSON-LD, and nothing else", async () => {
    const { ORGANIZATION_SAME_AS } = await import("@/components/site/structured-data");
    expect([...ORGANIZATION_SAME_AS]).toEqual([
      "https://play.google.com/store/apps/details?id=com.pekkotv.app",
      "https://www.instagram.com/pekkoapp/",
      "https://www.facebook.com/profile.php?id=61596313233287",
      "https://www.youtube.com/@pekkotv",
    ]);
  });
});
