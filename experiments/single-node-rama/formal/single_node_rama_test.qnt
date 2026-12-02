// -*- mode: Bluespec; -*-
//
// Deterministic and scenario tests for Single-Node Rama Engine (single_node_rama.qnt).
// Run with: quint test experiments/single-node-rama/formal/single_node_rama_test.qnt

module single_node_rama_test {
  import single_node_rama_types.* from "./single_node_rama"
  import single_node_rama_spec(
    MAX_EVENTS = 6,
    MAX_ALLOWANCE = 1,
    MAX_OFFSET_GAP = 2,
    CLIENT_CMD_IDS = Set("c1", "c2", "c3", "c4")
  ).* from "./single_node_rama"

  // Verify constant assumptions explicitly (Quint `assume` is not enforced at runtime).
  run assumptionsTest =
    init.expect(ASSUMPTIONS_OK)

  // Happy path: append DATA with ack, stage + commit microbatch, resolve ack waiter.
  run happyPathCommitAndAckTest =
    init
      .then(appendNewData("c1", PayloadAdd1, true, 1))
      .expect(and {
        invAll,
        state.ackWaiters.get("c1").status == AckWaiting,
        state.ackWaiters.get("c1").offset == 1,
      })
      .then(resolveAckWaiter("c1").fail())
      .then(beginMicrobatch(1))
      .then(commitMicrobatch)
      .expect(and {
        invAll,
        state.committedOffset == 1,
        state.committedState.total == 1,
        state.outbox.size() == 1,
      })
      .then(resolveAckWaiter("c1"))
      .expect(and {
        invAll,
        state.ackWaiters.get("c1").status == Acked,
      })

  // CommandId idempotency vs conflicting payload rejection.
  run idempotentAndConflictingRetryTest =
    init
      .then(appendNewData("c1", PayloadAdd1, false, 1))
      .then(appendIdempotentRetry("c1", PayloadAdd1))
      .expect(and {
        invAll,
        state.depot.length() == 1,
        state.idempotentRetryCount == 1,
      })
      .then(appendConflictingRetry("c1", PayloadAdd2))
      .expect(and {
        invAll,
        state.depot.length() == 1,
        state.conflictRejectedCount == 1,
      })
      .then(appendNewData("c1", PayloadAdd2, false, 1).fail())

  // Pre-commit crash rolls back staged PState and emits zero phantom workflow triggers.
  run crashBeforeCommitNoPhantomTriggersTest =
    init
      .then(appendNewData("c1", PayloadAdd2, true, 1))
      .then(beginMicrobatch(1))
      .expect(and {
        invAll,
        state.staged.active,
        state.outbox.size() == 0,
      })
      .then(crashMicrobatch)
      .expect(and {
        invAll,
        not(state.staged.active),
        state.committedOffset == 0,
        state.committedState.total == 0,
        state.outbox.size() == 0,
        state.crashCount == 1,
      })
      .then(resolveAckWaiter("c1").fail())

  // Unified write serialization: while GuardedVouchLock is held, concurrent BLOCK is blocked.
  // Once BLOCK is appended and committed, GuardedVouch is permanently disabled.
  run unifiedWriteLockPreventsToctouTest =
    init
      .then(beginGuardedVouch("c1"))
      .expect(invAll)
      .then(appendBlock("c2", 1).fail())
      .then(appendNewData("c2", PayloadAdd1, false, 1).fail())
      .then(commitGuardedVouch(1))
      .expect(and {
        invAll,
        state.writeLock == WriteUnlocked,
        state.depot.length() == 1,
      })
      .then(beginMicrobatch(1))
      .then(commitMicrobatch)
      .expect(and {
        invAll,
        state.committedState.vouches == 1,
      })
      // Allowance (MAX_ALLOWANCE = 1) is exhausted: second guarded vouch is disabled.
      .then(beginGuardedVouch("c2").fail())
      .then(appendBlock("c2", 2))
      .then(beginMicrobatch(3))
      .then(commitMicrobatch)
      .expect(and {
        invAll,
        state.committedState.blocked,
      })
      .then(beginGuardedVouch("c3").fail())

  // Gap-safe bounded rebuild: offsets have AUTOINCREMENT gaps (2, 4, 6),
  // rebuild freezes targetOffset = 4, live commits advance to 6, rebuild stops strictly at 4
  // and emits zero triggers.
  run gapSafeBoundedRebuildTest =
    init
      .then(appendNewData("c1", PayloadAdd1, false, 2))
      .then(appendNewData("c2", PayloadAdd2, false, 2))
      .then(beginMicrobatch(4))
      .then(commitMicrobatch)
      .expect(and {
        invAll,
        state.committedOffset == 4,
        state.committedState.total == 3,
        state.outbox.size() == 2,
      })
      .then(startRebuild)
      .expect(and {
        invAll,
        state.rebuild.active,
        state.rebuild.targetOffset == 4,
      })
      // Live commit advances depot and committedOffset to 6 while rebuild is active.
      .then(appendNewData("c3", PayloadAdd2, false, 2))
      .then(beginMicrobatch(6))
      .then(commitMicrobatch)
      .expect(and {
        invAll,
        state.committedOffset == 6,
        state.committedState.total == 5,
        state.outbox.size() == 3,
      })
      // Rebuild MUST NOT step past targetOffset = 4!
      .then(stepRebuild(6).fail())
      .then(stepRebuild(2))
      .then(stepRebuild(4))
      .expect(and {
        invAll,
        state.rebuild.cursor == 4,
        state.rebuild.rebuilt.total == 3,
        state.outbox.size() == 3,
      })
      .then(completeRebuild)
      .expect(and {
        invAll,
        not(state.rebuild.active),
        state.rebuildCompletedCount == 1,
      })

  // Poison record quarantine: bad payload is quarantined without halting adjacent valid data
  // or corrupting derived state.
  run poisonRecordQuarantineAllowsProgressTest =
    init
      .then(appendNewData("c1", PayloadAdd1, false, 1))
      .then(appendPoison("c2", 2))
      .then(appendNewData("c3", PayloadAdd2, false, 1))
      .then(beginMicrobatch(4))
      .then(commitMicrobatch)
      .expect(and {
        invAll,
        state.committedOffset == 4,
        state.committedState.total == 3,
        state.poisoned == Set(3),
        state.outbox.size() == 2,
      })

  // Transactional outbox trigger executes at most once and appends TRIGGER_RESULT idempotently.
  run triggerExecutionIdempotencyTest = {
    val intent: OutboxIntent = { offset: 1, payload: PayloadAdd1 }
    init
      .then(appendNewData("c1", PayloadAdd1, false, 1))
      .then(beginMicrobatch(1))
      .then(commitMicrobatch)
      .then(executeTrigger(intent, 1))
      .expect(and {
        invAll,
        state.executedTriggers == Set(intent),
        state.depot.length() == 2,
      })
      // Re-executing the same outbox intent is disabled.
      .then(executeTrigger(intent, 1).fail())
      .then(beginMicrobatch(2))
      .then(commitMicrobatch)
      .expect(and {
        invAll,
        state.committedState.total == 11,
      })
  }
}
