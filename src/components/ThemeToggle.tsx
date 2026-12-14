"use client";

import { useId } from "react";
import { applyTheme, useTheme } from "./prefs";
import { haptic } from "./usePwa";

/** Sun ⇄ moon: the disc, the rays and the bite all animate from CSS driven by the theme attribute. */
function SunMoon() {
  // Each icon needs its own mask id: hidden duplicates (desktop vs phone bars) would otherwise break it.
  const id = "mm" + useId().replace(/:/g, "");
  return (
    <svg className="sunmoon" viewBox="0 0 24 24" aria-hidden>
      <defs>
        <mask id={id}>
          <rect x="0" y="0" width="24" height="24" fill="#fff" />
          <circle className="bite" cx="24" cy="4" r="7" fill="#000" />
        </mask>
      </defs>
      <circle className="disc" cx="12" cy="12" r="5" mask={`url(#${id})`} fill="currentColor" />
      <g className="rays" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
      </g>
    </svg>
  );
}

/** Round icon button for bars. */
export function ThemeButton({ className = "" }: { className?: string }) {
  const theme = useTheme();
  return (
    <button
      className={`theme-btn ${className}`}
      aria-label={theme === "dark" ? "التبديل إلى الوضع الفاتح" : "التبديل إلى الوضع الداكن"}
      onClick={(e) => {
        haptic(10);
        const r = e.currentTarget.getBoundingClientRect();
        applyTheme(theme === "dark" ? "light" : "dark", { x: r.left + r.width / 2, y: r.top + r.height / 2 });
      }}
    >
      <SunMoon />
    </button>
  );
}

/** Wide animated switch used in the settings page. */
export function ThemeSwitch() {
  const theme = useTheme();
  const dark = theme === "dark";
  return (
    <button
      className={`tswitch ${dark ? "dark" : ""}`}
      role="switch"
      aria-checked={dark}
      aria-label="الوضع الداكن"
      onClick={(e) => {
        haptic(12);
        const r = e.currentTarget.getBoundingClientRect();
        applyTheme(dark ? "light" : "dark", { x: r.left + r.width / 2, y: r.top + r.height / 2 });
      }}
    >
      <span className="ts-sky" aria-hidden>
        <i className="star s1" /><i className="star s2" /><i className="star s3" />
        <i className="cloud c1" /><i className="cloud c2" />
      </span>
      <span className="ts-knob" aria-hidden><SunMoon /></span>
    </button>
  );
}
