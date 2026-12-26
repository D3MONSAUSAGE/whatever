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
    short: "Marketing cookies help measure our ads.",
    privacy: "Privacy",
    body: "With your OK, we use Meta's Pixel and Conversions API to see which of our ads bring people to Pekko. We never share your menus, screens or email. Nothing is used unless you allow it.",
    allow: "Allow", decline: "Decline", policy: "Privacy policy", prefsTitle: "Privacy choices",
    on: "Marketing cookies are on.", off: "Marketing cookies are off.",
    gpc: "Your browser sends a privacy signal (Global Privacy Control or Do Not Track), so marketing cookies stay off.",
    withdraw: "Turn off", close: "Close",
  },
  es: {
    title: "¿Podemos usar cookies de marketing?",
    short: "Las cookies de marketing ayudan a medir nuestros anuncios.",
    privacy: "Privacidad",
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

  const btn = "inline-flex min-h-11 items-center justify-center rounded-full px-3 text-sm font-bold sm:min-w-[5.5rem] sm:px-4";
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="pk-consent-title" data-testid={view === "banner" ? "consent-banner" : "consent-prefs"}
      className="fixed inset-x-0 bottom-0 z-[60] border-t border-[#251A3A]/15 bg-[#FFF8EC] text-[#251A3A] shadow-[0_-4px_16px_rgb(37_26_58_/_0.12)]">
      {view === "banner" ? (
        // Compact bar: one short line plus the privacy link, then Allow and Decline side by side with equal size.
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-3 py-2 sm:gap-4 sm:px-5">
          <p className="min-w-0 flex-1 text-[13px] leading-snug sm:text-sm">
            <span id="pk-consent-title" className="font-semibold">{c.short}</span>{" "}
            <a href="/privacy" className="font-semibold text-[#4A2FBD] underline underline-offset-2">{c.privacy}</a>
          </p>
          <div className="flex shrink-0 gap-2">
            <button type="button" data-testid="consent-decline" onClick={() => choose("denied")}
              className={`${btn} border-2 border-[#4A2FBD] bg-white text-[#4A2FBD] hover:bg-[#4A2FBD]/5`}>{c.decline}</button>
            <button type="button" data-testid="consent-allow" onClick={() => choose("granted")}
              className={`${btn} border-2 border-[#4A2FBD] bg-[#4A2FBD] text-white hover:brightness-110`}>{c.allow}</button>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
          <div className="min-w-0 flex-1 text-[13px] leading-snug sm:text-sm">
            <h2 id="pk-consent-title" className="font-bold">{c.prefsTitle}</h2>
            <p data-testid="consent-state">{gpc ? c.gpc : consent === "granted" ? c.on : c.off}{" "}
              <a href="/privacy" className="font-semibold text-[#4A2FBD] underline underline-offset-2">{c.policy}</a></p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {!gpc && consent !== "granted" ? (
              <>
                <button type="button" data-testid="consent-decline" onClick={() => choose("denied")}
                  className={`${btn} border-2 border-[#4A2FBD] bg-white text-[#4A2FBD] hover:bg-[#4A2FBD]/5`}>{c.decline}</button>
                <button type="button" data-testid="consent-allow" onClick={() => choose("granted")}
                  className={`${btn} border-2 border-[#4A2FBD] bg-[#4A2FBD] text-white hover:brightness-110`}>{c.allow}</button>
              </>
            ) : null}
            {consent === "granted" && !gpc ? (
              <button type="button" data-testid="consent-withdraw" onClick={() => choose("denied")}
                className={`${btn} border-2 border-[#4A2FBD] bg-white text-[#4A2FBD] hover:bg-[#4A2FBD]/5`}>{c.withdraw}</button>
            ) : null}
            <button type="button" data-testid="consent-close" onClick={() => setView("none")}
              className={`${btn} text-[#251A3A] underline underline-offset-2 hover:bg-[#251A3A]/5`}>{c.close}</button>
          </div>
        </div>
      )}
    </div>
  );
}
