"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * FLIP list animation: items that stay in the list glide from their old
 * position to the new one instead of jumping. Positions are kept in document
 * coordinates so page scrolling between renders does not trigger motion.
 */
export function useFlip(order: string) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const last = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, number>();
    nodes.current.forEach((el, id) => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      next.set(id, top);
      const prev = last.current.get(id);
      if (reduce || prev == null) return;
      const dy = prev - top;
      if (Math.abs(dy) < 1) return;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], {
        duration: 520,
        easing: "cubic-bezier(.22, 1, .36, 1)",
      });
    });
    last.current = next;
  }, [order]);

  return useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el) nodes.current.set(id, el);
      else nodes.current.delete(id);
    },
    [],
  );
}
