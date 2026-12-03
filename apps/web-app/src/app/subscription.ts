import { Effect, Stream } from "effect"
import { Router, Subscription } from "effect/ui"
import { HtmlSubscription } from "effect/ui/html"

import { SessionAccess } from "../session-access"
import { Application } from "./definition"
import { Message } from "./message"

export const subscriptions = Application.subscriptions(() => [
  Subscription.make(
    "Location",
    Stream.unwrap(
      Effect.map(Router.Router, (router) =>
        router.changes.pipe(
          // A sign-in proof can only be read from the browser by the authentication command.
          Stream.map(({ url, action }) =>
            Message.ChangedUrl({ url, followedLink: action === "push" }),
          ),
        ),
      ),
    ),
  ),
  Subscription.make(
    "Session",
    Stream.unwrap(
      Effect.map(SessionAccess, (access) =>
        access.changes.pipe(Stream.map((state) => Message.ChangedSession({ state }))),
      ),
    ),
  ),
  HtmlSubscription.shortcuts(
    ["k", "l"].map((key) => ({
      key,
      mod: true,
      whileTyping: true,
      message: Message.PressedSearchShortcut(),
    })),
  ),
])
