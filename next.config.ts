import type { NextConfig } from "next";
import { buildGlobalSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  /* config options here */
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildGlobalSecurityHeaders(process.env),
      },
    ];
  },
};

export default nextConfig;
