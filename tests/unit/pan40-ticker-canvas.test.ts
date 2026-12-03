import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MENU_DESIGNS, designDocument } from "@/lib/menu-designs";
import { designSvgWithReport, designVideoBox } from "@/lib/menu-design-svg";
import { layoutSvg, playerComposition, parseLayout, type LayoutDocument } from "@/lib/layout-studio";
import { docCanvas, drawnAs, usesTickerCanvas } from "@/lib/board-canvas";
import { boardCanvas, isTickerCanvasSize } from "@/lib/board-orientation";
import { renderLayoutPng } from "@/lib/server/layout-render";
import { pngSize } from "@/lib/board-orientation";

const ON = { enabled: true, message: "hello guys today we have alot of specials", speed: "normal" as const, textColor: "#ffffff", backgroundColor: "#111816" };
const withTicker = (doc: LayoutDocument, ticker: Partial<typeof ON> = {}): LayoutDocument => ({ ...doc, ticker: { ...ON, ...ticker } });

/** The area the TV leaves above the band, exactly as public/player.html and components/screen-ticker.tsx compute it. */
function available(sw: number, sh: number) {
  const band = Math.max(28, Math.round(Math.min(sw, sh) * 0.085));
  const pad = Math.round(sh * 0.025);
  return { w: sw, h: sh - band - pad };
}

describe("PAN-40: boards with a ticker fill the screen", () => {
  it("only a template board with its ticker on and a message uses the wider canvas", () => {
    const base = designDocument(MENU_DESIGNS[0]);
    expect(usesTickerCanvas(base)).toBe(false);
    expect(usesTickerCanvas(withTicker(base))).toBe(true);
    expect(usesTickerCanvas(withTicker(base, { enabled: false }))).toBe(false);
    expect(usesTickerCanvas(withTicker(base, { message: "  " }))).toBe(false);
    const { design: _d, ...layout } = base;
    expect(usesTickerCanvas(withTicker(layout as LayoutDocument))).toBe(false); // original layouts keep 1920×1080
    expect(docCanvas(base)).toEqual({ width: 1920, height: 1080 });
    expect(docCanvas(withTicker(base))).toEqual({ width: 2158, height: 1080 });
    expect(docCanvas(withTicker({ ...base, orientation: "portrait" }))).toEqual({ width: 1165, height: 1920 });
    expect(boardCanvas("landscape")).toEqual({ width: 1920, height: 1080 });
  });

  it("the ticker canvas has the shape of the area above the band on common TV sizes (no side bars)", () => {
    for (const [sw, sh] of [[1920, 1080], [1280, 720], [3840, 2160], [1366, 768], [2560, 1440]]) {
      const a = available(sw, sh);
      const c = boardCanvas("landscape", true);
      const scale = Math.min(a.w / c.width, a.h / c.height);
      const w = c.width * scale, h = c.height * scale;
      expect(a.w - w, `${sw}x${sh} side bars`).toBeLessThan(sw * 0.003 + 1.5);
      expect(h).toBeLessThanOrEqual(a.h + 0.5); // never taller than the room above the band
    }
    for (const [sw, sh] of [[1080, 1920], [720, 1280], [2160, 3840]]) {
      const a = available(sw, sh);
      const c = boardCanvas("portrait", true);
      const scale = Math.min(a.w / c.width, a.h / c.height);
      expect(a.w - c.width * scale, `${sw}x${sh} side bars`).toBeLessThan(sw * 0.003 + 1.5);
    }
  });

  it("every template draws whole on the ticker canvas (landscape and vertical) and the PNG has that size", () => {
    for (const design of MENU_DESIGNS) {
      for (const orientation of ["landscape", "portrait"] as const) {
        const plain = { ...designDocument(design), ...(orientation === "portrait" ? { orientation } : {}) } as LayoutDocument;
        const wide = withTicker(plain);
        const a = designSvgWithReport(plain), b = designSvgWithReport(wide);
        const c = boardCanvas(orientation, true);
        expect(b.svg, design.id).toContain(`width="${c.width}" height="${c.height}" viewBox="0 0 ${c.width} ${c.height}"`);
        expect(b.report.dropped, `${design.id} ${orientation} drops items on the ticker canvas`).toBeLessThanOrEqual(a.report.dropped);
        expect(layoutSvg(wide)).toBe(b.svg); // the editor preview and the server draw the same SVG
      }
    }
    const doc = withTicker(designDocument(MENU_DESIGNS.find((d) => d.id === "smokehouse-bbq")!));
    expect(pngSize(new Uint8Array(renderLayoutPng(doc)))).toEqual({ width: 2158, height: 1080 });
    expect(isTickerCanvasSize(2158, 1080)).toBe(true);
    expect(isTickerCanvasSize(1165, 1920)).toBe(true);
    expect(isTickerCanvasSize(1920, 1080)).toBe(false);
    expect(isTickerCanvasSize(1080, 1920)).toBe(false);
    expect(isTickerCanvasSize(null, 1080)).toBe(false);
  });

  it("a board with the ticker off or never set draws exactly as before (same SVG, same PNG size)", () => {
    for (const design of MENU_DESIGNS) {
      const plain = designDocument(design);
      const off = withTicker(plain, { enabled: false });
      expect(designSvgWithReport(off).svg, design.id).toBe(designSvgWithReport(plain).svg);
      expect(designSvgWithReport(plain).svg).toContain('width="1920" height="1080" viewBox="0 0 1920 1080"');
    }
    expect(pngSize(new Uint8Array(renderLayoutPng(designDocument(MENU_DESIGNS[0]))))).toEqual({ width: 1920, height: 1080 });
  });

  it("the video zone sits inside the board's own canvas, and follows the image that was really drawn", () => {
    for (const design of MENU_DESIGNS) {
      const plain = designDocument(design);
      const wide = withTicker(plain);
      const box = designVideoBox(wide);
      const c = boardCanvas("landscape", true);
      if (!box) { expect(designVideoBox(plain)).toBeNull(); continue; }
      expect(box.x + box.w, design.id).toBeLessThanOrEqual(c.width);
      expect(box.y + box.h, design.id).toBeLessThanOrEqual(c.height);
      expect(box.x + box.w, design.id).toBe(c.width); // reaches the right edge, like the photo
      const plainBox = designVideoBox(plain)!;
      expect(plainBox.x + plainBox.w).toBe(1920);
    }
    const doc = { ...designDocument(MENU_DESIGNS.find((d) => d.id === "smokehouse-bbq")!), videoMediaId: "11111111-1111-4111-8111-111111111111" };
    const draftOn = withTicker(doc);
    // Working copy says ticker on, the published image is still the plain one: the zone stays on 1920×1080.
    expect(playerComposition(drawnAs(draftOn, false), "https://x/still.png", "https://x/v.mp4")).toMatchObject({ canvasWidth: 1920, canvasHeight: 1080 });
    // Working copy says off, the published image is the ticker canvas: the zone is on 2158×1080.
    expect(playerComposition(drawnAs(doc, true), "https://x/still.png", "https://x/v.mp4")).toMatchObject({ canvasWidth: 2158, canvasHeight: 1080 });
    expect(playerComposition(doc, "https://x/still.png", "https://x/v.mp4")).toMatchObject({ canvasWidth: 1920, canvasHeight: 1080 });
  });

  it("the ticker key still round-trips through parseLayout (storage unchanged)", () => {
    const parsed = parseLayout(withTicker(designDocument(MENU_DESIGNS[0])));
    expect(parsed.ok && parsed.value.ticker?.enabled).toBe(true);
  });

  it("the TV player accepts the ticker canvases for a video zone and keeps everything else as before", () => {
    const html = readFileSync("public/player.html", "utf8");
    expect(html).toContain("c.canvasWidth === 2158 && c.canvasHeight === 1080");
    expect(html).toContain("c.canvasWidth === 1165 && c.canvasHeight === 1920");
    expect(html).toContain("c.canvasWidth === 1080 && c.canvasHeight === 1920");
    expect(html).toContain("return { w: 1920, h: 1080 };");
  });

  it("the editor preview draws the live ticker toggle, never the ticker key that was loaded with the board", () => {
    const src = readFileSync("components/menu-templates.tsx", "utf8");
    const at = src.indexOf("const viewDoc = useMemo");
    expect(at).toBeGreaterThan(0);
    const block = src.slice(at, at + 420);
    expect(block).toContain("const { ticker: _loaded, ...rest } = doc;");
    expect(block).toContain("tickerCanvasOn && tickerShown ? { ...rest, ticker: tickerShown } : rest");
  });
});
