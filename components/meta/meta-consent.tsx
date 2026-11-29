"use client";
/**
 * Marketing-cookie consent + Meta Pixel/Conversions API wiring (docs/META_TRACKING.md). The root layout renders this
 * ONLY when META_PIXEL_ENABLED or META_CAPI_ENABLED is "true"; with both off there is no banner, no link, no script
 * and no request. Opt-in: nothing Meta loads before "Allow". GPC / Do Not Track: no banner, nothing ever sent.
 * Strings are inline (EN/ES) so public pages don't download the message tables.
 */
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useLocaleCode } from "@/lib/i18n/locale-context";
import { registerConversionSink } from "@/lib/conversion-events";
import { bannerWanted, configureMeta, metaCompleteRegistration, metaPageView, metaResumeRegistration, metaRegistrationStarted, privacySignal, readConsent, setConsent } from "@/lib/meta/client";
import { META_UI_EVENT, PRIVACY_CHOICES_EVENT } from "@/components/meta/privacy-choices-link";

export const SIGNUP_COMPLETED_EVENT = "pekko:signup-completed";

const COPY = {
  en: {
    title: "Can we use marketing cookies?",
    body: "With your OK, we use Meta's Pixel and Conversions API to see which of our ads bring people to Pekko. We never share your menus, screens or email. Nothing is used unless you allow it.",
    allow: "Allow", decline: "Decline", policy: "Privacy policy", prefsTitle: "Privacy choices",
    on: "Marketing cookies are on.", off: "Marketing cookies are off.",
    gpc: "Your browser sends a privacy signal (Global Privacy Control or Do Not Track), so marketing cookies stay off.",
    withdraw: "Turn off", close: "Close",
  },
  es: {
    title: "¿Podemos usar cookies de marketing?",
    body: "Si nos lo permites, usamos el Píxel y la API de Conversiones de Meta para saber qué anuncios traen gente a Pekko. Nunca compartimos tus menús, pantallas ni tu correo. No se usa nada a menos que lo permitas.",
    allow: "Permitir", decline: "Rechazar", policy: "Política de privacidad", prefsTitle: "Opciones de privacidad",
    on: "Las cookies de marketing están activadas.", off: "Las cookies de marketing están desactivadas.",
    gpc: "Tu navegador envía una señal de privacidad (Global Privacy Control o Do Not Track), así que las cookies de marketing siguen desactivadas.",
    withdraw: "Desactivar", close: "Cerrar",
  },
} as const;

export function MetaConsent({ pixel, capi, ldu }: { pixel: boolean; capi: boolean; ldu: boolean }) {
  const pathname = usePathname() ?? "/";
  const locale = useLocaleCode();
  const c = COPY[locale === "es" ? "es" : "en"];
  const [view, setView] = useState<"none" | "banner" | "prefs">("none");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    configureMeta({ pixel, capi, ldu });
    window.__pkMetaUi = true;
    window.dispatchEvent(new Event(META_UI_EVENT));
    const stopSink = registerConversionSink((event, props) => {
      if (event === "registration_started" && props.detail === "signup") metaRegistrationStarted();
    });
    const onSignup = (e: Event) => { const id = (e as CustomEvent<{ userId?: string }>).detail?.userId; if (id) metaCompleteRegistration(id); };
    const onPrefs = () => setView("prefs");
    window.addEventListener(SIGNUP_COMPLETED_EVENT, onSignup);
    window.addEventListener(PRIVACY_CHOICES_EVENT, onPrefs);
    setReady(true);
    return () => {
      stopSink();
      window.removeEventListener(SIGNUP_COMPLETED_EVENT, onSignup);
      window.removeEventListener(PRIVACY_CHOICES_EVENT, onPrefs);
      window.__pkMetaUi = false;
      window.dispatchEvent(new Event(META_UI_EVENT));
      configureMeta(null);
    };
  }, [pixel, capi, ldu]);

  useEffect(() => {
    if (!ready) return;
    if (bannerWanted(pathname)) setView((v) => (v === "prefs" ? v : "banner"));
    metaPageView(pathname);
    void metaResumeRegistration(); // Pixel half of a CompleteRegistration the previous page could not finish
  }, [ready, pathname]);

  if (view === "none") return null;

  const choose = (state: "granted" | "denied") => {
    setConsent(state);
    setView("none");
    if (state === "granted") metaPageView(pathname);
  };
  const gpc = privacySignal();
  const consent = readConsent();

  return (
    <div role="dialog" aria-modal="false" aria-labelledby="pk-consent-title" data-testid={view === "banner" ? "consent-banner" : "consent-prefs"}
      className="fixed inset-x-3 bottom-3 z-[60] mx-auto max-w-xl rounded-2xl border border-white/10 bg-[#251A3A] p-4 text-white shadow-2xl md:bottom-5 md:p-5">
      <div className="flex items-start gap-3">
        <svg width="36" height="36" viewBox="0 0 64 64" aria-hidden="true" focusable="false" className="shrink-0">
          <rect x="6" y="14" width="52" height="40" rx="14" fill="#FFC53D" stroke="#251A3A" strokeWidth="1.5" />
          <circle cx="24" cy="34" r="4" fill="#251A3A" /><circle cx="40" cy="34" r="4" fill="#251A3A" />
        </svg>
        <div className="grid gap-2">
          <h2 id="pk-consent-title" className="font-bold leading-snug">{view === "banner" ? c.title : c.prefsTitle}</h2>
          {view === "banner" ? <p className="text-sm text-white/80">{c.body}</p>
            : <p className="text-sm text-white/80" data-testid="consent-state">{gpc ? c.gpc : consent === "granted" ? c.on : c.off}</p>}
          <a href="/privacy" className="text-sm font-semibold text-[#FFC53D] underline underline-offset-4">{c.policy}</a>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {view === "banner" || (!gpc && consent !== "granted") ? (
          <>
            <button type="button" data-testid="consent-decline" onClick={() => choose("denied")}
              className="min-h-11 rounded-full border border-white/30 px-5 text-sm font-semibold hover:bg-white/10">{c.decline}</button>
            {!gpc ? <button type="button" data-testid="consent-allow" onClick={() => choose("granted")}
              className="min-h-11 rounded-full bg-[#FFC53D] px-5 text-sm font-bold text-[#251A3A] hover:brightness-95">{c.allow}</button> : null}
          </>
        ) : null}
        {view === "prefs" && consent === "granted" && !gpc ? (
          <button type="button" data-testid="consent-withdraw" onClick={() => choose("denied")}
            className="min-h-11 rounded-full border border-white/30 px-5 text-sm font-semibold hover:bg-white/10">{c.withdraw}</button>
        ) : null}
        {view === "prefs" ? <button type="button" data-testid="consent-close" onClick={() => setView("none")}
          className="min-h-11 rounded-full px-4 text-sm font-semibold text-white/80 hover:bg-white/10">{c.close}</button> : null}
      </div>
    </div>
  );
}
