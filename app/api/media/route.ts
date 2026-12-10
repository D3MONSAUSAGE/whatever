import { BUCKET, db } from "@/lib/server/supabase";
import { fetchAll, inChunks, matches, pageOf, parseListQuery, signAll } from "@/lib/server/paging";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { rejectSubscriptionWrite } from "@/lib/server/subscription-write";
import { checkImage } from "@/lib/server/images";
import { MAX_UPLOAD_BYTES, UPLOAD_MAX_PER_USER, UPLOAD_RATE_MESSAGE, UPLOAD_WINDOW_SECONDS } from "@/lib/server/limits";
import { isMissingSchema } from "@/lib/server/schema";
import { usageByMedia } from "@/lib/server/media-usage";
import { normalizeFileName, uploadSizeError } from "@/lib/server/validate";
import { enforceLimit, fail, json } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { isReadyMediaStatus } from "@/lib/media-ready";
import { noteUploadSaved } from "@/lib/server/onboarding-hooks";

const MEDIA_COLUMNS = "id, file_name, storage_path, size_bytes, created_at";
const MEDIA_COLUMNS_VIDEO = `${MEDIA_COLUMNS}, kind, duration_ms, width, height, thumbnail_path, source_media_id, slide_index, processing_status, processing_error`;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asBlob(value: FormDataEntryValue | null): Blob | null {
  if (!value || typeof value === "string") return null;
  if (typeof value.arrayBuffer !== "function" || typeof value.size !== "number") return null;
  return value;
}

async function loadMediaRows(accountId: string, columns: string, plainColumns: string, ids?: string[]) {
  const run = (cols: string) => ids
    ? inChunks<MediaRow>(ids, (chunk) => db().from("media").select(cols).eq("account_id", accountId).in("id", chunk) as unknown as PromiseLike<{ data: MediaRow[] | null; error: { code?: string; message?: string } | null }>)
    : fetchAll<MediaRow>((from, to) => db().from("media").select(cols).eq("account_id", accountId)
      .order("created_at", { ascending: false }).order("id").range(from, to) as unknown as PromiseLike<{ data: MediaRow[] | null; error: { code?: string; message?: string } | null }>);
  const rich = await run(columns);
  if (rich.error && isMissingSchema(rich.error)) return run(plainColumns);
  return rich;
}

const isMenuFile = (name: string) => name.endsWith("(menu).png");
const isPromoFile = (name: string) => name.endsWith("(promo).png");

export const GET = withLocalizedErrors(async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.all);
  if (roleDenied) return roleDenied;
  const query = parseListQuery(req);

  const usage = await usageByMedia(admin.accountId);
  let rows: MediaRow[];
  let page: ReturnType<typeof pageOf<MediaRow>> | null = null;
  if (!query) {
    const all = await loadMediaRows(admin.accountId, MEDIA_COLUMNS_VIDEO, MEDIA_COLUMNS);
    if (all.error) return fail("Couldn't load images.", 500);
    rows = all.data ?? [];
  } else {
    // M14 opt-in: filter and sort over light rows, then load and sign only the requested page.
    const light = await loadMediaRows(admin.accountId, "id, file_name, size_bytes, created_at, kind, duration_ms, source_media_id, slide_index", "id, file_name, size_bytes, created_at");
    if (light.error) return fail("Couldn't load images.", 500);
    let list = (light.data ?? []).filter((r) => matches(r.file_name, query.q));
    const k = query.kind;
    if (k === "image") list = list.filter((r) => r.kind !== "video" && r.kind !== "presentation");
    else if (k === "video") list = list.filter((r) => r.kind === "video");
    else if (k === "presentation") list = list.filter((r) => r.kind === "presentation");
    else if (k === "menu") list = list.filter((r) => isMenuFile(r.file_name));
    else if (k === "promo") list = list.filter((r) => isPromoFile(r.file_name));
    else if (k === "upload") list = list.filter((r) => !isMenuFile(r.file_name) && !isPromoFile(r.file_name));
    if (query.unused) list = list.filter((r) => !(usage?.get(r.id)?.length));
    if (query.grouped) list = list.filter((r) => !r.source_media_id);
    if (query.sort === "oldest") list.reverse();
    else if (query.sort === "name") list.sort((x, y) => x.file_name.localeCompare(y.file_name, undefined, { sensitivity: "base" }));
    else if (query.sort === "size") list.sort((x, y) => y.size_bytes - x.size_bytes);
    else if (query.sort === "duration") list.sort((x, y) => (y.duration_ms ?? -1) - (x.duration_ms ?? -1));
    page = pageOf(list, query);
    const full = page.items.length ? await loadMediaRows(admin.accountId, MEDIA_COLUMNS_VIDEO, MEDIA_COLUMNS, page.items.map((r) => r.id)) : { data: [], error: null };
    if (full.error) return fail("Couldn't load images.", 500);
    const byId = new Map((full.data ?? []).map((r) => [r.id, r]));
    rows = page.items.map((r) => byId.get(r.id)).filter((r): r is MediaRow => Boolean(r));
  }

  const presentationIds = rows.filter((row) => row.kind === "presentation").map((row) => row.id);
  const groupMeta = new Map<string, GroupMeta>();
  const childIds = new Map<string, string[]>();
  if (presentationIds.length) {
    const meta = await db()
      .from("media")
      .select("id, processing_status, processing_error, processing_done, slide_count, group_duration_ms, group_revision, updated_at")
      .eq("account_id", admin.accountId)
      .in("id", presentationIds);
    if (!meta.error) {
      for (const row of meta.data ?? []) groupMeta.set(String(row.id), row as GroupMeta);
    }
    const children = await db()
      .from("media")
      .select("id, source_media_id, storage_path, thumbnail_path, slide_index, slide_revision")
      .eq("account_id", admin.accountId)
      .in("source_media_id", presentationIds);
    if (!children.error) {
      for (const child of children.data ?? []) {
        const parentId = String(child.source_media_id);
        const list = childIds.get(parentId) ?? [];
        list.push(String(child.id));
        childIds.set(parentId, list);
        const metaRow = groupMeta.get(parentId);
        const revision = Number(metaRow?.group_revision ?? 0);
        const current = revision <= 0 ? child.slide_revision == null : Number(child.slide_revision) === revision;
        if (current && Number(child.slide_index) === 0 && child.storage_path) {
          const existing = groupMeta.get(parentId) ?? {};
          groupMeta.set(parentId, {
            ...existing,
            cover_path: String(child.storage_path),
            cover_thumb: child.thumbnail_path ? String(child.thumbnail_path) : undefined,
          });
        }
      }
    }
  }

  const urls = await signAll(rows.flatMap((row) => [row.storage_path, row.thumbnail_path].filter(Boolean)) as string[]);
  const coverPaths = [...groupMeta.values()].flatMap((row) => [row.cover_path, row.cover_thumb].filter((path): path is string => Boolean(path)));
  if (coverPaths.length) {
    const covers = await signAll(coverPaths);
    covers.forEach((url, path) => urls.set(path, url));
  }
  const items = rows.map((r) => {
    const group = r.kind === "presentation" ? groupMeta.get(r.id) : undefined;
    const used = new Map((usage?.get(r.id) ?? []).map((playlist) => [playlist.id, playlist]));
    if (group) {
      for (const childId of childIds.get(r.id) ?? []) {
        for (const playlist of usage?.get(childId) ?? []) used.set(playlist.id, playlist);
      }
    }
    const processingStatus = r.kind === "presentation"
      ? (group?.processing_status ?? r.processing_status ?? null)
      : (r.processing_status ?? null);
    const processingError = r.kind === "presentation"
      ? (group?.processing_error ?? r.processing_error ?? null)
      : (r.processing_error ?? null);
    const hideSource = r.kind === "presentation" || (r.kind === "video" && !isReadyMediaStatus(processingStatus));
    const base = {
      id: r.id,
      fileName: r.file_name,
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
      url: hideSource ? null : urls.get(r.storage_path) ?? null,
      kind: r.kind === "video" ? "video" : r.kind === "presentation" ? "presentation" : "image",
      durationMs: r.duration_ms ?? null,
      width: r.width ?? null,
      height: r.height ?? null,
      thumbnailUrl: r.thumbnail_path ? urls.get(r.thumbnail_path) ?? null : null,
      sourceMediaId: r.source_media_id ?? null,
      slideIndex: r.slide_index ?? null,
      usedIn: [...used.values()].sort((a, b) => a.name.localeCompare(b.name)),
      processingStatus,
      processingError,
    };
    if (!group && r.kind !== "presentation") return base;
    return {
      ...base,
      slideCount: group?.slide_count ?? null,
      processingStatus,
      processingError,
      processingDone: group?.processing_done ?? null,
      defaultDurationMs: group?.group_duration_ms ?? null,
      updatedAt: group?.updated_at ?? null,
      coverUrl: group?.cover_path ? urls.get(group.cover_path) ?? null : null,
      thumbnailUrl: group?.cover_thumb ? urls.get(group.cover_thumb) ?? base.thumbnailUrl : base.thumbnailUrl,
    };
  });
  if (!page) return json(items);
  return json({ items, total: page.total, offset: page.offset, limit: page.limit, nextOffset: page.nextOffset });
});

type GroupMeta = {
  processing_status?: string | null;
  processing_error?: string | null;
  processing_done?: number | null;
  slide_count?: number | null;
  group_duration_ms?: number | null;
  group_revision?: number | null;
  updated_at?: string | null;
  cover_path?: string;
  cover_thumb?: string;
};

type MediaRow = {
  id: string;
  file_name: string;
  storage_path: string;
  size_bytes: number;
  created_at: string;
  kind?: string | null;
  duration_ms?: number | null;
  width?: number | null;
  height?: number | null;
  thumbnail_path?: string | null;
  source_media_id?: string | null;
  slide_index?: number | null;
  processing_status?: string | null;
  processing_error?: string | null;
};

export const POST = withLocalizedErrors(async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;
  const writeBlocked = await rejectSubscriptionWrite(admin.accountId, req);
  if (writeBlocked) return writeBlocked;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Upload a JPG, PNG, or WebP image.", 400);
  }
  const file = asBlob(form.get("file"));
  if (!file) return fail("Upload a JPG, PNG, or WebP image.", 400);
  const sizeError = uploadSizeError(file.size);
  if (sizeError) return fail(sizeError, file.size > MAX_UPLOAD_BYTES ? 413 : 400);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = checkImage(bytes);
  if (!type.ok) {
    return fail(
      type.reason === "dimensions"
        ? "That image is too large. Use 7680×4320 or smaller."
        : "That file isn't a JPG, PNG, or WebP image.",
      415,
    );
  }

  const limited = await enforceLimit(`upload-image:${admin.userId}`, UPLOAD_WINDOW_SECONDS, UPLOAD_MAX_PER_USER, UPLOAD_RATE_MESSAGE);
  if (limited) return limited;

  const fileName = normalizeFileName(form.get("name"));
  const id = crypto.randomUUID();
  const path = `${admin.accountId}/${id}.${type.ext}`;

  const { error: upErr } = await db()
    .storage.from(BUCKET)
    .upload(path, bytes, { contentType: type.mime, cacheControl: "3600", upsert: false });
  if (upErr) return fail("Upload failed. Try again.", 500);

  const { error: rowErr } = await db().from("media").insert({
    id,
    account_id: admin.accountId,
    file_name: fileName,
    storage_path: path,
    mime_type: type.mime,
    size_bytes: bytes.length,
  });
  if (rowErr) {
    await db().storage.from(BUCKET).remove([path]);
    return fail("Upload failed. Try again.", 500);
  }
  // Onboarding v2: a finished upload counts as the first menu (stamped after the response).
  noteUploadSaved(req, admin.accountId, fileName);
  return json({ id }, 201);
});
