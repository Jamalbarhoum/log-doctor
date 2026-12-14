import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Self-contained server for the Docker image (Dockerfile); Vercel ignores it.
  output: "standalone",
};

export default nextConfig;
