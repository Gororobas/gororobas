import { When } from "@pleat/core"

export const breakpoint = {
  sm: When.minWidth("40rem"),
  md: When.minWidth("48rem"),
  lg: When.minWidth("64rem"),
} as const
