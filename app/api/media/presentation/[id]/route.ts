import { BUCKET, db } from "@/lib/server/supabase";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { rejectSubscriptionWrite } from "@/lib/server/subscription-write";
import { isUuid } from "@/lib/server/crypto";
import { fail, json, readJson } from "@/lib/server/http";
import { GROUPS_UNAVAILABLE, parseGroupDurationMs, presentationGroupsReady } from "@/lib/server/presentation-groups";
import { normalizeFileName } from "@/lib/server/validate";
import { withLocalizedErrors } from "@/lib/server/locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withLocalizedErrors(async function GET(req: Request, ctx: Ctx) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.all);
  if (roleDenied) return roleDenied;
  if (!(await presentationGroupsReady())) return fail(GROUPS_UNAVAILABLE, 503);
  const { id } = await ctx.params;
  if (!isUuid(id)) return fail("Presentation not found.", 404);
  return loadDetail(admin.accountId, id);
});

export const PATCH = withLocalizedErrors(async function PATCH(req: Request, ctx: Ctx) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;
  const writeBlocked = await rejectSubscriptionWrite(admin.accountId, req);
  if (writeBlocked) return writeBlocked;
  if (!(await presentationGroupsReady())) return fail(GROUPS_UNAVAILABLE, 503);
  const { id } = await ctx.params;
  if (!isUuid(id)) return fail("Presentation not found.", 404);
  const parent = await db()
    .from("media")
    .select("id, kind, file_name, group_revision")
    .eq("id", id)
    .eq("account_id", admin.accountId)
    .maybeSingle();
  if (parent.error) return fail("Couldn't update that presentation.", 500);
  if (!parent.data || parent.data.kind !== "presentation") return fail("Presentation not found.", 404);

  const body = await readJson(req);
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.name !== undefined) {
    const name = normalizeFileName(body.name);
    if (!name) return fail("Give the presentation a name.", 400);
    patch.file_name = name.slice(0, 200);
  }
  if (body.defaultDurationMs !== undefined) {
    const duration = parseGroupDurationMs(body.defaultDurationMs);
    if (duration === "invalid" || duration === null) {
      return fail("Default duration must be between 3 and 3600 seconds.", 400);
    }
    patch.group_duration_ms = duration;
  }
  if (Object.keys(patch).length > 1) {
    const saved = await db().from("media").update(patch).eq("id", id).eq("account_id", admin.accountId);
    if (saved.error) return fail("Couldn't update that presentation.", 500);
  }

  if (Array.isArray(body.slides)) {
    const revision = Number(parent.data.group_revision ?? 0);
    for (const entry of body.slides) {
      if (!entry || typeof entry !== "object") return fail("Check the slide times and try again.", 400);
      const slideId = (entry as { id?: unknown }).id;
      if (!isUuid(slideId)) return fail("Check the slide times and try again.", 400);
      const duration = parseGroupDurationMs((entry as { durationMs?: unknown }).durationMs);
      if (duration === "invalid") return fail("Each slide must be between 3 and 3600 seconds, or cleared to use the default.", 400);
      const slide = await db()
        .from("media")
        .select("id, slide_revision")
        .eq("id", slideId)
        .eq("account_id", admin.accountId)
        .eq("source_media_id", id)
        .maybeSingle();
      if (slide.error || !slide.data) return fail("That slide is no longer in this presentation.", 404);
      if (revision > 0 && Number(slide.data.slide_revision) !== revision) {
        return fail("That slide is no longer in this presentation.", 404);
      }
      const updated = await db()
        .from("media")
        .update({ slide_duration_ms: duration, updated_at: new Date().toISOString() })
        .eq("id", slideId)
        .eq("account_id", admin.accountId);
      if (updated.error) return fail("Couldn't update that presentation.", 500);
    }
  }

  return loadDetail(admin.accountId, id);
});

async function loadDetail(accountId: string, id: string) {
  const dbStarted = performance.now();
  const parent = await db()
    .from("media")
    .select("id, kind, file_name, storage_path, mime_type, size_bytes, created_at, updated_at, width, height, processing_status, processing_error, processing_done, slide_count, group_duration_ms, group_revision")
    .eq("id", id)
    .eq("account_id", accountId)
    .maybeSingle();
  if (parent.error) return fail("Couldn't load that presentation.", 500);
  if (!parent.data || parent.data.kind !== "presentation") return fail("Presentation not found.", 404);
  const row = parent.data as Record<string, unknown>;

  const revision = Number(row.group_revision ?? 0);
  const slidesQuery = await db()
    .from("media")
    .select("id, file_name, storage_path, thumbnail_path, slide_index, slide_revision, slide_duration_ms, width, height")
    .eq("account_id", accountId)
    .eq("source_media_id", id)
    .order("slide_index", { ascending: true });
  if (slidesQuery.error) return fail("Couldn't load that presentation.", 500);
  const slides = (slidesQuery.data ?? []).filter((slide) => {
    if (revision <= 0) return slide.slide_revision == null;
    return Number(slide.slide_revision) === revision;
  });
  const usedIds = [id, ...slides.map((slide) => String(slide.id))];
  const usedRows = await db()
    .from("playlist_items")
    .select("playlist_id")
    .eq("account_id", accountId)
    .in("media_id", usedIds);
  if (usedRows.error) return fail("Couldn't load that presentation.", 500);
  const playlistIds = [...new Set((usedRows.data ?? []).map((item) => String(item.playlist_id)))];
  const used = new Map<string, { id: string; name: string }>();
  if (playlistIds.length) {
    const names = await db().from("playlists").select("id, name").eq("account_id", accountId).in("id", playlistIds);
    if (names.error) return fail("Couldn't load that presentation.", 500);
    for (const playlist of names.data ?? []) used.set(String(playlist.id), { id: String(playlist.id), name: String(playlist.name) });
  }
  const dbMs = performance.now() - dbStarted;

  const paths = slides.flatMap((slide) => [slide.storage_path, slide.thumbnail_path].filter(Boolean).map(String));
  const signStarted = performance.now();
  const urls = new Map<string, string>();
  if (paths.length) {
    const signed = await db().storage.from(BUCKET).createSignedUrls(paths, 86_400);
    signed.data?.forEach((item) => item.path && item.signedUrl && urls.set(item.path, item.signedUrl));
  }
  const signMs = performance.now() - signStarted;
  const cover = slides[0];

  return json({
    id,
    accountId,
    fileName: String(row.file_name ?? "Presentation"),
    originalFileName: String(row.file_name ?? "Presentation"),
    mimeType: String(row.mime_type ?? ""),
    sizeBytes: Number(row.size_bytes ?? 0),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
    width: row.width ?? null,
    height: row.height ?? null,
    processingStatus: row.processing_status ?? (slides.length ? "ready" : "pending"),
    processingError: row.processing_error ?? null,
    processingDone: Number(row.processing_done ?? slides.length),
    slideCount: Number(row.slide_count ?? slides.length),
    defaultDurationMs: Number(row.group_duration_ms ?? 10000),
    coverUrl: cover ? urls.get(String(cover.storage_path)) ?? null : null,
    usedIn: [...used.values()].sort((a, b) => a.name.localeCompare(b.name)),
    slides: slides.map((slide) => ({
      id: String(slide.id),
      fileName: String(slide.file_name ?? "Slide"),
      index: Number(slide.slide_index ?? 0),
      url: urls.get(String(slide.storage_path)) ?? null,
      thumbnailUrl: slide.thumbnail_path ? urls.get(String(slide.thumbnail_path)) ?? null : null,
      width: slide.width ?? null,
      height: slide.height ?? null,
      durationMs: slide.slide_duration_ms ?? null,
    })),
  }, 200, {
    "Server-Timing": `db;dur=${dbMs.toFixed(1)}, sign;dur=${signMs.toFixed(1)}`,
  });
}
