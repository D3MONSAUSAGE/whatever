import { db } from "@/lib/server/supabase";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { rejectSubscriptionWrite } from "@/lib/server/subscription-write";
import { isUuid } from "@/lib/server/crypto";
import { isMissingSchema, SCHEDULES_UNAVAILABLE } from "@/lib/server/schema";
import { enforceLimit, fail, json, readJson } from "@/lib/server/http";
import { PUBLISH_MAX_PER_USER, PUBLISH_RATE_MESSAGE, PUBLISH_WINDOW_SECONDS } from "@/lib/server/limits";
import { parseTickerBody, TICKER_NOT_READY, writeTicker } from "@/lib/server/ticker";
import { withLocalizedErrors } from "@/lib/server/locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * Apply screen settings to every screen in a group (PAN-37). Body: { ticker } (lib/ticker.ts; null resets every member to never-set).
 * The group is only a way to pick screens: the same settings are written onto each current member's displays row,
 * the per-screen source of truth. Screens outside the group are never touched, and screens added to the group
 * later keep their own settings. TVs pick it up on their normal poll; playback is not restarted.
 */
export const POST = withLocalizedErrors(async function POST(req: Request, { params }: Ctx) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;
  const writeBlocked = await rejectSubscriptionWrite(admin.accountId, req);
  if (writeBlocked) return writeBlocked;
  const { id } = await params;
  if (!isUuid(id)) return fail("Screen group not found.", 404);
  const body = await readJson(req);
  if (!("ticker" in body)) return fail("Nothing to update.", 400);
  const parsed = parseTickerBody(body.ticker);
  if ("message" in parsed) return fail(parsed.message, 400, parsed.code);

  const [group, members] = await Promise.all([
    db().from("screen_groups").select("id").eq("id", id).eq("account_id", admin.accountId).maybeSingle(),
    db().from("screen_group_members").select("display_id").eq("group_id", id).eq("account_id", admin.accountId),
  ]);
  if (group.error || members.error) {
    if (isMissingSchema(group.error) || isMissingSchema(members.error)) return fail(SCHEDULES_UNAVAILABLE, 503);
    return fail("Couldn't update the group.", 500);
  }
  if (!group.data) return fail("Screen group not found.", 404);
  const displayIds = [...new Set((members.data ?? []).map((row) => String(row.display_id)))];
  if (!displayIds.length) return fail("Add screens to this group first.", 400);

  const limited = await enforceLimit(`publish:${admin.userId}`, PUBLISH_WINDOW_SECONDS, PUBLISH_MAX_PER_USER, PUBLISH_RATE_MESSAGE);
  if (limited) return limited;
  const written = await writeTicker(admin.accountId, displayIds, parsed.ticker);
  if (!written.ok) return written.notReady ? fail(TICKER_NOT_READY, 503) : fail("Couldn't update the group.", 500);
  return json({ ok: true, groupId: id, displayIds: written.ids, ticker: written.ticker });
});
