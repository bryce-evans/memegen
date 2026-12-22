import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type PointerEvent, type ReactNode } from "react";
import { cx } from "../cx.ts";
import { skinnable } from "../skin.tsx";

/** Space between the anchor and its tooltip, and the least kept between the tooltip and the window's edges, in px. */
const GAP = 4;
const EDGE = 8;
const POINTER_GAP = 12;

export interface TooltipProps extends Omit<ComponentPropsWithRef<"span">, "content"> {
  /** What the tooltip says. */
  content: ReactNode;
  /** The tooltip's id, so the anchored element can point at it (`aria-describedby` / `aria-labelledby`). */
  tooltipId?: string;
  /** Hover beside the pointer instead of above the anchor; keyboard focus still uses the anchor. */
  followPointer?: boolean;
}

/**
 * Hover (or keyboard focus) tooltip around `children`: shown at once (no native-title delay), on an opaque
 * `--ui-color-tooltip-bg` so it reads over photos. It opens as a manual popover in the top layer, so no clipping
 * ancestor (a card, a scroller) cuts it off: centered above the anchor, kept inside the window, below the anchor when
 * there's no room above, and following the anchor while the page scrolls.
 */
function TooltipBase({
  content, tooltipId, followPointer = false, className, children,
  onPointerEnter, onPointerMove, onFocus, onKeyDown, ...rest
}: TooltipProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const pointer = useRef({ active: false, x: 0, y: 0 });
  // One function for the component's life, so the scroll listener `show` adds is the one `hide` removes.
  const [place] = useState(() => () => {
    const a = anchor.current;
    const t = tip.current;
    if (!a || !t) return;
    if (pointer.current.active) {
      const { x, y } = pointer.current;
      const width = t.offsetWidth;
      const height = t.offsetHeight;
      const left = x + POINTER_GAP + width <= window.innerWidth - EDGE
        ? x + POINTER_GAP : x - POINTER_GAP - width;
      const top = y + POINTER_GAP + height <= window.innerHeight - EDGE
        ? y + POINTER_GAP : y - POINTER_GAP - height;
      t.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE))}px`;
      t.style.top = `${Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE))}px`;
      return;
    }
    const r = a.getBoundingClientRect();
    const left = Math.max(EDGE, Math.min(r.left + r.width / 2 - t.offsetWidth / 2, window.innerWidth - t.offsetWidth - EDGE));
    const above = r.top - GAP - t.offsetHeight;
    t.style.left = `${left}px`;
    t.style.top = `${above >= EDGE ? above : r.bottom + GAP}px`;
  });
  useEffect(() => () => window.removeEventListener("scroll", place, true), [place]);
  useLayoutEffect(() => {
    if (tip.current?.matches(":popover-open")) place();
  }, [content, place]);

  function trackPointer(event: PointerEvent<HTMLSpanElement>) {
    pointer.current.active = followPointer;
    pointer.current.x = event.clientX;
    pointer.current.y = event.clientY;
  }

  function show() {
    const t = tip.current;
    if (!t || t.matches(":popover-open")) return;
    t.showPopover();
    place();
    window.addEventListener("scroll", place, true);
  }

  function hide() {
    if (tip.current?.matches(":popover-open")) tip.current.hidePopover();
    window.removeEventListener("scroll", place, true);
  }

  return (
    <span
      ref={anchor}
      className={cx("ui-tooltip-anchor", className)}
      onPointerEnter={(event) => {
        trackPointer(event);
        show();
        onPointerEnter?.(event);
      }}
      onPointerMove={(event) => {
        if (followPointer) {
          trackPointer(event);
          place();
        }
        onPointerMove?.(event);
      }}
      onPointerLeave={hide}
      onFocus={(event) => {
        pointer.current.active = false;
        show();
        place();
        onFocus?.(event);
      }}
      onKeyDown={(event) => {
        if (followPointer) {
          pointer.current.active = false;
          show();
          place();
        }
        onKeyDown?.(event);
      }}
      onBlur={hide}
      {...rest}
    >
      {children}
      <span ref={tip} popover="manual" role="tooltip" id={tooltipId} className="ui-tooltip">
        {content}
      </span>
    </span>
  );
}

export const Tooltip = skinnable("Tooltip", TooltipBase);
