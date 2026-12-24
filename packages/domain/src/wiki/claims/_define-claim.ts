import { Schema, SchemaAST } from "effect"
import { Struct } from "effect/Schema"

/**
 * @todo this is a placeholder, what do we need from the final schema?
 */
export function defineClaim<
  const Tag extends SchemaAST.LiteralValue,
  const Fields extends Struct.Fields,
>(props: { id: Tag; fields: Fields; version: number }) {
  return Schema.TaggedStruct(props.id, props.fields)
}
