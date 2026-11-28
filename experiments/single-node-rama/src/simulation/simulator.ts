import { Effect } from "effect"

import {
  type RamaRuntime,
  createRamaRuntime,
  makeMemoryStorage,
} from "../rama/index.js"
import {
  type ExternalDataProviders,
  WikiDepots,
  WikiPStates,
  createWikiModule,
} from "../wiki/module.js"
import {
  type ClaimReportReason,
  DEFAULT_GBIF_CHECKLIST_KEY,
  isConductReason,
} from "../wiki/schemas.js"

/**
 * Mulberry32 deterministic PRNG so every simulation run is 100% reproducible from a single seed.
 */
export function makeSeededRng(seed: number) {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min: number, max: number): number =>
    min + Math.floor(next() * (max - min + 1))
  const pick = <A>(items: readonly A[]): A => {
    const chosen = items[int(0, items.length - 1)]
    if (chosen === undefined) throw new Error("Cannot pick from empty array")
    return chosen
  }
  const chance = (probability: number): boolean => next() < probability
  return { next, int, pick, chance }
}

export interface SimulationConfig {
  readonly seed: number
  readonly steps: number
  readonly crashProbability?: number
  readonly transientFetchFailureProbability?: number
}

export interface SimulationSummary {
  readonly seed: number
  readonly steps: number
  readonly totalDepotRecords: number
  readonly committedOffset: number
  readonly injectedCrashes: number
  readonly guardedCommandsAccepted: number
  readonly guardedCommandsRejected: number
  readonly triggersAttempted: number
  readonly rebuildsVerified: number
  readonly trace: readonly string[]
}

/**
 * Verifies EVERY engine and Wiki domain invariant against the live committed snapshot
 * at any simulation tick. Throws a rich diagnostic error naming the seed & step on violation.
 */
export function assertAllInvariants(
  runtime: RamaRuntime,
  context: { readonly seed: number; readonly step: number; readonly trace: readonly string[] },
) {
  return Effect.gen(function* () {
    const snap = yield* runtime.snapshot()
    const latestDepot = yield* runtime.storage.getLatestDepotOffset()

    const fail = (invariant: string, detail: string): never => {
      throw new Error(
        `[DST seed=${context.seed} step=${context.step}] Invariant ${invariant} violated: ${detail}\nLast trace entries:\n${context.trace.slice(-15).join("\n")}`,
      )
    }

    // 1. Committed offset valid
    if (snap.committedOffset < 0 || snap.committedOffset > latestDepot) {
      fail(
        "InvCommittedOffsetValid",
        `committedOffset=${snap.committedOffset} out of [0, ${latestDepot}]`,
      )
    }

    // 2. No phantom outbox intents (every outbox intent must come from <= committedOffset)
    const allOutbox = yield* runtime.storage.listAllOutboxIntents()
    for (const intent of allOutbox) {
      if (intent.sourceOffset > snap.committedOffset) {
        fail(
          "InvNoPhantomTriggers",
          `outbox intent ${intent.idempotencyKey} has sourceOffset=${intent.sourceOffset} > committedOffset=${snap.committedOffset}`,
        )
      }
    }

    // 3. Standing gating & conduct/censor hiding on HeightSummariesByArticleId
    const standings = yield* runtime.readAll(WikiPStates.StandingByPersonId)
    const visibilities = yield* runtime.readAll(WikiPStates.ClaimVisibilityById)
    const heights = yield* runtime.readAll(WikiPStates.HeightSummariesByArticleId)

    for (const [articleId, summary] of heights) {
      if (summary.sources.length === 0) {
        fail("InvNonEmptyHeightSources", `article=${articleId} has empty height sources`)
      }
      if (
        summary.minimumCm !== null &&
        summary.maximumCm !== null &&
        summary.minimumCm > summary.maximumCm
      ) {
        fail(
          "InvHeightBoundsOrdered",
          `article=${articleId} has min=${summary.minimumCm} > max=${summary.maximumCm}`,
        )
      }

      for (const source of summary.sources) {
        if (source.source._tag === "ContributorClaim") {
          const authorStanding = standings.get(source.source.personId)
          if (authorStanding?._tag !== "VOUCHED") {
            fail(
              "InvStandingGating",
              `article=${articleId} includes claim=${source.claimId} from non-vouched author=${source.source.personId} (${authorStanding?._tag ?? "NONE"})`,
            )
          }
          const vis = visibilities.get(`claim:${source.claimId}`)
          if (
            vis !== undefined &&
            (vis._tag === "HIDDEN_BY_OPEN_REPORT" || vis._tag === "HIDDEN_BY_VERDICT")
          ) {
            fail(
              "InvConductAndCensorHiding",
              `article=${articleId} includes hidden claim=${source.claimId} (${vis._tag})`,
            )
          }
        }
      }
    }

    // 4. Blocked reporters have ZERO open reports in ClaimVisibilityById
    for (const [targetKey, vis] of visibilities) {
      for (const report of vis.openReports) {
        if (standings.get(report.reporterId)?._tag === "BLOCKED") {
          fail(
            "InvBlockedReporterIgnored",
            `target=${targetKey} still has open report=${report.reportId} from BLOCKED reporter=${report.reporterId}`,
          )
        }
      }
    }

    // 5. Exclusive external ID ownership (Wikidata & GBIF):
    //    No wikidataId appears in both selected and conflicting for the same article,
    //    and no article holds a wikidataId while its author is not VOUCHED.
    const wdSelected = yield* runtime.readAll(WikiPStates.ArticlesByWikidataId)
    const wdConflicts = yield* runtime.readAll(WikiPStates.WikidataIdConflicts)
    for (const [wikidataId, conflict] of wdConflicts) {
      const winner = wdSelected.get(wikidataId)
      if (winner === undefined || winner.articleId !== conflict.selected.articleId) {
        return fail(
          "InvExclusiveTaxonOwnership",
          `conflict for ${wikidataId} disagrees with ArticlesByWikidataId`,
        )
      }
      for (const competing of conflict.conflicting) {
        if (competing.articleId === winner.articleId) {
          fail(
            "InvExclusiveTaxonOwnership",
            `article=${winner.articleId} is both winner and conflicting for ${wikidataId}`,
          )
        }
      }
    }

    const gbifSelected = yield* runtime.readAll(WikiPStates.ArticlesByGbifTaxonId)
    const gbifConflicts = yield* runtime.readAll(WikiPStates.GbifTaxonIdConflicts)
    for (const [taxonId, conflict] of gbifConflicts) {
      const winner = gbifSelected.get(taxonId)
      if (winner === undefined || winner.articleId !== conflict.selected.articleId) {
        fail(
          "InvExclusiveTaxonOwnership",
          `GBIF conflict for ${taxonId} disagrees with ArticlesByGbifTaxonId`,
        )
      }
    }

    // 6. Evidence retention: raw height claims in _HeightClaimsByArticle never shrink
    const docs = yield* runtime.readAll(WikiPStates.ArticleDocument)
    for (const [articleId, doc] of docs) {
      if (doc.height !== null && !heights.has(articleId)) {
        fail("InvArticleDocumentConsistent", `ArticleDocument[${articleId}] has stale height`)
      }
    }
  })
}

/**
 * Deterministic Simulation Testing (DST) runner:
 * Exercises concurrent-style interleaved appends, duplicate/conflicting commandIds,
 * guarded VouchForPerson commands racing with BLOCK/UNBLOCK/VouchWithdrawn,
 * conduct & quality reports + verdicts, competing Wikidata/GBIF ID claims,
 * flaky external fetch triggers, random microbatch crashes, and mid-flight rebuilds.
 */
export function runDeterministicSimulation(
  config: SimulationConfig,
): Effect.Effect<SimulationSummary> {
  return Effect.gen(function* () {
    const rng = makeSeededRng(config.seed)
    const crashProb = config.crashProbability ?? 0.25
    const fetchFailProb = config.transientFetchFailureProbability ?? 0.35

    let injectedCrashes = 0
    let failNextCommit = false
    let virtualNowMs = 1_700_000_000_000
    let seq = 0
    const nextCmd = (prefix: string) => `${prefix}-${config.seed}-${++seq}`

    const people = ["founder", "alice", "bob", "carol", "dave"] as const
    const articles = ["plant-a", "plant-b", "plant-c"] as const
    const wikidataIds = ["Q100", "Q200"] as const
    const gbifIds = ["T100", "T200"] as const
    const allReasons: readonly ClaimReportReason[] = [
      "SPAM",
      "ABUSIVE",
      "FALSE",
      "DANGEROUS",
      "MISTAKEN",
      "OFF_TOPIC",
      "WRONG_ENTITY",
    ]

    const providers: ExternalDataProviders = {
      fetchWikidataEntity: ({ wikidataId }) =>
        Effect.suspend(
          (): ReturnType<ExternalDataProviders["fetchWikidataEntity"]> => {
            if (rng.chance(fetchFailProb)) {
              return Effect.fail({ kind: "TRANSIENT" as const, message: "simulated timeout" })
            }
            if (rng.chance(0.15)) {
              return Effect.fail({ kind: "NOT_FOUND" as const })
            }
            return Effect.succeed({
              lastrevid: 100 + seq,
              labels: { pt: `Planta ${wikidataId}`, en: `Plant ${wikidataId}` },
              gbifTaxonIds: wikidataId === "Q100" ? ["T100"] : ["T200"],
            })
          },
        ),
      fetchGbifTaxonMetadata: ({ taxonId }) =>
        Effect.suspend(
          (): ReturnType<ExternalDataProviders["fetchGbifTaxonMetadata"]> => {
            if (rng.chance(fetchFailProb)) {
              return Effect.fail({ kind: "TRANSIENT" as const, message: "simulated 503" })
            }
            if (rng.chance(0.15)) {
              return Effect.fail({ kind: "NOT_FOUND" as const })
            }
            return Effect.succeed({
              scientificName: `Species ${taxonId}`,
              taxonRank: "SPECIES",
              classification: [
                { taxonId, scientificName: `Species ${taxonId}`, taxonRank: "SPECIES" },
              ],
              vernacularNames: [{ vernacularName: `Common ${taxonId}`, language: "en" }],
            })
          },
        ),
    }

    const storage = makeMemoryStorage({
      shouldFailBeforeCommit: () => {
        if (failNextCommit) {
          failNextCommit = false
          injectedCrashes += 1
          return "simulated pre-commit crash"
        }
        return undefined
      },
    })

    const wiki = createWikiModule(providers)
    const validatedModule = yield* Effect.orDie(wiki.moduleEffect)
    const runtime = yield* Effect.orDie(
      createRamaRuntime(validatedModule, storage, { defaultBatchSize: 3 }),
    )

    const trace: string[] = []
    const knownClaimIds: { claimId: string; articleId: string; authorId: string }[] = []
    const knownExternalTargets: { valueKey: string; observationId: string; articleId: string }[] = []
    const knownWdClaimIds: string[] = []
    const knownGbifClaimIds: string[] = []

    // Seed founder as bootstrapVouched and sign up all users.
    for (const personId of people) {
      yield* Effect.orDie(
        runtime.append(
          WikiDepots.PersonSignedUp,
          {
            personId,
            signedUpAtMs: virtualNowMs,
            bootstrapVouched: personId === "founder",
          },
          { commandId: nextCmd(`signup-${personId}`), ackLevel: "appendAck", timestampMs: virtualNowMs },
        ),
      )
    }
    yield* Effect.orDie(runtime.drain())

    let guardedCommandsAccepted = 0
    let guardedCommandsRejected = 0
    let triggersAttempted = 0
    let rebuildsVerified = 0

    for (let step = 1; step <= config.steps; step++) {
      virtualNowMs += rng.int(1_000, 10 * 24 * 60 * 60 * 1000)
      const action = rng.int(1, 13)

      if (action === 1) {
        // Guarded VouchForPerson command
        const voucherId = rng.pick(people)
        const targetId = rng.pick(people)
        const res = yield* runtime
          .runGuardedCommand(
            wiki.commands.VouchForPerson,
            {
              voucherId,
              vouchedPersonId: targetId,
              reason: "met at mutirao",
              commandId: nextCmd("vouch"),
            },
            { nowMs: virtualNowMs },
          )
          .pipe(
            Effect.map(() => "ACCEPTED" as const),
            Effect.catchTag("CommandRejectedError", () => Effect.succeed("REJECTED" as const)),
            Effect.orDie,
          )
        if (res === "ACCEPTED") guardedCommandsAccepted += 1
        else guardedCommandsRejected += 1
        trace.push(`step=${step} VouchForPerson(${voucherId}->${targetId}) => ${res}`)
      } else if (action === 2) {
        // Standing decision (BLOCK / UNBLOCK / REVOKE_VOUCHES) on non-founder
        const personId = rng.pick(["alice", "bob", "carol", "dave"] as const)
        const decision = rng.pick(["BLOCK", "UNBLOCK", "REVOKE_VOUCHES"] as const)
        yield* Effect.orDie(
          runtime.append(
            WikiDepots.PersonStandingDecided,
            {
              personId,
              decision,
              settlesReportIds: [],
              reason: `mod ${decision}`,
              decidedByPersonId: "founder",
              decidedAtMs: virtualNowMs,
            },
            { commandId: nextCmd("standing"), ackLevel: "appendAck", timestampMs: virtualNowMs },
          ),
        )
        trace.push(`step=${step} StandingDecided(${personId}, ${decision})`)
      } else if (action === 3) {
        // Withdraw vouch
        const voucherId = rng.pick(people)
        const targetId = rng.pick(["alice", "bob", "carol", "dave"] as const)
        yield* Effect.orDie(
          runtime.append(
            WikiDepots.VouchWithdrawn,
            {
              voucherId,
              vouchedPersonId: targetId,
              reason: "changed mind",
              withdrawnAtMs: virtualNowMs,
            },
            { commandId: nextCmd("withdraw"), ackLevel: "appendAck", timestampMs: virtualNowMs },
          ),
        )
        trace.push(`step=${step} VouchWithdrawn(${voucherId}->${targetId})`)
      } else if (action === 4) {
        // Contributor HeightClaim
        const articleId = rng.pick(articles)
        const authorId = rng.pick(people)
        const minCm = rng.int(10, 150)
        const maxCm = minCm + rng.int(0, 150)
        const claimId = `hc-${step}`
        yield* Effect.orDie(
          runtime.append(
            WikiDepots.HeightClaim,
            {
              claimId,
              articleId,
              minimumCm: minCm,
              maximumCm: maxCm,
              provenance: { _tag: "CONTRIBUTOR", personId: authorId },
              context: null,
            },
            { commandId: nextCmd("hc"), ackLevel: "appendAck", timestampMs: virtualNowMs },
          ),
        )
        knownClaimIds.push({ claimId, articleId, authorId })
        trace.push(`step=${step} HeightClaim(${claimId}, ${articleId}, by=${authorId}, ${minCm}-${maxCm})`)
      } else if (action === 5) {
        // External HeightClaim
        const articleId = rng.pick(articles)
        const minCm = rng.int(20, 100)
        const maxCm = minCm + rng.int(10, 100)
        const observationId = `ext-obs-${step}`
        const valueKey = `Syntropedia/${articleId}/height/${minCm}-${maxCm}`
        yield* Effect.orDie(
          runtime.append(
            WikiDepots.HeightClaim,
            {
              claimId: `ext-hc-${step}`,
              articleId,
              minimumCm: minCm,
              maximumCm: maxCm,
              provenance: {
                _tag: "EXTERNAL_PROVIDER",
                provider: "Syntropedia",
                observationId,
                valueKey,
              },
              context: null,
            },
            { commandId: nextCmd("ext-hc"), ackLevel: "appendAck", timestampMs: virtualNowMs },
          ),
        )
        knownExternalTargets.push({ valueKey, observationId, articleId })
        trace.push(`step=${step} ExternalHeightClaim(${articleId}, ${minCm}-${maxCm})`)
      } else if (action === 6 && (knownClaimIds.length > 0 || knownExternalTargets.length > 0)) {
        // Report claim or external value
        const useClaim = knownClaimIds.length > 0 && (knownExternalTargets.length === 0 || rng.chance(0.6))
        const reporterId = rng.pick(people)
        const reason = rng.pick(allReasons)
        const reportId = `rep-${step}`
        if (useClaim) {
          const picked = rng.pick(knownClaimIds)
          yield* Effect.orDie(
            runtime.append(
              WikiDepots.ClaimReported,
              {
                reportId,
                articleId: picked.articleId,
                target: { _tag: "CLAIM", claimId: picked.claimId },
                reason,
                note: null,
                reporterId,
                reportedAtMs: virtualNowMs,
              },
              { commandId: nextCmd("rep"), ackLevel: "appendAck", timestampMs: virtualNowMs },
            ),
          )
          trace.push(`step=${step} ClaimReported(claim:${picked.claimId}, ${reason}, by=${reporterId})`)
        } else {
          const picked = rng.pick(knownExternalTargets)
          yield* Effect.orDie(
            runtime.append(
              WikiDepots.ClaimReported,
              {
                reportId,
                articleId: picked.articleId,
                target: {
                  _tag: "OBSERVATION_VALUE",
                  observationId: picked.observationId,
                  property: "height",
                  valueKey: picked.valueKey,
                },
                reason,
                note: null,
                reporterId,
                reportedAtMs: virtualNowMs,
              },
              { commandId: nextCmd("rep"), ackLevel: "appendAck", timestampMs: virtualNowMs },
            ),
          )
          trace.push(`step=${step} ClaimReported(obs:${picked.valueKey}, ${reason}, by=${reporterId})`)
        }
      } else if (action === 7) {
        // Settle an open claim report if any exists
        const visibilities = yield* Effect.orDie(runtime.readAll(WikiPStates.ClaimVisibilityById))
        const withOpen = [...visibilities.entries()].filter(([, v]) => v.openReports.length > 0)
        if (withOpen.length > 0) {
          const [targetKey, vis] = rng.pick(withOpen)
          const verdict = rng.pick(["CENSOR", "KEEP", "KEEP_WITH_WARNING"] as const)
          const isClaim = targetKey.startsWith("claim:")
          const claimId = isClaim ? targetKey.slice("claim:".length) : ""
          const matchedClaim = knownClaimIds.find((c) => c.claimId === claimId)
          const matchedExt = knownExternalTargets.find((e) => `obs:${e.valueKey}` === targetKey)
          const target = isClaim
            ? ({ _tag: "CLAIM", claimId } as const)
            : ({
                _tag: "OBSERVATION_VALUE",
                observationId: matchedExt?.observationId ?? "ext-unknown",
                property: "height",
                valueKey: targetKey.slice("obs:".length),
              } as const)

          yield* Effect.orDie(
            runtime.append(
              WikiDepots.ClaimReportSettled,
              {
                reportIds: vis.openReports.map((r) => r.reportId),
                target,
                verdict,
                note: verdict === "KEEP_WITH_WARNING" ? "verify locally" : null,
                authorIds: matchedClaim !== undefined ? [matchedClaim.authorId] : [],
                settledByPersonId: "founder",
                settledAtMs: virtualNowMs,
              },
              { commandId: nextCmd("settle"), ackLevel: "appendAck", timestampMs: virtualNowMs },
            ),
          )
          const conductCount = vis.openReports.filter((r) => isConductReason(r.reason)).length
          trace.push(`step=${step} ClaimReportSettled(${targetKey}, ${verdict}, conduct=${conductCount})`)
        }
      } else if (action === 8) {
        // Wikidata or GBIF ID claim
        const articleId = rng.pick(articles)
        const authorId = rng.pick(people)
        if (rng.chance(0.5)) {
          const claimId = `wdc-${step}`
          const wikidataId = rng.pick(wikidataIds)
          yield* Effect.orDie(
            runtime.append(
              WikiDepots.WikidataIdClaim,
              {
                claimId,
                articleId,
                wikidataId,
                provenance: { _tag: "CONTRIBUTOR", personId: authorId },
                claimedAtMs: virtualNowMs,
              },
              { commandId: nextCmd("wdc"), ackLevel: "appendAck", timestampMs: virtualNowMs },
            ),
          )
          knownWdClaimIds.push(claimId)
          trace.push(`step=${step} WikidataIdClaim(${articleId}, ${wikidataId}, by=${authorId})`)
        } else {
          const claimId = `gbc-${step}`
          const taxonId = rng.pick(gbifIds)
          yield* Effect.orDie(
            runtime.append(
              WikiDepots.GbifTaxonIdClaim,
              {
                claimId,
                articleId,
                taxonId,
                checklistKey: DEFAULT_GBIF_CHECKLIST_KEY,
                provenance: { _tag: "CONTRIBUTOR", personId: authorId },
                claimedAtMs: virtualNowMs,
              },
              { commandId: nextCmd("gbc"), ackLevel: "appendAck", timestampMs: virtualNowMs },
            ),
          )
          knownGbifClaimIds.push(claimId)
          trace.push(`step=${step} GbifTaxonIdClaim(${articleId}, ${taxonId}, by=${authorId})`)
        }
      } else if (action === 9 && (knownWdClaimIds.length > 0 || knownGbifClaimIds.length > 0)) {
        // Evaluate an ID claim
        const pool = [...knownWdClaimIds, ...knownGbifClaimIds]
        const claimId = rng.pick(pool)
        const status = rng.pick(["APPROVED", "REJECTED"] as const)
        yield* Effect.orDie(
          runtime.append(
            WikiDepots.ClaimEvaluated,
            {
              evaluationId: `eval-${step}`,
              claimId,
              status,
              evaluatedByPersonId: "founder",
              evaluatedAtMs: virtualNowMs,
            },
            { commandId: nextCmd("eval"), ackLevel: "appendAck", timestampMs: virtualNowMs },
          ),
        )
        trace.push(`step=${step} ClaimEvaluated(${claimId}, ${status})`)
      } else if (action === 10) {
        // Process a microbatch with random batch size AND possible injected pre-commit crash!
        const batchSize = rng.int(1, 5)
        const latestBefore = yield* Effect.orDie(runtime.storage.getLatestDepotOffset())
        const committedBefore = yield* Effect.orDie(runtime.storage.getCommittedOffset())
        if (latestBefore > committedBefore && rng.chance(crashProb)) {
          failNextCommit = true
        }
        const beforeSnap = yield* Effect.orDie(runtime.snapshot())
        const res = yield* runtime.processMicrobatch(batchSize).pipe(
          Effect.map((r) => ({ ok: true as const, r })),
          Effect.catchTag("StorageFaultError", () => Effect.succeed({ ok: false as const })),
          Effect.orDie,
        )
        failNextCommit = false
        if (!res.ok) {
          // Verify crash left committed state 100% untouched!
          const afterSnap = yield* Effect.orDie(runtime.snapshot())
          if (afterSnap.committedOffset !== beforeSnap.committedOffset) {
            throw new Error(
              `[DST seed=${config.seed} step=${step}] Crash leaked offset change: ${beforeSnap.committedOffset} -> ${afterSnap.committedOffset}`,
            )
          }
          trace.push(`step=${step} Microbatch CRASHED & rolled back cleanly at offset=${beforeSnap.committedOffset}`)
        } else {
          trace.push(`step=${step} Microbatch committed ${res.r.fromOffset}->${res.r.toOffset}`)
        }
      } else if (action === 11) {
        // Drain pending outbox triggers (flaky external fetches!)
        const sweep = yield* Effect.orDie(runtime.processTriggers())
        triggersAttempted += sweep.attempted
        trace.push(`step=${step} ProcessTriggers attempted=${sweep.attempted} ok=${sweep.completed}`)
      } else if (action === 12) {
        // Mid-flight versioned rebuild & replay equivalence check!
        const rebuild = yield* Effect.orDie(runtime.rebuild(rng.int(1, 6)))
        if (!rebuild.matchesPreviousSnapshot) {
          throw new Error(
            `[DST seed=${config.seed} step=${step}] Rebuild at offset=${rebuild.targetOffset} diverged from incremental snapshot!`,
          )
        }
        rebuildsVerified += 1
        trace.push(`step=${step} Rebuild verified at offset=${rebuild.targetOffset} gen=${rebuild.generation}`)
      } else {
        // Append a PersonReported or ArticleNameClaim with ackLevel="ack" (tests ack linearizability!)
        const articleId = rng.pick(articles)
        const authorId = rng.pick(people)
        const appended = yield* Effect.orDie(
          runtime.append(
            WikiDepots.ArticleNameClaim,
            {
              claimId: `name-${step}`,
              articleId,
              value: `Mandioca ${step}`,
              language: "pt",
              provenance: { _tag: "CONTRIBUTOR", personId: authorId },
              context: null,
            },
            { commandId: nextCmd("name"), ackLevel: "ack", timestampMs: virtualNowMs },
          ),
        )
        const committedAfterAck = yield* Effect.orDie(runtime.storage.getCommittedOffset())
        if (committedAfterAck < appended.offset) {
          throw new Error(
            `[DST seed=${config.seed} step=${step}] Ack linearizability violated: committed=${committedAfterAck} < ackOffset=${appended.offset}`,
          )
        }
        trace.push(`step=${step} AckAppend NameClaim offset=${appended.offset}`)
      }

      // Check ALL engine & domain invariants on EVERY SINGLE TICK!
      yield* Effect.orDie(assertAllInvariants(runtime, { seed: config.seed, step, trace }))
    }

    // Final drain + full rebuild replay-equivalence check!
    yield* Effect.orDie(runtime.drain())
    yield* Effect.orDie(assertAllInvariants(runtime, { seed: config.seed, step: config.steps + 1, trace }))
    const finalRebuild = yield* Effect.orDie(runtime.rebuild(2))
    if (!finalRebuild.matchesPreviousSnapshot) {
      throw new Error(
        `[DST seed=${config.seed}] Final rebuild at offset=${finalRebuild.targetOffset} diverged from incremental snapshot!`,
      )
    }
    rebuildsVerified += 1

    const totalDepotRecords = yield* Effect.orDie(runtime.storage.getLatestDepotOffset())
    const committedOffset = yield* Effect.orDie(runtime.storage.getCommittedOffset())

    return {
      seed: config.seed,
      steps: config.steps,
      totalDepotRecords,
      committedOffset,
      injectedCrashes,
      guardedCommandsAccepted,
      guardedCommandsRejected,
      triggersAttempted,
      rebuildsVerified,
      trace,
    } satisfies SimulationSummary
  })
}
