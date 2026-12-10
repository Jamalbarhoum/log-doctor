"use client";

import { useEffect, useRef, useState } from "react";

const TRIGGER = 72;

/** Native-feeling pull-to-refresh for touch screens. Returns the pull distance for the indicator. */
export function usePullToRefresh(onRefresh: () => void, disabled = false) {
  const [pull, setPull] = useState(0);
  const start = useRef<number | null>(null);
  const dist = useRef(0);
  const cb = useRef(onRefresh);
  cb.current = onRefresh;

  useEffect(() => {
    if (disabled) return;
    const down = (e: TouchEvent) => {
      start.current = window.scrollY <= 0 ? e.touches[0].clientY : null;
    };
    const move = (e: TouchEvent) => {
      if (start.current == null) return;
      const d = e.touches[0].clientY - start.current;
      dist.current = d <= 0 ? 0 : Math.min(120, d * 0.5); // resistance
      setPull(dist.current);
    };
    const up = () => {
      if (dist.current >= TRIGGER) cb.current();
      dist.current = 0;
      setPull(0);
      start.current = null;
    };
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", up);
    return () => {
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
    };
  }, [disabled]);

  return { pull, ready: pull >= TRIGGER };
}
