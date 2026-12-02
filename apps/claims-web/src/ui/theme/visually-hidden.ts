import { Style } from "@pleat/core"

export const visuallyHiddenStyle = Style.make({
  position: "absolute",
  inlineSize: "1px",
  blockSize: "1px",
  padding: 0,
  // oxlint-disable-next-line design-system/require-pleat-space-tokens -- Standard accessibility visual clip pattern.
  margin: "-1px",
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  borderWidth: 0,
})
