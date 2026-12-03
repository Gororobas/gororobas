import {
  AgroforestryStratum,
  AnimalRole,
  EdiblePlantPart,
  NoteworthyEntityType,
  PlantLifecycle,
  PlantUsage,
  PlantingMethod,
  ProfileType,
  PublicationKind,
  ResourceFormat,
  SupportedLanguage,
  ToolUsage,
} from "@gororobas/domain/common/enums"
import { WikiArticleId } from "@gororobas/domain/common/ids"
import { Handle } from "@gororobas/domain/common/primitives"
import {
  ExternalDataOutcomeTag,
  ExternalDataProvider,
  WikiArticleKind,
} from "@gororobas/domain/wiki/domain"
import {
  Array as EffectArray,
  Effect,
  Match,
  Option,
  Record,
  Schema,
  SchemaIssue,
  SchemaTransformation,
  String as EffectString,
  pipe,
} from "effect"
import { Route, UiSchema } from "effect/ui"

import {
  SearchQuery,
  SearchScope,
  SearchType,
  type WikiKindFilters,
  emptySearchQuery,
  everything,
  peopleScope,
  publicationsScope,
  scopeType,
  unfilteredKind,
} from "./search-query"

// PATH SEGMENTS

export const WikiArticleTab = Schema.Literals(["About", "Publications", "Photos", "Contributions"])
export type WikiArticleTab = typeof WikiArticleTab.Type

export const ProfileTab = Schema.Literals([
  "Home",
  "Publications",
  "Photos",
  "Contributions",
  "Bookmarks",
])

export type ProfileTab = typeof ProfileTab.Type

/** The signed-in person's account, one section per child of the profile editor. */
export const ProfileEditorSection = Schema.Literals(["About", "Places", "Settings"])
export type ProfileEditorSection = typeof ProfileEditorSection.Type

/** A language's fixed path segments. Handles are content and stay the same in every language. */
type PathSlugs = Readonly<{
  wikiKinds: Readonly<Record<WikiArticleKind, string>>
  wikiArticleTabs: Readonly<Record<WikiArticleTab, string>>
  profileTabs: Readonly<Record<ProfileTab, string>>
  profile: string
  search: string
  profileEditor: string
  profileEditorSections: Readonly<Record<ProfileEditorSection, string>>
  externalDataAdminDashboard: string
  searchTypes: Readonly<Record<SearchType, string>>
  searchKeys: SearchKeys
  observationLogKeys: Readonly<Record<keyof ObservationLogQuery, string>>
}>

type SearchKeys = Readonly<Record<keyof SearchParameters, string>>

const pathSlugs: Readonly<Record<SupportedLanguage, PathSlugs>> = {
  pt: {
    wikiKinds: {
      PLANT: "vegetais",
      PLANT_CULTIVAR: "variedades",
      ANIMAL: "animais",
      BOOK: "livros",
      FILM: "filmes",
      CONCEPT: "conceitos",
      PLACE: "lugares",
      TOOL: "ferramentas",
      RESOURCE: "recursos",
      NOTEWORTHY_ENTITY: "organizacoes",
      UNCATEGORIZED: "outros",
    },
    wikiArticleTabs: {
      About: "sobre",
      Publications: "publicacoes",
      Photos: "fotos",
      Contributions: "contribuicoes",
    },
    profileTabs: {
      Home: "inicio",
      Publications: "publicacoes",
      Photos: "fotos",
      Contributions: "contribuicoes",
      Bookmarks: "salvos",
    },
    profile: "gente",
    search: "buscar",
    profileEditor: "minha-conta",
    profileEditorSections: { About: "sobre-mim", Places: "lugares", Settings: "configuracoes" },
    externalDataAdminDashboard: "dados-externos",
    searchTypes: { wiki: "enciclopedia", publications: "publicacoes", people: "gente" },
    searchKeys: {
      text: "q",
      type: "secao",
      wikiKind: "tipo",
      plantUsages: "usos",
      plantLifecycles: "ciclos",
      plantingMethods: "plantio",
      strata: "estratos",
      edibleParts: "partes",
      animalRoles: "papeis",
      toolUsages: "aplicacoes",
      resourceFormats: "formatos",
      entityTypes: "categorias",
      publicationKind: "formato",
      profileType: "perfil",
    },
    observationLogKeys: {
      provider: "provedor",
      outcome: "resultado",
      wikiArticleId: "artigo",
      currentPage: "pagina",
    },
  },
  es: {
    wikiKinds: {
      PLANT: "vegetales",
      PLANT_CULTIVAR: "variedades",
      ANIMAL: "animales",
      BOOK: "libros",
      FILM: "peliculas",
      CONCEPT: "conceptos",
      PLACE: "lugares",
      TOOL: "herramientas",
      RESOURCE: "recursos",
      NOTEWORTHY_ENTITY: "organizaciones",
      UNCATEGORIZED: "otros",
    },
    wikiArticleTabs: {
      About: "sobre",
      Publications: "publicaciones",
      Photos: "fotos",
      Contributions: "contribuciones",
    },
    profileTabs: {
      Home: "inicio",
      Publications: "publicaciones",
      Photos: "fotos",
      Contributions: "contribuciones",
      Bookmarks: "guardados",
    },
    profile: "gente",
    search: "buscar",
    profileEditor: "mi-cuenta",
    profileEditorSections: { About: "sobre-mi", Places: "lugares", Settings: "ajustes" },
    externalDataAdminDashboard: "datos-externos",
    searchTypes: { wiki: "enciclopedia", publications: "publicaciones", people: "gente" },
    searchKeys: {
      text: "q",
      type: "seccion",
      wikiKind: "tipo",
      plantUsages: "usos",
      plantLifecycles: "ciclos",
      plantingMethods: "siembra",
      strata: "estratos",
      edibleParts: "partes",
      animalRoles: "roles",
      toolUsages: "aplicaciones",
      resourceFormats: "formatos",
      entityTypes: "categorias",
      publicationKind: "formato",
      profileType: "perfil",
    },
    observationLogKeys: {
      provider: "proveedor",
      outcome: "resultado",
      wikiArticleId: "articulo",
      currentPage: "pagina",
    },
  },
  en: {
    wikiKinds: {
      PLANT: "plants",
      PLANT_CULTIVAR: "varieties",
      ANIMAL: "animals",
      BOOK: "books",
      FILM: "films",
      CONCEPT: "concepts",
      PLACE: "places",
      TOOL: "tools",
      RESOURCE: "resources",
      NOTEWORTHY_ENTITY: "organizations",
      UNCATEGORIZED: "other",
    },
    wikiArticleTabs: {
      About: "about",
      Publications: "publications",
      Photos: "photos",
      Contributions: "contributions",
    },
    profileTabs: {
      Home: "home",
      Publications: "publications",
      Photos: "photos",
      Contributions: "contributions",
      Bookmarks: "bookmarks",
    },
    profile: "people",
    search: "search",
    profileEditor: "account",
    profileEditorSections: { About: "about-me", Places: "places", Settings: "settings" },
    externalDataAdminDashboard: "external-data",
    searchTypes: { wiki: "encyclopedia", publications: "posts", people: "people" },
    searchKeys: {
      text: "q",
      type: "section",
      wikiKind: "kind",
      plantUsages: "uses",
      plantLifecycles: "lifecycles",
      plantingMethods: "planting",
      strata: "strata",
      edibleParts: "parts",
      animalRoles: "roles",
      toolUsages: "applications",
      resourceFormats: "formats",
      entityTypes: "categories",
      publicationKind: "format",
      profileType: "profile",
    },
    observationLogKeys: {
      provider: "provider",
      outcome: "outcome",
      wikiArticleId: "article",
      currentPage: "page",
    },
  },
}

/** Decodes one segment through a total lookup table, so every value has exactly one slug. */
const slugCodec = <const Value extends string, const Slug extends string>(
  slugs: Readonly<Record<Value, Slug>>,
  ValueSchema: Schema.Codec<Value>,
) => {
  const bySlug: Record<string, Value> = Record.fromEntries(
    Record.toEntries(slugs).map(([value, slug]) => [slug, value]),
  )

  return Schema.String.pipe(
    Schema.decodeTo(
      ValueSchema,
      SchemaTransformation.transformEffect({
        decode: (slug) =>
          Effect.fromOption(
            Record.get(bySlug, slug),
            () => new SchemaIssue.InvalidValue({ message: `Unknown slug ${slug}` }, slug),
          ),
        encode: (value) => Effect.succeed<string>(slugs[value]),
      }),
    ),
  )
}

// SEARCH QUERY

/**
 * A search as flat URL parameters. Decoding keeps only the ones the chosen type and kind offer, so
 * `?plantio=` outside a plant search reads as absent.
 */
type SearchParameters = Readonly<{
  text: Option.Option<string>
  type: Option.Option<SearchType>
  wikiKind: Option.Option<WikiArticleKind>
  plantUsages: ReadonlyArray<PlantUsage>
  plantLifecycles: ReadonlyArray<PlantLifecycle>
  plantingMethods: ReadonlyArray<PlantingMethod>
  strata: ReadonlyArray<AgroforestryStratum>
  edibleParts: ReadonlyArray<EdiblePlantPart>
  animalRoles: ReadonlyArray<AnimalRole>
  toolUsages: ReadonlyArray<ToolUsage>
  resourceFormats: ReadonlyArray<typeof ResourceFormat.Type>
  entityTypes: ReadonlyArray<typeof NoteworthyEntityType.Type>
  publicationKind: Option.Option<PublicationKind>
  profileType: Option.Option<ProfileType>
}>

const noSearchParameters: SearchParameters = {
  text: Option.none(),
  type: Option.none(),
  wikiKind: Option.none(),
  plantUsages: [],
  plantLifecycles: [],
  plantingMethods: [],
  strata: [],
  edibleParts: [],
  animalRoles: [],
  toolUsages: [],
  resourceFormats: [],
  entityTypes: [],
  publicationKind: Option.none(),
  profileType: Option.none(),
}

const kindFiltersFromParameters = (
  kind: WikiArticleKind,
  parameters: SearchParameters,
): WikiKindFilters =>
  Match.value(kind).pipe(
    Match.withReturnType<WikiKindFilters>(),
    Match.when("PLANT", (plant) => ({
      kind: plant,
      plantUsages: parameters.plantUsages,
      edibleParts: parameters.edibleParts,
      plantLifecycles: parameters.plantLifecycles,
      strata: parameters.strata,
      plantingMethods: parameters.plantingMethods,
    })),
    Match.when("ANIMAL", (animal) => ({ kind: animal, animalRoles: parameters.animalRoles })),
    Match.when("TOOL", (tool) => ({ kind: tool, toolUsages: parameters.toolUsages })),
    Match.when("RESOURCE", (resource) => ({
      kind: resource,
      resourceFormats: parameters.resourceFormats,
    })),
    Match.when("NOTEWORTHY_ENTITY", (entity) => ({
      kind: entity,
      entityTypes: parameters.entityTypes,
    })),
    Match.orElse(unfilteredKind),
  )

const searchQueryFromParameters = (parameters: SearchParameters): SearchQuery => ({
  text: parameters.text,
  scope: Option.match(parameters.type, {
    onNone: () => everything,
    onSome: (type) =>
      Match.value(type).pipe(
        Match.withReturnType<SearchScope>(),
        Match.when("wiki", () =>
          SearchScope.cases.Wiki.make({
            maybeKind: Option.map(parameters.wikiKind, (kind) =>
              kindFiltersFromParameters(kind, parameters),
            ),
          }),
        ),
        Match.when("publications", () => publicationsScope(parameters.publicationKind)),
        Match.when("people", () => peopleScope(parameters.profileType)),
        Match.exhaustive,
      ),
  }),
})

const searchQueryToParameters = ({ text, scope }: SearchQuery): SearchParameters => ({
  ...noSearchParameters,
  text,
  type: scopeType(scope),
  ...SearchScope.match(scope, {
    Everything: () => ({}),
    Wiki: ({ maybeKind }) =>
      Option.match(maybeKind, {
        onNone: () => ({}),
        onSome: ({ kind, ...filters }) => ({ wikiKind: Option.some(kind), ...filters }),
      }),
    Publications: ({ maybeKind }) => ({ publicationKind: maybeKind }),
    People: ({ maybeType }) => ({ profileType: maybeType }),
  }),
})

const toParamValue = (value: string) => EffectString.toLowerCase(value).replaceAll("_", "-")
const fromParamValue = (value: string) => EffectString.toUpperCase(value).replaceAll("-", "_")

/** A single-valued parameter. Unknown values read as absent rather than failing the route. */
const optionalParam = <A extends string>(schema: Schema.Codec<A>, format: "raw" | "enum") => {
  // oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- URL parameters are free text until a known value decodes from them.
  const decode = Schema.decodeUnknownOption(schema)
  const toUrl = format === "enum" ? toParamValue : (value: string) => value
  const fromUrl = format === "enum" ? fromParamValue : (value: string) => value

  return Schema.OptionFromOptional(Schema.String).pipe(
    Schema.decodeTo(
      Schema.Option(schema),
      SchemaTransformation.transform({
        // Free text keeps its spaces: the search field renders from the URL, so trimming here
        // would swallow the space someone just typed between two words.
        decode: (maybeRaw) =>
          pipe(
            maybeRaw,
            Option.map((raw) => (format === "enum" ? EffectString.trim(raw) : raw)),
            Option.filter((raw) => EffectString.isNonEmpty(EffectString.trim(raw))),
            Option.flatMap((raw) => decode(fromUrl(raw))),
          ),
        encode: Option.map(toUrl),
      }),
    ),
  )
}

/** Comma-separated enum values. Unknown entries are dropped. */
const listParam = <A extends string>(schema: Schema.Codec<A>) => {
  // oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- URL parameters are free text until a known value decodes from them.
  const decode = Schema.decodeUnknownOption(schema)

  return Schema.OptionFromOptional(Schema.String).pipe(
    Schema.decodeTo(
      Schema.Array(schema),
      SchemaTransformation.transform<ReadonlyArray<A>, Option.Option<string>>({
        decode: (maybeRaw) =>
          pipe(
            Option.getOrElse(maybeRaw, () => ""),
            EffectString.split(","),
            EffectArray.map((raw) => decode(fromParamValue(EffectString.trim(raw)))),
            EffectArray.getSomes,
            EffectArray.dedupe,
          ),
        encode: (values) =>
          EffectArray.match(values, {
            onEmpty: () => Option.none(),
            onNonEmpty: (nonEmpty) => Option.some(nonEmpty.map(toParamValue).join(",")),
          }),
      }),
    ),
  )
}

/** A single value through a language's slugs, such as `?tipo=livros`. */
const optionalSlugParam = <const Value extends string>(
  slugs: Readonly<Record<Value, string>>,
  ValueSchema: Schema.Codec<Value>,
) => {
  const ValueFromSlug = slugCodec(slugs, ValueSchema)

  return Schema.OptionFromOptional(Schema.String).pipe(
    Schema.decodeTo(
      Schema.Option(ValueSchema),
      SchemaTransformation.transform<Option.Option<Value>, Option.Option<string>>({
        // oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- URL parameters are free text until a known value decodes from them.
        decode: Option.flatMap(Schema.decodeUnknownOption(ValueFromSlug)),
        encode: Option.map((value) => slugs[value]),
      }),
    ),
  )
}

const flatSearchParameters = (slugs: PathSlugs) =>
  Schema.Struct({
    text: optionalParam(Schema.String, "raw"),
    type: optionalSlugParam(slugs.searchTypes, SearchType),
    wikiKind: optionalSlugParam(slugs.wikiKinds, WikiArticleKind),
    plantUsages: listParam(PlantUsage),
    plantLifecycles: listParam(PlantLifecycle),
    plantingMethods: listParam(PlantingMethod),
    strata: listParam(AgroforestryStratum),
    edibleParts: listParam(EdiblePlantPart),
    animalRoles: listParam(AnimalRole),
    toolUsages: listParam(ToolUsage),
    resourceFormats: listParam(ResourceFormat),
    entityTypes: listParam(NoteworthyEntityType),
    publicationKind: optionalParam(PublicationKind, "enum"),
    profileType: optionalParam(ProfileType, "enum"),
  }).pipe(Schema.encodeKeys(slugs.searchKeys))

/** A language's search as URL parameters, with its own keys and type slugs. */
const searchQueryParameters = (slugs: PathSlugs) =>
  flatSearchParameters(slugs).pipe(
    Schema.decodeTo(
      Schema.Struct({ query: SearchQuery }),
      SchemaTransformation.transform({
        decode: (parameters) => ({ query: searchQueryFromParameters(parameters) }),
        encode: ({ query }) => searchQueryToParameters(query),
      }),
    ),
  )

// EXTERNAL DATA OBSERVATIONS QUERY

/** Pages count from 1 in the URL; anything else reads as the first page. */
const pageParam = Schema.OptionFromOptional(Schema.String).pipe(
  Schema.decodeTo(
    Schema.Int,
    SchemaTransformation.transform<number, Option.Option<string>>({
      decode: (maybeRaw) =>
        pipe(
          maybeRaw,
          Option.map((raw) => Number(EffectString.trim(raw))),
          Option.filter((page) => Number.isInteger(page) && page >= 1),
          Option.match({ onNone: () => 0, onSome: (page) => page - 1 }),
        ),
      encode: (currentPage) =>
        currentPage === 0 ? Option.none() : Option.some(String(currentPage + 1)),
    }),
  ),
)

const wikiArticleIdParam = Schema.OptionFromOptional(Schema.String).pipe(
  Schema.decodeTo(
    Schema.Option(WikiArticleId),
    // An ID that doesn't decode reads as absent rather than failing the route.
    SchemaTransformation.transform<Option.Option<string>, Option.Option<string>>({
      decode: Option.filter(Schema.is(WikiArticleId)),
      encode: (id) => id,
    }),
  ),
)

/** Which observations the log shows, all of it in the URL so a view can be shared. */
export const ObservationLogQuery = Schema.Struct({
  provider: Schema.Option(ExternalDataProvider),
  outcome: Schema.Option(ExternalDataOutcomeTag),
  wikiArticleId: Schema.Option(WikiArticleId),
  currentPage: Schema.Int,
})

export type ObservationLogQuery = typeof ObservationLogQuery.Type

const observationLogQueryParameters = (slugs: PathSlugs) =>
  Schema.Struct({
    provider: optionalParam(ExternalDataProvider, "enum"),
    outcome: optionalParam(ExternalDataOutcomeTag, "raw"),
    wikiArticleId: wikiArticleIdParam,
    currentPage: pageParam,
  }).pipe(Schema.encodeKeys(slugs.observationLogKeys))

export const emptyObservationLogQuery: ObservationLogQuery = {
  provider: Option.none(),
  outcome: Option.none(),
  wikiArticleId: Option.none(),
  currentPage: 0,
}

// ROUTES

export const ApplicationRoute = UiSchema.TaggedEnum({
  Search: { query: SearchQuery },
  WikiArticle: { kind: WikiArticleKind, handle: Handle, tab: WikiArticleTab },
  WikiArticleDebug: { wikiArticleId: WikiArticleId },
  Profile: { handle: Handle, tab: ProfileTab },
  Login: {},
  ProfileEditor: { section: ProfileEditorSection },
  ExternalDataAdminDashboard: ObservationLogQuery.fields,
  NotFound: { path: Schema.String },
})

export type ApplicationRoute = typeof ApplicationRoute.Type

/** Path matching uses a route union per language. The query codecs keep the existing localized
 * parameter names and permissive treatment of unknown filter values. */
const makeRouters = (slugs: PathSlugs) => {
  const searchParameters = searchQueryParameters(slugs)
  const logParameters = observationLogQueryParameters(slugs)
  const kind = slugCodec(slugs.wikiKinds, WikiArticleKind)
  const articleTab = slugCodec(slugs.wikiArticleTabs, WikiArticleTab)
  const profileTab = slugCodec(slugs.profileTabs, ProfileTab)
  const editorSection = slugCodec(slugs.profileEditorSections, ProfileEditorSection)

  const paths = Route.union({
    Home: Route.make("/"),
    Search: Route.make(`/${slugs.search}`),
    Login: Route.make("/login"),
    ProfileEditorHome: Route.make(`/${slugs.profileEditor}`),
    ProfileEditorSection: Route.make(`/${slugs.profileEditor}/:section`, {
      params: { section: editorSection },
    }),
    ExternalDataAdminDashboard: Route.make(`/${slugs.externalDataAdminDashboard}`),
    WikiArticleDebug: Route.make("/wiki/:wikiArticleId/debug", {
      params: { wikiArticleId: WikiArticleId },
    }),
    ProfileHome: Route.make(`/${slugs.profile}/:handle`, { params: { handle: Handle } }),
    ProfileTab: Route.make(`/${slugs.profile}/:handle/:tab`, {
      params: { handle: Handle, tab: profileTab },
    }),
    WikiArticleAbout: Route.make("/:kind/:handle", { params: { kind, handle: Handle } }),
    WikiArticleTab: Route.make("/:kind/:handle/:tab", {
      params: { kind, handle: Handle, tab: articleTab },
    }),
  })

  const parse = (url: Pick<URL, "pathname" | "search">): ApplicationRoute => {
    const notFound = () => ApplicationRoute.NotFound({ path: url.pathname })
    const query = Record.fromEntries(new URLSearchParams(url.search))

    const search = () =>
      Option.match(Schema.decodeOption(searchParameters)(query), {
        onNone: notFound,
        onSome: ApplicationRoute.Search,
      })

    return Option.match(paths.parse(url.pathname), {
      onNone: notFound,
      onSome: (path) =>
        paths.match(path, {
          Home: search,
          Search: search,
          Login: () => ApplicationRoute.Login(),
          ProfileEditorHome: () => ApplicationRoute.ProfileEditor({ section: "About" }),
          ProfileEditorSection: ({ params }) => ApplicationRoute.ProfileEditor(params),
          ExternalDataAdminDashboard: () =>
            Option.match(Schema.decodeOption(logParameters)(query), {
              onNone: notFound,
              onSome: ApplicationRoute.ExternalDataAdminDashboard,
            }),
          WikiArticleDebug: ({ params }) => ApplicationRoute.WikiArticleDebug(params),
          ProfileHome: ({ params }) => ApplicationRoute.Profile({ ...params, tab: "Home" }),
          ProfileTab: ({ params }) => ApplicationRoute.Profile(params),
          WikiArticleAbout: ({ params }) =>
            ApplicationRoute.WikiArticle({ ...params, tab: "About" }),
          WikiArticleTab: ({ params }) => ApplicationRoute.WikiArticle(params),
        }),
    })
  }

  const withQuery = (path: string, parameters: Readonly<Record<string, string | undefined>>) => {
    const search = new URLSearchParams(
      Record.toEntries(parameters).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, value]],
      ),
    )

    return search.size === 0 ? path : `${path}?${search}`
  }

  return {
    parse,
    search: (query: SearchQuery) =>
      withQuery(paths.Search.href(), Schema.encodeSync(searchParameters)({ query })),
    login: paths.Login.href,
    profileEditorHome: paths.ProfileEditorHome.href,
    profileEditorSection: (section: ProfileEditorSection) =>
      paths.ProfileEditorSection.href({ params: { section } }),
    externalDataAdminDashboard: (query: ObservationLogQuery) =>
      withQuery(paths.ExternalDataAdminDashboard.href(), Schema.encodeSync(logParameters)(query)),
    wikiArticleDebug: (wikiArticleId: WikiArticleId) =>
      paths.WikiArticleDebug.href({ params: { wikiArticleId } }),
    wikiArticleAbout: (kind: WikiArticleKind, handle: Handle) =>
      paths.WikiArticleAbout.href({ params: { kind, handle } }),
    wikiArticleTab: (params: {
      readonly kind: WikiArticleKind
      readonly handle: Handle
      readonly tab: WikiArticleTab
    }) => paths.WikiArticleTab.href({ params }),
    profileHome: (handle: Handle) => paths.ProfileHome.href({ params: { handle } }),
    profileTab: (handle: Handle, tab: ProfileTab) =>
      paths.ProfileTab.href({ params: { handle, tab } }),
  }
}

const routers = Record.map(pathSlugs, makeRouters)

/** Puts the language first: `/buscar?q=x` in Portuguese is `/pt/buscar?q=x`, and `/` is `/pt`. */
const prefixed = (language: SupportedLanguage, path: string): string =>
  path === "/"
    ? `/${language}`
    : path.startsWith("/?")
      ? `/${language}${path.slice(1)}`
      : `/${language}${path}`

/** A URL's route, and its language when the path starts with one. */
export type LocatedRoute = Readonly<{
  maybeLanguage: Option.Option<SupportedLanguage>
  route: ApplicationRoute
}>

/**
 * Paths without a language are today's Portuguese URLs, read so they can redirect to the same page
 * in the reader's language.
 */
export const urlToLocatedRoute = (address: string): LocatedRoute => {
  const url = new URL(address, "http://gororobas.test")
  const [, first = "", ...rest] = url.pathname.split("/")

  return Schema.is(SupportedLanguage)(first)
    ? {
        maybeLanguage: Option.some(first),
        route: routers[first].parse({ search: url.search, pathname: `/${rest.join("/")}` }),
      }
    : { maybeLanguage: Option.none(), route: routers.pt.parse(url) }
}

export const observationLogQueryOf = ({
  _tag,
  ...query
}: typeof ApplicationRoute.cases.ExternalDataAdminDashboard.Type): ObservationLogQuery => query

export const searchUrl = (language: SupportedLanguage, query: Partial<SearchQuery> = {}): string =>
  prefixed(language, routers[language].search({ ...emptySearchQuery, ...query }))

/** The About tab is the article's bare path. */
export const wikiArticleUrl = (
  language: SupportedLanguage,
  {
    kind,
    handle,
    tab = "About",
  }: Readonly<{ kind: WikiArticleKind; handle: Handle; tab?: WikiArticleTab }>,
): string =>
  prefixed(
    language,
    tab === "About"
      ? routers[language].wikiArticleAbout(kind, handle)
      : routers[language].wikiArticleTab({ kind, handle, tab }),
  )

export const wikiArticleDebugUrl = (language: SupportedLanguage, wikiArticleId: WikiArticleId) =>
  prefixed(language, routers[language].wikiArticleDebug(wikiArticleId))

/** The home tab is the profile's bare path. */
export const profileUrl = (
  language: SupportedLanguage,
  { handle, tab = "Home" }: Readonly<{ handle: Handle; tab?: ProfileTab }>,
): string =>
  prefixed(
    language,
    tab === "Home"
      ? routers[language].profileHome(handle)
      : routers[language].profileTab(handle, tab),
  )

export const loginUrl = (language: SupportedLanguage): string =>
  prefixed(language, routers[language].login())

/** The About section is the editor's bare path. */
export const profileEditorUrl = (
  language: SupportedLanguage,
  section: ProfileEditorSection = "About",
): string =>
  prefixed(
    language,
    section === "About"
      ? routers[language].profileEditorHome()
      : routers[language].profileEditorSection(section),
  )

export const observationLogUrl = (
  language: SupportedLanguage,
  query: Partial<ObservationLogQuery> = {},
): string =>
  prefixed(
    language,
    routers[language].externalDataAdminDashboard({ ...emptyObservationLogQuery, ...query }),
  )

/** Identifies a log by its filters alone, so reading it in another language keeps it loaded. */
export const observationLogQueryKey: (query: ObservationLogQuery) => string =
  routers.pt.externalDataAdminDashboard

/** The same page in a language: what language links and redirects point to. */
export const applicationRouteUrl = (language: SupportedLanguage, route: ApplicationRoute): string =>
  ApplicationRoute.match(route, {
    Search: ({ query }) => searchUrl(language, query),
    WikiArticle: ({ kind, handle, tab }) => wikiArticleUrl(language, { kind, handle, tab }),
    WikiArticleDebug: ({ wikiArticleId }) => wikiArticleDebugUrl(language, wikiArticleId),
    Profile: ({ handle, tab }) => profileUrl(language, { handle: handle, tab }),
    Login: () => loginUrl(language),
    ProfileEditor: ({ section }) => profileEditorUrl(language, section),
    ExternalDataAdminDashboard: (log) => observationLogUrl(language, observationLogQueryOf(log)),
    NotFound: () => searchUrl(language),
  })

/** Where a path without a language goes: the same page in `language`, keeping unknown paths. */
export const languageRedirectUrl = (language: SupportedLanguage, address: string): string => {
  const url = new URL(address, "http://gororobas.test")
  const { route } = urlToLocatedRoute(address)
  return ApplicationRoute.guards.NotFound(route)
    ? prefixed(language, `${url.pathname}${url.search}`)
    : applicationRouteUrl(language, route)
}

/** The browser router tracks the localized address, including filters changed in place. */
const browserSearch = Record.fromEntries(
  Record.values(pathSlugs).flatMap(({ searchKeys, observationLogKeys }) =>
    [...Record.values(searchKeys), ...Record.values(observationLogKeys)].map(
      (key) => [key, Schema.optionalKey(Schema.String)] as const,
    ),
  ),
)

export const BrowserRoutes = Route.union({
  Page: Route.make("/*", { search: browserSearch }),
})
