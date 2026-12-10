"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface TabItem<K extends string> {
  key: K;
  label: React.ReactNode;
  count?: number;
}

interface Props<K extends string> {
  items: TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  skin?: "chips" | "seg";
  arrows?: boolean;
  className?: string;
}

/**
 * Tabs with one indicator that slides to the active tab, a scroller that keeps the
 * active tab centred, edge fades that only show when there is more to scroll, and
 * arrow buttons for mouse users. Works in RTL.
 */
export function SlidingTabs<K extends string>({ items, value, onChange, skin = "chips", arrows = false, className = "" }: Props<K>) {
  const scroller = useRef<HTMLDivElement>(null);
  const btns = useRef(new Map<K, HTMLButtonElement>());
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const first = useRef(true);

  const measureEdges = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    // In RTL, scrollLeft runs from 0 (start, right edge) to -max (end, left edge).
    const fromStart = Math.abs(el.scrollLeft);
    setEdges({ start: fromStart > 2, end: max - fromStart > 2 });
  }, []);

  const place = useCallback(
    (smoothScroll: boolean) => {
      const el = scroller.current;
      const btn = btns.current.get(value);
      if (!el || !btn) return;
      setInd({ x: btn.offsetLeft, w: btn.offsetWidth });
      const overflow = el.scrollWidth - el.clientWidth;
      if (overflow > 0) {
        const centre = btn.offsetLeft - (el.clientWidth - btn.offsetWidth) / 2;
        const isRtl = getComputedStyle(el).direction === "rtl";
        el.scrollTo({ left: isRtl ? centre - overflow : centre, behavior: smoothScroll ? "smooth" : "auto" });
      }
      measureEdges();
    },
    [value, measureEdges],
  );

  useLayoutEffect(() => {
    place(!first.current);
    first.current = false;
  }, [place, items.length]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(el);
    const track = el.firstElementChild;
    if (track) ro.observe(track);
    return () => ro.disconnect();
  }, [place]);

  function nudge(dir: "start" | "end") {
    const el = scroller.current;
    if (!el) return;
    const isRtl = getComputedStyle(el).direction === "rtl";
    const step = el.clientWidth * 0.7;
    const towardEnd = isRtl ? -step : step;
    el.scrollBy({ left: dir === "end" ? towardEnd : -towardEnd, behavior: "smooth" });
  }

  function onKey(e: React.KeyboardEvent) {
    const i = items.findIndex((t) => t.key === value);
    const isRtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const next = e.key === (isRtl ? "ArrowLeft" : "ArrowRight") ? i + 1 : e.key === (isRtl ? "ArrowRight" : "ArrowLeft") ? i - 1 : -1;
    if (next < 0 || next >= items.length || e.key.length === 1) return;
    e.preventDefault();
    onChange(items[next].key);
    btns.current.get(items[next].key)?.focus();
  }

  const cls = `tabs ${skin === "seg" ? "seg-skin" : ""} ${edges.start ? "fade-start" : ""} ${edges.end ? "fade-end" : ""} ${className}`;

  return (
    <div className={cls}>
      {arrows && (
        <button className="tabs-arrow" hidden={!edges.start} onClick={() => nudge("start")} aria-label="السابق" tabIndex={-1}>›</button>
      )}
      <div className="tabs-scroll" ref={scroller} onScroll={measureEdges}>
        <div className="tabs-track" role="tablist" onKeyDown={onKey}>
          {ind && <span className="tab-ind" style={{ transform: `translateX(${ind.x}px)`, width: ind.w }} />}
          {items.map((t) => (
            <button
              key={t.key}
              ref={(el) => {
                if (el) btns.current.set(t.key, el);
                else btns.current.delete(t.key);
              }}
              role="tab"
              aria-selected={t.key === value}
              tabIndex={t.key === value ? 0 : -1}
              className={`tab ${t.key === value ? "on" : ""}`}
              onClick={() => onChange(t.key)}
            >
              {t.label}
              {t.count != null && <b>{t.count}</b>}
            </button>
          ))}
        </div>
      </div>
      {arrows && (
        <button className="tabs-arrow" hidden={!edges.end} onClick={() => nudge("end")} aria-label="التالي" tabIndex={-1}>‹</button>
      )}
    </div>
  );
}
