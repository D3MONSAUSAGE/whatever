import { BUCKET, db } from "@/lib/server/supabase";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { rejectSubscriptionWrite } from "@/lib/server/subscription-write";
import { VIDEO_UNAVAILABLE } from "@/lib/server/schema";
import { videoSchemaReady } from "@/lib/server/video";
import { MAX_VIDEO_BYTES, mp4ErrorMessage } from "@/lib/mp4";
import { UPLOAD_MAX_PER_USER, UPLOAD_RATE_MESSAGE, UPLOAD_WINDOW_SECONDS } from "@/lib/server/limits";
import { enforceLimit, fail, json, readJson } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Hands the browser a signed upload URL. The video bytes go straight to
// Storage and never through this function (Vercel caps request bodies at 4.5 MB).
export const POST = withLocalizedErrors(async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;
  const writeBlocked = await rejectSubscriptionWrite(admin.accountId, req);
  if (writeBlocked) return writeBlocked;
  if (!(await videoSchemaReady())) return fail(VIDEO_UNAVAILABLE, 503);

  const body = await readJson(req);
  const size = body.sizeBytes;
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) return fail(mp4ErrorMessage("type"), 400);
  if (size > MAX_VIDEO_BYTES) return fail(mp4ErrorMessage("size"), 413);
  const limited = await enforceLimit(`upload-init:${admin.userId}`, UPLOAD_WINDOW_SECONDS, UPLOAD_MAX_PER_USER, UPLOAD_RATE_MESSAGE);
  if (limited) return limited;

  const mediaId = crypto.randomUUID();
  const path = `${admin.accountId}/${mediaId}.mp4`;
  const signed = await db().storage.from(BUCKET).createSignedUploadUrl(path);
  if (signed.error || !signed.data?.signedUrl || !signed.data.token) {
    return fail("Couldn't start the upload. Try again.", 500);
  }
  return json({
    mediaId,
    path,
    token: signed.data.token,
    signedUrl: signed.data.signedUrl,
  }, 201);
});
