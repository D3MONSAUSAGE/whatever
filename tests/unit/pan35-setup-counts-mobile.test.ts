import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/i18n/client";
import { SetupProgressCard, setupCardCounts } from "@/components/peek/shell-extras";
import { SetupTracker } from "@/components/setup-tracker";
import { buildV2State } from "@/lib/onboarding";

/** PAN-35 follow-up: one total everywhere (the guide's required steps) and a phone "Continue setup" entry in More. */
const base = { confirmed: false, dismissed: false, completedAt: null, legacyFinished: false, celebratedAt: null, previewTarget: null };
const at = "2026-11-30T10:00:00.000Z";
const render = (lang: "en" | "es", el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(LocaleProvider, { initial: lang, children: el }));

describe("PAN-35 follow-up: setup counts", () => {
  it("counts the guide's required steps, never optional ones", () => {
    const fresh = buildV2State({ ...base, milestones: {}, live: {} });
    expect(setupCardCounts(fresh)).toEqual({ done: 0, total: 5, pct: 0 });
    // An optional step (playlists) done does not move the count; a required one does.
    const mixed = buildV2State({ ...base, milestones: { first_menu: at, playlists: at }, live: {} });
    expect(mixed.completed).toBe(2);
    expect(setupCardCounts(mixed)).toEqual({ done: 1, total: 5, pct: 20 });
  });

  it("sidebar card and the guide say the same total, in English and Spanish", () => {
    const state = buildV2State({ ...base, milestones: { first_menu: at, playlists: at }, live: {} });
    const en = render("en", createElement("div", null, createElement(SetupProgressCard, { fixture: state }), createElement(SetupTracker, { fixture: state, origin: "https://pekkotv.com" })));
    expect(en).toContain("Setup: 1 of 5 done");
    expect(en).toContain("1 of 5 steps done.");
    expect(en).not.toMatch(/of 8/);
    const es = render("es", createElement("div", null, createElement(SetupProgressCard, { fixture: state }), createElement(SetupTracker, { fixture: state, origin: "https://pekkotv.com" })));
    expect(es).toContain("Configuración: 1 de 5 listos");
    expect(es).toContain("1 de 5 pasos completados.");
    expect(es).not.toMatch(/de 8/);
  });

  it("completion and visibility rules are unchanged (hidden when the required steps are done)", () => {
    const done = buildV2State({ ...base, milestones: { first_menu: at, preview_menu: at, screen: at, show_on_tv: at, first_update: at }, live: {} });
    expect(done.finished).toBe(true);
    expect(render("en", createElement(SetupProgressCard, { fixture: done }))).toBe("");
    expect(render("en", createElement(SetupProgressCard, { fixture: done, variant: "sheet" }))).toBe("");
  });
});

describe("PAN-35 follow-up: phone Continue setup", () => {
  it("renders the same entry for the More sheet, linking to the guide on Overview", () => {
    const fresh = buildV2State({ ...base, milestones: {}, live: {} });
    const en = render("en", createElement(SetupProgressCard, { fixture: fresh, variant: "sheet" }));
    expect(en).toContain('data-testid="peek-setup-card-mobile"');
    expect(en).toMatch(/<a [^>]*href="\/dashboard"[^>]*>Continue setup<\/a>/);
    expect(render("es", createElement(SetupProgressCard, { fixture: fresh, variant: "sheet" }))).toMatch(/>Continuar configuración<\/a>/);
  });

  it("sits at the top of the phone More sheet and closes it on tap", () => {
    const shell = readFileSync("components/shell.tsx", "utf8");
    expect(shell).toContain('<SetupProgressCard variant="sheet" fixture={preview ? PREVIEW_SETUP : undefined} onNavigate={() => setMore(false)} />');
    expect(shell.indexOf('variant="sheet"')).toBeLessThan(shell.indexOf('sheetLink("/dashboard", "dash.nav.overview"'));
  });
});
