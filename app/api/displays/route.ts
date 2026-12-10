import { readTicker } from "@/lib/ticker";
import { db } from "@/lib/server/supabase";
import { fetchAll, inChunks, matches, pageOf, parseListQuery, signAll } from "@/lib/server/paging";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { ONLINE_MS } from "@/lib/server/limits";
import { isMissingSchema } from "@/lib/server/schema";
import { fail, json } from "@/lib/server/http";
import { loadLocations } from "@/lib/server/locations";
import { billingEnforced, entitledDisplayIds, loadEffectiveEntitlement } from "@/lib/server/entitlements";
import { loadDisplaySchedules } from "@/lib/server/display-schedules";
import { parseLayout } from "@/lib/layout-studio";
import { playbackReport } from "@/lib/server/playback-report";
import { withLocalizedErrors } from "@/lib/server/locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withLocalizedErrors(async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.all);
  if (roleDenied) return roleDenied;

  const loaded = await loadDisplayRows(admin.accountId);
  if (loaded.error) return fail("Couldn't load displays.", 500);
  const rows = loaded.rows;
  const playlistColumn = loaded.playlistColumn;

  type MediaJoin = { id: string; file_name: string; storage_path: string };
  type Row = {
    id: string; name: string; token_hash: string | null; last_seen_at: string | null;
    content_version?: number | null;
    confirmed_version?: number | null;
    confirmed_at?: string | null;
    acknowledged_version?: number | null;
    acknowledged_at?: string | null;
    location_id?: string | null;
    assigned_playlist_id?: string | null;
    player_error?: string | null;
    player_error_at?: string | null;
    orientation?: string | null;
    player_viewport_width?: number | null;
    player_viewport_height?: number | null;
    player_viewport_at?: string | null;
    ticker?: unknown;
    media: MediaJoin | MediaJoin[] | null;
  };
  let list = (rows ?? []) as unknown as Row[];
  const query = parseListQuery(req);
  let page: ReturnType<typeof pageOf<Row>> | null = null;
  if (query) {
    // M14 opt-in: search by screen name, optional sort=name, then one page.
    const found = list.filter((d) => matches(d.name, query.q));
    if (query.sort === "name") found.sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: "base" }));
    page = pageOf(found, query);
    list = page.items;
  }
  const mediaOf = (media: Row["media"]): MediaJoin | null =>
    Array.isArray(media) ? media[0] ?? null : media;
  const paths = [...new Set(list.map((d) => mediaOf(d.media)?.storage_path).filter(Boolean))] as string[];

  // Independent reads run together (each is a network round trip to the database).
  const [playlistInfo, locations, urls, entitled, effective] = await Promise.all([
    playlistColumn ? loadPlaylists(admin.accountId, list) : Promise.resolve(new Map<string, { name: string; url: string | null }>()),
    loadLocations(admin.accountId),
    signAll(paths),
    entitledDisplayIds(admin.accountId),
    billingEnforced() ? loadEffectiveEntitlement(admin.accountId) : Promise.resolve(null),
  ]);
  const accountPlays = !billingEnforced() || effective === "error" || (effective !== null && effective.playback_allowed);
  if (playlistInfo === null) return fail("Couldn't load displays.", 500);
  if (locations === "error") return fail("Couldn't load displays.", 500);
  const locationById = new Map(locations.map((location) => [location.id, location]));

  const boardPreview = await boardPreviewUrls(admin.accountId, list.map((d) => d.assigned_playlist_id).filter(Boolean) as string[]);
  const scheduleInfo = await loadDisplaySchedules(
    admin.accountId,
    list.map((d) => ({ id: d.id, timeZone: d.location_id ? locationById.get(d.location_id)?.timezone ?? null : null })),
  );
  if (scheduleInfo === null) return fail("Couldn't load displays.", 500);

  const now = Date.now();
  const out = list.map((d) => {
      const media = mediaOf(d.media);
      return {
        id: d.id,
        name: d.name,
        connected: !!d.token_hash, // false until the TV collects its token
        online: !!d.last_seen_at && now - new Date(d.last_seen_at).getTime() < ONLINE_MS,
        lastSeenAt: d.last_seen_at,
        // M17: false = paused by the plan's screen limit or an inactive plan. Before 0013 (or on a
        // read error) every screen reports true, matching what the player is allowed to do.
        entitled: !billingEnforced() || entitled === "error" ? true : accountPlays && entitled.has(d.id),
        playerError: d.player_error ?? null,
        location: d.location_id ? locationById.get(d.location_id) ?? null : null,
        media: media
          ? { id: media.id, fileName: media.file_name, url: urls.get(media.storage_path) ?? null }
          : null,
        playlist: d.assigned_playlist_id && playlistInfo.get(d.assigned_playlist_id)
          ? {
              id: d.assigned_playlist_id,
              name: playlistInfo.get(d.assigned_playlist_id)!.name,
              url: playlistInfo.get(d.assigned_playlist_id)!.url,
            }
          : null,
        // Additive (milestone 3): the rules playing now, winner first, and the winner with its end time.
        activeSchedules: scheduleInfo.get(d.id)?.activeSchedules ?? [],
        currentSchedule: scheduleInfo.get(d.id)?.currentSchedule ?? null,
        // Additive sync report. Old players have not acknowledged a version, so the state stays unknown.
        // contentVersion is the version assigned by the dashboard, not a claim the TV has it.
        ...playbackReport({
          content_version: d.content_version,
          confirmed_version: d.confirmed_version,
          confirmed_at: d.confirmed_at,
          acknowledged_version: d.acknowledged_version,
          acknowledged_at: d.acknowledged_at,
          hasAssignment: Boolean(media || (d.assigned_playlist_id && playlistInfo.get(d.assigned_playlist_id))),
        }),
        nextChange: scheduleInfo.get(d.id)?.nextChange ?? null,
        boardPreviewUrl: d.assigned_playlist_id ? boardPreview.get(d.assigned_playlist_id) ?? null : null,
        // Additive (vertical boards, 0037): how the owner says this TV is set up ('landscape' before 0037), and the
        // viewport the TV browser last reported (null until a player that reports it runs). Warnings only.
        orientation: d.orientation === "portrait" ? "portrait" : "landscape",
        reportedViewport: typeof d.player_viewport_width === "number" && typeof d.player_viewport_height === "number"
          ? { width: d.player_viewport_width, height: d.player_viewport_height, at: d.player_viewport_at ?? null }
          : null,
        // Additive (PAN-37, 0042): the scrolling ticker settings; null = never set (off). See lib/ticker.ts.
        ticker: readTicker(d.ticker),
      };
    });
  if (!page) return json(out);
  return json({ items: out, total: page.total, offset: page.offset, limit: page.limit, nextOffset: page.nextOffset });
});

async function loadDisplayRows(accountId: string) {
  const media = "media:assigned_media_id (id, file_name, storage_path)";
  const base = `id, name, location_id, token_hash, last_seen_at, content_version, created_at, ${media}`;
  const attempts = [
    // 0042 (PAN-37): the scrolling ticker settings.
    { columns: `${base}, confirmed_version, confirmed_at, acknowledged_version, acknowledged_at, assigned_playlist_id, player_error, player_error_at, orientation, player_viewport_width, player_viewport_height, player_viewport_at, ticker`, playlistColumn: true },
    // 0037 (vertical boards): screen orientation and the TV's reported viewport.
    { columns: `${base}, confirmed_version, confirmed_at, acknowledged_version, acknowledged_at, assigned_playlist_id, player_error, player_error_at, orientation, player_viewport_width, player_viewport_height, player_viewport_at`, playlistColumn: true },
    { columns: `${base}, confirmed_version, confirmed_at, acknowledged_version, acknowledged_at, assigned_playlist_id, player_error, player_error_at`, playlistColumn: true },
    { columns: `${base}, confirmed_version, confirmed_at, assigned_playlist_id, player_error, player_error_at`, playlistColumn: true },
    { columns: `${base}, assigned_playlist_id, player_error, player_error_at`, playlistColumn: true },
    { columns: `${base}, assigned_playlist_id`, playlistColumn: true },
    { columns: base, playlistColumn: false },
  ];
  let lastError: { code?: string; message?: string } | null = null;
  for (const attempt of attempts) {
    const result = await fetchAll<unknown>((from, to) => db()
      .from("displays")
      .select(attempt.columns)
      .eq("account_id", accountId)
      .eq("status", "active")
      .order("created_at")
      .order("id")
      .range(from, to));
    if (!result.error) return { rows: result.data, playlistColumn: attempt.playlistColumn, error: null };
    lastError = result.error;
    if (!isMissingSchema(result.error)) return { rows: null, playlistColumn: false, error: result.error };
  }
  return { rows: null, playlistColumn: false, error: lastError };
}

async function loadPlaylists(accountId: string, rows: { assigned_playlist_id?: string | null }[]) {
  const ids = [...new Set(rows.map((row) => row.assigned_playlist_id).filter(Boolean))] as string[];
  const info = new Map<string, { name: string; url: string | null }>();
  if (!ids.length) return info;

  const { data: playlists, error } = await inChunks<{ id: string; name: string }>(ids, (chunk) => db()
    .from("playlists")
    .select("id, name")
    .eq("account_id", accountId)
    .in("id", chunk));
  if (error) return isMissingSchema(error) ? info : null;
  for (const playlist of playlists ?? []) info.set(playlist.id, { name: playlist.name, url: null });

  const { data: items, error: itemError } = await inChunks<{ playlist_id: string; media_id: string; position: number }>(ids, (chunk) =>
    fetchAll((from, to) => db()
      .from("playlist_items")
      .select("playlist_id, media_id, position")
      .eq("account_id", accountId)
      .eq("kind", "published")
      .in("playlist_id", chunk)
      .order("position")
      .order("id")
      .range(from, to)), 50);
  if (itemError) return isMissingSchema(itemError) ? info : null;

  const firstMedia = new Map<string, string>();
  for (const item of items ?? []) {
    if (!firstMedia.has(item.playlist_id)) firstMedia.set(item.playlist_id, item.media_id);
  }
  const mediaIds = [...new Set(firstMedia.values())];
  if (!mediaIds.length) return info;
  const richMedia = await inChunks<{ id: string; storage_path: string; thumbnail_path?: string | null; kind?: string | null }>(mediaIds, (chunk) => db()
    .from("media")
    .select("id, storage_path, thumbnail_path, kind")
    .eq("account_id", accountId)
    .in("id", chunk));
  let mediaRows = richMedia.data as { id: string; storage_path: string; thumbnail_path?: string | null; kind?: string | null }[] | null;
  let mediaError = richMedia.error;
  if (mediaError && isMissingSchema(mediaError)) {
    const plain = await inChunks<{ id: string; storage_path: string }>(mediaIds, (chunk) => db().from("media").select("id, storage_path").eq("account_id", accountId).in("id", chunk));
    mediaRows = plain.data;
    mediaError = plain.error;
  }
  if (mediaError) return null;
  const pathByMedia = new Map((mediaRows ?? []).map((media) => [
    media.id,
    media.kind === "video" && media.thumbnail_path ? media.thumbnail_path : media.storage_path,
  ]));
  const paths = [...new Set([...pathByMedia.values()])];
  const urls = await signAll(paths);
  for (const [playlistId, mediaId] of firstMedia) {
    const current = info.get(playlistId);
    const path = pathByMedia.get(mediaId);
    if (current && path) current.url = urls.get(path) ?? null;
  }
  return info;
}

/** Signed still for a layout board's playlist. A failure leaves the screens list intact. */
async function boardPreviewUrls(accountId: string, playlistIds: string[]) {
  const urls = new Map<string, string | null>();
  const ids = [...new Set(playlistIds)];
  if (!ids.length) return urls;
  try {
    const menus = await db().from("menus").select("playlist_id, media_id, content").eq("account_id", accountId).in("playlist_id", ids);
    if (menus.error || !menus.data) return urls;
    const wanted: { playlistId: string; mediaId: string }[] = [];
    for (const menu of menus.data) {
      if (!menu.media_id || !parseLayout(menu.content).ok) continue;
      wanted.push({ playlistId: String(menu.playlist_id), mediaId: String(menu.media_id) });
    }
    if (!wanted.length) return urls;
    const media = await db().from("media").select("id, storage_path").eq("account_id", accountId).in("id", wanted.map((row) => row.mediaId));
    if (media.error || !media.data) return urls;
    const pathById = new Map(media.data.map((row) => [String(row.id), String(row.storage_path ?? "")]));
    const signed = await signAll([...pathById.values()].filter(Boolean));
    for (const row of wanted) {
      const path = pathById.get(row.mediaId);
      urls.set(row.playlistId, path ? signed.get(path) ?? null : null);
    }
  } catch {
    return urls;
  }
  return urls;
}

