import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// `npm test` runs the unit tests. `npm run test:live` sets LIVE=1 and also runs
// tests/live, which call the real public data services and need a network connection.
const live = process.env.LIVE === "1";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: live ? ["tests/live/**/*.test.ts"] : ["tests/unit/**/*.test.ts"],
    testTimeout: live ? 120_000 : 5_000,
  },
});
