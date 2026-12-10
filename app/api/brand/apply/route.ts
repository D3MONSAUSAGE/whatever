import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { rejectSubscriptionWrite } from "@/lib/server/subscription-write";
import { db } from "@/lib/server/supabase";
import { isUuid } from "@/lib/server/crypto";
import { enforceLimit, fail, json, readJson } from "@/lib/server/http";
import { parseLayout } from "@/lib/layout-studio";
import { MENUS_UNAVAILABLE, isMissingSchema, rerenderMenu, type MenuRow } from "@/lib/server/menus";
import { PROMO_COLUMNS, rerenderPromo, type PromoRow } from "@/lib/server/promos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH = 8;

/**
 * Re-render menus that use the brand, a batch at a time. Call again with `after` = `next`
 * until `next` is null.
 */
export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;
  const writeBlocked = await rejectSubscriptionWrite(admin.accountId, req);
  if (writeBlocked) return writeBlocked;
  const body = await readJson(req);
  const after = typeof body.after === "string" && isUuid(body.after) ? body.after : null;
  const limited = await enforceLimit(`brand-apply:${admin.userId}`, 60, 30, "Too many updates. Wait a minute.");
  if (limited) return limited;
  if (body.kind === "promos") {
    let pq = db().from("promos").select(PROMO_COLUMNS).eq("account_id", admin.accountId).order("id").limit(BATCH);
    if (after) pq = pq.gt("id", after);
    const prow = await pq;
    if (prow.error) return isMissingSchema(prow.error) ? json({ updated: 0, skipped: 0, failed: 0, next: null }) : fail("Couldn't load your promos.", 500);
    const plist = (prow.data ?? []) as PromoRow[];
    let pu = 0, ps = 0, pf = 0;
    for (const row of plist) {
      const c = row.content as { useBrand?: unknown } | null;
      if (c && c.useBrand === false) { ps++; continue; }
      const r = await rerenderPromo(admin.accountId, row, {});
      if ("ok" in r) pu++; else pf++;
    }
    return json({ updated: pu, skipped: ps, failed: pf, next: plist.length === BATCH ? plist[plist.length - 1].id : null });
  }
  let q = db().from("menus").select("id, name, template, content, media_id, playlist_id, created_at, updated_at")
    .eq("account_id", admin.accountId).order("id").limit(BATCH);
  if (after) q = q.gt("id", after);
  const rows = await q;
  if (rows.error) return isMissingSchema(rows.error) ? fail(MENUS_UNAVAILABLE, 503) : fail("Couldn't load your menus.", 500);
  const list = (rows.data ?? []) as MenuRow[];
  let updated = 0, skipped = 0, failed = 0;
  for (const row of list) {
    const content = row.content as { useBrand?: unknown } | null;
    if (content && content.useBrand === false) { skipped++; continue; }
    // Layout Studio and template boards keep their own colours and are re-rendered by their editor only;
    // the classic renderer would overwrite them (item photos included).
    if (parseLayout(row.content).ok) { skipped++; continue; }
    const r = await rerenderMenu(admin.accountId, row, {});
    if ("ok" in r) updated++; else failed++;
  }
  return json({ updated, skipped, failed, next: list.length === BATCH ? list[list.length - 1].id : null });
}
