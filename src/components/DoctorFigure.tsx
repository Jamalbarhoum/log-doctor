"use client";

import { useId } from "react";

export type DoctorPose = "idle" | "walk" | "adjust";

interface Props {
  pose: DoctorPose;
  /** 1 faces right, -1 faces left (the badge and pocket swap sides like a real turn). */
  facing: 1 | -1;
  /** Where the pupils look, in SVG units (about ±3.4 horizontally, ±2.6 vertically). */
  gaze: { x: number; y: number };
  talking?: boolean;
  /** Examining logs: the eyes scan and the stethoscope glows. */
  thinking?: boolean;
  className?: string;
}

const SKIN = "#f1c4a0";
const SKIN_SHADE = "#dfa57c";
const HAIR = "#2b1d14";
const FRAME = "#f26a1b";
const COAT = "#ffffff";
const COAT_LINE = "#cdd6e2";
const SCRUBS = "#2f9bb3";

/**
 * The Log Doctor: a friendly doctor in a white coat and bright orange glasses, drawn in the same soft,
 * rounded flat style as Levo. Every part that moves is a separate group so CSS can animate it:
 * legs and arms swing while he walks, the pupils slide behind the lenses, the lenses catch a glint,
 * and one hand rises now and then to straighten the glasses.
 */
export function DoctorFigure({ pose, facing, gaze, talking = false, thinking = false, className }: Props) {
  const uid = useId().replace(/:/g, "");
  const lensL = `dr-lens-l-${uid}`;
  const lensR = `dr-lens-r-${uid}`;
  const cls = ["dr-fig", `is-${pose}`, talking ? "is-talking" : "", thinking ? "is-thinking" : "", className ?? ""].filter(Boolean).join(" ");

  return (
    <svg className={cls} viewBox="0 0 140 186" aria-hidden focusable="false">
      <defs>
        <clipPath id={lensL}><circle cx="58" cy="49" r="10.2" /></clipPath>
        <clipPath id={lensR}><circle cx="82" cy="49" r="10.2" /></clipPath>
        <linearGradient id={`dr-glint-${uid}`} x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".85" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>

      <ellipse className="dr-shadow" cx="70" cy="179" rx="30" ry="4.5" fill="rgba(28,26,23,.16)" />

      <g style={{ transform: `scaleX(${facing})`, transformOrigin: "70px 0" }}>
        <g className="dr-body">
          {/* legs */}
          <g className="dr-leg dr-leg-l">
            <rect x="53" y="126" width="13" height="44" rx="6.5" fill="#2e3a4b" />
            <path d="M48 168c0-4 5-6 11-6s10 3 10 7-4 6-10 6-11-2-11-7Z" fill="#1d2735" />
          </g>
          <g className="dr-leg dr-leg-r">
            <rect x="74" y="126" width="13" height="44" rx="6.5" fill="#2e3a4b" />
            <path d="M71 169c0-4 4-7 10-7s11 2 11 6-5 7-11 7-10-2-10-6Z" fill="#1d2735" />
          </g>

          {/* neck */}
          <rect x="62" y="66" width="16" height="16" rx="6" fill={SKIN_SHADE} />

          {/* lab coat */}
          <path d="M41 79 Q70 69 99 79 L108 144 Q70 152 32 144 Z" fill={COAT} stroke={COAT_LINE} strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M33 132 Q70 140 107 132 L108 144 Q70 152 32 144 Z" fill="#eef2f7" opacity=".9" />
          <path d="M70 100 V147" stroke={COAT_LINE} strokeWidth="1.6" />
          <circle cx="74.5" cy="116" r="1.7" fill={COAT_LINE} />
          <circle cx="74.5" cy="128" r="1.7" fill={COAT_LINE} />
          {/* scrubs under the coat */}
          <path d="M58 75 L70 101 L82 75 Z" fill={SCRUBS} />
          {/* collar */}
          <path d="M49 78 L61 73 L71 100 L57 109 Z" fill={COAT} stroke={COAT_LINE} strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M91 78 L79 73 L69 100 L83 109 Z" fill={COAT} stroke={COAT_LINE} strokeWidth="1.6" strokeLinejoin="round" />

          {/* stethoscope */}
          <path d="M57 74 C51 98 60 117 73 118 C86 117 92 98 83 74" fill="none" stroke="#3a4555" strokeWidth="2.6" strokeLinecap="round" />
          <circle className="dr-steth" cx="73" cy="119" r="4.4" fill="#b8c2cf" stroke="#4a5566" strokeWidth="1.6" />

          {/* chest pocket with pens, and the name badge */}
          <rect x="39" y="104" width="18" height="18" rx="2.4" fill="#f5f8fc" stroke={COAT_LINE} strokeWidth="1.4" />
          <rect x="44" y="96" width="3" height="13" rx="1.4" fill="#d4572a" />
          <rect x="50" y="99" width="3" height="10" rx="1.4" fill={SCRUBS} />
          <rect x="85" y="102" width="18" height="13" rx="2.4" fill="#fff" stroke={FRAME} strokeWidth="1.5" />
          <path d="M94 105.2v6.6M90.7 108.5h6.6" stroke={FRAME} strokeWidth="1.9" strokeLinecap="round" />

          {/* arms */}
          <g className="dr-arm dr-arm-l">
            <path d="M40 84 C30 95 28 113 31 128" fill="none" stroke={COAT_LINE} strokeWidth="16.5" strokeLinecap="round" />
            <path d="M40 84 C30 95 28 113 31 128" fill="none" stroke={COAT} strokeWidth="13.5" strokeLinecap="round" />
            <circle cx="31" cy="133" r="5.8" fill={SKIN} />
          </g>
          <g className="dr-arm dr-arm-r">
            <path d="M100 84 C110 95 112 113 109 128" fill="none" stroke={COAT_LINE} strokeWidth="16.5" strokeLinecap="round" />
            <path d="M100 84 C110 95 112 113 109 128" fill="none" stroke={COAT} strokeWidth="13.5" strokeLinecap="round" />
            <circle cx="109" cy="133" r="5.8" fill={SKIN} />
          </g>

          {/* head */}
          <g className="dr-head">
            <circle cx="44.5" cy="49" r="4.6" fill={SKIN_SHADE} />
            <circle cx="95.5" cy="49" r="4.6" fill={SKIN_SHADE} />
            <circle cx="70" cy="46" r="26" fill={SKIN} />
            <path d="M43.5 45C41 25 57 15.5 72 16.5 88 17.5 98 29 96.5 45 93 36 85 30.5 70 30.5 56 30.5 47 35.5 43.5 45Z" fill={HAIR} />
            <path d="M50 34Q58 29.5 66 33M74 33Q82 29.5 90 34" fill="none" stroke={HAIR} strokeWidth="3" strokeLinecap="round" />

            {/* eyes sit behind the lenses; the pupils slide with the gaze */}
            <g className="dr-eyes">
              <ellipse cx="58" cy="49" rx="7.8" ry="8.4" fill="#fff" />
              <ellipse cx="82" cy="49" rx="7.8" ry="8.4" fill="#fff" />
              <g className="dr-gaze" style={{ transform: `translate(${gaze.x}px, ${gaze.y}px)` }}>
                <g className="dr-scan">
                  <circle cx="58" cy="49.5" r="4.1" fill="#1d1712" />
                  <circle cx="82" cy="49.5" r="4.1" fill="#1d1712" />
                  <circle cx="59.6" cy="47.6" r="1.4" fill="#fff" />
                  <circle cx="83.6" cy="47.6" r="1.4" fill="#fff" />
                </g>
              </g>
            </g>

            {/* orange frames, lens tint and a glint that sweeps across */}
            <circle cx="58" cy="49" r="10.2" fill="#ffd9b8" opacity=".2" />
            <circle cx="82" cy="49" r="10.2" fill="#ffd9b8" opacity=".2" />
            <g clipPath={`url(#${lensL})`}><rect className="dr-glint" x="40" y="36" width="9" height="30" fill={`url(#dr-glint-${uid})`} transform="rotate(20 58 49)" /></g>
            <g clipPath={`url(#${lensR})`}><rect className="dr-glint dr-glint-2" x="64" y="36" width="9" height="30" fill={`url(#dr-glint-${uid})`} transform="rotate(20 82 49)" /></g>
            <circle cx="58" cy="49" r="10.6" fill="none" stroke={FRAME} strokeWidth="3.8" />
            <circle cx="82" cy="49" r="10.6" fill="none" stroke={FRAME} strokeWidth="3.8" />
            <path d="M68.4 48.2Q70 45.6 71.6 48.2" fill="none" stroke={FRAME} strokeWidth="3" strokeLinecap="round" />
            <path d="M47.4 48.6 44.6 47.4M92.6 48.6 95.4 47.4" stroke={FRAME} strokeWidth="3" strokeLinecap="round" />
            <path d="M52.6 41.6a8.6 8.6 0 0 1 4-2.2M76.6 41.6a8.6 8.6 0 0 1 4-2.2" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="1.4" strokeLinecap="round" />

            <path d="M70 52.5q-2.2 5 .8 6.2" fill="none" stroke={SKIN_SHADE} strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="50.5" cy="62" r="3.6" fill="#f08a76" opacity=".38" />
            <circle cx="89.5" cy="62" r="3.6" fill="#f08a76" opacity=".38" />
            <path className="dr-smile" d="M62.5 63.5Q70 70.5 77.5 63.5" fill="none" stroke="#7a3b2a" strokeWidth="2.6" strokeLinecap="round" />
            <g className="dr-mouth-talk">
              <ellipse cx="70" cy="66.5" rx="5.6" ry="4.6" fill="#5a2418" />
              <ellipse cx="70" cy="68.4" rx="3" ry="1.7" fill="#e87a6c" />
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
}
