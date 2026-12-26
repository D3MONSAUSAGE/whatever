
"use client";
import { currentLocale } from "@/lib/i18n/client";
import type { DevTraffic, DevTrafficCreate } from "@/lib/traffic";

/**
 * First-party /create report (migration 0045): /create landings and guest-builder funnel steps by channel,
 * utm_source and utm_campaign. Counted on Pekko's own server for every visitor, so these numbers do not depend
 * on the marketing-cookie choice. Reads only the additive `create` block of GET /api/developer/traffic.
 */
const STEPS = ["guest_open", "guest_edit", "guest_preview", "guest_action", "signup_prompt"] as const;
type Step = (typeof STEPS)[number];

const TEXT = {
  en: {
    title: "/create by source (first-party)",
    sub: "Counted by Pekko's own server for every visitor to /create, whatever their cookie choice. These counts do not depend on marketing-cookie consent, unlike Meta's numbers.",
    range: (from: string, to: string) => `Selected range: ${from} to ${to}.`,
    since: (d: string) => `/create counting started ${d}.`,
    off: "/create source counts aren't available yet.",
    none: "No /create visits or steps recorded in this range.",
    channel: "Channel", source: "utm_source", campaign: "utm_campaign", landings: "/create landings",
    steps: { guest_open: "Opened /create", guest_edit: "Edited", guest_preview: "Previewed", guest_action: "Finish action", signup_prompt: "Sign-up prompt" } as Record<Step, string>,
    spend: "Meta spend", results: "Meta results", na: "–",
    meta: "Meta spend and results are not connected to this report. Marketing can line them up from Meta Ads exports for the same dates.",
    landingsNote: "/create landings are split by channel and utm_source. The landing counter does not store utm_campaign, so a landing row shows “–” there and the campaign appears on the funnel steps.",
    paid: "Paid / Meta", all: "All sources",
    channels: { meta: "Meta ads", google_ads: "Google Ads", google_organic: "Google search", referral: "Referral", campaign_other: "Other campaign", direct: "Direct", "": "Not a landing" } as Record<string, string>,
  },
  es: {
    title: "/create por origen (datos propios)",
    sub: "Contado por el propio servidor de Pekko para cada visitante de /create, sin importar su elección de cookies. Estos conteos no dependen del consentimiento de cookies de marketing, a diferencia de los de Meta.",
    range: (from: string, to: string) => `Rango elegido: ${from} a ${to}.`,
    since: (d: string) => `El conteo de /create empezó el ${d}.`,
    off: "Los conteos de origen de /create aún no están disponibles.",
    none: "No hay visitas ni pasos de /create registrados en este rango.",
    channel: "Canal", source: "utm_source", campaign: "utm_campaign", landings: "Llegadas a /create",
    steps: { guest_open: "Abrió /create", guest_edit: "Editó", guest_preview: "Vista previa", guest_action: "Acción final", signup_prompt: "Aviso de registro" } as Record<Step, string>,
    spend: "Gasto en Meta", results: "Resultados de Meta", na: "–",
    meta: "El gasto y los resultados de Meta no están conectados a este informe. Marketing puede compararlos con las exportaciones de Meta Ads para las mismas fechas.",
    landingsNote: "Las llegadas a /create se separan por canal y utm_source. El contador de llegadas no guarda utm_campaign, así que esa columna muestra “–” y la campaña aparece en los pasos del embudo.",
    paid: "Pagado / Meta", all: "Todos los orígenes",
    channels: { meta: "Anuncios de Meta", google_ads: "Google Ads", google_organic: "Búsqueda de Google", referral: "Referencia", campaign_other: "Otra campaña", direct: "Directo", "": "No es una llegada" } as Record<string, string>,
  },
} as const;

type Row = { channel: string; utmSource: string; utmCampaign: string | null; landings: number | null; steps: Record<Step, number> };
const zero = (): Record<Step, string> extends never ? never : Record<Step, number> => ({ guest_open: 0, guest_edit: 0, guest_preview: 0, guest_action: 0, signup_prompt: 0 });

export function buildCreateRows(create: DevTrafficCreate): Row[] {
  const rows = new Map<string, Row>();
  const get = (channel: string, utmSource: string, utmCampaign: string | null) => {
    const key = [channel, utmSource, utmCampaign ?? ""].join("|");
    let r = rows.get(key);
    if (!r) { r = { channel, utmSource, utmCampaign, landings: utmCampaign === null ? 0 : null, steps: zero() }; rows.set(key, r); }
    return r;
  };
  for (const s of create.sources) get(s.channel, s.utmSource, null).landings! += s.landings;
  for (const f of create.funnel.rows) {
    const r = get(f.channel, f.utmSource, f.utmCampaign || null);
    if ((STEPS as readonly string[]).includes(f.event)) r.steps[f.event as Step] += f.count;
  }
  const paid = (r: Row) => (r.channel === "meta" || r.channel === "google_ads" ? 0 : 1);
  return [...rows.values()].sort((a, b) => paid(a) - paid(b) || a.channel.localeCompare(b.channel) || (b.landings ?? 0) - (a.landings ?? 0) || b.steps.guest_open - a.steps.guest_open);
}

export function CreateSourcePanel({ data }: { data: DevTraffic }) {
  const c = TEXT[currentLocale() === "es" ? "es" : "en"];
  const locale = currentLocale() === "es" ? "es-MX" : "en-US";
  const num = (n: number) => new Intl.NumberFormat(locale).format(n);
  const create = data.create;
  const rows = create ? buildCreateRows(create) : [];
  const sum = (pick: (r: Row) => number, only?: (r: Row) => boolean) => rows.filter((r) => !only || only(r)).reduce((a, r) => a + pick(r), 0);
  const isPaid = (r: Row) => r.channel === "meta" || r.channel === "google_ads";
  return (
    <div className="dc-panel" data-testid="tr-create-sources">
      <h3 className="dc-panel-title">{c.title}</h3>
      <p className="dc-panel-sub">{c.sub}</p>
      <p className="dc-panel-sub">{c.range(data.range.fromDay, data.range.toDay)}{create?.firstDay ? " " + c.since(create.firstDay) : ""}</p>
      {!create || !create.collecting ? <p className="dc-empty">{c.off}</p> : (
        <>
          <div className="dc-kpis">
            <div className="dc-kpi is-accent"><p className="dc-kpi-label">{c.landings}</p><p className="dc-kpi-value">{num(create.landings)}</p></div>
            <div className="dc-kpi"><p className="dc-kpi-label">{c.landings} · {c.paid}</p><p className="dc-kpi-value">{num(sum((r) => r.landings ?? 0, isPaid))}</p></div>
            <div className="dc-kpi"><p className="dc-kpi-label">{c.steps.guest_open}</p><p className="dc-kpi-value">{num(create.funnel.rows.filter((r) => r.event === "guest_open").reduce((a, r) => a + r.count, 0))}</p></div>
          </div>
          {rows.length ? (
            <div className="dc-table-wrap">
              <table className="dc-table" data-testid="tr-create-sources-table">
                <thead><tr>
                  <th scope="col">{c.channel}</th><th scope="col">{c.source}</th><th scope="col">{c.campaign}</th><th scope="col">{c.landings}</th>
                  {STEPS.map((s) => <th key={s} scope="col">{c.steps[s]}</th>)}
                  <th scope="col">{c.spend}</th><th scope="col">{c.results}</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={[r.channel, r.utmSource, r.utmCampaign ?? ""].join("|")} data-channel={r.channel}>
                      <td>{c.channels[r.channel] ?? r.channel}</td>
                      <td>{r.utmSource || c.na}</td>
                      <td>{r.utmCampaign ?? c.na}</td>
                      <td>{r.landings === null ? c.na : num(r.landings)}</td>
                      {STEPS.map((s) => <td key={s}>{num(r.steps[s])}</td>)}
                      <td>{c.na}</td><td>{c.na}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="dc-empty">{c.none}</p>}
          <p className="dc-panel-sub" style={{ marginTop: 12 }}>{c.landingsNote}</p>
          <p className="dc-panel-sub">{c.meta}</p>
        </>
      )}
    </div>
  );
}
