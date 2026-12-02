import { IdGen } from "@gororobas/domain"
import { Array as EffectArray, Layer } from "effect"

const generateUuidV7 = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  // oxlint-disable-next-line effect/use-clock-service -- IdGen.generate is synchronous; epoch milliseconds are required by RFC 9562 UUIDv7.
  const nowBigInt = BigInt(Date.now())

  bytes[0] = Number((nowBigInt >> 40n) & 0xffn)
  bytes[1] = Number((nowBigInt >> 32n) & 0xffn)
  bytes[2] = Number((nowBigInt >> 24n) & 0xffn)
  bytes[3] = Number((nowBigInt >> 16n) & 0xffn)
  bytes[4] = Number((nowBigInt >> 8n) & 0xffn)
  bytes[5] = Number(nowBigInt & 0xffn)
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex = EffectArray.map(EffectArray.fromIterable(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const IdGenLive = Layer.succeed(IdGen, {
  generate: generateUuidV7,
})
