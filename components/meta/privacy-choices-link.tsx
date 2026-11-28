"use client";
import { useEffect, useState } from "react";
import { useLocaleCode } from "@/lib/i18n/locale-context";

/** Set by <MetaConsent> when a Meta flag is on. While both flags are off this link never renders. */
export const META_UI_EVENT = "pekko:meta-ui";
export const PRIVACY_CHOICES_EVENT = "pekko:privacy-choices";
declare global { interface Window { __pkMetaUi?: boolean } }

/** "Privacy choices" (reopens the marketing-cookie preferences). Renders nothing unless Meta is configured. */
export function PrivacyChoicesLink({ className }: { className?: string }) {
  const locale = useLocaleCode();
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(window.__pkMetaUi === true);
    sync();
    window.addEventListener(META_UI_EVENT, sync);
    return () => window.removeEventListener(META_UI_EVENT, sync);
  }, []);
  if (!on) return null;
  return (
    <button type="button" className={className ?? "hover:underline text-left"} data-testid="privacy-choices"
      onClick={() => window.dispatchEvent(new Event(PRIVACY_CHOICES_EVENT))}>
      {locale === "es" ? "Opciones de privacidad" : "Privacy choices"}
    </button>
  );
}
