import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pure static site: `npm run build` writes ./out, deployable to any static host
  // (GitHub Pages, Netlify, Cloudflare Pages, S3...). All data lives in the browser.
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
