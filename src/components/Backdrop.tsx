"use client";

import { useEffect, useRef } from "react";

interface Props {
  /** 0–100 system health: drives the heartbeat speed, height and colour. */
  score: number;
  /** Active issue counts per severity: drives how many glowing "log" nodes drift around. */
  counts: { critical: number; high: number; medium: number; low: number };
}

const COLORS = {
  critical: [224, 72, 77],
  high: [238, 122, 43],
  medium: [217, 161, 22],
  low: [141, 131, 120],
} as const;

type Sev = keyof typeof COLORS;

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  sev: Sev;
  phase: number;
}

/**
 * Living backdrop: a radar sweep scans a dotted grid, log "events" drift as
 * severity-coloured nodes linked by thin threads, and a heartbeat line runs
 * across the bottom — calm and green when healthy, fast and red when not.
 */
export function Backdrop({ score, counts }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ score, counts });
  live.current = { score, counts };

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let nodes: Node[] = [];
    let raf = 0;
    let t0 = performance.now();
    let sweepX = 0;

    const target = () => {
      const c = live.current.counts;
      const scale = (n: number, cap: number) => Math.min(cap, Math.ceil(Math.sqrt(n) * 1.1));
      return {
        critical: scale(c.critical, 8),
        high: scale(c.high, 12),
        medium: scale(c.medium, 16),
        low: scale(c.low, 18),
      };
    };

    const spawn = (sev: Sev): Node => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.1,
      vy: (Math.random() - 0.5) * 0.1,
      r: sev === "critical" ? 3.6 : sev === "high" ? 3 : sev === "medium" ? 2.4 : 1.8,
      sev,
      phase: Math.random() * Math.PI * 2,
    });

    const sync = () => {
      const want = target();
      (Object.keys(want) as Sev[]).forEach((s) => {
        const have = nodes.filter((n) => n.sev === s);
        for (let i = have.length; i < want[s]; i++) nodes.push(spawn(s));
        for (let i = have.length; i > want[s]; i--) nodes.splice(nodes.indexOf(have[i - 1]), 1);
      });
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = w + "px";
      cv.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      nodes = [];
      sync();
    };

    // One ECG beat, x in 0..1 → y offset in -1..1.
    const beat = (p: number) => {
      if (p < 0.12) return Math.sin((p / 0.12) * Math.PI) * 0.16; // P wave
      if (p < 0.2) return 0;
      if (p < 0.24) return -((p - 0.2) / 0.04) * 0.25; // Q
      if (p < 0.3) return -0.25 + ((p - 0.24) / 0.06) * 1.25; // R
      if (p < 0.36) return 1 - ((p - 0.3) / 0.06) * 1.45; // S
      if (p < 0.4) return -0.45 + ((p - 0.36) / 0.04) * 0.45;
      if (p < 0.6) return Math.sin(((p - 0.4) / 0.2) * Math.PI) * 0.28; // T wave
      return 0;
    };

    const draw = (now: number) => {
      const dt = Math.min(48, now - t0);
      t0 = now;
      const { score: sc } = live.current;
      sync();
      ctx.clearRect(0, 0, w, h);
      const dark = document.documentElement.dataset.theme === "dark";
      const boost = dark ? 1.7 : 1;

      const danger = 1 - sc / 100;
      const hue: [number, number, number] = sc >= 80 ? [47, 138, 95] : sc >= 55 ? [217, 161, 22] : sc >= 30 ? [238, 122, 43] : [224, 72, 77];

      // dotted grid
      ctx.fillStyle = dark ? "rgba(255,226,200,.075)" : "rgba(28,26,23,.055)";
      const gap = 36;
      for (let x = gap / 2; x < w; x += gap) for (let y = gap / 2; y < h; y += gap) ctx.fillRect(x, y, 1.4, 1.4);

      // radar sweep (a soft vertical beam crossing the page)
      sweepX = (sweepX + dt * (0.018 + danger * 0.02)) % (w + 400);
      const sx = w - sweepX + 200; // right → left, matching RTL reading direction
      const beamGrad = ctx.createLinearGradient(sx - 220, 0, sx, 0);
      beamGrad.addColorStop(0, `rgba(${hue.join(",")},0)`);
      beamGrad.addColorStop(1, `rgba(${hue.join(",")},${0.05 * boost})`);
      ctx.fillStyle = beamGrad;
      ctx.fillRect(sx - 220, 0, 220, h);
      ctx.fillStyle = `rgba(${hue.join(",")},.1)`;
      ctx.fillRect(sx - 1, 0, 1.5, h);

      // drifting nodes + threads (additive glow in dark so they read like embers)
      ctx.globalCompositeOperation = dark ? "lighter" : "source-over";
      const tt = now / 1000;
      for (const n of nodes) {
        n.x += n.vx * dt * 0.06 * 16;
        n.y += n.vy * dt * 0.06 * 16;
        if (n.x < -20) n.x = w + 20;
        if (n.x > w + 20) n.x = -20;
        if (n.y < -20) n.y = h + 20;
        if (n.y > h + 20) n.y = -20;
      }
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d > 190) continue;
          const c = COLORS[a.r >= b.r ? a.sev : b.sev];
          ctx.strokeStyle = `rgba(${c.join(",")},${(1 - d / 190) * (dark ? 0.2 : 0.12)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      for (const n of nodes) {
        const c = COLORS[n.sev];
        const hit = (Math.abs(n.x - sx) < 140 ? 1 - Math.abs(n.x - sx) / 140 : 0) * 0.5; // lights up as the beam passes
        const pulse = 0.5 + 0.5 * Math.sin(tt * 0.6 + n.phase);
        const rr = n.r * (1 + pulse * 0.12 + hit * 0.4);
        const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, rr * 6);
        g.addColorStop(0, `rgba(${c.join(",")},${(0.16 + hit * 0.25) * (dark ? 1.5 : 1)})`);
        g.addColorStop(1, `rgba(${c.join(",")},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(n.x, n.y, rr * 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(${c.join(",")},.5)`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, rr, 0, Math.PI * 2);
        ctx.fill();
        if (n.sev === "critical") {
          const ring = (tt * 0.25 + n.phase) % 1;
          ctx.strokeStyle = `rgba(${c.join(",")},${(1 - ring) * 0.22})`;
          ctx.beginPath();
          ctx.arc(n.x, n.y, rr + ring * 34, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      ctx.globalCompositeOperation = "source-over";
      // heartbeat line along the bottom
      const base = h - 70;
      const amp = 22 + danger * 34;
      const period = 520 - danger * 220; // px per beat, shorter when unhealthy
      const speed = 0.03 + danger * 0.05;
      const phaseShift = (now * speed) % period;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 3) {
        // right → left travel
        const p = (((w - x) + phaseShift) % period) / period;
        const jitter = danger > 0.5 ? 0 : 0;
        const y = base - beat(p) * amp + jitter;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const lg = ctx.createLinearGradient(0, 0, w, 0);
      lg.addColorStop(0, `rgba(${hue.join(",")},.0)`);
      lg.addColorStop(0.5, `rgba(${hue.join(",")},${dark ? 0.26 : 0.15})`);
      lg.addColorStop(1, `rgba(${hue.join(",")},.0)`);
      ctx.strokeStyle = lg;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = "round";
      ctx.stroke();

      raf = requestAnimationFrame(draw);
    };

    const onVis = () => {
      cancelAnimationFrame(raf);
      if (document.visibilityState === "visible" && !reduce) {
        t0 = performance.now();
        raf = requestAnimationFrame(draw);
      }
    };

    resize();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVis);
    if (reduce) draw(performance.now());
    else raf = requestAnimationFrame(draw);
    if (reduce) cancelAnimationFrame(raf);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return (
    <div className="backdrop" aria-hidden>
      <div className="aurora a1" />
      <div className="aurora a2" />
      <div className="aurora a3" />
      <canvas ref={ref} />
    </div>
  );
}
