import { billingEnforced, OVER_LIMIT_PAYLOAD, playerGate, SUSPENDED_PAYLOAD } from "@/lib/server/entitlements";
import { BUCKET, db } from "@/lib/server/supabase";
import { sha256 } from "@/lib/server/crypto";
import { fail, json, readJson } from "@/lib/server/http";
import { readPlaybackSchedule } from "@/lib/server/playback";
import { isMissingSchema } from "@/lib/server/schema";
import { playerPollMs } from "@/lib/server/limits";
import { catchupPoll } from "@/lib/server/playback-report";
import { PLAYER_BUILD } from "@/lib/player-build";
import { expandPresentationRows } from "@/lib/server/presentation-groups";
import { attachLayoutCompositions } from "@/lib/server/layout-player";
import { layoutStudioEnabled } from "@/lib/layout-studio";
import { isReadyMediaStatus } from "@/lib/media-ready";
import { playerTicker, type PlayerBoardTickers, type PlayerTicker } from "@/lib/ticker";
import { boardTickersFor } from "@/lib/server/ticker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const URL_TTL_SECONDS = 3600;

const MANUAL_POLL_MS = 1500;

async function pendingCommands(tokenHash: string): Promise<{ seq: number; command: "next" | "prev" }[]> {
  const { data, error } = await db().rpc("player_pending_commands", { p_token_hash: tokenHash });
  if (error || !data) return [];
  return (data as { seq: number; command: string }[])
    .filter((row) => row.command === "next" || row.command === "prev")
    .map((row) => ({ seq: Number(row.seq), command: row.command as "next" | "prev" }));
}

function pollFor(mode: "auto" | "manual" | null, commands: { seq: number }[]): number {
  if (mode === "manual" || commands.length) return MANUAL_POLL_MS;
  return playerPollMs();
}

async function displaySync(displayId: string): Promise<{ confirmedVersion: unknown; confirmedAt: unknown; orientation?: "landscape" | "portrait"; ticker?: unknown; accountId?: string }> {
  // 0042 (PAN-37): also the scrolling ticker settings (and, PAN-38, the account for its boards' tickers).
  const withTicker = await db().from("displays").select("confirmed_version, confirmed_at, acknowledged_at, orientation, ticker, account_id").eq("id", displayId).maybeSingle();
  if (!withTicker.error && withTicker.data) {
    const d = withTicker.data;
    return { confirmedVersion: d.confirmed_version, confirmedAt: d.acknowledged_at || d.confirmed_at, orientation: d.orientation === "portrait" ? "portrait" : "landscape", ticker: d.ticker, accountId: d.account_id ? String(d.account_id) : undefined };
  }
  // 0037: also the screen's configured orientation (setup guidance on the TV only).
  const withOrientation = await db().from("displays").select("confirmed_version, confirmed_at, acknowledged_at, orientation").eq("id", displayId).maybeSingle();
  if (!withOrientation.error && withOrientation.data) {
    const d = withOrientation.data;
    return { confirmedVersion: d.confirmed_version, confirmedAt: d.acknowledged_at || d.confirmed_at, orientation: d.orientation === "portrait" ? "portrait" : "landscape" };
  }
  const rich = await db().from("displays").select("confirmed_version, confirmed_at, acknowledged_at").eq("id", displayId).maybeSingle();
  if (!rich.error && rich.data) {
    return { confirmedVersion: rich.data.confirmed_version, confirmedAt: rich.data.acknowledged_at || rich.data.confirmed_at };
  }
  const plain = await db().from("displays").select("confirmed_version, confirmed_at").eq("id", displayId).maybeSingle();
  if (plain.error || !plain.data) return { confirmedVersion: null, confirmedAt: null };
  return { confirmedVersion: plain.data.confirmed_version, confirmedAt: plain.data.confirmed_at };
}

async function playbackModeHint(displayId: string): Promise<"auto" | "manual" | null> {
  const { data } = await db()
    .from("display_playback")
    .select("playback_mode")
    .eq("display_id", displayId)
    .maybeSingle();
  if (data?.playback_mode === "manual") return "manual";
  if (data?.playback_mode === "auto") return "auto";
  return null;
}

type PlaylistItem = {
  mediaId: string;
  url: string;
  durationMs: number;
  kind: "image" | "video";
  width: number | null;
  height: number | null;
  /** Set only on slides expanded from a presentation group. Older players ignore these. */
  groupId?: string;
  groupName?: string;
  groupIndex?: number;
  groupCount?: number;
  /** Present only when LAYOUT_STUDIO is exactly "1" and the board has one video. */
  composition?: {
    layoutVersion: 1;
    fallbackUrl: string;
    canvasWidth: number;
    canvasHeight: number;
    video?: { mediaId: string; url: string; box: { x: number; y: number; w: number; h: number } };
  };
};
type PlaylistPayload = { id: string; transition: "none" | "fade"; playbackMode: "auto" | "manual"; items: PlaylistItem[] };
type PlaylistRow = {
  playlist_id: string;
  transition: string | null;
  playback_mode?: string | null;
  position: number;
  media_id: string;
  storage_path: string;
  duration_ms: number;
  kind?: string | null;
  width?: number | null;
  height?: number | null;
};

// TV poll (every pollMs; 10 s on older players) and heartbeat. `?v=` is the version the TV is showing;
// a signed URL is only issued when it differs. A single assigned image keeps
// the original JSON. A playlist adds a `playlist` object.
export async function GET(req: Request) {
  const token = req.headers.get("x-display-token") || "";
  if (token.length < 20 || token.length > 200) return fail("unauthorized", 401);

  const tokenHash = sha256(token);
  const { data, error } = await db().rpc("player_state", { p_token_hash: tokenHash });
  if (error) return fail("unavailable", 503);
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) return fail("unauthorized", 401);
  // Billing gate (BILLING_ENFORCE=1). 402 keeps the token, so the screen resumes on its own
  // once the plan is active again; it never unpairs or deletes anything.
  if (billingEnforced()) {
    const gate = await playerGate(String(row.display_id));
    if (gate === "account") return json({ ...SUSPENDED_PAYLOAD, pollMs: 60_000 }, 402);
    if (gate === "screen") return json({ ...OVER_LIMIT_PAYLOAD, pollMs: 60_000 }, 402);
  }

  const schedule = await readPlaybackSchedule(String(row.display_id), Number(row.content_version));
  if (schedule.kind === "error") return fail("unavailable", 503);
  const version = schedule.kind === "on" ? schedule.version : Number(row.content_version);
  const commands = await pendingCommands(tokenHash);
  const modeHint = await playbackModeHint(String(row.display_id));
  const sync = await displaySync(String(row.display_id));
  const extra: {
    pollMs: number;
    nextTransitionAt?: string;
    commands: { seq: number; command: "next" | "prev" }[];
    layoutStudio: boolean;
    catchupMs?: number;
    catchupForMs?: number;
    playerBuild: string;
    displayOrientation?: "landscape" | "portrait";
    ticker?: PlayerTicker;
    boardTickers?: PlayerBoardTickers;
  } = {
    pollMs: pollFor(modeHint, commands),
    commands,
    // false tells an updated player to drop a zone even when the content version did not change.
    layoutStudio: layoutStudioEnabled(),
    // The current TV player build; an older page still running on a TV reloads itself once (public/player.html).
    playerBuild: PLAYER_BUILD,
    ...catchupPoll(version, sync.confirmedVersion, sync.confirmedAt),
    // Additive (0037): sent only for screens set up as vertical, so every landscape payload stays byte-identical.
    // Guidance only; older players ignore it.
    ...(sync.orientation === "portrait" ? { displayOrientation: "portrait" as const } : {}),
  };
  // Additive (PAN-37, 0042): sent on every 200 answer, unchanged ones included, only while the ticker is on, so
  // ticker-off payloads stay byte-identical. It is not part of the content version: the TV applies it in place.
  const ticker = playerTicker(sync.ticker);
  if (ticker) extra.ticker = ticker;
  // Additive (PAN-38, 0043): the published tickers of this account's boards, keyed by board image media id. The TV
  // shows one only while that board is on screen, and only when the screen's own ticker is off (so it is not sent then).
  // Absent when no board has one on: payloads stay byte-identical. Not part of the content version either.
  if (!ticker && sync.accountId) {
    const boards = await boardTickersFor(sync.accountId);
    if (boards) extra.boardTickers = boards;
  }
  if (schedule.kind === "on" && schedule.nextTransitionAt) extra.nextTransitionAt = schedule.nextTransitionAt;
  const overrideId = schedule.kind === "on" ? schedule.overridePlaylistId : null;

  const params = new URL(req.url).searchParams;
  const shown = params.get("v");
  const refresh = params.get("refresh") === "1";
  const versionMatches = shown !== null && shown !== "" && Number(shown) === version;

  // An active schedule plays that playlist's published slides, even when the
  // screen's everyday assignment is a single image. No active rule keeps the
  // original JSON, including the content version.
  if (overrideId) {
    if (versionMatches && !refresh) return json({ version, unchanged: true, ...extra });
    const playlist = await publishedPlaylistById(overrideId, schedule.kind === "on" ? schedule.accountId : "");
    if (playlist === "error") return fail("unavailable", 503);
    if (!playlist) return json({ version, mediaId: null, url: null, ...extra });
    extra.pollMs = pollFor(playlist.playbackMode, commands);
    return json({
      version,
      mediaId: playlist.items[0].mediaId,
      url: playlist.items[0].url,
      playlist,
      ...extra,
    });
  }

  if (row.storage_path) {
    // Bug sweep #2: `refresh=1` asks for fresh signed links even when the version is unchanged, the same as
    // for playlists. Without it, a single assigned image kept its old (1-hour) link. Older players never send it.
    if (versionMatches && !refresh) return json({ version, unchanged: true, ...extra });
    const { data: signed, error: signErr } = await db()
      .storage.from(BUCKET)
      .createSignedUrl(row.storage_path, URL_TTL_SECONDS);
    // Image missing or storage hiccup: TV keeps its last image and retries.
    if (signErr || !signed) return fail("unavailable", 503);
    return json({ version, mediaId: row.media_id, url: signed.signedUrl, ...extra });
  }

  if (versionMatches && !refresh) return json({ version, unchanged: true, ...extra });

  const playlist = await publishedPlaylist(tokenHash);
  if (playlist === "missing") {
    return json({ version, mediaId: null, url: null, ...extra });
  }
  if (playlist === "error") return fail("unavailable", 503);
  if (!playlist) return json({ version, mediaId: null, url: null, ...extra });

  extra.pollMs = pollFor(playlist.playbackMode, commands);
  return json({
    version,
    mediaId: playlist.items[0].mediaId,
    url: playlist.items[0].url,
    playlist,
    ...extra,
  });
}

// The player reports a clip it could not decode. Before 0003 this is a no-op.
export async function POST(req: Request) {
  const token = req.headers.get("x-display-token") || "";
  if (token.length < 20 || token.length > 200) return fail("unauthorized", 401);
  const body = await readJson(req);
  // Vertical boards (0037): { viewport: { width, height } } reports the TV browser's CSS viewport. Informational only;
  // it never changes playback. Before 0037 it is accepted and ignored.
  // NOTE: returns early once viewport is saved, so callers (public/player.html) MUST send { viewport } in its own POST
  // and never combine it with playing, acknowledged, playback or error in one request.
  if (body.viewport && typeof body.viewport === "object") {
    const vp = body.viewport as { width?: unknown; height?: unknown };
    const width = Math.round(Number(vp.width));
    const height = Math.round(Number(vp.height));
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 20000 || height > 20000) return fail("bad viewport", 400);
    const saved = await db()
      .from("displays")
      .update({ player_viewport_width: width, player_viewport_height: height, player_viewport_at: new Date().toISOString() })
      .eq("token_hash", sha256(token))
      .eq("status", "active")
      .select("id")
      .maybeSingle();
    if (saved.error) return isMissingSchema(saved.error) ? json({ ok: true }) : fail("unavailable", 503);
    if (!saved.data) return fail("unauthorized", 401);
    return json({ ok: true });
  }
  // M8 proof of play: { playing: { version } } is sent once after the TV paints new content.
  if (body.acknowledged && typeof body.acknowledged === "object") {
    const version = Number((body.acknowledged as { version?: unknown }).version);
    if (!Number.isSafeInteger(version) || version < 0) return fail("bad version", 400);
    const acked = await db()
      .from("displays")
      .update({ acknowledged_version: version, acknowledged_at: new Date().toISOString() })
      .eq("token_hash", sha256(token))
      .eq("status", "active")
      .select("id")
      .maybeSingle();
    if (acked.error) {
      if (isMissingSchema(acked.error)) return json({ ok: true });
      return fail("unavailable", 503);
    }
    if (!acked.data) return fail("unauthorized", 401);
    return json({ ok: true });
  }
  if (body.playing && typeof body.playing === "object") {
    const version = Number((body.playing as { version?: unknown }).version);
    if (!Number.isSafeInteger(version) || version < 0) return fail("bad version", 400);
    const played = await db().rpc("report_playing", { p_token_hash: sha256(token), p_version: version });
    if (played.error) {
      if (isMissingSchema(played.error)) return json({ ok: true });
      return fail("unavailable", 503);
    }
    if (!played.data) return fail("unauthorized", 401);
    return json({ ok: true });
  }
  // Remote-control heartbeat: current slide index + last applied command seq.
  if (body.playback && typeof body.playback === "object") {
    const pb = body.playback as Record<string, unknown>;
    const index = Number(pb.index);
    const count = Number(pb.count);
    const version = Number(pb.version);
    const lastAppliedSeq = Number(pb.lastAppliedSeq ?? 0);
    const mode = pb.playbackMode === "manual" ? "manual" : "auto";
    const playlistId = typeof pb.playlistId === "string" && pb.playlistId ? pb.playlistId : null;
    if (!Number.isSafeInteger(index) || index < 0) return fail("bad index", 400);
    if (!Number.isSafeInteger(count) || count < 0) return fail("bad count", 400);
    if (!Number.isSafeInteger(version) || version < 0) return fail("bad version", 400);
    if (!Number.isSafeInteger(lastAppliedSeq) || lastAppliedSeq < 0) return fail("bad seq", 400);
    const reported = await db().rpc("player_report_playback", {
      p_token_hash: sha256(token),
      p_playlist_id: playlistId,
      p_playback_mode: mode,
      p_item_index: index,
      p_item_count: count,
      p_content_version: version,
      p_last_applied_seq: lastAppliedSeq,
    });
    if (reported.error) {
      if (isMissingSchema(reported.error)) return json({ ok: true });
      return fail("unavailable", 503);
    }
    if (!reported.data) return fail("unauthorized", 401);
    return json({ ok: true });
  }
  const message = body.error == null ? "" : String(body.error).slice(0, 180);
  const { data, error } = await db().rpc("report_player_error", {
    p_token_hash: sha256(token),
    p_error: message,
  });
  if (error) {
    if (isMissingSchema(error)) return json({ ok: true });
    return fail("unavailable", 503);
  }
  if (!data) return fail("unauthorized", 401);
  return json({ ok: true });
}

async function publishedPlaylistById(playlistId: string, accountId: string): Promise<PlaylistPayload | null | "error"> {
  const playlist = await db()
    .from("playlists")
    .select("id, published_transition, published_playback_mode")
    .eq("id", playlistId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (playlist.error) return "error";
  if (!playlist.data) return null;
  const items = await db()
    .from("playlist_items")
    .select("position, media_id, duration_ms")
    .eq("playlist_id", playlistId)
    .eq("account_id", accountId)
    .eq("kind", "published")
    .order("position");
  if (items.error) return "error";
  if (!items.data?.length) return null;
  const mediaIds = [...new Set(items.data.map((item) => String(item.media_id)))];
  const media = await db()
    .from("media")
    .select("id, storage_path, kind, width, height, processing_status")
    .eq("account_id", accountId)
    .in("id", mediaIds);
  if (media.error || !media.data) return "error";
  const byId = new Map(media.data.map((item) => [String(item.id), item]));
  const rows: PlaylistRow[] = [];
  for (const item of items.data) {
    const file = byId.get(String(item.media_id));
    if (!file?.storage_path) return "error";
    if (!isReadyMediaStatus(file.processing_status == null ? null : String(file.processing_status))) continue;
    rows.push({
      playlist_id: playlistId,
      transition: playlist.data.published_transition,
      playback_mode: playlist.data.published_playback_mode == null ? null : String(playlist.data.published_playback_mode),
      position: Number(item.position),
      media_id: String(item.media_id),
      storage_path: String(file.storage_path),
      duration_ms: Number(item.duration_ms),
      kind: file.kind == null ? null : String(file.kind),
      width: typeof file.width === "number" ? file.width : null,
      height: typeof file.height === "number" ? file.height : null,
    });
  }
  return signPlaylist(rows);
}

async function publishedPlaylist(tokenHash: string): Promise<PlaylistPayload | null | "missing" | "error"> {
  const { data, error } = await db().rpc("player_playlist", { p_token_hash: tokenHash });
  if (error) return isMissingSchema(error) ? "missing" : "error";
  const rows = ([...(data ?? [])] as PlaylistRow[]).sort((a, b) => a.position - b.position);
  if (!rows.length) return null;
  return signPlaylist(rows);
}

async function signPlaylist(rows: PlaylistRow[]): Promise<PlaylistPayload | null | "error"> {
  const ready = await dropUnreadyPlaylistRows(rows);
  if (ready === "error") return "error";
  rows = ready;
  if (!rows.length) return null;
  const expanded = await expandPresentationRows(rows.map((item) => ({
    playlistId: item.playlist_id,
    transition: item.transition,
    playbackMode: item.playback_mode ?? null,
    position: item.position,
    mediaId: item.media_id,
    storagePath: item.storage_path,
    durationMs: item.duration_ms,
    kind: item.kind ?? null,
    width: typeof item.width === "number" ? item.width : null,
    height: typeof item.height === "number" ? item.height : null,
  })));
  if (expanded === "error") return "error";
  if (!expanded.length) return null;

  const paths = [...new Set(expanded.map((item) => item.storagePath).filter(Boolean))];
  const { data: signed, error: signErr } = await db().storage.from(BUCKET).createSignedUrls(paths, URL_TTL_SECONDS);
  if (signErr || !signed) return "error";
  const urls = new Map<string, string>();
  signed.forEach((item) => item.path && item.signedUrl && urls.set(item.path, item.signedUrl));

  const items: PlaylistItem[] = [];
  for (const item of expanded) {
    const url = urls.get(item.storagePath);
    if (!url || typeof item.durationMs !== "number") {
      if (item.groupId) continue;
      return "error";
    }
    const entry: PlaylistItem = {
      mediaId: item.mediaId,
      url,
      durationMs: item.durationMs,
      kind: item.kind === "video" ? "video" : "image",
      width: typeof item.width === "number" ? item.width : null,
      height: typeof item.height === "number" ? item.height : null,
    };
    if (item.groupId) {
      entry.groupId = item.groupId;
      entry.groupName = item.groupName;
      entry.groupIndex = item.groupIndex;
      entry.groupCount = item.groupCount;
    }
    items.push(entry);
  }
  if (!items.length) return null;
  // Recount a group after a missing slide was dropped so manual/remote indexes stay aligned.
  const byGroup = new Map<string, PlaylistItem[]>();
  for (const item of items) {
    if (!item.groupId) continue;
    const list = byGroup.get(item.groupId) ?? [];
    list.push(item);
    byGroup.set(item.groupId, list);
  }
  for (const list of byGroup.values()) {
    list.forEach((item, index) => {
      item.groupIndex = index;
      item.groupCount = list.length;
    });
  }
  await attachLayoutCompositions(items);
  return {
    id: expanded[0].playlistId,
    transition: expanded[0].transition === "fade" ? "fade" : "none",
    playbackMode: expanded[0].playbackMode === "manual" ? "manual" : "auto",
    items,
  };
}


async function dropUnreadyPlaylistRows(rows: PlaylistRow[]): Promise<PlaylistRow[] | "error"> {
  const ids = [...new Set(rows.map((row) => row.media_id))];
  if (!ids.length) return rows;
  const media = await db().from("media").select("id, processing_status").in("id", ids);
  if (media.error) return "error";
  const ready = new Set(
    (media.data ?? [])
      .filter((row) => isReadyMediaStatus(row.processing_status == null ? null : String(row.processing_status)))
      .map((row) => String(row.id)),
  );
  return rows.filter((row) => ready.has(row.media_id));
}
