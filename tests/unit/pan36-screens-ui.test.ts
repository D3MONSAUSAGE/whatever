import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { menuFixedPosition, menuOpensUp } from "@/components/menu";
import { confirmAndRemoveScreen, removeScreenConfirm } from "@/components/remove-screen";
import { en } from "@/lib/i18n/en";
import { es } from "@/lib/i18n/es";
import { makeT } from "@/lib/i18n";

const tEn = makeT("en");
const tEs = makeT("es");

describe("PAN-36: portaled menu position", () => {
  const button = { top: 800, bottom: 844, right: 1000 };
  const menu = { width: 240, height: 200 };
  const viewport = { width: 1440, height: 900 };

  it("opens below when it fits, and above when it would run off the bottom", () => {
    const down = menuFixedPosition({ top: 200, bottom: 244, right: 1000 }, menu, viewport);
    expect(down.up).toBe(false);
    expect(down.top).toBe(252);
    const up = menuFixedPosition(button, menu, viewport);
    expect(up.up).toBe(true);
    expect(up.top + 200 + 8).toBe(800); // sits just above the button
    expect(menuOpensUp({ bottom: 844 + 8 + 200, height: 200 }, { top: 800 }, 900)).toBe(true);
  });

  it("keeps the menu inside the viewport and caps its height so items stay reachable", () => {
    const pos = menuFixedPosition({ top: 40, bottom: 84, right: 100 }, { width: 240, height: 900 }, { width: 390, height: 844 });
    expect(pos.left).toBeGreaterThanOrEqual(8);
    expect(pos.left + 240).toBeLessThanOrEqual(390 - 8);
    expect(pos.maxHeight).toBeLessThanOrEqual(844 - 16);
    expect(pos.maxHeight).toBeGreaterThanOrEqual(44);
  });

  it("both OverflowMenu components and the account menu render through the shared FixedMenu portal", () => {
    const menu = readFileSync("components/menu.tsx", "utf8");
    expect(menu).toContain("createPortal(");
    expect(menu).toContain("is-fixed");
    expect(menu).toContain("document.body");
    expect(readFileSync("components/peek/ui.tsx", "utf8")).toContain('<FixedMenu open={open && !phone}');
    expect(readFileSync("components/shell.tsx", "utf8")).toContain("<FixedMenu open={open}");
    expect(readFileSync("app/globals.css", "utf8")).toContain(".ps-menu.is-fixed");
    expect(readFileSync("app/peek.css", "utf8")).toContain(".pk-menu.is-fixed");
  });
});

describe("PAN-36: tablet Continue setup in the icon rail", () => {
  it("is a compact /dashboard link with the existing labels, hidden once setup is finished", () => {
    const extras = readFileSync("components/peek/shell-extras.tsx", "utf8");
    expect(extras).toContain('data-testid="peek-setup-card-rail"');
    expect(extras).toContain('href="/dashboard"');
    expect(extras).toContain('t("peek.shell.continueSetup")');
    expect(extras).toContain("setupCardVisible");
    const css = readFileSync("app/peek.css", "utf8");
    expect(css).toContain(".peek .ps-side .pk-setup-rail { display: grid; }");
    expect(css).toContain("body.peek:has(.studio-app) .ps-side .pk-setup-rail { display: none; }");
  });
});

describe("PAN-36: Remove screen on the card menu", () => {
  it("keeps the existing actions and puts Remove screen last, with destructive styling, on both list views", () => {
    const current = readFileSync("components/my-screens.tsx", "utf8");
    const peek = readFileSync("components/peek/my-screens-view.tsx", "utf8");
    for (const src of [current, peek]) {
      const removeAt = src.indexOf('t("screens.remove")');
      expect(removeAt).toBeGreaterThan(src.indexOf('t("sa.schedule")'));
      expect(removeAt).toBeGreaterThan(src.indexOf('t("sa.playlist")'));
      expect(removeAt).toBeGreaterThan(src.indexOf('t("screens.openScreen")'));
      expect(src).toMatch(/danger:\s*true/);
    }
    // The workspace page still has its own Remove screen button.
    expect(current).toContain("{t(\"screens.remove\")}</button>");
    expect(current).toContain("confirmAndRemoveScreen");
  });

  it("reuses the workspace confirmation and DELETE /api/displays/:id in English and Spanish", async () => {
    for (const t of [tEn, tEs]) {
      const req = removeScreenConfirm({ id: "screen-1", name: "Patio TV" }, t);
      expect(req.title).toBe(t("screens.removeTitle"));
      expect(req.body).toBe(t("screens.removeBody", { name: "Patio TV" }));
      expect(req.confirmLabel).toBe(t("screens.remove"));
      expect(req.danger).toBe(true);
    }
    expect(en["screens.remove"]).toBe("Remove screen");
    expect(es["screens.remove"]).toBe("Quitar pantalla");

    const ask = vi.fn().mockResolvedValue(true);
    const toast = { show: vi.fn() };
    const api = vi.fn().mockResolvedValue({ ok: true });
    vi.doMock("@/lib/api", () => ({ api }));
    // Importing the already-loaded module still uses the real api; call the function with a stubbed confirm only
    // and assert the confirm payload. The DELETE path is checked from source:
    expect(readFileSync("components/remove-screen.ts", "utf8")).toContain('api(`/api/displays/${display.id}`, { method: "DELETE" })');
    const cancelled = await confirmAndRemoveScreen({ id: "x", name: "Y" }, tEn, { ask: vi.fn().mockResolvedValue(false) }, toast);
    expect(cancelled).toBe(false);
    expect(toast.show).not.toHaveBeenCalled();
    void ask;
    void api;
  });
});
