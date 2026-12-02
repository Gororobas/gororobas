import { DateTime, Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import { WikiPStates } from "../pstates.js"
import {
  type ProfileContextId,
  type ResolvedDimension,
  compareStrings,
} from "../schemas.js"

export const IndexProfileContextsStage = defineStage({
  id: "IndexProfileContexts",
  kind: "fold",
  version: "2",
  description: "Indexes ProfileContextRecorded into ProfileContextsById and ContextsByPlace.",
  inputDepots: [WikiDepots.ProfileContextRecorded],
  inputPStates: [],
  outputPStates: [WikiPStates.ProfileContextsById, WikiPStates.ContextsByPlace],
  run: (ctx) =>
    Effect.gen(function* () {
      for (const record of ctx.records(WikiDepots.ProfileContextRecorded)) {
        if (record.payload._tag === "ADDED") {
          yield* ctx.write(WikiPStates.ProfileContextsById, record.payload.profileContextId, {
            personId: record.payload.personId,
            label: record.payload.label,
            visibility: record.payload.visibility,
            dimensions: [...record.payload.dimensions],
          })
          for (const dim of record.payload.dimensions) {
            if (dim._tag === "LOCATION") {
              yield* ctx.writeSubkey(
                WikiPStates.ContextsByPlace,
                dim.placeArticleId,
                record.payload.profileContextId,
                true,
              )
            }
          }
        } else {
          const prev = yield* ctx.read(
            WikiPStates.ProfileContextsById,
            record.payload.profileContextId,
          )
          if (Option.isSome(prev)) {
            for (const dim of prev.value.dimensions) {
              if (dim._tag === "LOCATION") {
                yield* ctx.removeSubkey(
                  WikiPStates.ContextsByPlace,
                  dim.placeArticleId,
                  record.payload.profileContextId,
                )
              }
            }
          }
          yield* ctx.remove(WikiPStates.ProfileContextsById, record.payload.profileContextId)
        }
      }
    }),
})

export const SummarizePlaceClimateStage = defineStage({
  id: "SummarizePlaceClimate",
  kind: "fold",
  version: "2",
  description: "Maintains the latest climate & elevation-band profile per place article.",
  inputDepots: [WikiDepots.PlaceClimateProfileComputed],
  inputPStates: [],
  outputPStates: [WikiPStates.ClimateProfilesByPlaceId],
  run: (ctx) =>
    Effect.gen(function* () {
      for (const record of ctx.records(WikiDepots.PlaceClimateProfileComputed)) {
        const existing = yield* ctx.read(
          WikiPStates.ClimateProfilesByPlaceId,
          record.payload.placeArticleId,
        )
        if (
          Option.isNone(existing) ||
          DateTime.toEpochMillis(record.payload.computedAt) >=
            DateTime.toEpochMillis(existing.value.computedAt)
        ) {
          yield* ctx.write(
            WikiPStates.ClimateProfilesByPlaceId,
            record.payload.placeArticleId,
            {
              dataset: record.payload.dataset,
              computedAt: record.payload.computedAt,
              annualMeanTemperatureC: record.payload.annualMeanTemperatureC,
              annualPrecipitationMm: record.payload.annualPrecipitationMm,
              rainfallPattern: record.payload.rainfallPattern,
              elevationBands: [...record.payload.elevationBands],
            },
          )
        }
      }
    }),
})

/**
 * Pure View (`kind: "view"`): O(affected contexts) via `ContextsByPlace`,
 * preserving `ownerPersonId` and `visibility` to prevent PRIVATE location/elevation leaks!
 */
export const ResolveContextDimensionsStage = defineStage({
  id: "ResolveContextDimensions",
  kind: "view",
  version: "2",
  description: "Pure view resolving climate/elevation dimensions while preserving visibility.",
  inputDepots: [],
  inputPStates: [
    WikiPStates.ProfileContextsById,
    WikiPStates.ContextsByPlace,
    WikiPStates.ClimateProfilesByPlaceId,
  ],
  outputPStates: [WikiPStates.ContextDimensionsById],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedContexts = new Set<ProfileContextId>(
        ctx.deltaKeys(WikiPStates.ProfileContextsById),
      )

      for (const placeId of ctx.deltaKeys(WikiPStates.ClimateProfilesByPlaceId)) {
        const ctxIds = yield* ctx.readPartition(WikiPStates.ContextsByPlace, placeId)
        for (const ctxId of ctxIds.keys()) affectedContexts.add(ctxId)
      }

      // Pure-view zero-replay seed
      if (affectedContexts.size === 0) {
        const allContexts = yield* ctx.readAll(WikiPStates.ProfileContextsById)
        for (const ctxId of allContexts.keys()) affectedContexts.add(ctxId)
      }

      for (const contextId of [...affectedContexts].sort(compareStrings)) {
        const profileContextOpt = yield* ctx.read(WikiPStates.ProfileContextsById, contextId)
        if (Option.isNone(profileContextOpt)) {
          yield* ctx.remove(WikiPStates.ContextDimensionsById, contextId)
          continue
        }
        const profileContext = profileContextOpt.value
        const resolved: ResolvedDimension[] = []

        for (const dim of profileContext.dimensions) {
          if (dim._tag === "PRODUCTION") {
            resolved.push({ _tag: "PRODUCTION", kind: dim.kind })
          } else {
            resolved.push({
              _tag: "LOCATION",
              placeArticleId: dim.placeArticleId,
              ancestorPlaceArticleIds: [...dim.ancestorPlaceArticleIds],
            })

            const placeClimateOpt = yield* ctx.read(
              WikiPStates.ClimateProfilesByPlaceId,
              dim.placeArticleId,
            )
            const placeClimate = Option.getOrUndefined(placeClimateOpt)
            const elevationMeters = dim.elevation?.meters
            const matchedBand =
              placeClimate !== undefined && elevationMeters !== undefined
                ? placeClimate.elevationBands.find(
                    (band) =>
                      elevationMeters >= band.minimumMeters &&
                      elevationMeters < band.maximumMeters,
                  )
                : undefined

            if (dim.elevation !== null) {
              resolved.push({
                _tag: "ELEVATION",
                source: dim.elevation._tag,
                meters: dim.elevation.meters,
                band:
                  matchedBand !== undefined
                    ? {
                        minimumMeters: matchedBand.minimumMeters,
                        maximumMeters: matchedBand.maximumMeters,
                      }
                    : null,
              })
            }

            if (placeClimate !== undefined) {
              const climateSource = matchedBand ?? placeClimate
              resolved.push({
                _tag: "CLIMATE",
                source: placeClimate.dataset,
                annualMeanTemperatureC: climateSource.annualMeanTemperatureC,
                annualPrecipitationMm: climateSource.annualPrecipitationMm,
                rainfallPattern: climateSource.rainfallPattern,
              })
            }
          }
        }

        yield* ctx.write(WikiPStates.ContextDimensionsById, contextId, {
          ownerPersonId: profileContext.personId,
          visibility: profileContext.visibility,
          dimensions: resolved,
        })
      }
    }),
})

export const ContextsSlice = defineSlice({
  name: "contexts",
  depots: [WikiDepots.ProfileContextRecorded, WikiDepots.PlaceClimateProfileComputed],
  pstates: [
    WikiPStates.ProfileContextsById,
    WikiPStates.ContextsByPlace,
    WikiPStates.ClimateProfilesByPlaceId,
    WikiPStates.ContextDimensionsById,
  ],
  stages: [
    IndexProfileContextsStage,
    SummarizePlaceClimateStage,
    ResolveContextDimensionsStage,
  ],
})
