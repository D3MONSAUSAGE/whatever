import type { MediaItem } from "@/lib/api";
import { isReadyMediaStatus } from "@/lib/media-ready";

export const FULL_VIDEO_DEFAULT_DURATION_MS = 10000;
export const FULL_VIDEO_MAX_NAME = 80;

/** Clean a video file name into a sensible default board/playlist name. */
export function defaultVideoBoardName(fileName: string, fallback = "Full-screen video"): string {
  const withoutExt = fileName.trim().replace(/\.[^/.\s]+$/, "");
  const cleaned = withoutExt.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.length > FULL_VIDEO_MAX_NAME ? cleaned.slice(0, FULL_VIDEO_MAX_NAME).trimEnd() : cleaned;
}

/** Pick 16:9 or 9:16 preview frame based on the video's dimensions. */
export function videoPreviewOrientation(width: number | null | undefined, height: number | null | undefined): "landscape" | "portrait" {
  if (typeof width === "number" && typeof height === "number" && width > 0 && height > 0 && height > width) {
    return "portrait";
  }
  return "landscape";
}

/** Payload for PUT /api/playlists/:id — one direct video item, no transition, auto loop. */
export function buildFullVideoPlaylistPayload(name: string, mediaId: string) {
  return {
    name: name.trim(),
    defaultDurationMs: FULL_VIDEO_DEFAULT_DURATION_MS,
    transition: "none" as const,
    playbackMode: "auto" as const,
    items: [{ mediaId, durationMs: null as number | null }],
  };
}

/** Ready videos in the account's media library that can be played immediately on TVs. */
export function readyLibraryVideos(items: MediaItem[] | null | undefined): MediaItem[] {
  if (!items?.length) return [];
  return items.filter((item) => item.kind === "video" && isReadyMediaStatus(item.processingStatus));
}
