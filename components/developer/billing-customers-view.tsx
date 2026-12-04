"use client";
import { useCallback, useEffect, useState } from "react";
import { LoadState } from "@/components/ui";
import { currentLocale, useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/index";
import { getSupabase, supabaseConfigured } from "@/lib/supabase-browser";
import {
  BILLING_CUSTOMER_FILTERS, BILLING_CUSTOMER_POPULATIONS, BILLING_CUSTOMER_SORTS,
  type BillingCustomerFilter, type BillingCustomerPopulation, type BillingCustomerRow,
  type BillingCustomerSort, type DevBillingCustomers,
} from "@/lib/dev-billing-customers";

/**
 * Who is paying, as a table on the Revenue section. Holds no data itself: every row comes from
 * POST /api/developer/billing-customers, which checks developer_users on every request and answers
 * 404 to anyone else. POST keeps an email search out of URLs, browser history and request logs.
 */

type Load = { state: "idle" } | { state: "loading" } | { state: "notFound" } | { state: "error"; message: string } | { state: "ready"; data: DevBillingCustomers };
type Params = { population: BillingCustomerPopulation; filter: BillingCustomerFilter; q: string; sort: BillingCustomerSort; dir: "asc" | "desc"; page: number };

const PAID_PLAN_NAMES: Record<string, string> = { starter: "Starter", business: "Business", multi: "Multi-screen" };

const FILTER_COUNT: Record<BillingCustomerFilter, keyof DevBillingCustomers["counts"] | null> = {
  paying: "paying",
  card: "cardOnFile",
  active_paying: "activePaying",
  past_due: "pastDue",
  set_to_cancel: "setToCancel",
  trialing_with_card: "trialingWithCard",
  trialing_no_card: "trialingNoCard",
  canceled: "canceled",
  billing: "billing",
  all: "all",
};

export function BillingCustomersView() {
  const t = useT();
  const [params, setParams] = useState<Params>({ population: "customers", filter: "paying", q: "", sort: "status", dir: "asc", page: 1 });
  const [search, setSearch] = useState("");
  const [load, setLoad] = useState<Load>({ state: "idle" });

  const fetchData = useCallback(async () => {
    if (!supabaseConfigured()) { setLoad({ state: "notFound" }); return; }
    const { data: session } = await getSupabase().auth.getSession();
    const token = session.session?.access_token;
    if (!token) { setLoad({ state: "notFound" }); return; }
    setLoad((prev) => (prev.state === "ready" ? prev : { state: "loading" }));
    const payload = JSON.stringify({
      population: params.population, filter: params.filter, q: params.q, sort: params.sort, dir: params.dir, page: params.page,
    });
    try {
      const res = await fetch("/api/developer/billing-customers", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Accept-Language": currentLocale(), "Content-Type": "application/json" },
        body: payload,
        cache: "no-store",
      });
      if (res.status === 404 || res.status === 401) { setLoad({ state: "notFound" }); return; }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setLoad({ state: "error", message: body.error || t("dbill.error") }); return; }
      setLoad({ state: "ready", data: body as DevBillingCustomers });
    } catch {
      setLoad({ state: "error", message: t("ui.checkConnection") });
    }
  }, [params, t]);

  useEffect(() => { void fetchData(); }, [fetchData]);

  const set = (next: Partial<Params>) => setParams((p) => ({ ...p, page: 1, ...next }));
  const counts = load.state === "ready" ? load.data.counts : null;
  const filterCount = (f: BillingCustomerFilter): string => {
    if (!counts) return "–";
    const key = FILTER_COUNT[f];
    if (key) return String(counts[key]);
    return "–";
  };
  const dirLabel = (d: "asc" | "desc") =>
    params.sort === "email" || params.sort === "business"
      ? t(d === "asc" ? "dacct.dir.emailAsc" : "dacct.dir.emailDesc")
      : t(d === "asc" ? "dacct.dir.asc" : "dacct.dir.desc");

  return (
    <div className="dc-section" data-testid="dev-billing-customers" id="dev-billing-customers">
      <header className="dc-section-head">
        <h3 id="dev-billing-customers-title">{t("dbill.title")}</h3>
        <p>{t("dbill.lede")}</p>
        <p>{t("dbill.payingNote")}</p>
      </header>

      <div className="dc-filters">
        <div className="dc-segmented" role="group" aria-label={t("dacct.pop.label")}>
          {BILLING_CUSTOMER_POPULATIONS.map((p) => (
            <button key={p} type="button" className={params.population === p ? "is-on" : ""} aria-pressed={params.population === p}
              onClick={() => set({ population: p })} data-testid={`bill-pop-${p}`}>
              {t(`dacct.pop.${p}` as MessageKey, { n: counts ? counts[p === "customers" ? "customers" : p === "internal" ? "internal" : "all"] : "–" })}
            </button>
          ))}
        </div>
        <form className="dc-custom" role="search" onSubmit={(e) => { e.preventDefault(); set({ q: search.trim() }); }}>
          <label>{t("dbill.search")}
            <input type="search" className="dc-input dc-search" value={search} maxLength={100} onChange={(e) => setSearch(e.target.value)} data-testid="bill-search" />
          </label>
          <button type="submit" className="btn btn-quiet">{t("dacct.searchButton")}</button>
        </form>
        <div className="dc-custom">
          <label>{t("dacct.sort.label")}
            <select className="dc-input" value={params.sort} onChange={(e) => {
              const s = e.target.value as BillingCustomerSort;
              set({ sort: s, dir: s === "email" || s === "business" ? "asc" : s === "status" ? "asc" : "desc" });
            }} data-testid="bill-sort">
              {BILLING_CUSTOMER_SORTS.map((s) => <option key={s} value={s}>{t(`dbill.sort.${s}` as MessageKey)}</option>)}
            </select>
          </label>
          <label><span className="sr-only">{t("dacct.sort.label")}</span><span aria-hidden="true">&nbsp;</span>
            <select className="dc-input" value={params.dir} onChange={(e) => set({ dir: e.target.value as "asc" | "desc" })} data-testid="bill-dir">
              <option value="desc">{dirLabel("desc")}</option>
              <option value="asc">{dirLabel("asc")}</option>
            </select>
          </label>
        </div>
      </div>

      <div className="dc-segmented dc-segmented-wrap" role="group" aria-label={t("dbill.filter.label")}>
        {BILLING_CUSTOMER_FILTERS.map((f) => (
          <button key={f} type="button" className={params.filter === f ? "is-on" : ""} aria-pressed={params.filter === f}
            onClick={() => set({ filter: f })} data-testid={`bill-filter-${f}`}>
            {t(`dbill.filter.${f}` as MessageKey, { n: filterCount(f) })}
          </button>
        ))}
      </div>

      {load.state === "ready" ? <BillingCustomersTable data={load.data} onPage={(page) => setParams((p) => ({ ...p, page }))} />
        : load.state === "notFound" ? <p className="dc-empty">{t("dbill.unavailable")}</p> : <LoadState error={load.state === "error" ? load.message : null} />}
    </div>
  );
}

function useFormat() {
  const locale = currentLocale() === "es" ? "es-MX" : "en-US";
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "America/Los_Angeles" }).format(new Date(iso));
  const dateTime = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "America/Los_Angeles" }).format(new Date(iso));
  return { date, dateTime };
}

function BillingCustomersTable({ data, onPage }: { data: DevBillingCustomers; onPage: (page: number) => void }) {
  const t = useT();
  const f = useFormat();
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const planName = (plan: string | null) => !plan ? t("dbill.dash") : PAID_PLAN_NAMES[plan] ?? (["trial", "grandfathered", "comp"].includes(plan) ? t(`dacct.plan.${plan}` as MessageKey) : plan);
  const cardLabel = (r: BillingCustomerRow) => r.cardOnFile === true ? t("dbill.card.yes") : r.cardOnFile === false ? t("dbill.card.no") : t("dbill.card.unknown");
  const statusCell = (r: BillingCustomerRow) => (
    <>
      <div>{t(`dbill.status.${r.status}` as MessageKey)}</div>
      {r.cancelsAt ? <div className="dc-cell-sub">{t("dbill.cancels", { date: f.date(r.cancelsAt) })}</div> : null}
    </>
  );
  const notes = data.notes.map((n) => ({ key: n.key, text: t(`dbill.note.${n.key}` as MessageKey) }));

  return (
    <div data-testid="bill-results">
      <p className="dc-meta">{t("dacct.generated", { time: f.dateTime(data.generatedAt), tz: "PT" })} {t("dacct.results", { n: data.total })}</p>
      <div className="dc-panel dc-panel-flush">
        <div className="dc-table-wrap">
          <table className="dc-table dc-accounts" data-testid="bill-table">
            <thead>
              <tr>
                {(["business", "email", "plan", "status", "card", "registered", "firstPaid", "lastPaid", "screens"] as const).map((c) => (
                  <th key={c} scope="col">{t(`dbill.col.${c}` as MessageKey)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr><td colSpan={9} className="dc-empty-row">{t("dbill.empty")}</td></tr>
              ) : data.rows.map((r) => (
                <tr key={r.id} data-testid="bill-row" data-status={r.status} data-card={r.cardOnFile === true ? "yes" : r.cardOnFile === false ? "no" : "unknown"}>
                  <td>{r.businessName || <span className="dc-cell-sub">{t("dbill.business.none")}</span>}</td>
                  <td className="dc-email-cell"><div className="dc-email">{r.email}</div></td>
                  <td>{planName(r.plan)}</td>
                  <td>{statusCell(r)}</td>
                  <td>{cardLabel(r)}</td>
                  <td>{f.date(r.registeredAt)}</td>
                  <td>{r.firstPaidAt ? f.date(r.firstPaidAt) : t("dbill.dash")}</td>
                  <td>{r.lastPaidAt ? f.date(r.lastPaidAt) : t("dbill.dash")}</td>
                  <td>{t("dbill.screens", { active: r.screensActive, ever: r.screensEver })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {pages > 1 ? (
        <nav className="dc-pager" aria-label={t("dacct.pageOf", { page: data.page, pages })}>
          <button type="button" className="btn btn-quiet" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>{t("dacct.prev")}</button>
          <span>{t("dacct.pageOf", { page: data.page, pages })}</span>
          <button type="button" className="btn btn-quiet" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>{t("dacct.next")}</button>
        </nav>
      ) : null}
      <ul className="dc-notes dc-notes-plain" data-testid="bill-notes">
        {notes.map((n) => <li key={n.key} data-note={n.key}>{n.text}</li>)}
      </ul>
    </div>
  );
}
