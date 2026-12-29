import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "@/lib/i18n/en";
import { es } from "@/lib/i18n/es";
import { MARKETING_PATHS, localizedPath, parseSpanishPath } from "@/lib/seo";
import { isTrackedPath } from "@/lib/traffic";
import { FOUNDER } from "@/components/site/peek/about";

const read = (p: string) => readFileSync(p, "utf8");
const keys = Object.keys(en).filter((k) => k.startsWith("about.") || k.startsWith("home2.founder") || k === "footer.about");

describe("About page and founder note (HeyCatch quick win #2)", () => {
  it("is a marketing page in English and Spanish, in the sitemap and the counters", () => {
    expect(MARKETING_PATHS).toContain("/about");
    expect(localizedPath("/about", "es")).toBe("/es/about");
    expect(parseSpanishPath("/es/about")).toEqual({ base: "/about" });
    expect(isTrackedPath("/about") && isTrackedPath("/es/about")).toBe(true);
    expect(read("app/sitemap.ts")).toContain('"/about"');
  });

  it("every string has Spanish", () => {
    expect(keys.length).toBeGreaterThanOrEqual(20);
    for (const k of keys) expect((es as Record<string, string>)[k], k).toBeTruthy();
  });

  it("states only the facts the founder supplied: COO (never owner) for a franchising company in Southern California, since 2021, Software Engineering", () => {
    const all = keys.map((k) => (en as Record<string, string>)[k]).join("\n");
    expect(all).toContain("Chief Operations Officer");
    expect(all).toContain("Southern California");
    expect(all).toContain("2021");
    expect(all).toContain("Software Engineering");
    expect(all).not.toMatch(/\bowner\b|\bowns\b|my (own )?restaurant|his restaurant/i);
    const allEs = keys.map((k) => (es as Record<string, string>)[k]).join("\n");
    expect(allEs).toContain("Director de Operaciones");
    expect(all + allEs).not.toMatch(/guanatos/i);
    expect(allEs).not.toMatch(/dueño|propietario|su restaurante|mi restaurante/i);
    // No location, testimonials, customer counts or achievements.
    expect(all + allEs).not.toMatch(/testimonial|review|customers? (trust|use)|\d+\+? (restaurants|businesses|customers)|award/i);
  });

  it("uses the founder's pronouns (he, confirmed Nov 29 2026)", () => {
    for (const k of keys) expect((en as Record<string, string>)[k], k).not.toMatch(/\b(she|her|hers)\b/i);
    expect(en["about.founderIntro"]).toMatch(/\bHe has worked\b/);
  });

  it("ships the founder photo in the sizes the pages use", () => {
    for (const f of ["francisco-lopez-440", "francisco-lopez-720", "francisco-lopez-sq-160", "francisco-lopez-sq-320"]) {
      expect(statSync(`public/marketing/founder/${f}.webp`).size).toBeGreaterThan(2000);
    }
    expect(FOUNDER.name).toBe("Francisco Lopez");
  });

  it("the home page shows the founder note and the footer links to About", () => {
    expect(read("components/site/peek/home-peek.tsx")).toContain("<PeekFounderNote />");
    expect(read("components/site/peek/shell.tsx")).toContain('[t("footer.about"), "/about"]');
  });

  it("structured data names the founder without ratings or reviews", () => {
    const sd = read("components/site/structured-data.tsx");
    expect(sd).toContain('"@type": "Person"');
    expect(sd).not.toMatch(/aggregateRating|"Review"/);
  });
});
