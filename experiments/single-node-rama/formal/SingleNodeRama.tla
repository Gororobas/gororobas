--------------------------- MODULE SingleNodeRama ---------------------------
(*
  Formal specification of the Single-Node Rama Engine on Effect.

  Covers:
  1. Durable append-only depot with CommandId idempotency and conflict rejection
  2. Bounded microbatch ETL execution with crashes/retries (exactly-once semantics)
  3. Atomic commit of (committedOffset, committedState, outbox)
  4. Rama ack-level linearizability (ack waiters unblock only after commit >= offset)
  5. Transactional outbox triggers (no phantom triggers on crash, idempotent dispatch,
     strict suppression during versioned rebuilds)
  6. Serialized guarded commands (e.g., VouchForPerson) eliminating TOCTOU races
*)

EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
    MaxEvents,      \* Bound on total depot records (e.g. 4)
    MaxAllowance,   \* Guarded command allowance limit (e.g. 1)
    CmdIds,         \* Finite set of client command IDs (e.g. {"c1", "c2", "c3"})
    Payloads        \* Finite set of data payloads (e.g. {"Add1", "Add2"})

VARIABLES
    depot,              \* Seq of [cmdId, kind, payload]
    committedOffset,    \* 0..MaxEvents
    committedState,     \* [total: Int, blocked: BOOLEAN, vouches: Int, triggerSeq: Int]
    staged,             \* "NONE" or [endOffset, nextState, newIntents]
    outbox,             \* Set of [offset, seq] durably committed trigger intents
    executedTriggers,   \* Set of [offset, seq] whose side effect executed
    ackWaiters,         \* Function CmdIds -> [status: {"IDLE", "WAITING", "ACKED"}, offset: Nat]
    rebuild,            \* [active: BOOLEAN, cursor: Nat, state: StateRec]
    conflictRejected    \* Counter for rejected commandId conflicts (for observability)

vars == <<depot, committedOffset, committedState, staged, outbox, executedTriggers, ackWaiters, rebuild, conflictRejected>>

EmptyState == [total |-> 0, blocked |-> FALSE, vouches |-> 0, triggerSeq |-> 0]
EmptyStaged == [active |-> FALSE, endOffset |-> 0, nextState |-> EmptyState, newIntents |-> {}]

\* Pure deterministic state transition for a single depot record.
\* Both live microbatch execution and full replay from offset 0 MUST match this function.
ApplyRecord(st, rec) ==
    IF rec.kind = "DATA" THEN
        LET delta == IF rec.payload = "Add1" THEN 1 ELSE 2
        IN [st EXCEPT !.total = st.total + delta,
                      !.triggerSeq = st.triggerSeq + 1]
    ELSE IF rec.kind = "BLOCK" THEN
        [st EXCEPT !.blocked = TRUE]
    ELSE IF rec.kind = "VOUCH" THEN
        [st EXCEPT !.vouches = st.vouches + 1]
    ELSE IF rec.kind = "TRIGGER_RESULT" THEN
        [st EXCEPT !.total = st.total + 10]
    ELSE st

\* Pure fold over a prefix of the depot: Replay(depot[1..n]).
RECURSIVE PureReplay(_, _)
PureReplay(seq, n) ==
    IF n = 0 THEN EmptyState
    ELSE ApplyRecord(PureReplay(seq, n - 1), seq[n])

\* Collect trigger intents produced by records in depot[(start+1)..end].
\* Only DATA records schedule a reactive outbox trigger.
IntentsForRange(seq, start, end) ==
    { [offset |-> i, payload |-> seq[i].payload] :
        i \in { j \in (start + 1)..end : seq[j].kind = "DATA" } }

\* Lookup existing index of cmdId in depot (0 if absent).
CmdIndex(cmdId) ==
    IF \E i \in 1..Len(depot) : depot[i].cmdId = cmdId
    THEN CHOOSE i \in 1..Len(depot) : depot[i].cmdId = cmdId
    ELSE 0

Init ==
    /\ depot = <<>>
    /\ committedOffset = 0
    /\ committedState = EmptyState
    /\ staged = EmptyStaged
    /\ outbox = {}
    /\ executedTriggers = {}
    /\ ackWaiters = [c \in CmdIds |-> [status |-> "IDLE", offset |-> 0]]
    /\ rebuild = [active |-> FALSE, cursor |-> 0, state |-> EmptyState]
    /\ conflictRejected = 0

\* 1. Client appends a fresh DATA or BLOCK event with ack level ("ack" registers waiter).
AppendNewData(cmdId, payload, wantAck) ==
    /\ Len(depot) < MaxEvents
    /\ CmdIndex(cmdId) = 0
    /\ LET newOffset == Len(depot) + 1
           rec == [cmdId |-> cmdId, kind |-> "DATA", payload |-> payload]
       IN /\ depot' = Append(depot, rec)
          /\ ackWaiters' = IF wantAck
                           THEN [ackWaiters EXCEPT ![cmdId] = [status |-> "WAITING", offset |-> newOffset]]
                           ELSE ackWaiters
    /\ UNCHANGED <<committedOffset, committedState, staged, outbox, executedTriggers, rebuild, conflictRejected>>

AppendBlock(cmdId) ==
    /\ Len(depot) < MaxEvents
    /\ CmdIndex(cmdId) = 0
    /\ depot' = Append(depot, [cmdId |-> cmdId, kind |-> "BLOCK", payload |-> "BLOCK"])
    /\ UNCHANGED <<committedOffset, committedState, staged, outbox, executedTriggers, ackWaiters, rebuild, conflictRejected>>

\* 2. Client retries an existing cmdId with the SAME payload: idempotent, returns existing offset.
AppendIdempotentRetry(cmdId, payload) ==
    /\ LET idx == CmdIndex(cmdId)
       IN /\ idx > 0
          /\ depot[idx].kind = "DATA"
          /\ depot[idx].payload = payload
          /\ UNCHANGED vars

\* 3. Client retries an existing cmdId with a DIFFERENT payload: rejected!
AppendConflictingRetry(cmdId, payload) ==
    /\ LET idx == CmdIndex(cmdId)
       IN /\ idx > 0
          /\ depot[idx].kind = "DATA"
          /\ depot[idx].payload /= payload
          /\ conflictRejected < 1
          /\ conflictRejected' = conflictRejected + 1
          /\ UNCHANGED <<depot, committedOffset, committedState, staged, outbox, executedTriggers, ackWaiters, rebuild>>

\* 4. Guarded command (e.g. VouchForPerson):
\*    Serialized gate requires engine to be caught up to Len(depot), then checks derived state
\*    (not blocked and vouches < MaxAllowance) before appending VOUCH atomically.
GuardedVouch(cmdId) ==
    /\ Len(depot) < MaxEvents
    /\ CmdIndex(cmdId) = 0
    /\ ~staged.active
    /\ committedOffset = Len(depot)   \* Must catch up before checking derived state!
    /\ ~committedState.blocked
    /\ committedState.vouches < MaxAllowance
    /\ depot' = Append(depot, [cmdId |-> cmdId, kind |-> "VOUCH", payload |-> "VOUCH"])
    /\ UNCHANGED <<committedOffset, committedState, staged, outbox, executedTriggers, ackWaiters, rebuild, conflictRejected>>

\* 5. Microbatch ETL worker stages a bounded slice (committedOffset, endOffset].
BeginMicrobatch(endOffset) ==
    /\ ~staged.active
    /\ endOffset \in (committedOffset + 1)..Len(depot)
    /\ LET nextState == PureReplay(depot, endOffset)
           newIntents == IntentsForRange(depot, committedOffset, endOffset)
       IN staged' = [active |-> TRUE, endOffset |-> endOffset, nextState |-> nextState, newIntents |-> newIntents]
    /\ UNCHANGED <<depot, committedOffset, committedState, outbox, executedTriggers, ackWaiters, rebuild, conflictRejected>>

\* 6. Worker crashes BEFORE atomic commit: staged changes vanish completely.
CrashMicrobatch ==
    /\ staged.active
    /\ staged' = EmptyStaged
    /\ UNCHANGED <<depot, committedOffset, committedState, outbox, executedTriggers, ackWaiters, rebuild, conflictRejected>>

\* 7. Atomic commit of PStates + checkpoint offset + trigger outbox intents.
CommitMicrobatch ==
    /\ staged.active
    /\ committedOffset' = staged.endOffset
    /\ committedState' = staged.nextState
    /\ outbox' = outbox \cup staged.newIntents
    /\ staged' = EmptyStaged
    /\ UNCHANGED <<depot, executedTriggers, ackWaiters, rebuild, conflictRejected>>

\* 8. Resolve an ack-level client waiter ONLY once committedOffset >= waiter.offset.
ResolveAckWaiter(cmdId) ==
    /\ ackWaiters[cmdId].status = "WAITING"
    /\ committedOffset >= ackWaiters[cmdId].offset
    /\ ackWaiters' = [ackWaiters EXCEPT ![cmdId].status = "ACKED"]
    /\ UNCHANGED <<depot, committedOffset, committedState, staged, outbox, executedTriggers, rebuild, conflictRejected>>

\* 9. Reactive trigger worker drains a durably committed outbox intent idempotently
\*    and appends a TRIGGER_RESULT event with a deterministic commandId.
ExecuteTrigger(intent) ==
    /\ intent \in outbox
    /\ intent \notin executedTriggers
    /\ Len(depot) < MaxEvents
    /\ LET trigCmdId == "trig_" \o ToString(intent.offset)
       IN /\ CmdIndex(trigCmdId) = 0
          /\ executedTriggers' = executedTriggers \cup {intent}
          /\ depot' = Append(depot, [cmdId |-> trigCmdId, kind |-> "TRIGGER_RESULT", payload |-> intent.payload])
    /\ UNCHANGED <<committedOffset, committedState, staged, outbox, ackWaiters, rebuild, conflictRejected>>

\* 10. Versioned rebuild: replays from offset 0 into isolated state, NEVER emitting triggers!
StartRebuild ==
    /\ ~rebuild.active
    /\ committedOffset > 0
    /\ rebuild' = [active |-> TRUE, cursor |-> 0, state |-> EmptyState]
    /\ UNCHANGED <<depot, committedOffset, committedState, staged, outbox, executedTriggers, ackWaiters, conflictRejected>>

StepRebuild(nextCursor) ==
    /\ rebuild.active
    /\ nextCursor \in (rebuild.cursor + 1)..committedOffset
    /\ rebuild' = [rebuild EXCEPT !.cursor = nextCursor,
                                  !.state = PureReplay(depot, nextCursor)]
    /\ UNCHANGED <<depot, committedOffset, committedState, staged, outbox, executedTriggers, ackWaiters, conflictRejected>>

CompleteRebuild ==
    /\ rebuild.active
    /\ rebuild.cursor = committedOffset
    /\ rebuild' = [active |-> FALSE, cursor |-> 0, state |-> EmptyState]
    /\ UNCHANGED <<depot, committedOffset, committedState, staged, outbox, executedTriggers, ackWaiters, conflictRejected>>

\* Stuttering end step when bounded exploration completes (avoids false deadlock warnings).
Done ==
    /\ Len(depot) = MaxEvents
    /\ committedOffset = MaxEvents
    /\ ~staged.active
    /\ ~rebuild.active
    /\ \A c \in CmdIds : ackWaiters[c].status /= "WAITING"
    /\ UNCHANGED vars

Next ==
    \/ \E c \in CmdIds, p \in Payloads, a \in BOOLEAN : AppendNewData(c, p, a)
    \/ \E c \in CmdIds : AppendBlock(c)
    \/ \E c \in CmdIds, p \in Payloads : AppendIdempotentRetry(c, p)
    \/ \E c \in CmdIds, p \in Payloads : AppendConflictingRetry(c, p)
    \/ \E c \in CmdIds : GuardedVouch(c)
    \/ \E e \in 1..MaxEvents : BeginMicrobatch(e)
    \/ CrashMicrobatch
    \/ CommitMicrobatch
    \/ \E c \in CmdIds : ResolveAckWaiter(c)
    \/ \E intent \in outbox : ExecuteTrigger(intent)
    \/ StartRebuild
    \/ \E nc \in 1..MaxEvents : StepRebuild(nc)
    \/ CompleteRebuild
    \/ Done

Spec == Init /\ [][Next]_vars

\* ==================== FORMAL SAFETY INVARIANTS ====================

InvCommittedOffsetValid ==
    committedOffset >= 0 /\ committedOffset <= Len(depot)

\* Exact-once & replay equivalence: committed PState ALWAYS equals pure fold of committed prefix.
InvReplayEquivalence ==
    committedState = PureReplay(depot, committedOffset)

\* CommandId uniqueness: no duplicate commandIds ever exist in the durable depot.
InvNoDuplicateCommandIds ==
    \A i, j \in 1..Len(depot) : i /= j => depot[i].cmdId /= depot[j].cmdId

\* Ack linearizability: an ACKED client is guaranteed committedOffset >= its append offset.
InvAckLinearizability ==
    \A c \in CmdIds :
        ackWaiters[c].status = "ACKED" => committedOffset >= ackWaiters[c].offset

\* Trigger transactional safety: no trigger in outbox or executedTriggers ever references
\* an uncommitted offset (crash before commit never leaks phantom side effects!).
InvNoPhantomTriggers ==
    /\ \A intent \in outbox : intent.offset <= committedOffset
    /\ \A intent \in executedTriggers : intent.offset <= committedOffset /\ intent \in outbox

\* Versioned rebuild equivalence: once caught up to committedOffset, rebuilt state == committedState.
InvRebuildMatchesCommitted ==
    (rebuild.active /\ rebuild.cursor = committedOffset) => rebuild.state = committedState

\* Guarded command serializability (no TOCTOU):
\* 1. Total VOUCH records never exceed MaxAllowance.
\* 2. No VOUCH record ever appears after a BLOCK record in the depot.
InvGuardedCommandSafety ==
    LET vouchIndices == { i \in 1..Len(depot) : depot[i].kind = "VOUCH" }
        blockIndices == { i \in 1..Len(depot) : depot[i].kind = "BLOCK" }
    IN /\ Cardinality(vouchIndices) <= MaxAllowance
       /\ \A v \in vouchIndices, b \in blockIndices : v < b

=============================================================================
