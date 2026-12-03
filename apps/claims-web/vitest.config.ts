import { mergeConfig, type ViteUserConfigExport } from "vitest/config"

import shared from "../../vitest.shared.js"
import { pleatEffectUiAliases } from "./vite.config.js"

const config: ViteUserConfigExport = {
  resolve: { alias: pleatEffectUiAliases },
  test: {
    environment: "happy-dom",
  },
}

export default mergeConfig(shared, config)
