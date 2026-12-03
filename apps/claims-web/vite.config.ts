import { defineConfig, loadEnv } from "vite"

// Pleat still imports the retired @effect/ui packages; point them at effect/ui until it retargets.
export const pleatEffectUiAliases = [
  { find: /^@effect\/ui-kit$/, replacement: "effect/ui/kit" },
  { find: /^@effect\/ui(\/.*)?$/, replacement: "effect/ui$1" },
]

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, import.meta.dirname, ["WEB_PORT", "API_PORT"])
  const apiOrigin = `http://127.0.0.1:${environment["API_PORT"] ?? 4300}`

  const extraAliases =
    mode === "test"
      ? []
      : [
          {
            find: /^loro-crdt$/,
            replacement: "loro-crdt/browser",
          },
        ]

  return {
    server: {
      host: true,
      port: Number(environment["WEB_PORT"] ?? 4550),
      strictPort: true,
      proxy: {
        "/api": {
          target: apiOrigin,
          changeOrigin: false,
        },
        "/jazz": {
          target: apiOrigin,
          changeOrigin: false,
          ws: true,
        },
        "/media": {
          target: apiOrigin,
          changeOrigin: false,
        },
      },
    },
    resolve: {
      conditions: ["@pleat/source"],
      alias: [
        ...extraAliases,
        ...pleatEffectUiAliases,
        {
          find: /^@gororobas\/domain(\/.*)?$/,
          replacement: new URL("../../packages/domain/src", import.meta.url).pathname + "$1",
        },
        {
          find: /^@gororobas\/claims-domain(\/.*)?$/,
          replacement: new URL("../../packages/claims-domain/src", import.meta.url).pathname + "$1",
        },
      ],
    },
    optimizeDeps: {
      entries: ["src/main.ts"],
      exclude: ["loro-crdt", "jazz-tools", "jazz-wasm"],
    },
    build: {
      target: "es2022",
    },
  }
})
