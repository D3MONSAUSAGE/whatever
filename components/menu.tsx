"use client";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { StudioGuardedLink } from "@/components/studio-leave";
import { IconMore } from "@/components/icons";

export type MenuItem =
  | { kind?: "link"; href: string; label: string; icon?: ReactNode; danger?: boolean }
  | { kind: "action"; onSelect: () => void; label: string; icon?: ReactNode; danger?: boolean };

const GAP = 8;
const MARGIN = 8;

/** True when a menu opened below its button would run past the viewport bottom but fits above the button. */
export function menuOpensUp(menu: { bottom: number; height: number }, button: { top: number }, viewportHeight: number, margin = MARGIN): boolean {
  return menu.bottom > viewportHeight - margin && button.top - menu.height - margin >= margin;
}

/**
 * Viewport-fixed position for a portaled menu (PAN-36). Right-aligns to the button, flips above when there isn't
 * room below, and caps height so every item stays reachable without growing the page or shifting the layout.
 */
export function menuFixedPosition(
  button: { top: number; bottom: number; right: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = MARGIN,
  gap = GAP,
): { top: number; left: number; up: boolean; maxHeight: number } {
  const below = Math.max(0, viewport.height - margin - (button.bottom + gap));
  const above = Math.max(0, button.top - margin - gap);
  const up = menu.height > below && above > below;
  const maxHeight = Math.max(44, up ? above : below);
  const height = Math.min(menu.height, maxHeight);
  const top = up ? button.top - gap - height : button.bottom + gap;
  let left = button.right - menu.width;
  if (left < margin) left = margin;
  if (left + menu.width > viewport.width - margin) left = Math.max(margin, viewport.width - margin - menu.width);
  return { top, left, up, maxHeight };
}

/** Keeps a portaled menu pinned to its button as the window scrolls or resizes. */
export function useFixedMenuStyle(open: boolean, button: RefObject<HTMLElement | null>, menu: RefObject<HTMLElement | null>) {
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  const [up, setUp] = useState(false);
  const place = useCallback(() => {
    const b = button.current?.getBoundingClientRect();
    const el = menu.current;
    if (!b || !el) return;
    const pos = menuFixedPosition(b, { width: Math.max(el.offsetWidth, el.scrollWidth), height: el.scrollHeight }, { width: window.innerWidth, height: window.innerHeight });
    setUp(pos.up);
    setStyle({ top: pos.top, left: pos.left, maxHeight: pos.maxHeight, visibility: "visible" });
  }, [button, menu]);
  useLayoutEffect(() => {
    if (!open) { setStyle({ visibility: "hidden" }); setUp(false); return; }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, place]);
  return { style, up };
}

/** The menu surface itself: portaled to document.body and positioned against the viewport, so it cannot stretch the page. */
export function FixedMenu({
  open, id, label, className, buttonRef, menuRef, onKeyDown, children,
}: {
  open: boolean;
  id: string;
  label: string;
  className: string;
  buttonRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const { style, up } = useFixedMenuStyle(open, buttonRef, menuRef);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!open || !mounted) return null;
  return createPortal(
    <div id={id} ref={menuRef} role="menu" aria-label={label} className={`${className} is-fixed${up ? " is-up" : ""}`} style={style} data-open-up={up ? "1" : "0"} onKeyDown={onKeyDown}>
      {children}
    </div>,
    document.body,
  );
}

/**
 * "⋯" overflow menu (design system, phase 2). A button with aria-haspopup="menu" opens a list of menuitems:
 * ↑/↓/Home/End move, Escape closes and returns focus, Tab or a click outside closes. Links go through
 * StudioGuardedLink so unsaved editor changes are still protected.
 */
export function OverflowMenu({ label, items, className = "", testId }: { label: string; items: MenuItem[]; className?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback((refocus = true) => { setOpen(false); if (refocus) button.current?.focus(); }, []);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (button.current?.contains(t) || menu.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open, close]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const list = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") close(false);
    else if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); list[list.length - 1]?.focus(); }
  }

  return (
    <div className={`relative ${className}`}>
      <button ref={button} type="button" className="ps-more-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} data-testid={testId} onClick={() => (open ? close() : setOpen(true))}>
        <IconMore />
      </button>
      <FixedMenu open={open} id={id} label={label} className="ps-menu" buttonRef={button} menuRef={menu} onKeyDown={onKeyDown}>
        {items.map((item) =>
          item.kind === "action" ? (
            <button key={item.label} type="button" role="menuitem" tabIndex={-1} className={`ps-menu-item${item.danger ? " is-danger" : ""}`} onClick={() => { setOpen(false); item.onSelect(); }}>
              {item.icon}{item.label}
            </button>
          ) : (
            <StudioGuardedLink key={item.label} href={item.href} role="menuitem" tabIndex={-1} className={`ps-menu-item${item.danger ? " is-danger" : ""}`} onClick={() => setOpen(false)}>
              {item.icon}{item.label}
            </StudioGuardedLink>
          ),
        )}
      </FixedMenu>
    </div>
  );
}
