import { TypeSafeClient, TypeSafeDecisionModel } from "@effect/ai-typesafe"
import { Config, Effect, Layer, Stream } from "effect"
import { LanguageModel } from "effect/ai"
import type { TraitsConfig } from "traits"

const typeSafeClientLayer = TypeSafeClient.layerConfig({
  apiKey: Config.Redacted("TYPESAFE_API_KEY").pipe(Config.map((value) => value)),
})

const unsupportedLanguageModelLayer = Layer.effect(
  LanguageModel.LanguageModel,
  LanguageModel.make({
    generateText: () =>
      Effect.die("LanguageModel is not configured for check-only trait evaluation"),
    streamText: () => Stream.empty,
  }),
)

export default {
  decisionConcurrency: 4,
  fileReadConcurrency: 16,
  excludeGitignored: true,
  excludes: ["**/dist/**", "**/node_modules/**", "repos/**", "apps/web-app/**", "apps/server/**"],
  layerDecisionModel: TypeSafeDecisionModel.layer({
    model: "jev-latest",
  }).pipe(Layer.provide(typeSafeClientLayer)),
  layerLanguageModel: unsupportedLanguageModelLayer,
} satisfies TraitsConfig
