import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/i18n/client";
import { SetupTracker } from "@/components/setup-tracker";
import { buildV2State } from "@/lib/onboarding";

/** PAN-35: the Overview setup guide reads comfortably in any column; steps, order and links are unchanged. */
const fresh = () => buildV2State({ milestones: {}, live: {}, confirmed: false, dismissed: false, completedAt: null, legacyFinished: false, celebratedAt: null, previewTarget: null });
const render = (lang: "en" | "es") => renderToStaticMarkup(createElement(LocaleProvider, { initial: lang, children: createElement(SetupTracker, { fixture: fresh(), origin: "https://pekkotv.com" }) }));

describe("PAN-35 setup guide layout", () => {
  it("keeps every step, in order, with the same destinations", () => {
    const html = render("es");
    const order = [...html.matchAll(/data-step="(\w+)"/g)].map((m) => m[1]);
    expect(order).toEqual(["first_menu", "preview_menu", "screen", "show_on_tv", "first_update", "customize_menu", "playlists", "schedules"]);
    for (const href of ["/dashboard/media/menus?new=1", "/dashboard/media", "/dashboard/screens/add#add-screen", "/dashboard/playlists", "/dashboard/schedule"]) expect(html).toContain(`href="${href}"`);
  });

  it("wraps actions under the text by the card's own width, not the viewport", () => {
    const src = readFileSync("components/setup-tracker.tsx", "utf8");
    expect(src).not.toContain("sm:flex-row");
    expect(src).toContain("setup-step-main min-w-0 flex-1 flex flex-wrap");
    expect(src).toContain("setup-step-text min-w-0 grow basis-80");
  });

  it("shows Create my menu as the primary action and the upload link as the secondary one", () => {
    for (const [lang, create, upload] of [["es", "Crear mi menú", "¿Ya tiene un menú? Súbalo."], ["en", "Create my menu", "Already have a menu? Upload it instead."]] as const) {
      const html = render(lang);
      expect(html).toMatch(new RegExp(`class="btn btn-primary[^"]*"[^>]*>${create.replace(/[?¿.]/g, "\\$&")}<`));
      expect(html).toMatch(new RegExp(`class="btn btn-quiet[^"]*"[^>]*>${upload.replace(/[?¿.]/g, "\\$&")}<`));
    }
  });

  it("keeps the pairing address on one line (never broken mid-word) next to its Copy button", () => {
    const html = render("en");
    expect(html).toMatch(/<code class="setup-pair-url[^"]*whitespace-nowrap[^"]*">https:\/\/pekkotv\.com\/pair<\/code><button type="button" class="btn btn-quiet shrink-0">Copy<\/button>/);
    expect(html).not.toContain("break-all");
  });

  it("lets the expanded guide span the Overview content area on wide Peek screens", () => {
    const css = readFileSync("app/peek.css", "utf8");
    expect(css).toContain('.peek .ov-body:has(> [data-testid="setup-tracker"]) { display: block; }');
  });
});
