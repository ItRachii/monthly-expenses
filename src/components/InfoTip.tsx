"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { InfoIcon } from "./Icons";

const WIDTH = 288;
const EDGE = 8;

/**
 * A small "i" that holds an explanation too long for one line. Hovering shows
 * it; a click or tap keeps it open until a press elsewhere, Escape, a scroll
 * or a resize. Screen readers get the text as the button's description.
 *
 * For help only. Errors, warnings and what a destructive action does stay on
 * the page, where nobody has to look for them. Put it beside a heading, not
 * inside one, so the heading's own name stays short.
 */
export function InfoTip({ label, id, children }: { /** What it explains, e.g. "part payments". */ label: string; /** Id of the text, for aria-describedby elsewhere. */ id?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);
  const pinned = useRef(false);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const ownId = useId();
  const textId = id ?? ownId;

  function show() {
    clearTimeout(leaving.current);
    setOpen(true);
  }
  function hide() {
    clearTimeout(leaving.current);
    pinned.current = false;
    setOpen(false);
    setAt(null);
  }
  // A moment's grace, so the pointer can cross the gap onto the text.
  function leave(e: React.PointerEvent) {
    if (e.pointerType !== "mouse" || pinned.current) return;
    clearTimeout(leaving.current);
    leaving.current = setTimeout(hide, 120);
  }

  useEffect(() => () => clearTimeout(leaving.current), []);

  // Placed before paint: under the icon, or above it when there is no room.
  useLayoutEffect(() => {
    if (!open || !button.current || !pop.current) return;
    const r = button.current.getBoundingClientRect();
    // clientWidth leaves out the scrollbar.
    const view = document.documentElement.clientWidth;
    const width = Math.min(WIDTH, view - EDGE * 2);
    pop.current.style.width = `${width}px`;
    const height = pop.current.offsetHeight;
    const below = r.bottom + 6;
    const fits = below + height <= window.innerHeight - EDGE;
    setAt({
      width,
      left: Math.max(EDGE, Math.min(r.left + r.width / 2 - width / 2, view - width - EDGE)),
      top: fits ? below : Math.max(EDGE, r.top - height - 6),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !button.current?.contains(t)) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Close the text only: inside a dialog, Esc would close that too.
      e.preventDefault();
      e.stopPropagation();
      hide();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        data-info
        aria-label={`About ${label}`}
        aria-describedby={textId}
        aria-expanded={open}
        className="info-tip"
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") show();
        }}
        onPointerLeave={leave}
        onClick={() => {
          if (open && pinned.current) return hide();
          pinned.current = true;
          show();
        }}
        onBlur={() => {
          if (open) hide();
        }}
      >
        <InfoIcon className="h-4 w-4" />
      </button>
      <span id={textId} hidden>
        {children}
      </span>
      {open
        ? createPortal(
            <div
              ref={pop}
              aria-hidden
              data-info-text
              className="menu-pop fixed z-[70] rounded-lg border border-ink/10 bg-surface px-3 py-2 text-left text-sm font-normal normal-case tracking-normal text-ink shadow-xl"
              style={at ?? { left: 0, top: 0, visibility: "hidden" }}
              onPointerEnter={() => clearTimeout(leaving.current)}
              onPointerLeave={leave}
              // Keeps focus on the icon, so pressing the text does not close it.
              onMouseDown={(e) => e.preventDefault()}
            >
              {children}
            </div>,
            // Inside a modal dialog, into the dialog: the rest of the page is
            // inert and drawn under it.
            button.current?.closest("dialog") ?? document.body,
          )
        : null}
    </>
  );
}
