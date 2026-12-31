import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // The embedded Postgres used on a developer's machine reads its own data files from disk,
  // which only works when Node loads the package directly instead of from a bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default nextConfig;
