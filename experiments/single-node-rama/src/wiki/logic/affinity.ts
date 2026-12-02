import type {
  HeightSourceContribution,
  PersonId,
  ResolvedContextDimensions,
  ResolvedDimension,
} from "../schemas.js"

export interface DimensionComparison {
  readonly dimension: "CLIMATE" | "ELEVATION" | "LOCATION"
  readonly distance: number
  readonly explanation: string
}

export interface RankedHeightContribution {
  readonly contribution: HeightSourceContribution
  readonly comparisons: readonly DimensionComparison[]
  readonly hasContextMatch: boolean
}

function findClimate(dimensions: readonly ResolvedDimension[]) {
  for (const dimension of dimensions) {
    if (dimension._tag === "CLIMATE") return dimension
  }
  return undefined
}

function findElevation(dimensions: readonly ResolvedDimension[]) {
  for (const dimension of dimensions) {
    if (dimension._tag === "ELEVATION") return dimension
  }
  return undefined
}

function findLocation(dimensions: readonly ResolvedDimension[]) {
  for (const dimension of dimensions) {
    if (dimension._tag === "LOCATION") return dimension
  }
  return undefined
}

/**
 * Privacy gate: a context's resolved dimensions may only be exposed to affinity comparison
 * if the context is PUBLIC, COMMUNITY (for authenticated viewers), or owned by the viewer.
 * PRIVATE contexts NEVER leak location/elevation explanations to other readers!
 */
export function isContextVisibleToViewer(
  context: ResolvedContextDimensions,
  viewerPersonId?: PersonId,
): boolean {
  if (context.visibility === "PUBLIC") return true
  if (viewerPersonId !== undefined && context.ownerPersonId === viewerPersonId) return true
  if (context.visibility === "COMMUNITY" && viewerPersonId !== undefined) return true
  return false
}

export function compareContextAffinity(
  readerDimensions: readonly ResolvedDimension[],
  claimDimensions: readonly ResolvedDimension[],
): readonly DimensionComparison[] {
  const comparisons: DimensionComparison[] = []

  const readerClimate = findClimate(readerDimensions)
  const claimClimate = findClimate(claimDimensions)
  if (readerClimate !== undefined && claimClimate !== undefined) {
    const tempDiff =
      Math.round((claimClimate.annualMeanTemperatureC - readerClimate.annualMeanTemperatureC) * 10) /
      10
    const samePattern = claimClimate.rainfallPattern === readerClimate.rainfallPattern
    const patternNote = samePattern
      ? `same rainfall pattern (${claimClimate.rainfallPattern})`
      : `different rainfall pattern (${claimClimate.rainfallPattern} vs ${readerClimate.rainfallPattern})`
    const tempNote =
      tempDiff === 0
        ? "same mean temperature"
        : tempDiff > 0
          ? `${Math.abs(tempDiff)} °C warmer`
          : `${Math.abs(tempDiff)} °C cooler`
    const distance = Math.abs(tempDiff) + (samePattern ? 0 : 10)
    comparisons.push({
      dimension: "CLIMATE",
      distance,
      explanation: `${patternNote}, ${tempNote}`,
    })
  }

  const readerElevation = findElevation(readerDimensions)
  const claimElevation = findElevation(claimDimensions)
  if (readerElevation !== undefined && claimElevation !== undefined) {
    const diff = Math.round(claimElevation.meters - readerElevation.meters)
    const explanation =
      diff === 0
        ? "same elevation"
        : diff > 0
          ? `${Math.abs(diff)} m higher`
          : `${Math.abs(diff)} m lower`
    comparisons.push({
      dimension: "ELEVATION",
      distance: Math.abs(diff) / 250,
      explanation,
    })
  }

  const readerLocation = findLocation(readerDimensions)
  const claimLocation = findLocation(claimDimensions)
  if (readerLocation !== undefined && claimLocation !== undefined) {
    if (readerLocation.placeArticleId === claimLocation.placeArticleId) {
      comparisons.push({
        dimension: "LOCATION",
        distance: 0,
        explanation: "same place",
      })
    } else {
      const readerSet = new Set([
        readerLocation.placeArticleId,
        ...readerLocation.ancestorPlaceArticleIds,
      ])
      const sharedAncestor = claimLocation.ancestorPlaceArticleIds.find((id) => readerSet.has(id))
      if (sharedAncestor !== undefined) {
        comparisons.push({
          dimension: "LOCATION",
          distance: 1,
          explanation: `same region (${sharedAncestor})`,
        })
      }
    }
  }

  return comparisons
}

export function rankHeightsByReaderAffinity(
  contributions: readonly HeightSourceContribution[],
  readerDimensions: readonly ResolvedDimension[],
  contextsById: ReadonlyMap<string, ResolvedContextDimensions>,
  viewerPersonId?: PersonId,
): readonly RankedHeightContribution[] {
  const annotated = contributions.map((contribution, index) => {
    const claimContext =
      contribution.context?._tag === "PROFILE_CONTEXT"
        ? contextsById.get(contribution.context.profileContextId)
        : undefined
    const claimDimensions =
      claimContext !== undefined && isContextVisibleToViewer(claimContext, viewerPersonId)
        ? claimContext.dimensions
        : []
    const comparisons = compareContextAffinity(readerDimensions, claimDimensions)
    const hasContextMatch = comparisons.length > 0
    const sortDistance = hasContextMatch
      ? comparisons.reduce((sum, item) => sum + item.distance, 0) / comparisons.length
      : Number.POSITIVE_INFINITY
    return {
      ranked: { contribution, comparisons, hasContextMatch } satisfies RankedHeightContribution,
      sortDistance,
      index,
    }
  })

  return annotated
    .sort((left, right) => {
      if (left.sortDistance !== right.sortDistance) {
        return left.sortDistance - right.sortDistance
      }
      return left.index - right.index
    })
    .map((entry) => entry.ranked)
}
