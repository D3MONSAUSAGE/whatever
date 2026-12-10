import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { rejectSubscriptionWrite } from "@/lib/server/subscription-write";
import { withLocalizedErrors } from "@/lib/server/locale";
import { enforceLimit, fail, json, readJson } from "@/lib/server/http";
import { isMenuTemplate, parseMenuContent } from "@/lib/menu-templates";
import { renderMenuPng } from "@/lib/server/menu-render";
import { artFor } from "@/lib/server/brand";
import { checkMenuPhoto } from "@/lib/server/menus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Render a preview PNG without saving anything. */
export const POST = withLocalizedErrors(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;
  const writeBlocked = await rejectSubscriptionWrite(admin.accountId, req);
  if (writeBlocked) return writeBlocked;
  const body = await readJson(req);
  if (!isMenuTemplate(body.template)) return fail("Choose a template.", 400);
  const content = parseMenuContent(body.content);
  if (!content.ok) return fail(content.error, 400);
  const limited = await enforceLimit(`menu-preview:${admin.userId}`, 60, 60, "Too many previews. Wait a minute.");
  if (limited) return limited;
  const photo = await checkMenuPhoto(admin.accountId, content.value);
  if (photo) return fail(photo.error, photo.status);
  const art = await artFor(admin.accountId, content.value);
  // QA U1-04c: never draw a photo-less preview for a board that has a photo selected. The photo
  // passed the check above, so a missing image here means it could not be read yet; say so.
  if (content.value.photoMediaId && !art.photo) return json({ error: "Couldn't load the photo. Try again in a moment, or pick another photo.", code: "photo_not_ready" }, 503, { "Retry-After": "2" });
  const png = renderMenuPng(body.template, content.value, art);
  return new Response(Buffer.from(png), { status: 200, headers: { "content-type": "image/png", "cache-control": "no-store" } });
});
