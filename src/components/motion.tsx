"use client";

import { useEffect, useRef, useState } from "react";

/** Animates a number from its previous value to the new one. */
export function CountUp({ value, duration = 900 }: { value: number; duration?: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);

  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      setShown(Math.round(a + (value - a) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return <>{shown.toLocaleString("en-US")}</>;
}

/** Circular health score; colour moves from red to green with the score. */
export function HealthRing({ score }: { score: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const [offset, setOffset] = useState(c);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOffset(c - (score / 100) * c));
    return () => cancelAnimationFrame(id);
  }, [score, c]);
  const color = score >= 80 ? "#3f9d74" : score >= 55 ? "#d9a116" : score >= 30 ? "#ee7a2b" : "#e0484d";
  return (
    <div className="ring">
      <svg width="122" height="122" viewBox="0 0 122 122">
        <circle className="bgc" cx="61" cy="61" r={r} />
        <circle className="fg" cx="61" cy="61" r={r} stroke={color} strokeDasharray={c} strokeDashoffset={offset} />
      </svg>
      <div className="val">
        <div>
          <b style={{ color }}><CountUp value={score} /></b>
          <small>من 100</small>
        </div>
      </div>
    </div>
  );
}

export function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2600);
    return () => clearTimeout(t);
  }, [message, onDone]);
  return <div className="toast" key={message}>{message}</div>;
}
