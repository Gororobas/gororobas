import { Match, Schema, SchemaAST } from "effect"

import { WikiEntityKind } from "../common/enums.js"
import { WikiEntityId } from "../common/ids.js"

/** Where a claim points at a wiki entity. `path` names the field: `entityId`, `location.entityId`, `entityIds[]`. */
export interface EntityReference {
  readonly entityId: WikiEntityId
  readonly kinds: ReadonlyArray<WikiEntityKind>
  readonly path: string
}

const JsonObject = Schema.Record(Schema.String, Schema.Json)
const JsonArray = Schema.Array(Schema.Json)

/**
 * Finds every `WikiEntityReference` in a value by walking its schema. Walks the JSON encoding,
 * the shape claims are stored in, where sets and options are plain arrays and nulls.
 */
export function collectEntityReferences<S extends Schema.Codec<unknown, unknown>>(
  schema: S,
  value: S["Type"],
): ReadonlyArray<EntityReference> {
  const codec = Schema.toCodecJson(schema)

  return collect({
    ast: SchemaAST.toEncoded(codec.ast),
    json: Schema.encodeSync(codec)(value),
    path: "",
  })
}

function collect({
  ast,
  json,
  path,
}: {
  ast: SchemaAST.AST
  json: Schema.Json
  path: string
}): ReadonlyArray<EntityReference> {
  const kinds = SchemaAST.resolve(ast)?.wikiEntityReferenceKinds
  if (kinds !== undefined) {
    return Schema.is(WikiEntityId)(json) ? [{ entityId: json, kinds, path }] : []
  }

  return Match.value(ast).pipe(
    Match.tag("Objects", (objects) =>
      Schema.is(JsonObject)(json)
        ? objects.propertySignatures.flatMap((property) => {
            const name = String(property.name)
            const propertyValue = json[name]

            return propertyValue === undefined
              ? []
              : collect({
                  ast: property.type,
                  json: propertyValue,
                  path: path === "" ? name : `${path}.${name}`,
                })
          })
        : [],
    ),
    Match.tag("Arrays", (arrays) =>
      Schema.is(JsonArray)(json)
        ? json.flatMap((item, index) => {
            const itemAst = arrays.elements[index] ?? arrays.rest[0]
            return itemAst === undefined
              ? []
              : collect({ ast: itemAst, json: item, path: `${path}[]` })
          })
        : [],
    ),
    Match.tag("Union", (union) => {
      // shortcut: picks the first member the value matches, as decoding does; fine while members don't overlap in shape
      const member = union.types.find((type) => Schema.is(Schema.make(type))(json))
      return member === undefined ? [] : collect({ ast: member, json, path })
    }),
    Match.tag("Suspend", (suspend) => collect({ ast: suspend.thunk(), json, path })),
    Match.orElse(() => []),
  )
}
