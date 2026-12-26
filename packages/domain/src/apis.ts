import { HttpApi } from "effect/http-api"

import { ApiAuthentication } from "./authentication/middleware.js"
import { MediaAssetsApi } from "./media-assets/api.js"
import { PlacesApiGroup } from "./places/api.js"

export const GororobasApi = HttpApi.make("GororobasApi")
  .add(PlacesApiGroup)
  .add(MediaAssetsApi)
  .middleware(ApiAuthentication)
