import { Schema, SchemaGetter } from "effect"

import { PersonId } from "../common/ids.js"

export const LoroDocUpdate = Schema.Uint8Array.pipe(Schema.brand("LoroCrdtUpdateEncoded"))
export type LoroDocUpdate = typeof LoroDocUpdate.Type

export const LoroDocUpdateBase64 = Schema.Uint8ArrayFromBase64.pipe(
  Schema.decodeTo(LoroDocUpdate, {
    decode: SchemaGetter.transform((bytes) => Schema.decodeSync(LoroDocUpdate)(bytes)),
    encode: SchemaGetter.transform((update) => new Uint8Array(update)),
  }),
)

export type LoroDocUpdateBase64 = typeof LoroDocUpdateBase64.Type

export const LoroDocSnapshot = Schema.Uint8Array.pipe(Schema.brand("LoroDocSnapshotEncoded"))
export type LoroDocSnapshot = typeof LoroDocSnapshot.Type

export const LoroDocFrontier = Schema.Array(
  Schema.Struct({
    peer: Schema.TemplateLiteral([Schema.Finite]),
    counter: Schema.Finite,
  }),
).pipe(Schema.brand("LoroDocFrontier"))

export type LoroDocFrontier = typeof LoroDocFrontier.Type

export const HumanCommit = Schema.TaggedStruct("HumanCommit", {
  personId: PersonId,
})
export type HumanCommit = typeof HumanCommit.Type

export const SystemCommit = Schema.TaggedStruct("SystemCommit", {
  workflowName: Schema.String,
  workflowVersion: Schema.String,
  /** The model that produced the change, for workflows that use one. */
  model: Schema.optionalKey(Schema.String),
})

export type SystemCommit = typeof SystemCommit.Type

export const CrdtCommit = Schema.Union([HumanCommit, SystemCommit])
export type CrdtCommit = typeof CrdtCommit.Type

export const CrdtCommitEncoded = Schema.fromJsonString(CrdtCommit)
