import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DisplayItem } from "@/lib/api";
import { LocaleProvider } from "@/lib/i18n/client";
import { ScreenWorkspace } from "@/components/my-screens";
import { TickerPreview } from "@/components/screen-ticker";
import { UploadsProvider } from "@/components/uploads";
import type { TickerSettings } from "@/lib/ticker";

const ticker: TickerSettings = {
  enabled: true,
  message: "Happy hour 3-6",
  speed: "normal",
  textColor: "#ffffff",
  backgroundColor: "#111816",
};

const screen = (extra: Partial<DisplayItem> = {}): DisplayItem =>
  ({
    id: "s1",
    name: "Front counter",
    connected: true,
    online: true,
    lastSeenAt: new Date().toISOString(),
    media: { id: "m1", fileName: "lunch.png", url: "/lunch.png" },
    playlist: null,
    ticker,
    ...extra,
  }) as DisplayItem;

const wrap = (child: ReturnType<typeof h>) =>
  renderToStaticMarkup(h(LocaleProvider, { initial: "en", children: h(UploadsProvider, { children: child }) }));

function previewCard(html: string) {
  const start = html.indexOf('data-testid="screen-preview-card"');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</article>", start) + 10);
}

describe("PAN-46: the screen page has one preview that follows orientation and the ticker", () => {
  it("the right-hand preview is the existing TickerPreview, not a fixed 16:9 box", () => {
    const src = readFileSync("components/my-screens.tsx", "utf8");
    expect(src).toContain("hidePreview");
    expect(src).toContain("<TickerPreview");
    expect(src).toContain("data-testid=\"screen-preview-card\"");
    // The old always-horizontal frame must not come back.
    expect(src).not.toMatch(/screen-preview-card[\s\S]*aspect-video bg-ink rounded-xl overflow-hidden grid place-items-center/);
  });

  it("a horizontal screen shows one landscape preview in the right card, none in the ticker form", () => {
    const html = wrap(h(ScreenWorkspace, { id: "s1", fixture: screen() }));
    expect(html.match(/data-testid="ticker-preview"/g)?.length).toBe(1);
    const card = previewCard(html);
    expect(card).toContain('data-testid="ticker-preview"');
    expect(card).toContain('data-orientation="landscape"');
    expect(card).toContain("aspect-video");
    expect(card).toContain('src="/lunch.png"');
    expect(card).toContain("Happy hour 3-6");
    expect(card).toContain("This is a preview of the assigned file, not a live picture of the TV.");
    // Ticker settings stay in the left column; their leftover preview heading does not.
    expect(html).toContain("data-testid=\"screen-ticker\"");
    expect(html).not.toContain("This is how the TV will look. Nothing changes until you publish.");
  });

  it("a vertical screen switches that same preview to a tall 9:16 frame, like the board editor", () => {
    const html = wrap(h(ScreenWorkspace, {
      id: "s1",
      fixture: screen({
        orientation: "portrait",
        reportedViewport: { width: 1920, height: 1080, at: new Date().toISOString() },
      }),
    }));
    expect(html.match(/data-testid="ticker-preview"/g)?.length).toBe(1);
    const card = previewCard(html);
    expect(card).toContain('data-orientation="portrait"');
    expect(card).toContain("aspect-[9/16]");
    expect(card).not.toContain("aspect-video");
    // The existing TV-is-still-horizontal warning stays next to the mount setting, not in the preview card.
    expect(html).toContain("data-testid=\"screen-viewport-mismatch\"");
    expect(card).not.toContain("data-testid=\"screen-viewport-mismatch\"");
  });

  it("a screen group still has its own inline ticker preview (no right-hand panel there)", () => {
    const src = readFileSync("components/my-screens.tsx", "utf8");
    const groupStart = src.indexOf("export function GroupWorkspace");
    const group = src.slice(groupStart, src.indexOf("export function", groupStart + 10) === -1 ? undefined : src.length);
    // GroupWorkspace is the last exported screen helper besides OfflineTitle; just assert the group call site.
    expect(src).toMatch(/data-testid="group-ticker"[\s\S]*<ScreenTicker target=\{\{ kind: "group"/);
    expect(group).not.toContain("hidePreview");
  });

  it("TickerPreview itself marks landscape vs portrait the same way both call sites rely on", () => {
    const landscape = renderToStaticMarkup(h(TickerPreview, { ticker: null, image: "/x.png", portrait: false }));
    const portrait = renderToStaticMarkup(h(TickerPreview, { ticker: null, image: "/x.png", portrait: true }));
    expect(landscape).toContain('data-orientation="landscape"');
    expect(landscape).toContain("aspect-video");
    expect(portrait).toContain('data-orientation="portrait"');
    expect(portrait).toContain("aspect-[9/16]");
  });
});
