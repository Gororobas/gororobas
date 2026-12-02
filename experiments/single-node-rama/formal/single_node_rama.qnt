// -*- mode: Bluespec; -*-
//
// Formal Quint specification of the Single-Node Rama Engine on Effect + Turso.
//
// Supersedes SingleNodeRama.tla and incorporates the P0 architectural fixes:
// 1. Unified write serialization (plain appends and guarded commands share a write lock
//    so a concurrent BLOCK cannot slip between catch-up/check and VOUCH append)
// 2. Gap-safe bounded rebuild (depot offsets allow SQLite AUTOINCREMENT gaps and rebuild
//    strictly enforces offset <= targetOffset so live commits never over-replay)
// 3. Poison record quarantine (corrupt payloads move to poisoned without halting progress
//    or corrupting committed PStates)
// 4. Exact-once microbatch commit, pre-commit crash rollback, ack linearizability, and
//    transactional effect/workflow outbox (no phantom workflows on crash; strict suppression
//    during rebuilds)

module single_node_rama_types {
  type CommandId =
    | ClientCmd(str)
    | TriggerCmd(int)

  type RecordKind =
    | KindData
    | KindBlock
    | KindVouch
    | KindTriggerResult
    | KindPoison

  type RecordPayload =
    | PayloadAdd1
    | PayloadAdd2
    | PayloadBlock
    | PayloadVouch
    | PayloadTriggerResult
    | PayloadCorrupt

  type DepotRecord = {
    offset: int,
    cmdId: CommandId,
    kind: RecordKind,
    payload: RecordPayload,
  }

  type DerivedState = {
    total: int,
    blocked: bool,
    vouches: int,
    triggerSeq: int,
  }

  type OutboxIntent = {
    offset: int,
    payload: RecordPayload,
  }

  type StagedBatch = {
    active: bool,
    endOffset: int,
    nextState: DerivedState,
    newIntents: Set[OutboxIntent],
    newPoisoned: Set[int],
  }

  type AckStatus =
    | AckIdle
    | AckWaiting
    | Acked

  type AckWaiter = {
    status: AckStatus,
    offset: int,
  }

  type RebuildState = {
    active: bool,
    targetOffset: int,
    cursor: int,
    rebuilt: DerivedState,
  }

  type WriteLock =
    | WriteUnlocked
    | GuardedVouchLock({ cmdId: str, checkedOffset: int })

  type State = {
    depot: List[DepotRecord],
    committedOffset: int,
    committedState: DerivedState,
    staged: StagedBatch,
    outbox: Set[OutboxIntent],
    executedTriggers: Set[OutboxIntent],
    poisoned: Set[int],
    ackWaiters: str -> AckWaiter,
    rebuild: RebuildState,
    writeLock: WriteLock,
    conflictRejectedCount: int,
    idempotentRetryCount: int,
    crashCount: int,
    rebuildCompletedCount: int,
  }
}

module single_node_rama_spec {
  import single_node_rama_types.*

  // ==================== Constants ====================

  const MAX_EVENTS: int
  const MAX_ALLOWANCE: int
  const MAX_OFFSET_GAP: int
  const CLIENT_CMD_IDS: Set[str]

  pure val ASSUMPTIONS_OK: bool = and {
    MAX_EVENTS >= 4,
    MAX_ALLOWANCE >= 1,
    MAX_OFFSET_GAP >= 1,
    CLIENT_CMD_IDS.size() >= 3,
  }

  pure val DATA_PAYLOADS: Set[RecordPayload] = Set(PayloadAdd1, PayloadAdd2)

  pure val EMPTY_DERIVED_STATE: DerivedState = {
    total: 0,
    blocked: false,
    vouches: 0,
    triggerSeq: 0,
  }

  pure val EMPTY_STAGED: StagedBatch = {
    active: false,
    endOffset: 0,
    nextState: EMPTY_DERIVED_STATE,
    newIntents: Set(),
    newPoisoned: Set(),
  }

  pure val EMPTY_REBUILD: RebuildState = {
    active: false,
    targetOffset: 0,
    cursor: 0,
    rebuilt: EMPTY_DERIVED_STATE,
  }

  pure val IDLE_WAITER: AckWaiter = {
    status: AckIdle,
    offset: 0,
  }

  // ==================== Pure Helpers ====================

  pure def headOffset(depot: List[DepotRecord]): int =
    depot.foldl(0, (_acc, rec) => rec.offset)

  pure def applyRecord(st: DerivedState, rec: DepotRecord): DerivedState =
    match rec.kind {
      | KindData =>
          if (rec.payload == PayloadAdd1)
            { ...st, total: st.total + 1, triggerSeq: st.triggerSeq + 1 }
          else
            { ...st, total: st.total + 2, triggerSeq: st.triggerSeq + 1 }
      | KindBlock =>
          { ...st, blocked: true }
      | KindVouch =>
          { ...st, vouches: st.vouches + 1 }
      | KindTriggerResult =>
          { ...st, total: st.total + 10 }
      | KindPoison =>
          st
    }

  // Pure fold over all depot records with offset <= maxOffset.
  // Gap-safe: filters by record.offset rather than assuming contiguous 1..N indices.
  pure def pureReplayUpTo(depot: List[DepotRecord], maxOffset: int): DerivedState =
    depot.foldl(EMPTY_DERIVED_STATE, (acc, rec) =>
      if (rec.offset <= maxOffset) applyRecord(acc, rec) else acc
    )

  // Collect trigger intents produced by KindData records in (startOffset, endOffset].
  pure def intentsForRange(
    depot: List[DepotRecord],
    startOffset: int,
    endOffset: int
  ): Set[OutboxIntent] = {
    val emptyIntents: Set[OutboxIntent] = Set()
    depot.foldl(emptyIntents, (acc, rec) =>
      if (rec.offset > startOffset and rec.offset <= endOffset and rec.kind == KindData)
        acc.union(Set({ offset: rec.offset, payload: rec.payload }))
      else
        acc
    )
  }

  // Collect KindPoison offsets in (startOffset, endOffset].
  pure def poisonedForRange(
    depot: List[DepotRecord],
    startOffset: int,
    endOffset: int
  ): Set[int] = {
    val emptyOffsets: Set[int] = Set()
    depot.foldl(emptyOffsets, (acc, rec) =>
      if (rec.offset > startOffset and rec.offset <= endOffset and rec.kind == KindPoison)
        acc.union(Set(rec.offset))
      else
        acc
    )
  }

  pure def hasCmdId(depot: List[DepotRecord], cid: CommandId): bool =
    depot.foldl(false, (found, rec) => found or rec.cmdId == cid)

  pure def hasMatchingDataCmd(
    depot: List[DepotRecord],
    cid: CommandId,
    payload: RecordPayload
  ): bool =
    depot.foldl(false, (found, rec) =>
      found or (rec.cmdId == cid and rec.kind == KindData and rec.payload == payload)
    )

  pure def hasConflictingDataCmd(
    depot: List[DepotRecord],
    cid: CommandId,
    payload: RecordPayload
  ): bool =
    depot.foldl(false, (found, rec) =>
      found or (rec.cmdId == cid and rec.kind == KindData and rec.payload != payload)
    )

  pure def offsetsInRange(
    depot: List[DepotRecord],
    afterOffset: int,
    upToOffset: int
  ): Set[int] = {
    val emptyOffsets: Set[int] = Set()
    depot.foldl(emptyOffsets, (acc, rec) =>
      if (rec.offset > afterOffset and rec.offset <= upToOffset)
        acc.union(Set(rec.offset))
      else
        acc
    )
  }

  pure def allOffsets(depot: List[DepotRecord]): Set[int] = {
    val emptyOffsets: Set[int] = Set()
    depot.foldl(emptyOffsets, (acc, rec) => acc.union(Set(rec.offset)))
  }

  pure def allCmdIds(depot: List[DepotRecord]): Set[CommandId] = {
    val emptyCmdIds: Set[CommandId] = Set()
    depot.foldl(emptyCmdIds, (acc, rec) => acc.union(Set(rec.cmdId)))
  }

  pure def offsetsStrictlyIncreasing(depot: List[DepotRecord]): bool = {
    val checked = depot.foldl({ ok: true, prev: 0 }, (acc, rec) => {
      ok: acc.ok and rec.offset > acc.prev,
      prev: rec.offset,
    })
    checked.ok
  }

  pure def isValidGap(gap: int, maxGap: int): bool =
    gap >= 1 and gap <= maxGap

  // ==================== Pure Guards & Transitions ====================

  // 1. Append fresh KindData record (serialized by writeLock == WriteUnlocked).
  pure def canAppendNewData(
    s: State,
    cmdId: str,
    payload: RecordPayload,
    gap: int,
    maxEvents: int,
    maxGap: int
  ): bool = and {
    s.writeLock == WriteUnlocked,
    s.depot.length() < maxEvents,
    isValidGap(gap, maxGap),
    DATA_PAYLOADS.contains(payload),
    not(hasCmdId(s.depot, ClientCmd(cmdId))),
  }

  pure def applyAppendNewData(
    s: State,
    cmdId: str,
    payload: RecordPayload,
    wantAck: bool,
    gap: int
  ): State = {
    val nextOffset = headOffset(s.depot) + gap
    val rec: DepotRecord = {
      offset: nextOffset,
      cmdId: ClientCmd(cmdId),
      kind: KindData,
      payload: payload,
    }
    val nextWaiters =
      if (wantAck)
        s.ackWaiters.put(cmdId, { status: AckWaiting, offset: nextOffset })
      else
        s.ackWaiters
    { ...s, depot: s.depot.append(rec), ackWaiters: nextWaiters }
  }

  // 2. Append KindBlock record (shares unified writeLock so it cannot race GuardedVouch).
  pure def canAppendBlock(
    s: State,
    cmdId: str,
    gap: int,
    maxEvents: int,
    maxGap: int
  ): bool = and {
    s.writeLock == WriteUnlocked,
    s.depot.length() < maxEvents,
    isValidGap(gap, maxGap),
    not(hasCmdId(s.depot, ClientCmd(cmdId))),
  }

  pure def applyAppendBlock(s: State, cmdId: str, gap: int): State = {
    val nextOffset = headOffset(s.depot) + gap
    val rec: DepotRecord = {
      offset: nextOffset,
      cmdId: ClientCmd(cmdId),
      kind: KindBlock,
      payload: PayloadBlock,
    }
    { ...s, depot: s.depot.append(rec) }
  }

  // 3. Append a poison record (corrupt payload that fails schema decoding during staging).
  pure def canAppendPoison(
    s: State,
    cmdId: str,
    gap: int,
    maxEvents: int,
    maxGap: int
  ): bool = and {
    s.writeLock == WriteUnlocked,
    s.depot.length() < maxEvents,
    isValidGap(gap, maxGap),
    not(hasCmdId(s.depot, ClientCmd(cmdId))),
  }

  pure def applyAppendPoison(s: State, cmdId: str, gap: int): State = {
    val nextOffset = headOffset(s.depot) + gap
    val rec: DepotRecord = {
      offset: nextOffset,
      cmdId: ClientCmd(cmdId),
      kind: KindPoison,
      payload: PayloadCorrupt,
    }
    { ...s, depot: s.depot.append(rec) }
  }

  // 4. Idempotent retry of an existing KindData commandId with identical payload.
  pure def canAppendIdempotentRetry(
    s: State,
    cmdId: str,
    payload: RecordPayload
  ): bool = and {
    s.writeLock == WriteUnlocked,
    s.idempotentRetryCount < 1,
    hasMatchingDataCmd(s.depot, ClientCmd(cmdId), payload),
  }

  pure def applyAppendIdempotentRetry(s: State): State =
    { ...s, idempotentRetryCount: s.idempotentRetryCount + 1 }

  // 5. Conflicting retry of an existing KindData commandId with different payload (rejected).
  pure def canAppendConflictingRetry(
    s: State,
    cmdId: str,
    payload: RecordPayload
  ): bool = and {
    s.writeLock == WriteUnlocked,
    s.conflictRejectedCount < 1,
    DATA_PAYLOADS.contains(payload),
    hasConflictingDataCmd(s.depot, ClientCmd(cmdId), payload),
  }

  pure def applyAppendConflictingRetry(s: State): State =
    { ...s, conflictRejectedCount: s.conflictRejectedCount + 1 }

  // 6. Guarded command (two-phase critical section under unified writeLock):
  //    Phase A acquires writeLock once caught up and derived-state predicate holds.
  //    Phase B appends VOUCH and releases writeLock (or aborts and releases writeLock).
  //    Because plain appends (including BLOCK) also require WriteUnlocked, no concurrent
  //    write can slip between catch-up/check and VOUCH append.
  pure def canBeginGuardedVouch(
    s: State,
    cmdId: str,
    maxEvents: int,
    maxAllowance: int
  ): bool = and {
    s.writeLock == WriteUnlocked,
    s.depot.length() < maxEvents,
    not(hasCmdId(s.depot, ClientCmd(cmdId))),
    not(s.staged.active),
    s.committedOffset == headOffset(s.depot),
    not(s.committedState.blocked),
    s.committedState.vouches < maxAllowance,
  }

  pure def applyBeginGuardedVouch(s: State, cmdId: str): State =
    {
      ...s,
      writeLock: GuardedVouchLock({
        cmdId: cmdId,
        checkedOffset: headOffset(s.depot),
      }),
    }

  pure def canCommitGuardedVouch(s: State, gap: int, maxEvents: int, maxGap: int): bool =
    match s.writeLock {
      | WriteUnlocked => false
      | GuardedVouchLock(held) => and {
          s.depot.length() < maxEvents,
          isValidGap(gap, maxGap),
          held.checkedOffset == headOffset(s.depot),
          not(hasCmdId(s.depot, ClientCmd(held.cmdId))),
        }
    }

  pure def applyCommitGuardedVouch(s: State, gap: int): State =
    match s.writeLock {
      | WriteUnlocked => s
      | GuardedVouchLock(held) => {
          val nextOffset = headOffset(s.depot) + gap
          val rec: DepotRecord = {
            offset: nextOffset,
            cmdId: ClientCmd(held.cmdId),
            kind: KindVouch,
            payload: PayloadVouch,
          }
          { ...s, depot: s.depot.append(rec), writeLock: WriteUnlocked }
        }
    }

  pure def canAbortGuardedVouch(s: State): bool =
    match s.writeLock {
      | WriteUnlocked => false
      | GuardedVouchLock(_) => true
    }

  pure def applyAbortGuardedVouch(s: State): State =
    { ...s, writeLock: WriteUnlocked }

  // 7. Microbatch staging over a bounded offset slice (committedOffset, endOffset].
  pure def canBeginMicrobatch(s: State, endOffset: int): bool = and {
    not(s.staged.active),
    offsetsInRange(s.depot, s.committedOffset, headOffset(s.depot)).contains(endOffset),
  }

  pure def applyBeginMicrobatch(s: State, endOffset: int): State = {
    val nextState = pureReplayUpTo(s.depot, endOffset)
    val newIntents = intentsForRange(s.depot, s.committedOffset, endOffset)
    val newPoisoned = poisonedForRange(s.depot, s.committedOffset, endOffset)
    {
      ...s,
      staged: {
        active: true,
        endOffset: endOffset,
        nextState: nextState,
        newIntents: newIntents,
        newPoisoned: newPoisoned,
      },
    }
  }

  // 8. Pre-commit crash: staged mutations, outbox intents, and quarantine vanish atomically.
  pure def canCrashMicrobatch(s: State): bool =
    s.staged.active

  pure def applyCrashMicrobatch(s: State): State =
    { ...s, staged: EMPTY_STAGED, crashCount: s.crashCount + 1 }

  // 9. Atomic microbatch commit: offset + derived PStates + outbox + poison quarantine.
  pure def canCommitMicrobatch(s: State): bool =
    s.staged.active

  pure def applyCommitMicrobatch(s: State): State =
    {
      ...s,
      committedOffset: s.staged.endOffset,
      committedState: s.staged.nextState,
      outbox: s.outbox.union(s.staged.newIntents),
      poisoned: s.poisoned.union(s.staged.newPoisoned),
      staged: EMPTY_STAGED,
    }

  // 10. Resolve ack-level waiter once committedOffset >= waiter.offset.
  pure def canResolveAckWaiter(s: State, cmdId: str): bool = {
    val waiter = s.ackWaiters.get(cmdId)
    and {
      waiter.status == AckWaiting,
      s.committedOffset >= waiter.offset,
    }
  }

  pure def applyResolveAckWaiter(s: State, cmdId: str): State = {
    val waiter = s.ackWaiters.get(cmdId)
    { ...s, ackWaiters: s.ackWaiters.put(cmdId, { ...waiter, status: Acked }) }
  }

  // 11. Transactional effect/workflow outbox drain (idempotent via TriggerCmd(offset)).
  pure def canExecuteTrigger(
    s: State,
    intent: OutboxIntent,
    gap: int,
    maxEvents: int,
    maxGap: int
  ): bool = and {
    s.writeLock == WriteUnlocked,
    s.outbox.contains(intent),
    not(s.executedTriggers.contains(intent)),
    s.depot.length() < maxEvents,
    isValidGap(gap, maxGap),
    not(hasCmdId(s.depot, TriggerCmd(intent.offset))),
  }

  pure def applyExecuteTrigger(s: State, intent: OutboxIntent, gap: int): State = {
    val nextOffset = headOffset(s.depot) + gap
    val rec: DepotRecord = {
      offset: nextOffset,
      cmdId: TriggerCmd(intent.offset),
      kind: KindTriggerResult,
      payload: PayloadTriggerResult,
    }
    {
      ...s,
      depot: s.depot.append(rec),
      executedTriggers: s.executedTriggers.union(Set(intent)),
    }
  }

  // 12. Gap-safe bounded generation rebuild:
  //     Snapshots targetOffset = committedOffset, replays only records with offset <= targetOffset,
  //     and strictly suppresses outbox trigger emission.
  pure def canStartRebuild(s: State): bool = and {
    not(s.rebuild.active),
    s.committedOffset > 0,
  }

  pure def applyStartRebuild(s: State): State =
    {
      ...s,
      rebuild: {
        active: true,
        targetOffset: s.committedOffset,
        cursor: 0,
        rebuilt: EMPTY_DERIVED_STATE,
      },
    }

  pure def canStepRebuild(s: State, nextCursor: int): bool = and {
    s.rebuild.active,
    offsetsInRange(s.depot, s.rebuild.cursor, s.rebuild.targetOffset).contains(nextCursor),
  }

  pure def applyStepRebuild(s: State, nextCursor: int): State =
    {
      ...s,
      rebuild: {
        ...s.rebuild,
        cursor: nextCursor,
        rebuilt: pureReplayUpTo(s.depot, nextCursor),
      },
    }

  pure def canCompleteRebuild(s: State): bool = and {
    s.rebuild.active,
    s.rebuild.cursor == s.rebuild.targetOffset,
  }

  pure def applyCompleteRebuild(s: State): State =
    {
      ...s,
      rebuild: EMPTY_REBUILD,
      rebuildCompletedCount: s.rebuildCompletedCount + 1,
    }

  // ==================== Pure Invariant Checkers ====================

  pure def checkCommittedOffsetValid(s: State): bool = and {
    offsetsStrictlyIncreasing(s.depot),
    s.committedOffset >= 0,
    s.committedOffset <= headOffset(s.depot),
    s.committedOffset == 0 or allOffsets(s.depot).contains(s.committedOffset),
  }

  // Exact-once & replay equivalence: committedState ALWAYS equals pure fold up to committedOffset.
  pure def checkReplayEquivalence(s: State): bool =
    s.committedState == pureReplayUpTo(s.depot, s.committedOffset)

  // CommandId uniqueness: every record in the depot has a distinct CommandId.
  pure def checkNoDuplicateCommandIds(s: State): bool =
    allCmdIds(s.depot).size() == s.depot.length()

  // Ack linearizability: an Acked waiter is guaranteed committedOffset >= waiter.offset.
  pure def checkAckLinearizability(s: State, cmdIds: Set[str]): bool =
    cmdIds.forall(cid => {
      val w = s.ackWaiters.get(cid)
      (w.status == Acked).implies(s.committedOffset >= w.offset)
    })

  // Transactional outbox safety: no outbox intent or executed trigger references an
  // uncommitted offset, and every intent matches a committed KindData record.
  pure def checkNoPhantomTriggers(s: State): bool = {
    val expectedOutbox = intentsForRange(s.depot, 0, s.committedOffset)
    and {
      s.outbox == expectedOutbox,
      s.executedTriggers.subseteq(s.outbox),
      s.outbox.forall(intent => intent.offset <= s.committedOffset),
      s.executedTriggers.forall(intent => intent.offset <= s.committedOffset),
    }
  }

  // Bounded gap-safe rebuild safety and equivalence.
  pure def checkRebuildSafeAndEquivalent(s: State): bool =
    s.rebuild.active.implies(and {
      s.rebuild.cursor >= 0,
      s.rebuild.cursor <= s.rebuild.targetOffset,
      s.rebuild.targetOffset <= s.committedOffset,
      s.rebuild.rebuilt == pureReplayUpTo(s.depot, s.rebuild.cursor),
      (s.rebuild.cursor == s.rebuild.targetOffset and s.rebuild.targetOffset == s.committedOffset)
        .implies(s.rebuild.rebuilt == s.committedState),
    })

  // Guarded command serializability (unified writeLock eliminates TOCTOU races).
  pure def checkGuardedCommandSafety(s: State, maxAllowance: int): bool = {
    val emptyOffsets: Set[int] = Set()
    val vouchOffsets = s.depot.foldl(emptyOffsets, (acc, rec) =>
      if (rec.kind == KindVouch) acc.union(Set(rec.offset)) else acc
    )
    val blockOffsets = s.depot.foldl(emptyOffsets, (acc, rec) =>
      if (rec.kind == KindBlock) acc.union(Set(rec.offset)) else acc
    )
    val lockValid = match s.writeLock {
      | WriteUnlocked => true
      | GuardedVouchLock(held) => and {
          held.checkedOffset == headOffset(s.depot),
          s.committedOffset == headOffset(s.depot),
          not(s.committedState.blocked),
          s.committedState.vouches < maxAllowance,
        }
    }
    and {
      vouchOffsets.size() <= maxAllowance,
      vouchOffsets.forall(v => blockOffsets.forall(b => v < b)),
      lockValid,
    }
  }

  // Poison record quarantine safety: quarantined set matches committed KindPoison records exactly.
  pure def checkPoisonQuarantineSafe(s: State): bool = {
    val committedPoison = poisonedForRange(s.depot, 0, s.committedOffset)
    and {
      s.poisoned == committedPoison,
      s.poisoned.forall(off => off <= s.committedOffset),
    }
  }

  // ==================== State Variable ====================

  var state: State

  // ==================== Safety Invariants ====================

  val invCommittedOffsetValid: bool = checkCommittedOffsetValid(state)
  val invReplayEquivalence: bool = checkReplayEquivalence(state)
  val invNoDuplicateCommandIds: bool = checkNoDuplicateCommandIds(state)
  val invAckLinearizability: bool = checkAckLinearizability(state, CLIENT_CMD_IDS)
  val invNoPhantomTriggers: bool = checkNoPhantomTriggers(state)
  val invRebuildSafeAndEquivalent: bool = checkRebuildSafeAndEquivalent(state)
  val invGuardedCommandSafety: bool = checkGuardedCommandSafety(state, MAX_ALLOWANCE)
  val invPoisonQuarantineSafe: bool = checkPoisonQuarantineSafe(state)

  val invAll: bool = and {
    invCommittedOffsetValid,
    invReplayEquivalence,
    invNoDuplicateCommandIds,
    invAckLinearizability,
    invNoPhantomTriggers,
    invRebuildSafeAndEquivalent,
    invGuardedCommandSafety,
    invPoisonQuarantineSafe,
  }

  // ==================== Positive Witnesses ====================

  val witnessDataAppended: bool =
    state.depot.foldl(false, (found, rec) => found or rec.kind == KindData)

  val witnessBlockAppended: bool =
    state.depot.foldl(false, (found, rec) => found or rec.kind == KindBlock)

  val witnessPoisonQuarantined: bool =
    state.poisoned.size() > 0

  val witnessConflictRejected: bool =
    state.conflictRejectedCount > 0

  val witnessIdempotentRetry: bool =
    state.idempotentRetryCount > 0

  val witnessGuardedVouchCommitted: bool =
    state.depot.foldl(false, (found, rec) => found or rec.kind == KindVouch)

  val witnessMicrobatchCommitted: bool =
    state.committedOffset > 0

  val witnessMicrobatchCrashed: bool =
    state.crashCount > 0

  val witnessAckResolved: bool =
    CLIENT_CMD_IDS.exists(cid => state.ackWaiters.get(cid).status == Acked)

  val witnessTriggerExecuted: bool =
    state.executedTriggers.size() > 0

  val witnessRebuildCompleted: bool =
    state.rebuildCompletedCount > 0

  val witnessOffsetGapObserved: bool =
    headOffset(state.depot) > state.depot.length()

  // ==================== Guarded Actions ====================

  action appendNewData(
    cmdId: str,
    payload: RecordPayload,
    wantAck: bool,
    gap: int
  ): bool = all {
    canAppendNewData(state, cmdId, payload, gap, MAX_EVENTS, MAX_OFFSET_GAP),
    state' = applyAppendNewData(state, cmdId, payload, wantAck, gap),
  }

  action appendBlock(cmdId: str, gap: int): bool = all {
    canAppendBlock(state, cmdId, gap, MAX_EVENTS, MAX_OFFSET_GAP),
    state' = applyAppendBlock(state, cmdId, gap),
  }

  action appendPoison(cmdId: str, gap: int): bool = all {
    canAppendPoison(state, cmdId, gap, MAX_EVENTS, MAX_OFFSET_GAP),
    state' = applyAppendPoison(state, cmdId, gap),
  }

  action appendIdempotentRetry(cmdId: str, payload: RecordPayload): bool = all {
    canAppendIdempotentRetry(state, cmdId, payload),
    state' = applyAppendIdempotentRetry(state),
  }

  action appendConflictingRetry(cmdId: str, payload: RecordPayload): bool = all {
    canAppendConflictingRetry(state, cmdId, payload),
    state' = applyAppendConflictingRetry(state),
  }

  action beginGuardedVouch(cmdId: str): bool = all {
    canBeginGuardedVouch(state, cmdId, MAX_EVENTS, MAX_ALLOWANCE),
    state' = applyBeginGuardedVouch(state, cmdId),
  }

  action commitGuardedVouch(gap: int): bool = all {
    canCommitGuardedVouch(state, gap, MAX_EVENTS, MAX_OFFSET_GAP),
    state' = applyCommitGuardedVouch(state, gap),
  }

  action abortGuardedVouch: bool = all {
    canAbortGuardedVouch(state),
    state' = applyAbortGuardedVouch(state),
  }

  action beginMicrobatch(endOffset: int): bool = all {
    canBeginMicrobatch(state, endOffset),
    state' = applyBeginMicrobatch(state, endOffset),
  }

  action crashMicrobatch: bool = all {
    canCrashMicrobatch(state),
    state' = applyCrashMicrobatch(state),
  }

  action commitMicrobatch: bool = all {
    canCommitMicrobatch(state),
    state' = applyCommitMicrobatch(state),
  }

  action resolveAckWaiter(cmdId: str): bool = all {
    canResolveAckWaiter(state, cmdId),
    state' = applyResolveAckWaiter(state, cmdId),
  }

  action executeTrigger(intent: OutboxIntent, gap: int): bool = all {
    canExecuteTrigger(state, intent, gap, MAX_EVENTS, MAX_OFFSET_GAP),
    state' = applyExecuteTrigger(state, intent, gap),
  }

  action startRebuild: bool = all {
    canStartRebuild(state),
    state' = applyStartRebuild(state),
  }

  action stepRebuild(nextCursor: int): bool = all {
    canStepRebuild(state, nextCursor),
    state' = applyStepRebuild(state, nextCursor),
  }

  action completeRebuild: bool = all {
    canCompleteRebuild(state),
    state' = applyCompleteRebuild(state),
  }

  // ==================== Initialization ====================

  action init: bool = all {
    state' = {
      depot: List(),
      committedOffset: 0,
      committedState: EMPTY_DERIVED_STATE,
      staged: EMPTY_STAGED,
      outbox: Set(),
      executedTriggers: Set(),
      poisoned: Set(),
      ackWaiters: CLIENT_CMD_IDS.mapBy(_ => IDLE_WAITER),
      rebuild: EMPTY_REBUILD,
      writeLock: WriteUnlocked,
      conflictRejectedCount: 0,
      idempotentRetryCount: 0,
      crashCount: 0,
      rebuildCompletedCount: 0,
    },
  }

  // ==================== Nondeterministic Step Helpers ====================

  action stepAppendData: bool = {
    nondet cid = CLIENT_CMD_IDS.oneOf()
    nondet payload = DATA_PAYLOADS.oneOf()
    nondet wantAck = Set(true, false).oneOf()
    nondet gap = 1.to(MAX_OFFSET_GAP).oneOf()
    appendNewData(cid, payload, wantAck, gap)
  }

  action stepAppendBlock: bool = {
    nondet cid = CLIENT_CMD_IDS.oneOf()
    nondet gap = 1.to(MAX_OFFSET_GAP).oneOf()
    appendBlock(cid, gap)
  }

  action stepAppendPoison: bool = {
    nondet cid = CLIENT_CMD_IDS.oneOf()
    nondet gap = 1.to(MAX_OFFSET_GAP).oneOf()
    appendPoison(cid, gap)
  }

  action stepRetryData: bool = {
    nondet cid = CLIENT_CMD_IDS.oneOf()
    nondet payload = DATA_PAYLOADS.oneOf()
    any {
      appendIdempotentRetry(cid, payload),
      appendConflictingRetry(cid, payload),
    }
  }

  action stepGuardedVouch: bool = {
    nondet cid = CLIENT_CMD_IDS.oneOf()
    nondet gap = 1.to(MAX_OFFSET_GAP).oneOf()
    any {
      beginGuardedVouch(cid),
      commitGuardedVouch(gap),
      abortGuardedVouch,
    }
  }

  action stepBeginMicrobatch: bool = {
    val candidates = offsetsInRange(state.depot, state.committedOffset, headOffset(state.depot))
    nondet endOffset = candidates.oneOf()
    beginMicrobatch(endOffset)
  }

  action stepResolveAck: bool = {
    nondet cid = CLIENT_CMD_IDS.oneOf()
    resolveAckWaiter(cid)
  }

  action stepExecuteTrigger: bool = {
    val pendingIntents = state.outbox.exclude(state.executedTriggers)
    nondet intent = pendingIntents.oneOf()
    nondet gap = 1.to(MAX_OFFSET_GAP).oneOf()
    executeTrigger(intent, gap)
  }

  action stepAdvanceRebuild: bool = {
    val candidates = offsetsInRange(state.depot, state.rebuild.cursor, state.rebuild.targetOffset)
    nondet nextCursor = candidates.oneOf()
    stepRebuild(nextCursor)
  }

  action step: bool = any {
    stepAppendData,
    stepAppendBlock,
    stepAppendPoison,
    stepRetryData,
    stepGuardedVouch,
    stepBeginMicrobatch,
    crashMicrobatch,
    commitMicrobatch,
    stepResolveAck,
    stepExecuteTrigger,
    startRebuild,
    stepAdvanceRebuild,
    completeRebuild,
  }
}

// Concrete runnable module matching filename stem so `quint run single_node_rama.qnt` works directly.
module single_node_rama {
  import single_node_rama_spec(
    MAX_EVENTS = 6,
    MAX_ALLOWANCE = 1,
    MAX_OFFSET_GAP = 2,
    CLIENT_CMD_IDS = Set("c1", "c2", "c3", "c4")
  ).*
}
