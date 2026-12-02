import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Array as EffectArray, Console, Effect, FileSystem, Layer, Path, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Glob from "glob"
import * as Trait from "traits/Trait"
import * as TraitEvaluation from "traits/TraitEvaluation"
import { TraitsContext } from "traits/TraitsContext"

import traitsConfig from "../traits.js"

class CriticalCheckFailedError extends Schema.TaggedError<CriticalCheckFailedError>()(
  "CriticalCheckFailedError",
  { message: Schema.String },
) {}

const TARGET_PATTERNS = [
  "packages/claims-domain/src/**/*.ts",
  "apps/claims-server/src/**/*.ts",
  "apps/claims-web/src/**/*.ts",
]

const loadTraits = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const traitsDir = path.resolve(import.meta.dirname, "..", ".agents", "traits")
  const files = Glob.sync("*.md", { cwd: traitsDir, absolute: true })

  return yield* Effect.forEach(
    files,
    (filePath) =>
      Effect.gen(function* () {
        const content = yield* fs.readFileString(filePath)
        return yield* Trait.parse(content, filePath)
      }),
    { concurrency: 8 },
  )
})

const MAX_CHUNK_LINES = 180

const chunkFileText = (
  text: string,
): ReadonlyArray<{ readonly startLine: number; readonly text: string }> => {
  const lines = text.split("\n")

  if (lines.length <= MAX_CHUNK_LINES) {
    return [{ startLine: 1, text }]
  }

  return EffectArray.map(EffectArray.chunksOf(lines, MAX_CHUNK_LINES), (chunk, index) => ({
    startLine: index * MAX_CHUNK_LINES + 1,
    text: chunk.join("\n"),
  }))
}

const checkTraits = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const traits = yield* loadTraits

  const files = EffectArray.flatMap(TARGET_PATTERNS, (pattern) =>
    Glob.sync(pattern, {
      cwd: root,
      absolute: true,
      ignore: ["**/dist/**", "**/node_modules/**", "**/jazz.generated.ts"],
    }),
  )

  yield* Console.log(`Evaluating ${traits.length} traits across ${files.length} files via Jev...`)

  const perFileViolations = yield* Effect.forEach(
    files,
    (filePath) =>
      Effect.gen(function* () {
        const text = yield* fs.readFileString(filePath)
        const relPath = path.relative(root, filePath)
        const chunks = chunkFileText(text)

        const chunkResults = yield* Effect.forEach(
          chunks,
          (chunk) =>
            TraitEvaluation.evaluateAll(traits, {
              text: chunk.text,
              location: { _tag: "File", path: relPath, startLine: chunk.startLine },
            }).pipe(
              Effect.map((evaluations) =>
                evaluations.flatMap((evaluation) =>
                  evaluation.assessment.classification === "violation"
                    ? [
                        {
                          file: `${relPath}:${chunk.startLine}`,
                          trait: evaluation.trait.name,
                          probability: evaluation.assessment.probabilities.violation,
                        },
                      ]
                    : [],
                ),
              ),
            ),
          { concurrency: 2 },
        )

        return EffectArray.flatten(chunkResults)
      }),
    { concurrency: 4 },
  )

  const violations = EffectArray.flatten(perFileViolations)

  if (EffectArray.isReadonlyArrayNonEmpty(violations)) {
    yield* Effect.forEach(
      violations,
      (violation) =>
        Console.error(
          `Trait violation [${violation.trait}] in ${violation.file} (p=${violation.probability.toFixed(2)})`,
        ),
      { concurrency: 1 },
    )

    return yield* new CriticalCheckFailedError({
      message: `${violations.length} trait violation(s) detected.`,
    })
  }

  yield* Console.log("All trait checks passed.")
})

const runJevOxlint = Effect.gen(function* () {
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const root = path.resolve(import.meta.dirname, "..")

  yield* Console.log("Running Jev-powered anti-slop Oxlint rules...")

  const exitCode = yield* spawner.exitCode(
    ChildProcess.make(
      "./node_modules/.bin/oxlint",
      [
        "--deny-warnings",
        "--config=./oxlint.jev.config.ts",
        "packages/claims-domain",
        "apps/claims-server",
        "apps/claims-web",
      ],
      {
        cwd: root,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      },
    ),
  )

  if (exitCode !== 0) {
    return yield* new CriticalCheckFailedError({
      message: `oxlint Jev rules exited with code ${exitCode}.`,
    })
  }
})

const DecisionModelLive = traitsConfig.layerDecisionModel.pipe(Layer.provide(FetchHttpClient.layer))

const TraitsContextLive = Layer.succeed(TraitsContext, {
  config: traitsConfig,
  configRoot: process.cwd(),
  excludes: [],
  asDecision: (effect) => effect,
  asFileRead: (effect) => effect,
})

const program = Effect.gen(function* () {
  yield* checkTraits
  yield* runJevOxlint
})

program.pipe(
  Effect.provide(Layer.mergeAll(NodeServices.layer, DecisionModelLive, TraitsContextLive)),
  NodeRuntime.runMain,
)
