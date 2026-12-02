import { defineConfig } from "oxlint"

import { effectSourceJevRules, effectTestJevRules } from "./linting/anti-slop/jev/effect-rules.ts"
import { martinFowlerJevRules } from "./linting/anti-slop/martinfowler/jev-rules.ts"

export default defineConfig({
  jsPlugins: [
    { name: "anti-slop-effect-jev", specifier: "./linting/anti-slop/jev/plugin.ts" },
    {
      name: "anti-slop-martinfowler-jev",
      specifier: "./linting/anti-slop/martinfowler/jev-plugin.ts",
    },
  ],
  rules: {
    ...Object.fromEntries(
      effectSourceJevRules.map((rule) => [`anti-slop-effect-jev/${rule.id}`, "error" as const]),
    ),
    ...Object.fromEntries(
      martinFowlerJevRules.map((rule) => [
        `anti-slop-martinfowler-jev/${rule.id}`,
        "error" as const,
      ]),
    ),
  },
  overrides: [
    {
      files: ["**/*.test.ts", "**/*.test.tsx", "**/test/**/*.ts", "**/test/**/*.tsx"],
      rules: {
        ...Object.fromEntries(
          effectSourceJevRules.map((rule) => [`anti-slop-effect-jev/${rule.id}`, "off" as const]),
        ),
        ...Object.fromEntries(
          effectTestJevRules.map((rule) => [`anti-slop-effect-jev/${rule.id}`, "error" as const]),
        ),
        ...Object.fromEntries(
          martinFowlerJevRules.map((rule) => [
            `anti-slop-martinfowler-jev/${rule.id}`,
            "off" as const,
          ]),
        ),
      },
    },
  ],
  ignorePatterns: ["**/dist", "**/node_modules", "**/jazz.generated.ts"],
})
