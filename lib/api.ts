"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "./supabase-browser";
import { currentLocale } from "./i18n/client";
import { makeT, type T } from "./i18n/index";
import { announceScreensChanged, changesScreens, onScreensChanged, showsScreens } from "./screens-sync";
import { ACCOUNT_HEADER_NAME, clearActiveAccount, getActiveAccount, workspaceHeaders } from "./workspace";

export type MediaUse = { id: string; name: string };

export type MediaItem = {
  id: string; fileName: string; sizeBytes: number; createdAt: string; url: string | null;
  kind?: "image" | "video" | "presentation"; durationMs?: number | null; width?: number | null; height?: number | null;
  thumbnailUrl?: string | null;
  sourceMediaId?: string | null;
  slideIndex?: number | null;
  usedIn?: MediaUse[];
  slideCount?: number | null;
  processingStatus?: "pending" | "processing" | "ready" | "failed" | null;
  processingError?: string | null;
  processingDone?: number | null;
  defaultDurationMs?: number | null;
  updatedAt?: string | null;
  coverUrl?: string | null;
};

export type PresentationSlide = {
  id: string; fileName: string; index: number; url: string | null;
  thumbnailUrl?: string | null;
  width: number | null; height: number | null; durationMs: number | null;
};

export type PresentationDetail = {
  id: string; accountId: string; fileName: string; mimeType: string; sizeBytes: number;
  createdAt: string | null; updatedAt: string | null;
  width: number | null; height: number | null;
  processingStatus: string; processingError: string | null;
  processingDone: number; slideCount: number; defaultDurationMs: number;
  coverUrl: string | null; usedIn: MediaUse[]; slides: PresentationSlide[];
};
export type DisplayItem = {
  id: string; name: string; connected: boolean; online: boolean; lastSeenAt: string | null;
  media: { id: string; fileName: string; url: string | null } | null;
  playlist: { id: string; name: string; url: string | null } | null;
  playerError?: string | null;
  entitled?: boolean;
  location?: { id: string; name: string; timezone: string } | null;
  activeSchedules?: ScheduleSummary[];
  currentSchedule?: (ScheduleSummary & { until: string | null }) | null;
  reportedState?: "assigned" | "acknowledged" | "playing" | "pending" | "unknown";
  contentVersion?: number | null;
  acknowledgedAt?: string | null;
  playingAt?: string | null;
  nextChange?: { at: string; label: string; kind: "schedule" | "assignment" } | null;
  boardPreviewUrl?: string | null;
  /** 0037: how the TV is mounted (set by the owner; Pekko never rotates the TV). */
  orientation?: "landscape" | "portrait";
  /** The viewport the TV browser last reported; null until a player that reports it runs. Warnings only. */
  reportedViewport?: { width: number; height: number; at: string | null } | null;
  /** PAN-37: scrolling ticker settings; null or absent = off. */
  ticker?: import("@/lib/ticker").TickerSettings | null;
};

export type ScheduleSummary = { id: string; name: string; playlistId: string; playlistName: string; target: "display" | "group"; priority: number };

export type LocationItem = { id: string; name: string; timezone: string; displayCount: number };

export type ScreenGroupItem = { id: string; name: string; displayIds: string[]; updatedAt: string };

export type ScheduleItem = {
  id: string; name: string; playlistId: string; playlistName: string;
  displayId: string | null; displayName: string | null; groupId: string | null; groupName: string | null;
  weekdays: number[]; startTime: string; endTime: string;
  startsOn: string | null; endsOn: string | null; priority: number; enabled: boolean; updatedAt: string;
};

export type SchedulePreview = {
  displayId: string; timezone: string; from: string; until: string; resolution: string;
  defaultAssignment: { playlistId: string | null; playlistName: string | null; mediaId: string | null; mediaName: string | null };
  segments: {
    start: string; end: string; date: string; source: "schedule" | "default";
    scheduleId: string | null; scheduleName: string | null;
    playlistId: string | null; playlistName: string | null;
    target: "display" | "group" | null; priority: number | null;
  }[];
};

export type PlaylistSummary = {
  id: string; name: string; defaultDurationMs: number; transition: "none" | "fade"; playbackMode?: "auto" | "manual";
  slideCount: number; displayCount: number; publishedAt: string | null; updatedAt: string; revision: number;
  displayNames?: string[];
  thumbnailUrl?: string | null;
};

export type PlaylistDetail = {
  id: string; name: string; defaultDurationMs: number; transition: "none" | "fade"; playbackMode: "auto" | "manual";
  publishedAt: string | null; publishedTransition: "none" | "fade" | null; publishedPlaybackMode?: "auto" | "manual" | null; revision: number; updatedAt: string;
  items: {
    id: string; mediaId: string; fileName: string; url: string | null; thumbnailUrl?: string | null;
    kind?: "image" | "video" | "presentation"; mediaDurationMs?: number | null; durationMs: number | null; position: number;
    slideCount?: number; groupDurationMs?: number | null;
    slides?: { id: string; fileName: string; index: number; url: string | null; width: number | null; height: number | null; durationMs: number | null }[];
  }[];
  displays: { id: string; name: string; assigned: boolean }[];
};

export async function authToken() {
  return (await authSession()).token;
}

/** The access token and the signed-in user id (PAN-48: the stored business is per user). */
export async function authSession(): Promise<{ token: string; userId: string }> {
  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    throw new Error("Sign in to continue.");
  }
  return { token, userId: data.session?.user?.id ?? "" };
}

/** Thrown by api() for a non-2xx reply. Still an Error with the server's (localized) message; adds status and code. */
export class ApiError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function uploadForm(path: string, form: FormData, token: string, onProgress: (percent: number) => void) {
  return new Promise<{ id?: string; error?: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Accept-Language", currentLocale());
    // PAN-48: the business picked in the switcher (none = the default business).
    for (const [name, value] of Object.entries(workspaceHeaders())) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onload = () => {
      let body: { id?: string; error?: string } = {};
      try { body = JSON.parse(xhr.responseText) as { id?: string; error?: string }; } catch { body = {}; }
      if (xhr.status === 401) {
        window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
        reject(new Error("Sign in to continue."));
        return;
      }
      if (xhr.status === 413) {
        reject(new Error("That image is too large to upload."));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(body.error || "Something went wrong. Try again."));
        return;
      }
      onProgress(100);
      resolve(body);
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(form);
  });
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const { token, userId } = await authSession();
  const headers = new Headers(init.headers);
  // PAN-48 Phase 2: act on the business picked in the switcher. Nothing stored = no header = the default business.
  const active = getActiveAccount(userId);
  const sentAccount = Boolean(active) && !headers.has(ACCOUNT_HEADER_NAME);
  if (active && sentAccount) headers.set(ACCOUNT_HEADER_NAME, active);
  headers.set("Authorization", `Bearer ${token}`);
  // I18N-1: error text in the chosen UI language (the account's saved locale wins on the server).
  if (!headers.has("Accept-Language")) headers.set("Accept-Language", currentLocale());
  // Vertical boards (t413u): this web app can edit portrait boards; older clients without this header get 409 on
  // content saves to a vertical board (lib/board-orientation.ts).
  if (!headers.has("X-Pekko-Client-Caps")) headers.set("X-Pekko-Client-Caps", "orientation");
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");

  const res = await fetch(path, { ...init, headers });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    await getSupabase().auth.signOut();
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    throw new Error("Sign in to continue.");
  }
  if (res.status === 413) throw new Error("That image is too large to upload.");
  if (res.status === 403 && body.code === "account_forbidden" && sentAccount) {
    // No longer on that team (removed, or the business is gone): forget it and fall back to the default business.
    // Reads retry once without the header; writes never do, so nothing lands in a business the user didn't pick.
    clearActiveAccount({ notify: true });
    const method = (init.method || "GET").toUpperCase();
    if (method === "GET" || method === "HEAD") return api<T>(path, init);
  }
  if (!res.ok) throw new ApiError(body.error || "Something went wrong. Try again.", res.status, typeof body.code === "string" ? body.code : null);
  if (changesScreens(path, init.method)) announceScreensChanged();
  return body as T;
}

/** Fetch a list, optionally refreshing on an interval. A null path skips the request (preview fixtures). */
export function useApi<T>(path: string | null, refreshMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const id = ++request.current;
    try {
      const next = await api<T>(path);
      if (id !== request.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (id !== request.current) return;
      setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    if (!path) return;
    reload();
    if (!refreshMs) return;
    // Background tabs stop polling (saves server calls); coming back refreshes at once.
    const t = setInterval(() => { if (!document.hidden) reload(); }, refreshMs);
    const onVisible = () => { if (!document.hidden) reload(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [reload, refreshMs, path]);
  // E5-F3: lists, counts and group views of screens refresh as soon as a screen or pairing changes.
  useEffect(() => {
    if (!path || !showsScreens(path)) return;
    return onScreensChanged(() => { void reload(); });
  }, [reload, path]);
  return { data, error, reload };
}

export function timeAgo(iso: string | null, t: T = makeT("en")) {
  if (!iso) return t("time.never");
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return t("time.justNow");
  if (s < 3600) return t("time.minAgo", { n: Math.round(s / 60) });
  if (s < 86400) return t("time.hAgo", { n: Math.round(s / 3600) });
  return t("time.daysAgo", { n: Math.round(s / 86400) });
}

export const formatSize = (b: number) =>
  b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (!minutes) return `${seconds}s`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export type OnboardingStepId = "account" | "business" | "location" | "screen" | "media" | "playlist" | "publish" | "playing";
export type OnboardingState = {
  steps: { id: OnboardingStepId; done: boolean; confirmed?: boolean }[];
  completed: number; total: number; nextStep: OnboardingStepId | null;
  dismissed: boolean; finished: boolean; show: boolean; firstLocationId: string | null;
};
// Menu-first onboarding (GET /api/onboarding?v=2). The v1 type above stays for the Android contract.
export type { OnboardingV2State, OnboardingV2Step, V2StepId as OnboardingV2StepId, PreviewTarget } from "@/lib/onboarding";

export type AnalyticsSummary = {
  screens: { total: number; online: number; offline: number; neverConnected: number };
  uptime: { pct7: number | null; pct30: number | null; coverageFrom: string | null };
  playback: { confirmed: number; unconfirmed: number; nothingAssigned: number };
  playlists: { total: number; published: number; publishes30d: number };
  schedules: { total: number; enabled: number; changes30d: number };
  media: { count: number; images: number; videos: number; bytes: number; inPlaylists: number; unused: number };
  bandwidth: null;
};
export type UptimeScreen = {
  id: string; name: string; online: boolean; lastSeenAt: string | null;
  uptimePct: number | null; onlineSeconds: number; windowSeconds: number;
  daily: { date: string; uptimePct: number | null }[];
};
export type UptimeReport = { days: number; coverageFrom: string | null; screens: UptimeScreen[]; overall: { uptimePct: number | null } };
export type ScreenAnalytics = {
  id: string; name: string; online: boolean; lastSeenAt: string | null;
  uptime7: number | null; uptime30: number | null; coverageFrom: string | null;
  daily: { date: string; uptimePct: number | null }[];
  offline: { startedAt: string; endedAt: string | null; seconds: number }[];
  playback: {
    status: "confirmed" | "unconfirmed" | "nothing";
    confirmed: { version: number; at: string | null } | null;
    expected: { version: number; source: "schedule" | "playlist" | "image" | "none"; name: string | null };
    match: boolean | null;
    history: { version: number; at: string }[];
  };
};
export type ActivityEvent = { at: string; kind: string; subjectId: string | null; subjectName: string | null; detail: Record<string, unknown> };

export type AlertKind = "screen.offline" | "screen.recovered";
export type AlertItem = {
  id: string; kind: AlertKind; screenId: string | null; screenName: string; at: string;
  offlineSince: string; offlineSeconds: number | null; read: boolean; email: string;
};
export type AlertFeed = { alerts: AlertItem[]; unread: number; nextBefore: string | null };
export type AlertPrefs = {
  enabled: boolean; thresholdMinutes: number;
  email: { enabled: boolean; available: boolean; address: string };
  /** Phone (FCM) notifications. Absent from servers before push-hardening. */
  push?: { enabled: boolean; available: boolean };
  limits: { minMinutes: number; maxMinutes: number };
};
