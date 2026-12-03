import { lingui } from "@lingui/vite-plugin"
import { defineConfig } from "vitest/config"

import { pleatEffectUiAliases } from "./vite.config.ts"

export default defineConfig({
  plugins: [lingui({ cwd: import.meta.dirname, macroTransform: true, failOnMissing: true })],
  resolve: {
    conditions: ["@pleat/source"],
    alias: [
      ...pleatEffectUiAliases,
      {
        find: /^@gororobas\/domain(\/.*)?$/,
        replacement: new URL("../../packages/domain/src", import.meta.url).pathname + "$1",
      },
    ],
  },
  test: {
    include: ["src/**/*.{test,spec}.ts"],
    environment: "happy-dom",
    server: {
      deps: {
        inline: ["@effect/vitest"],
      },
    },
  },
})
