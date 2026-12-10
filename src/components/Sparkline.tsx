import { useId } from "react";

interface Props {
  data: number[];
  color: string;
  width?: number;
  height?: number;
  fluid?: boolean;
  index?: number;
}

/** Oldest point on the right, newest on the left (RTL). Line draws in, area fades in. */
export function Sparkline({ data, color, width = 130, height = 34, fluid = false, index = 0 }: Props) {
  const gid = useId().replace(/:/g, "");
  const max = Math.max(1, ...data);
  const step = width / Math.max(1, data.length - 1);
  const pts = data.map((v, i) => [width - i * step, height - 3 - (v / max) * (height - 8)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${height} L${width},${height} Z`;
  return (
    <svg
      className="spark"
      width={fluid ? "100%" : width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{ ["--i" as string]: index }}
      aria-hidden
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity=".28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="area" d={area} fill={`url(#${gid})`} />
      <path className="line" d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" pathLength={1000} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
