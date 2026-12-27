import { describe, expect, it } from "@effect/vitest"
import { Array as EffectArray, Effect, Option, Order, Predicate, Record, Schema } from "effect"
import * as Arbitrary from "effect/Arbitrary"

import { ContentLanguage } from "../common/content-language.js"
import { WikiEntityId } from "../common/ids.js"
import { assertPropertyEffect } from "../testing.js"
import { Claim } from "./claims/index.js"
import { NameClaim } from "./claims/name-claim.js"
import { collectEntityReferences } from "./collect-entity-references.js"
import { WikiEntityIdByKind } from "./entity-references.js"

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const JsonObject = Schema.Record(Schema.String, Schema.Json)
type JsonObject = typeof JsonObject.Type

/** Every UUID in a JSON value, found without the schema. Profile references aren't wiki entities. */
const uuidsIn = (json: Schema.Json): ReadonlyArray<string> => {
  if (Schema.is(Schema.String)(json)) return UUID_V7.test(json) ? [json] : []

  if (Schema.is(Schema.Array(Schema.Json))(json)) return json.flatMap(uuidsIn)

  if (Schema.is(JsonObject)(json)) {
    const object: JsonObject = json

    return Predicate.isTagged(object, "PROFILE_REFERENCE")
      ? []
      : Record.values(object).flatMap(uuidsIn)
  }

  return []
}

const sorted = (values: ReadonlyArray<string>) => EffectArray.sort(values, Order.String)

describe("collectEntityReferences", () => {
  it.effect("finds every entity a claim points at, wherever its schema nests it", () =>
    assertPropertyEffect({
      arbitrary: Arbitrary.schema(Claim),
      options: { runs: 500 },
      predicate: (claim) =>
        Effect.gen(function* () {
          const references = collectEntityReferences(Claim, claim)
          const json = yield* Schema.encodeEffect(Schema.toCodecJson(Claim))(claim)
          // A claim's media asset is the only UUID in a claim that isn't a wiki entity.
          const mediaAssetIds: ReadonlyArray<string> = Predicate.isTagged(claim, "MediaClaim")
            ? [claim.value]
            : []
          const expected = uuidsIn(json).filter((uuid) => !mediaAssetIds.includes(uuid))

          return (
            JSON.stringify(sorted(references.map((reference) => reference.entityId))) ===
            JSON.stringify(sorted(expected))
          )
        }),
    }),
  )

  it("names each reference by the field it was found in, with its kinds", () => {
    const entity = WikiEntityIdByKind.PLANT.make("01900000-0000-7000-8000-000000000001")
    const teacher = WikiEntityId.make("01900000-0000-7000-8000-000000000002")
    const place = WikiEntityId.make("01900000-0000-7000-8000-000000000003")

    const references = collectEntityReferences(
      NameClaim,
      NameClaim.make({
        entityId: entity,
        value: "mandioca",
        language: ContentLanguage.make("pt-BR"),
        grammaticalGender: Option.none(),
        note: Option.none(),
        location: Option.some({
          _tag: "WIKI_ENTITY_REFERENCE",
          entityId: WikiEntityIdByKind.PLACE.make(place),
        }),
        source: Option.some({
          _tag: "TAUGHT_BY",
          value: {
            _tag: "WIKI_ENTITY_REFERENCE",
            entityId: WikiEntityIdByKind.NOTEWORTHY_PERSON.make(teacher),
          },
        }),
      }),
    )

    expect(
      references.map(({ path, entityId, kinds }) => ({
        path,
        entityId,
        kinds,
      })),
    ).toEqual([
      {
        path: "entityId",
        entityId: entity,
        kinds: expect.arrayContaining(["PLANT"]),
      },
      { path: "location.entityId", entityId: place, kinds: ["PLACE"] },
      {
        path: "source.value.entityId",
        entityId: teacher,
        kinds: ["NOTEWORTHY_PERSON", "NOTEWORTHY_ORGANIZATION"],
      },
    ])
  })
})
