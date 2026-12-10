import { requireAdmin } from "@/lib/server/auth";
import { fail, json, readJson } from "@/lib/server/http";
import { stampSignupAttribution } from "@/lib/server/signup-attribution";
import { withLocalizedErrors } from "@/lib/server/locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Persist first-touch UTMs on a new account. No-op if already set or the account is older. */
export const POST = withLocalizedErrors(async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  // Sign-up attribution describes how the business owner found Pekko; a teammate's sign-up never stamps it.
  if (admin.role !== "owner") return json({ ok: true, status: "skipped" });
  const body = await readJson(req);
  const status = await stampSignupAttribution(admin.accountId, body);
  if (status === "empty") return fail("No attribution to save.", 400);
  return json({ ok: true, status });
});
