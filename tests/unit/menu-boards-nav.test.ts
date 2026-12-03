import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "@/lib/i18n/en";
import { MAIN_NAV, MENU_BOARDS_HREF, isContentPath, isMainNavActive, isMenuBoardsPath } from "@/lib/content-nav";

const active = (path: string) => MAIN_NAV.filter((item) => isMainNavActive(item.href, path)).map((item) => item.label);

describe("Menu Boards in the main navigation (t248u)", () => {
  it("is a top-level item right after My Screens, pointing at the existing board list route", () => {
    expect(MAIN_NAV.map((item) => item.label)).toEqual(["My Screens", "Digital Boards", "Content", "Playlists", "Schedules", "Account"]);
    expect(MAIN_NAV[1].href).toBe("/dashboard/media/menus");
    expect(MENU_BOARDS_HREF).toBe("/dashboard/media/menus");
    expect(existsSync("app/dashboard/media/menus/page.tsx")).toBe(true);
  });

  it("highlights Menu Boards (and only Menu Boards) on the list and in both editors", () => {
    for (const path of [
      "/dashboard/media/menus",
      "/dashboard/media/menus/",
      "/dashboard/media/menus?board=board-lunch",
      "/dashboard/media/menus?menu=menu-dinner",
      "/dashboard/media/layout-studio",
      "/dashboard/media/layout-studio?screen=abc",
      "/layout-studio",
    ]) {
      expect(isMenuBoardsPath(path)).toBe(true);
      expect(active(path)).toEqual(["Digital Boards"]);
      expect(isContentPath(path)).toBe(false);
    }
  });

  it("keeps Content current for the rest of the library", () => {
    for (const path of ["/dashboard/content", "/dashboard/media", "/dashboard/media?kind=presentation", "/dashboard/media/promos", "/dashboard/media/presentations/deck-1"]) {
      expect(active(path)).toEqual(["Content"]);
      expect(isContentPath(path)).toBe(true);
    }
    expect(isMenuBoardsPath("/dashboard/media/menusx")).toBe(false);
    expect(active("/dashboard/screens")).toEqual(["My Screens"]);
    expect(active("/dashboard/playlists/pl-1")).toEqual(["Playlists"]);
    expect(active("/dashboard/account/brand-kit")).toEqual(["Account"]);
  });

  it("renders the item in the sidebar and in the five-tab phone bar from the shared list, with an existing icon", () => {
    const shell = readFileSync("components/shell.tsx", "utf8");
    expect(shell).toContain("MAIN_NAV.map");
    expect(shell).toContain("IconGrid");
    // Redesign phase 1: four section tabs plus More (Overview, Playlists, Account live in More).
    expect(shell).toContain('const PHONE_TABS = ["/dashboard/screens", "/dashboard/media/menus", "/dashboard/content", "/dashboard/schedule"]');
    expect(readFileSync("app/globals.css", "utf8")).toMatch(/\.ps-mtabs \{[^}]*grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
    expect(shell).toContain("isMainNavActive(href, path)");
    expect(readFileSync("components/icons.tsx", "utf8")).toContain("export function IconGrid()");
  });

  it("fits the phone bar with short labels while keeping the full name for screen readers", () => {
    expect(MAIN_NAV.find((item) => item.label === "Digital Boards")?.short).toBe("Boards");
    expect(MAIN_NAV.find((item) => item.label === "My Screens")?.short).toBe("Screens");
    for (const item of MAIN_NAV) expect((item.short ?? item.label).length).toBeLessThanOrEqual(9);
    const shell = readFileSync("components/shell.tsx", "utf8");
    // WCAG 2.5.3: the accessible name contains the visible text, e.g. "Menus (Menu Boards)".
    expect(shell).toContain("aria-label={phoneAria(t(item.shortKey ?? item.labelKey), t(item.labelKey))}");
    expect(shell).not.toContain("sr-only");
    // Icons are keyed by href, so reordering MAIN_NAV can't mismatch them.
    expect(shell).toContain('"/dashboard/media/menus": IconGrid');
    for (const item of MAIN_NAV) expect(shell).toContain(`"${item.href}": Icon`);
    expect(readFileSync("components/menu-boards.tsx", "utf8")).toContain('eyebrow={t("mb.eyebrow")}'); // I18N-3
    expect(en["mb.eyebrow"]).toBe("Digital Boards"); // PAN-38 rename (label only; route unchanged)
  });

  it("keeps Brand Kit reachable from the account menu and the phone More sheet, not as a new section", () => {
    const shell = readFileSync("components/shell.tsx", "utf8");
    expect(shell).toContain('item("/dashboard/account/brand-kit", t("dash.nav.brandKit"), <IconBrush />)');
    expect(shell).toContain('sheetLink("/dashboard/account/brand-kit", "dash.nav.brandKit", IconBrush)');
    expect(MAIN_NAV.some((item) => item.label === "Brand Kit")).toBe(false);
    // Brand Kit pages still mark Account as the current section.
    expect(active("/dashboard/account/brand-kit")).toEqual(["Account"]);
  });

});
