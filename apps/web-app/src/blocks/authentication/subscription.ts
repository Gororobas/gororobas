import { Effect } from "effect"
import { Stream } from "effect"
import { Subscription } from "effect/ui"

import { SessionAccess, sessionStorageKey } from "../../session-access"
import { AuthenticationDefinition } from "./definition"
import { Message } from "./message"

export const subscriptions = AuthenticationDefinition.subscriptions(() => [
  Subscription.make(
    "WatchSessionAccess",
    Stream.unwrap(
      Effect.gen(function* () {
        const access = yield* SessionAccess

        return access.changes.pipe(Stream.map((state) => Message.ChangedSessionAccess({ state })))
      }),
    ),
  ),
  Subscription.make(
    "WatchAccountSwitches",
    Stream.unwrap(
      Effect.gen(function* () {
        const access = yield* SessionAccess

        return access.switchedAccounts.pipe(Stream.map(() => Message.SwitchedAccount()))
      }),
    ),
  ),
  Subscription.make(
    "WatchConnection",
    Stream.merge(
      Stream.fromEventListener(window, "online"),
      Stream.fromEventListener(window, "offline"),
    ).pipe(
      Stream.merge(
        Stream.fromEventListener<StorageEvent>(window, "storage").pipe(
          Stream.filter((event) => event.key === sessionStorageKey || event.key === null),
        ),
      ),
      Stream.merge(Stream.fromEventListener(window, "focus")),
      Stream.map(() => Message.ChangedConnection()),
    ),
  ),
])
