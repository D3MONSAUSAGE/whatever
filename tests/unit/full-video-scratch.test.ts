import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "@/lib/i18n/client";
import { en } from "@/lib/i18n/en";
import { es } from "@/lib/i18n/es";
import {
  buildFullVideoPlaylistPayload,
  defaultVideoBoardName,
  FULL_VIDEO_DEFAULT_DURATION_MS,
  readyLibraryVideos,
  videoPreviewOrientation,
} from "@/lib/full-video";
import { FullVideoStudio, ScratchChoice } from "@/components/full-video-studio";
import { FILE_UPLOAD } from "@/lib/file-upload";
import type { DisplayItem, MediaItem } from "@/lib/api";

describe("full-screen video helpers", () => {
  it("builds a clean default name from video filenames", () => {
    expect(defaultVideoBoardName("summer_promo-2026.mp4")).toBe("summer promo 2026");
    expect(defaultVideoBoardName("  my__clip.MOV  ")).toBe("my clip");
    expect(defaultVideoBoardName(".mp4", "Fallback")).toBe("Fallback");
    expect(defaultVideoBoardName("a".repeat(120) + ".mp4").length).toBeLessThanOrEqual(80);
  });

  it("picks portrait vs landscape preview orientation from video dimensions", () => {
    expect(videoPreviewOrientation(1920, 1080)).toBe("landscape");
    expect(videoPreviewOrientation(1080, 1920)).toBe("portrait");
    expect(videoPreviewOrientation(1080, 1080)).toBe("landscape");
    expect(videoPreviewOrientation(null, null)).toBe("landscape");
  });

  it("builds a direct single-video playlist payload with zero transition and auto loop", () => {
    const payload = buildFullVideoPlaylistPayload("  Lobby Loop  ", "11111111-1111-4111-8111-111111111111");
    expect(payload).toEqual({
      name: "Lobby Loop",
      defaultDurationMs: FULL_VIDEO_DEFAULT_DURATION_MS,
      transition: "none",
      playbackMode: "auto",
      items: [{ mediaId: "11111111-1111-4111-8111-111111111111", durationMs: null }],
    });
  });

  it("filters library items to ready videos only", () => {
    const items: MediaItem[] = [
      { id: "v1", fileName: "ready.mp4", sizeBytes: 1000, createdAt: "", url: "https://example.com/1.mp4", kind: "video", processingStatus: "ready" },
      { id: "v2", fileName: "legacy.mp4", sizeBytes: 1000, createdAt: "", url: "https://example.com/2.mp4", kind: "video", processingStatus: null },
      { id: "v3", fileName: "converting.mov", sizeBytes: 1000, createdAt: "", url: null, kind: "video", processingStatus: "processing" },
      { id: "v4", fileName: "failed.mov", sizeBytes: 1000, createdAt: "", url: null, kind: "video", processingStatus: "failed" },
      { id: "i1", fileName: "menu.png", sizeBytes: 1000, createdAt: "", url: "https://example.com/m.png", kind: "image" },
    ];
    expect(readyLibraryVideos(items).map((x) => x.id)).toEqual(["v1", "v2"]);
  });
});

describe("Start from scratch chooser and FullVideoStudio UI", () => {
  const sampleDisplays: DisplayItem[] = [
    {
      id: "d1",
      name: "Living Room TV",
      connected: true,
      online: true,
      lastSeenAt: "2026-12-17T20:00:00Z",
      media: null,
      playlist: null,
    },
    {
      id: "d2",
      name: "Unpaired TV",
      connected: false,
      online: false,
      lastSeenAt: null,
      media: null,
      playlist: null,
    },
  ];

  const sampleVideos: MediaItem[] = [
    {
      id: "v1",
      fileName: "promo.mp4",
      sizeBytes: 2048,
      createdAt: "2026-12-17T20:00:00Z",
      url: "https://example.com/promo.mp4",
      kind: "video",
      width: 1920,
      height: 1080,
      processingStatus: "ready",
    },
  ];

  for (const locale of ["en", "es"] as const) {
    it(`renders ScratchChoice with both full-screen video and blank board options (${locale})`, () => {
      const html = renderToStaticMarkup(
        createElement(LocaleProvider, {
          initial: locale,
          children: createElement(ScratchChoice, { onBlank: () => {}, onFullVideo: () => {}, onBack: () => {} }),
        }),
      );
      const dict = locale === "es" ? es : en;
      expect(html).toContain('data-testid="scratch-choice"');
      expect(html).toContain('data-testid="scratch-choice-video"');
      expect(html).toContain('data-testid="scratch-choice-blank"');
      expect(html).toContain(dict["fv.videoTitle"]);
      expect(html).toContain(dict["fv.blankTitle"]);
      expect(html).toContain(dict["fv.videoBadge"]);
    });

    it(`renders FullVideoStudio with video upload, library selector, screen checklist, and TV preview (${locale})`, () => {
      const html = renderToStaticMarkup(
        createElement(LocaleProvider, {
          initial: locale,
          children: createElement(FullVideoStudio, {
            displays: sampleDisplays,
            initialScreenId: "d1",
            preview: true,
            fixtureVideos: sampleVideos,
            onBack: () => {},
            onClose: () => {},
          }),
        }),
      );
      const dict = locale === "es" ? es : en;
      expect(html).toContain('data-testid="full-video-studio"');
      expect(html).toContain(`accept="${FILE_UPLOAD.video.accept}"`);
      expect(html).toContain("promo.mp4");
      expect(html).toContain("Living Room TV");
      expect(html).not.toContain("Unpaired TV");
      expect(html).toContain('data-testid="full-video-stage"');
      expect(html).toContain(dict["tpl.orientationHorizontal"]);
      expect(html).toContain(dict["tpl.orientationVertical"]);
      expect(html).toContain(dict["fv.previewNote"]);
    });
  }
});

describe("full-screen video save request", () => {
  it("saves the playlist with a method the playlist route supports (PATCH, not PUT)", async () => {
    const { readFileSync } = await import("node:fs");
    const studio = readFileSync("components/full-video-studio.tsx", "utf8");
    const route = readFileSync("app/api/playlists/[id]/route.ts", "utf8");
    const save = studio.slice(studio.indexOf("await api(`/api/playlists/${id}`"));
    const method = save.match(/method: "(\w+)"/)?.[1];
    expect(method).toBe("PATCH");
    expect(route).toContain(`export const ${method} =`);
    expect(studio).not.toContain('method: "PUT"');
  });
});
