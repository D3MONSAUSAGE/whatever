import { db } from "@/lib/server/supabase";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { rejectSubscriptionWrite } from "@/lib/server/subscription-write";
import { isUuid } from "@/lib/server/crypto";
import { isMissingSchema, PLAYLISTS_UNAVAILABLE } from "@/lib/server/schema";
import { PUBLISH_MAX_PER_USER, PUBLISH_RATE_MESSAGE, PUBLISH_WINDOW_SECONDS } from "@/lib/server/limits";
import { enforceLimit, fail, json, readJson } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { unreadyPublishedDraftError } from "@/lib/server/media-ready-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export const POST = withLocalizedErrors(async function POST(req: Request, { params }: Ctx) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;
  const writeBlocked = await rejectSubscriptionWrite(admin.accountId, req);
  if (writeBlocked) return writeBlocked;
  const { id } = await params;
  if (!isUuid(id)) return fail("Playlist not found.", 404);
  const body = await readJson(req);
  const displayIds = Array.isArray(body.displayIds) ? body.displayIds : null;
  if (!displayIds || displayIds.length < 1 || displayIds.length > 50 || displayIds.some((item) => !isUuid(item))) {
    return fail("Choose at least one TV.", 400);
  }
  const limited = await enforceLimit(`publish:${admin.userId}`, PUBLISH_WINDOW_SECONDS, PUBLISH_MAX_PER_USER, PUBLISH_RATE_MESSAGE);
  if (limited) return limited;
  const unready = await unreadyPublishedDraftError(admin.accountId, id);
  if (unready) return fail(unready, 409, "video_not_ready");

  const { data: ok, error } = await db().rpc("publish_playlist", {
    p_account_id: admin.accountId,
    p_playlist_id: id,
    p_display_ids: displayIds,
  });
  if (error) {
    if (isMissingSchema(error)) return fail(PLAYLISTS_UNAVAILABLE, 503);
    return fail("Couldn't publish the playlist.", 500);
  }
  if (!ok) return fail("Add at least one image, then choose TVs from this account.", 400);
  return json({ ok: true });
});
