/** Shared "Remove screen" action (PAN-36): the same confirm dialog, copy and DELETE as the screen workspace. */
import { api } from "@/lib/api";
import type { ConfirmRequest } from "@/components/confirm";
import type { T } from "@/lib/i18n";

export type RemoveScreenTarget = { id: string; name: string };

export function removeScreenConfirm(display: RemoveScreenTarget, t: T): ConfirmRequest {
  return {
    title: t("screens.removeTitle"),
    body: t("screens.removeBody", { name: display.name }),
    confirmLabel: t("screens.remove"),
    cancelLabel: t("common.cancel"),
    danger: true,
  };
}

/** Asks with the existing confirmation, then DELETE /api/displays/:id. Returns true when the screen was removed. */
export async function confirmAndRemoveScreen(
  display: RemoveScreenTarget,
  t: T,
  confirm: { ask: (request: ConfirmRequest) => Promise<string | boolean | null> },
  toast: { show: (message: string, error?: boolean) => void },
): Promise<boolean> {
  if (await confirm.ask(removeScreenConfirm(display, t)) !== true) return false;
  try {
    await api(`/api/displays/${display.id}`, { method: "DELETE" });
    return true;
  } catch (err) {
    toast.show((err as Error).message, true);
    return false;
  }
}
