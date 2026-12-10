import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LEGACY_DESCRIPTION_LIMIT, MENU_LIMITS, parseMenuContent } from "@/lib/menu-templates";
import { classicDescriptionLines, fit, menuSvg } from "@/lib/menu-classic-svg";
import { layoutSvg, parseLayout, sampleLayout, type LayoutTemplate } from "@/lib/layout-studio";
import { MENU_DESIGNS, designDocument } from "@/lib/menu-designs";
import { blockDescriptionEnter } from "@/lib/menu-fields";

const SRC = "Slow-cooked carnitas with crispy edges, pickled red onion, fresh cilantro, salsa verde, lime on warm corn tortillas, black beans and rice ";
const d = (n: number) => { let s = ""; while (s.length < n) s += SRC; return s.slice(0, n).trimEnd().padEnd(n, "o"); };

function classic(descLen: number, orientation: "landscape" | "portrait", items = 3, sections = 1) {
  return {
    title: "Taqueria", subtitle: "", footer: "", photoMediaId: null, useBrand: true, orientation,
    sections: Array.from({ length: sections }, (_, s) => ({ name: `Section ${s + 1}`, items: Array.from({ length: items }, (_, i) => ({ name: `Item ${i + 1}`, price: "$12.50", description: d(descLen) })) })),
  } as never;
}
type T = { x: number; y: number; size: number; t: string };
function texts(svg: string): T[] {
  return [...svg.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)].map((m) => {
    const a = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    return { x: Number(a.x), y: Number(a.y), size: Number(a["font-size"]), t: m[2] };
  });
}
const isDesc = (t: string) => /^(Slow-cooked|with crispy|pickled|fresh cilantro|cilantro|salsa|lime|red onion|on warm|warm corn|corn tortillas|black beans|beans|and rice|rice)/.test(t);

describe("PAN-47: 160-character item descriptions", () => {
  it("raises the shared limit from 80 to 160", () => {
    expect(MENU_LIMITS.description).toBe(160);
    expect(LEGACY_DESCRIPTION_LIMIT).toBe(80);
  });

  it("classic parseMenuContent accepts 160 characters and rejects 161", () => {
    const ok = parseMenuContent({ title: "T", sections: [{ name: "S", items: [{ name: "A", price: "$1", description: d(160) }] }] });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.sections[0].items[0].description).toHaveLength(160);
    const bad = parseMenuContent({ title: "T", sections: [{ name: "S", items: [{ name: "A", price: "$1", description: d(161) }] }] });
    expect(bad).toEqual({ ok: false, error: "Keep descriptions under 160 characters." });
  });

  it("Layout Studio parseLayout accepts 160 characters and rejects 161", () => {
    const base = sampleLayout("menu-promo-67");
    const ok = parseLayout({ ...base, sections: [{ name: "S", items: [{ name: "A", price: "$1", description: d(160) }] }] });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.sections[0].items[0].description).toHaveLength(160);
    const bad = parseLayout({ ...base, sections: [{ name: "S", items: [{ name: "A", price: "$1", description: d(161) }] }] });
    expect(bad.ok).toBe(false);
  });

  it("classicDescriptionLines keeps one-line and ≤80-character descriptions exactly as fit() drew them", () => {
    expect(classicDescriptionLines("Pork, pineapple", 24, 600)).toEqual(["Pork, pineapple"]);
    const long80 = d(80);
    expect(classicDescriptionLines(long80, 20, 300)).toEqual([fit(long80, 20, 300)]);
    const long = d(160);
    const lines = classicDescriptionLines(long, 24, 700);
    expect(lines).toHaveLength(2);
    expect(long.startsWith(lines[0])).toBe(true);
    expect(long.slice(lines[0].length).trim().startsWith(lines[1].replace(/…$/, ""))).toBe(true);
  });

  for (const orientation of ["landscape", "portrait"] as const) {
    it(`classic SVG (${orientation}) wraps a 120–160 character description onto 2 lines inside the gap before the next row`, () => {
      for (const len of [120, 160]) {
        const svg = menuSvg("classic", classic(len, orientation));
        const ts = texts(svg);
        const first = ts.findIndex((t) => t.t === "Item 1");
        const descLines = ts.slice(first + 1).filter((t) => isDesc(t.t)).slice(0, 2);
        expect(descLines, `${orientation} ${len}`).toHaveLength(2);
        const [l1, l2] = descLines;
        expect(l2.y - l1.y).toBeCloseTo(l1.size * 1.2, 0);
        const next = ts.slice(first + 1).find((t) => t.t === "Item 2")!;
        // Second line bottom (descenders ≈ 0.25 × size) stays above the next name's cap height (≈ 0.75 × size).
        expect(l2.y + l2.size * 0.25).toBeLessThan(next.y - next.size * 0.75);
        // Both lines start at the same x and the joined text is the description (word boundaries).
        expect(l2.x).toBe(l1.x);
        expect(d(len).startsWith(`${l1.t} ${l2.t.replace(/…$/, "")}`.trim())).toBe(true);
      }
    });

    it(`classic SVG (${orientation}) draws ≤80-character descriptions on one line`, () => {
      const ts = texts(menuSvg("classic", classic(80, orientation)));
      const first = ts.findIndex((t) => t.t === "Item 1");
      const between = ts.slice(first + 1, ts.findIndex((t) => t.t === "Item 2"));
      expect(between.filter((t) => isDesc(t.t))).toHaveLength(1);
    });
  }

  it("original Layout Studio layouts wrap long descriptions onto 2 lines only when there is room, never for ≤80", () => {
    let wrapped = 0;
    for (const tpl of ["menu-promo-67", "triple-column", "split-50", "menu-banner", "signature", "two-menu-promo", "two-column"] as LayoutTemplate[]) {
      for (const orientation of ["landscape", "portrait"]) {
        const doc = (len: number, items: number) => ({ ...sampleLayout(tpl), orientation, sections: [{ name: "Mains", items: Array.from({ length: items }, (_, i) => ({ name: `Dish ${i + 1}`, price: "$12", description: d(len) })) }] }) as never;
        // Count description lines per item row (a row = one "Dish n" name), so feature/promo text is not counted.
        const perItem = (svg: string) => {
          const ts = texts(svg);
          const out: T[][] = [];
          ts.forEach((t, i) => {
            if (!/^Dish \d$/.test(t.t)) return;
            const rest = ts.slice(i + 1);
            const end = rest.findIndex((r) => /^Dish \d$/.test(r.t) || /^SECTION/.test(r.t));
            out.push((end < 0 ? rest : rest.slice(0, end)).filter((r) => isDesc(r.t)));
          });
          return out;
        };
        for (const lines of perItem(layoutSvg(doc(80, 3)))) expect(lines.length, `${tpl} ${orientation} 80`).toBeLessThanOrEqual(1);
        const long = texts(layoutSvg(doc(160, 3)));
        for (let i = 1; i <= 3; i++) {
          const at = long.findIndex((t) => t.t === `Dish ${i}`);
          if (at < 0) continue;
          const after = long.slice(at + 1);
          const end = after.findIndex((t) => /^Dish \d$/.test(t.t));
          const lines = (end < 0 ? after : after.slice(0, end)).filter((t) => isDesc(t.t));
          expect(lines.length).toBeLessThanOrEqual(2);
          if (lines.length === 2) {
            wrapped++;
            const nextName = end < 0 ? null : after[end];
            // Next name's cap height ≈ 0.75 × its size above its baseline.
            if (nextName && Math.abs(nextName.x - lines[1].x) < 300) expect(lines[1].y + lines[1].size * 0.25).toBeLessThanOrEqual(nextName.y - nextName.size * 0.75 + 0.5);
          }
        }
      }
    }
    expect(wrapped).toBeGreaterThan(0);
  });

  it("template designs still wrap descriptions onto at most 2 lines and keep every item", () => {
    for (const design of MENU_DESIGNS) {
      const doc = { ...designDocument(design), sections: [{ name: "Mains", items: Array.from({ length: 4 }, (_, i) => ({ name: `Dish ${i + 1}`, price: "$12", description: d(160) })) }] } as never;
      const ts = texts(layoutSvg(doc));
      const names = ts.filter((t) => /^DISH \d$/i.test(t.t)).length;
      expect(names, design.id).toBe(4);
      const dl = ts.filter((t) => isDesc(t.t)).length;
      expect(dl, design.id).toBeLessThanOrEqual(8 + 3);
    }
  });

  it("editors use a compact two-row description field that ignores Enter, with the shared 160 limit", () => {
    for (const file of ["components/classic-editor.tsx", "components/layout-studio.tsx", "components/menu-templates.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toMatch(/<textarea[^>]*(item-desc|field desc)[^>]*maxLength=\{MENU_LIMITS\.description\}/);
      expect(src, file).toContain("onKeyDown={blockDescriptionEnter}");
    }
    let prevented = false;
    blockDescriptionEnter({ key: "Enter", preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
    prevented = false;
    blockDescriptionEnter({ key: "a", preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(false);
  });
});
