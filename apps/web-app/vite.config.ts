import { lingui } from "@lingui/vite-plugin"
import { defineConfig, loadEnv } from "vite"

import { offlineShell } from "./offline-shell-plugin.ts"

// Pleat still imports the retired @effect/ui packages.
export const pleatEffectUiAliases = [
  { find: /^@effect\/ui-kit$/, replacement: "effect/ui/kit" },
  { find: /^@effect\/ui(\/.*)?$/, replacement: "effect/ui$1" },
]

export default defineConfig(({ mode }) => {
  // Separate ports let several app instances (e.g. one per agent worktree) run side by side.
  const environment = loadEnv(mode, import.meta.dirname, ["WEB_PORT", "API_PORT"])
  const apiOrigin = `http://localhost:${environment.API_PORT ?? 4000}`

  return {
    plugins: [
      lingui({ cwd: import.meta.dirname, macroTransform: true, failOnMissing: true }),
      offlineShell(),
    ],
    server: {
      host: true,
      port: Number(environment.WEB_PORT ?? 4443),
      strictPort: true,
      proxy: {
        "/api/auth": {
          target: apiOrigin,
          changeOrigin: false,
        },
        "/api": {
          target: apiOrigin,
          changeOrigin: false,
          rewrite: (path) => path.replace(/^\/api/, ""),
        },
      },
    },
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
    optimizeDeps: {
      entries: ["src/entry.ts"],
    },
  }
})
