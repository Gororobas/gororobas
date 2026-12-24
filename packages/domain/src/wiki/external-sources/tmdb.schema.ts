import { Schema } from "effect"

import { TmdbId } from "../../common/external-identifiers.js"
import { HttpUrl } from "../../common/primitives.js"

export const TmdbMediaType = Schema.Literals(["movie", "tv"])
export type TmdbMediaType = typeof TmdbMediaType.Type

/** A work as TMDB identifies it: a movie's and a series' IDs are numbered apart. */
export const TmdbWorkId = Schema.Struct({ mediaType: TmdbMediaType, id: TmdbId })
export type TmdbWorkId = typeof TmdbWorkId.Type

const nullableText = Schema.optionalKey(Schema.NullOr(Schema.String))

const TmdbGenre = Schema.Struct({ id: Schema.Int, name: Schema.String })

const TmdbCountry = Schema.Struct({ code: Schema.String, name: Schema.String }).pipe(
  Schema.encodeKeys({ code: "iso_3166_1" }),
)

const TmdbSpokenLanguage = Schema.Struct({ tag: Schema.String }).pipe(
  Schema.encodeKeys({ tag: "iso_639_1" }),
)

const TmdbExternalIds = Schema.Struct({
  imdbId: nullableText,
  wikidataId: nullableText,
}).pipe(Schema.encodeKeys({ imdbId: "imdb_id", wikidataId: "wikidata_id" }))

/**
 * A title in one language and region (`pt` + `BR`). TMDB lists a translation for every language it
 * knows, with empty strings for fields nobody translated.
 */
const TmdbTranslation = Schema.Struct({
  language: Schema.String,
  region: Schema.String,
  data: Schema.Struct({
    /** A movie's. */
    title: Schema.optionalKey(Schema.String),
    /** A series'. */
    name: Schema.optionalKey(Schema.String),
  }),
}).pipe(Schema.encodeKeys({ language: "iso_639_1", region: "iso_3166_1" }))

const TmdbTranslations = Schema.Struct({ translations: Schema.Array(TmdbTranslation) })

const TmdbCastMember = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  /** Billing order: 0 is the lead. */
  order: Schema.Int,
})

const TmdbCrewMember = Schema.Struct({ id: Schema.Int, name: Schema.String, job: Schema.String })

/** What every work has, whatever its media type. */
const workFields = {
  id: Schema.Int,
  originalLanguage: Schema.String,
  homepage: nullableText,
  genres: Schema.Array(TmdbGenre),
  productionCountries: Schema.Array(TmdbCountry),
  spokenLanguages: Schema.Array(TmdbSpokenLanguage),
  externalIds: TmdbExternalIds,
  translations: TmdbTranslations,
}

const workKeys = {
  originalLanguage: "original_language",
  productionCountries: "production_countries",
  spokenLanguages: "spoken_languages",
  externalIds: "external_ids",
} as const

/** `/movie/{id}?append_to_response=credits,external_ids,translations` */
export const TmdbMovie = Schema.Struct({
  ...workFields,
  originalTitle: Schema.String,
  /** Empty until the movie has a date. */
  releaseDate: nullableText,
  /** Minutes. */
  runtime: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  credits: Schema.Struct({
    cast: Schema.Array(TmdbCastMember),
    crew: Schema.Array(TmdbCrewMember),
  }),
}).pipe(
  Schema.encodeKeys({
    ...workKeys,
    originalTitle: "original_title",
    releaseDate: "release_date",
  }),
)

export type TmdbMovie = typeof TmdbMovie.Type

/** `/tv/{id}?append_to_response=aggregate_credits,external_ids,translations` */
export const TmdbSeries = Schema.Struct({
  ...workFields,
  originalName: Schema.String,
  firstAirDate: nullableText,
  numberOfSeasons: Schema.Int,
  numberOfEpisodes: Schema.Int,
  /** Across every season, which is why series don't use `credits`. */
  aggregateCredits: Schema.Struct({ cast: Schema.Array(TmdbCastMember) }),
}).pipe(
  Schema.encodeKeys({
    ...workKeys,
    originalName: "original_name",
    firstAirDate: "first_air_date",
    numberOfSeasons: "number_of_seasons",
    numberOfEpisodes: "number_of_episodes",
    aggregateCredits: "aggregate_credits",
  }),
)

export type TmdbSeries = typeof TmdbSeries.Type

/** A fetched work, tagged by the endpoint it came from. */
export const TmdbWork = Schema.Union([
  Schema.Struct({ mediaType: Schema.Literal("movie"), details: TmdbMovie }),
  Schema.Struct({ mediaType: Schema.Literal("tv"), details: TmdbSeries }),
])
export type TmdbWork = typeof TmdbWork.Type

/** `/search/multi`: movies, series and people, of which only the first two are works. */
export const TmdbSearchResponse = Schema.Struct({
  results: Schema.Array(
    Schema.Union([
      Schema.Struct({
        mediaType: Schema.Literal("movie"),
        id: Schema.Int,
        title: Schema.String,
        originalTitle: Schema.String,
        releaseDate: nullableText,
        originalLanguage: Schema.String,
        overview: nullableText,
      }).pipe(
        Schema.encodeKeys({
          mediaType: "media_type",
          originalTitle: "original_title",
          releaseDate: "release_date",
          originalLanguage: "original_language",
        }),
      ),
      Schema.Struct({
        mediaType: Schema.Literal("tv"),
        id: Schema.Int,
        name: Schema.String,
        originalName: Schema.String,
        firstAirDate: nullableText,
        originalLanguage: Schema.String,
        overview: nullableText,
      }).pipe(
        Schema.encodeKeys({
          mediaType: "media_type",
          originalName: "original_name",
          firstAirDate: "first_air_date",
          originalLanguage: "original_language",
        }),
      ),
      Schema.Struct({ mediaType: Schema.Literal("person") }).pipe(
        Schema.encodeKeys({ mediaType: "media_type" }),
      ),
    ]),
  ),
})

export type TmdbSearchResponse = typeof TmdbSearchResponse.Type

/** What the form offers when a person matches an article to TMDB: enough to tell works apart. */
export const TmdbWorkSuggestion = Schema.Struct({
  work: TmdbWorkId,
  title: Schema.String,
  originalTitle: Schema.String,
  year: Schema.NullOr(Schema.Int),
  originalLanguage: Schema.String,
  overview: Schema.NullOr(Schema.String),
  sourceUrl: HttpUrl,
})

export type TmdbWorkSuggestion = typeof TmdbWorkSuggestion.Type

export const tmdbUrl = ({ mediaType, id }: TmdbWorkId) =>
  `https://www.themoviedb.org/${mediaType}/${id}`
