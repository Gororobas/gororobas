/** Values the platform provides about the viewport: notches and home indicators. */
export const viewport = {
  safeAreaTop: "env(safe-area-inset-top)",
  safeAreaBottom: "env(safe-area-inset-bottom)",
  drawerKeyboardInset: "var(--drawer-keyboard-inset, 0px)",
} as const
