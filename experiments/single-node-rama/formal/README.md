# Formal Specifications (`experiments/single-node-rama/formal/`)

This directory holds executable **Quint** specifications for the Single-Node Rama engine and the Gororobas Wiki Projections domain.

> **Status of legacy TLA+ files:** `SingleNodeRama.tla`, `SingleNodeRama.cfg`, `WikiDomain.tla`, and `WikiDomain.cfg` are retained untouched as historical references from the initial TLC proof spike. The Quint specifications below supersede them and close the architectural review gaps identified during the audit.

---

## Specifications Overview

### 1. Single-Node Rama Engine

- **Main spec:** [`single_node_rama.qnt`](./single_node_rama.qnt) (`module single_node_rama_types`, parametric `module single_node_rama_spec`, concrete instance `module single_node_rama`)
- **Tests:** [`single_node_rama_test.qnt`](./single_node_rama_test.qnt) (`module single_node_rama_test`)

#### What it covers

- **Constants (`single_node_rama` default instantiation):** `MAX_EVENTS = 6`, `MAX_ALLOWANCE = 1`, `MAX_OFFSET_GAP = 2`, `CLIENT_CMD_IDS = Set("c1", "c2", "c3", "c4")`. Checked by `assumptionsTest`.
- **Unified write serialization (P0 fix):** Plain appends (`appendNewData`, `appendBlock`, `appendPoison`, `executeTrigger`) and two-phase guarded commands (`beginGuardedVouch` / `commitGuardedVouch` / `abortGuardedVouch`) share a single `writeLock`. A concurrent `BLOCK` cannot slip between a guarded command's catch-up/check and its `VOUCH` append.
- **Gap-safe bounded generation rebuild (P0 fix):** Every depot append advances the offset by `gap` in `1..MAX_OFFSET_GAP` (modeling SQLite `AUTOINCREMENT` gaps after rolled-back inserts). `startRebuild` freezes `targetOffset = committedOffset`, and `stepRebuild` strictly enforces `offset <= targetOffset` so concurrent live commits never cause over-replay.
- **Poison record quarantine (P0 fix):** Corrupt payloads (`KindPoison`) are quarantined into `state.poisoned` on microbatch commit without halting unrelated records, emitting triggers, or corrupting derived PStates.
- **Exact-once microbatch commit, crash rollback, ack linearizability, and transactional `effect/workflow` outbox:** Staged mutations, intents, and poison quarantines vanish atomically on `crashMicrobatch`; `ackWaiters` resolve only when `committedOffset >= waiter.offset`; outbox intents execute at most once via structured `TriggerCmd(offset)` IDs and are strictly suppressed during rebuilds.

#### Invariants (`single_node_rama.qnt`)

| Quint `val` | TLA+ counterpart | Safety property |
| --- | --- | --- |
| `invCommittedOffsetValid` | `InvCommittedOffsetValid` | Offsets strictly increase; `committedOffset` is `0` or an existing depot offset `<= headOffset`. |
| `invReplayEquivalence` | `InvReplayEquivalence` | `committedState == pureReplayUpTo(depot, committedOffset)` at every step. |
| `invNoDuplicateCommandIds` | `InvNoDuplicateCommandIds` | No two depot records share a `CommandId`. |
| `invAckLinearizability` | `InvAckLinearizability` | Every `Acked` waiter satisfies `committedOffset >= waiter.offset`. |
| `invNoPhantomTriggers` | `InvNoPhantomTriggers` | `outbox` equals committed `KindData` intents exactly; `executedTriggers` is a subset of `outbox`; no uncommitted offset ever leaks. |
| `invRebuildSafeAndEquivalent` | `InvRebuildMatchesCommitted` | Active rebuild satisfies `cursor <= targetOffset <= committedOffset` and matches `pureReplayUpTo(depot, cursor)`. |
| `invGuardedCommandSafety` | `InvGuardedCommandSafety` | Total `Vouch` records `<= MAX_ALLOWANCE`, every `Vouch` precedes every `Block`, and held `GuardedVouchLock` invariants hold. |
| `invPoisonQuarantineSafe` | *(new for P0 fix)* | `state.poisoned` equals the exact set of committed `KindPoison` offsets. |
| `invAll` | *(conjunction)* | Conjunction of all 8 invariants above. |

#### Witnesses (`single_node_rama.qnt`)

Added for simulation reachability coverage (not present in TLA+):

| Witness | Confirms reachability of |
| --- | --- |
| `witnessDataAppended` | `appendNewData` |
| `witnessBlockAppended` | `appendBlock` |
| `witnessPoisonQuarantined` | `appendPoison` + `commitMicrobatch` |
| `witnessConflictRejected` | `appendConflictingRetry` |
| `witnessIdempotentRetry` | `appendIdempotentRetry` |
| `witnessGuardedVouchCommitted` | `beginGuardedVouch` + `commitGuardedVouch` |
| `witnessMicrobatchCommitted` | `beginMicrobatch` + `commitMicrobatch` |
| `witnessMicrobatchCrashed` | `crashMicrobatch` |
| `witnessAckResolved` | `resolveAckWaiter` |
| `witnessTriggerExecuted` | `executeTrigger` |
| `witnessRebuildCompleted` | `startRebuild` + `stepRebuild` + `completeRebuild` |
| `witnessOffsetGapObserved` | `gap > 1` SQLite `AUTOINCREMENT` gap handling |

#### What `single_node_rama.qnt` intentionally does NOT cover

- Multi-stage DAG scheduling, dirty-key fan-out, and per-stage read/write isolation (tested via PBT + DST in TypeScript, and bridged in P2 via ITF trace replay).
- SQLite WAL/locking mechanics, OS filesystem crashes, and connection pool concurrency.
- Schema version upcasting and blue/green SQLite generation table retention/GC.
- Liveness properties (eventual drain under weak fairness).

---

### 2. Gororobas Wiki Projections Domain

- **Main spec:** [`wiki_domain.qnt`](./wiki_domain.qnt) (`module wiki_domain_types`, parametric `module wiki_domain_spec`, concrete instance `module wiki_domain`)
- **Tests:** [`wiki_domain_test.qnt`](./wiki_domain_test.qnt) (`module wiki_domain_test`)

#### What it covers

- **Constants (`wiki_domain` default instantiation):** `MAX_STEPS = 8`. Checked by `assumptionsTest`.
- **Person standing & lossless reversibility:** `StandingUnvouched` / `StandingVouched` / `StandingBlocked` across vouches, withdrawals, revocations, blocks, and unblocks without deleting raw claims.
- **Scoped `settledReasons` without blocked-reporter inoculation (review gap fix):** `EvReportSettled` records the explicit `reportIds` settled; `settledReasons` includes only reasons from reports in `latestVerdict.reportIds` whose reporter is currently not `StandingBlocked`.
- **Unified claim visibility for external provider names (review gap fix):** Both `publicHeightContributors` and `publicArticleNames` (including `TargetExtName`) filter through `targetVisibility`.
- **`PRIVATE` profile context privacy (review gap fix):** `affinityVisibleContexts(events, viewer)` withholds `CtxPrivate` contexts from every viewer except their owner while keeping the underlying height claim visible.
- **Exclusive external ID ownership & conflict handover:** `IdApproved` beats `IdPending`, ties break deterministically by earliest approval/submission index, and conflicts partition `eligibleIdArticles` with zero overlap.

#### Invariants (`wiki_domain.qnt`)

| Quint `val` | TLA+ counterpart | Safety property |
| --- | --- | --- |
| `invStandingGating` | `InvStandingGating` | Non-vouched Alice never contributes to public heights, public article names, or external ID selection. |
| `invConductAndCensorHiding` | `InvConductAndCensorHiding` | Targets hidden by open conduct report or `VerdictCensor` never appear in `publicHeightContributors` or `publicArticleNames` (including external names). |
| `invQualityDoesNotHide` | `InvQualityDoesNotHide` | `VisUnderReview` alone never hides an eligible height or article name claim. |
| `invEvidenceRetained` | `InvEvidenceRetained` | Recorded height and name claims are never lost from the log. |
| `invNoBlockedReporterInoculation` | `InvBlockedReporterIgnored` (strengthened) | Open reports never include a blocked reporter, and every reason in `settledReasons` is backed by a non-blocked reporter's report in `latestVerdict.reportIds`. |
| `invPrivateContextPrivacy` | *(new for review gap)* | No viewer sees another person's `CtxPrivate` profile context in affinity calculations. |
| `invExclusiveTaxonOwnership` | `InvExclusiveTaxonOwnership` | Winner and conflicts partition `eligibleIdArticles`, with `IdApproved` always beating `IdPending`. |
| `invAll` | *(conjunction)* | Conjunction of all 7 invariants above. |

#### Witnesses (`wiki_domain.qnt`)

| Witness | Confirms reachability of |
| --- | --- |
| `witnessAliceVouched` | `vouchAlice` reaching `StandingVouched` |
| `witnessAliceBlocked` | `decideStanding(PersonAlice, DecisionBlock)` |
| `witnessPublicAliceHeight` | Vouched Alice contributing to `publicHeightContributors` |
| `witnessExternalNameHiddenByReport` | External name hidden immediately by a conduct report |
| `witnessQualityUnderReviewVisible` | Quality report producing `VisUnderReview` |
| `witnessVerdictCensorReached` | `settleReport(..., VerdictCensor)` hiding a target |
| `witnessPrivateContextProtected` | `CtxPrivate` visible to Alice and withheld from Reader |
| `witnessTaxonConflictReached` | Concurrent competing ID claims producing a non-empty conflict set |

#### What `wiki_domain.qnt` intentionally does NOT cover

- Incremental per-key retraction mechanics across multiple articles (covered by TypeScript PBT and DST).
- Numeric distance math and human-readable text formatting in read-time affinity explanations (`src/wiki/logic/affinity.ts`).
- Multi-voucher accountability cutoffs and sliding time windows (planned with Tick Depots in P2).
- GBIF occurrence aggregation and Loro rich-text CRDT snapshot projections.

---

## Running Verification Locally

Install Quint (`npm install -g @informalsystems/quint` or `pnpm dlx @informalsystems/quint`), then run from the repository root:

```sh
# 1. Typecheck all Quint files
quint typecheck experiments/single-node-rama/formal/single_node_rama.qnt
quint typecheck experiments/single-node-rama/formal/single_node_rama_test.qnt
quint typecheck experiments/single-node-rama/formal/wiki_domain.qnt
quint typecheck experiments/single-node-rama/formal/wiki_domain_test.qnt

# 2. Run deterministic scenario and assumption tests
quint test experiments/single-node-rama/formal/single_node_rama_test.qnt --main single_node_rama_test
quint test experiments/single-node-rama/formal/wiki_domain_test.qnt --main wiki_domain_test

# 3. Simulate invariants and check all witnesses (Single-Node Rama engine)
quint run experiments/single-node-rama/formal/single_node_rama.qnt \
  --main single_node_rama \
  --invariant invAll \
  --witnesses witnessDataAppended witnessBlockAppended witnessPoisonQuarantined \
              witnessConflictRejected witnessIdempotentRetry witnessGuardedVouchCommitted \
              witnessMicrobatchCommitted witnessMicrobatchCrashed witnessAckResolved \
              witnessTriggerExecuted witnessRebuildCompleted witnessOffsetGapObserved \
  --max-samples 5000 \
  --max-steps 25

# 4. Simulate invariants and check all witnesses (Wiki domain)
quint run experiments/single-node-rama/formal/wiki_domain.qnt \
  --main wiki_domain \
  --invariant invAll \
  --witnesses witnessAliceVouched witnessAliceBlocked witnessPublicAliceHeight \
              witnessExternalNameHiddenByReport witnessQualityUnderReviewVisible \
              witnessVerdictCensorReached witnessPrivateContextProtected \
              witnessTaxonConflictReached \
  --max-samples 5000 \
  --max-steps 15
```

> **Sandbox note:** The `quint` CLI binary is not installed in this agent sandbox (`which quint` returned not found), so runtime simulation output has not yet been recorded here. Every file was audited line by line against `.agents/skills/quint-lang/guidelines/constraints.md` and `patterns.md`. Once `quint` is available in CI or locally, run the commands above and record the dated results below.

## When to Update These Specs

The Quint specs are the behavioral ground truth. Before changing commit semantics, write serialization, rebuild boundaries, standing rules, report settlement, or context privacy in `src/rama/` or `src/wiki/`, update the corresponding `.qnt` spec and `*_test.qnt` first and verify with `quint test` and `quint run`.
