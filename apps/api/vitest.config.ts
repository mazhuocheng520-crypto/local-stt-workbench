import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      reportsDirectory: "./coverage",
      exclude: [
        "dist/**",
        "drizzle/**",
        "vitest.config.ts",
        "src/db/schema.ts",
        "src/services/*provider.ts",
        "src/services/providers.ts",
      ],
    },
  },
});
