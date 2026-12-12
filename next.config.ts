import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Playwright and turndown (via domino) must run as plain Node modules, not bundled.
  serverExternalPackages: ["playwright", "playwright-core", "turndown"],
  // Keep the dev badge out of screen recordings.
  devIndicators: false,
};

export default nextConfig;
