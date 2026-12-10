/** App icon drawn for next/og ImageResponse: warm gradient tile with a white pulse line. */
export function IconArt({ size, maskable = false }: { size: number; maskable?: boolean }) {
  const pad = maskable ? size * 0.2 : size * 0.12;
  const inner = size - pad * 2;
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "linear-gradient(140deg, #f6a454 0%, #e2683c 60%, #d4543a 100%)",
        borderRadius: maskable ? 0 : size * 0.22,
      }}
    >
      <svg width={inner} height={inner} viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="36" fill="rgba(255,255,255,0.16)" />
        <polyline
          points="14,54 32,54 40,36 50,70 60,30 68,54 86,54"
          fill="none"
          stroke="#ffffff"
          strokeWidth="7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
