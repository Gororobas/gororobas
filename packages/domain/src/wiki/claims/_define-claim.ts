import { Schema, SchemaAST } from "effect"
import { Struct } from "effect/Schema"

import { WikiEntityKind } from "../../common/enums.js"

/** @todo a placeholder for no */
export function defineClaim<
  const Tag extends SchemaAST.LiteralValue,
  const Fields extends Struct.Fields,
>(props: {
  tag: Tag
  fields: Fields
  applicableKinds: readonly WikiEntityKind[]
  version: number
}) {
  return Schema.TaggedStruct(props.tag, props.fields)
}
