import { Layer } from "effect"
import { Head } from "effect/ui"
import { HtmlHead } from "effect/ui/html"

import * as Authentication from "../blocks/authentication"
import * as ExternalDataAdminDashboard from "../blocks/external-data-admin-dashboard"
import * as Profile from "../blocks/profile"
import * as ProfileEditor from "../blocks/profile-editor"
import * as Search from "../blocks/search"
import * as WikiArticle from "../blocks/wiki-article"
import * as WikiArticleDebug from "../blocks/wiki-article-debug"
import { intlTags } from "../lib/language"
import { translatorFor } from "../lib/translations"
import { EffectsLayer, RememberOpenedResult, SignOutAccount } from "./command"
import { Application } from "./definition"
import { init } from "./init"
import { subscriptions } from "./subscription"
import { update } from "./update"
import { title, view } from "./view"

export const App = Application.make({
  init,
  update,
  view,
  subscriptions,
  head: ({ model }) => [
    Head.title(title(model.route, translatorFor(model.language))),
    HtmlHead.lang(intlTags[model.language]),
  ],
})

export const layer = Layer.mergeAll(
  EffectsLayer,
  SignOutAccount.layer,
  RememberOpenedResult.layer,
  Authentication.layer,
  Profile.layer,
  ProfileEditor.layer,
  Search.layer,
  WikiArticle.layer,
  WikiArticleDebug.layer,
  ExternalDataAdminDashboard.layer,
)
