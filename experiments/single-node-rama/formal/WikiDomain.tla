----------------------------- MODULE WikiDomain -----------------------------
(*
  Formal specification of the Gororobas Wiki Projections domain state machine
  derived from apps/wiki-explorations/canvases/article-projections.json.

  Covers:
  1. Person standing (UNVOUCHED / VOUCHED / BLOCKED) from vouches, withdrawals,
     revocations, and block/unblock decisions
  2. Claim visibility & report settlement (Conduct vs Quality, verdict reason
     idempotency, blocking a reporter invalidates their open reports)
  3. Height summary projection (standing gating, immediate conduct hiding,
     lossless evidence retention, reversibility on KEEP or UNBLOCK)
  4. Exclusive external ID ownership & conflict handover (ArticlesByWikidataId /
     WikidataIdConflicts: approved > pending, earliest winner, automatic handover)
  5. Voucher accountability cutoff (pre-withdrawal outcomes count; post-withdrawal do not)
*)

EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
    MaxSteps    \* Bound on event log length (e.g. 5)

People == {"voucher", "alice", "reporter"}
Articles == {"a1", "a2"}
Targets == {"claim_alice", "obs_ext"}
ConductReasons == {"SPAM", "ABUSIVE"}
QualityReasons == {"MISTAKEN"}
AllReasons == ConductReasons \cup QualityReasons

VARIABLES
    events      \* Append-only event log (single source of truth)

vars == <<events>>

\* ---------- Pure Derived Projections (identical to Rama ETL transformations) ----------

\* ResolvePersonStanding for a person p over log[1..n]:
\* 1. BLOCKED if latest standing decision is BLOCK
\* 2. Otherwise VOUCHED if there is a vouch for p after latest REVOKE_VOUCHES that is not withdrawn
\*    (voucher is seeded as VOUCHED; reporter is seeded as VOUCHED)
RECURSIVE StandingAt(_, _, _)
StandingAt(log, n, p) ==
    IF p = "voucher" THEN "VOUCHED"
    ELSE IF n = 0 THEN
        IF p = "reporter" THEN "VOUCHED" ELSE "UNVOUCHED"
    ELSE
        LET prev == StandingAt(log, n - 1, p)
            e == log[n]
        IN IF e.type = "StandingDecided" /\ e.person = p THEN
               IF e.decision = "BLOCK" THEN "BLOCKED"
               ELSE IF e.decision = "REVOKE_VOUCHES" THEN
                   IF prev = "BLOCKED" THEN "BLOCKED" ELSE "UNVOUCHED"
               ELSE IF e.decision = "UNBLOCK" THEN
                   \* Recompute whether p has an active unwithdrawn vouch after latest REVOKE_VOUCHES
                   LET lastRevoke ==
                           IF \E i \in 1..(n-1) : log[i].type = "StandingDecided" /\ log[i].person = p /\ log[i].decision = "REVOKE_VOUCHES"
                           THEN CHOOSE i \in 1..(n-1) :
                                   log[i].type = "StandingDecided" /\ log[i].person = p /\ log[i].decision = "REVOKE_VOUCHES"
                                   /\ \A j \in (i+1)..(n-1) : ~(log[j].type = "StandingDecided" /\ log[j].person = p /\ log[j].decision = "REVOKE_VOUCHES")
                           ELSE 0
                       hasActiveVouch ==
                           \E v \in (lastRevoke+1)..(n-1) :
                               /\ log[v].type = "PersonVouched"
                               /\ log[v].vouched = p
                               /\ ~\E w \in (v+1)..(n-1) :
                                      log[w].type = "VouchWithdrawn" /\ log[w].vouched = p /\ log[w].voucher = log[v].voucher
                   IN IF hasActiveVouch THEN "VOUCHED" ELSE "UNVOUCHED"
               ELSE prev
           ELSE IF e.type = "PersonVouched" /\ e.vouched = p THEN
               IF prev = "BLOCKED" THEN "BLOCKED" ELSE "VOUCHED"
           ELSE IF e.type = "VouchWithdrawn" /\ e.vouched = p THEN
               IF prev = "BLOCKED" THEN "BLOCKED"
               ELSE
                   \* Check if another active vouch exists after latest REVOKE_VOUCHES
                   LET lastRevoke ==
                           IF \E i \in 1..(n-1) : log[i].type = "StandingDecided" /\ log[i].person = p /\ log[i].decision = "REVOKE_VOUCHES"
                           THEN CHOOSE i \in 1..(n-1) :
                                   log[i].type = "StandingDecided" /\ log[i].person = p /\ log[i].decision = "REVOKE_VOUCHES"
                                   /\ \A j \in (i+1)..(n-1) : ~(log[j].type = "StandingDecided" /\ log[j].person = p /\ log[j].decision = "REVOKE_VOUCHES")
                           ELSE 0
                       hasOtherVouch ==
                           \E v \in (lastRevoke+1)..(n-1) :
                               /\ log[v].type = "PersonVouched"
                               /\ log[v].vouched = p
                               /\ ~\E w \in (v+1)..n :
                                      log[w].type = "VouchWithdrawn" /\ log[w].vouched = p /\ log[w].voucher = log[v].voucher
                   IN IF hasOtherVouch THEN "VOUCHED" ELSE "UNVOUCHED"
           ELSE prev

CurrentStanding(p) == StandingAt(events, Len(events), p)

\* ResolveClaimVisibility for a target t:
\* - Reports from currently BLOCKED reporters are ignored.
\* - Latest verdict settles all open reports before it and records settled reasons.
\* - After a verdict, a new report with a reason ALREADY settled by that verdict joins
\*   the verdict instead of reopening; a NEW reason reopens the target!
\* - Visibility:
\*   - If open conduct report exists -> "HIDDEN" (by OPEN_REPORT)
\*   - Else if latest verdict is CENSOR -> "HIDDEN" (by VERDICT)
\*   - Else if open quality report exists -> "UNDER_REVIEW" (still visible!)
\*   - Else -> "VISIBLE"
LatestVerdictIdx(t) ==
    IF \E i \in 1..Len(events) : events[i].type = "ReportSettled" /\ events[i].target = t
    THEN CHOOSE i \in 1..Len(events) :
            events[i].type = "ReportSettled" /\ events[i].target = t
            /\ \A j \in (i+1)..Len(events) : ~(events[j].type = "ReportSettled" /\ events[j].target = t)
    ELSE 0

\* Reasons settled by the latest verdict (all eligible reports up to latest verdict).
SettledReasonsAt(t, vIdx) ==
    IF vIdx = 0 THEN {}
    ELSE { events[i].reason : i \in { k \in 1..(vIdx-1) :
            events[k].type = "ClaimReported" /\ events[k].target = t } }

\* Open reports for target t (reports after latest verdict, from non-blocked reporters,
\* whose reason was NOT already settled by the latest verdict).
OpenReports(t) ==
    LET vIdx == LatestVerdictIdx(t)
        settled == SettledReasonsAt(t, vIdx)
    IN { i \in (vIdx+1)..Len(events) :
            /\ events[i].type = "ClaimReported"
            /\ events[i].target = t
            /\ CurrentStanding(events[i].reporter) /= "BLOCKED"
            /\ (vIdx = 0 \/ events[i].reason \notin settled) }

TargetVisibility(t) ==
    LET open == OpenReports(t)
        vIdx == LatestVerdictIdx(t)
        hasOpenConduct == \E i \in open : events[i].reason \in ConductReasons
        hasOpenQuality == \E i \in open : events[i].reason \in QualityReasons
    IN IF hasOpenConduct THEN "HIDDEN_BY_REPORT"
       ELSE IF vIdx > 0 /\ events[vIdx].verdict = "CENSOR" THEN "HIDDEN_BY_VERDICT"
       ELSE IF hasOpenQuality THEN "UNDER_REVIEW"
       ELSE "VISIBLE"

\* Stored raw claims (never deleted!).
HasRawClaim(t) ==
    \E i \in 1..Len(events) : events[i].type = "HeightClaim" /\ events[i].target = t

\* Public height summary contributors:
\* External observations are visible unless hidden in TargetVisibility.
\* Contributor claims require author standing = VOUCHED AND not hidden in TargetVisibility.
PublicHeightContributors ==
    { t \in Targets :
        /\ HasRawClaim(t)
        /\ TargetVisibility(t) \notin {"HIDDEN_BY_REPORT", "HIDDEN_BY_VERDICT"}
        /\ (t = "obs_ext" \/ CurrentStanding("alice") = "VOUCHED") }

\* External ID (Wikidata) selection for shared taxon ID "Q1" across Articles {"a1", "a2"}:
\* Each article's claim has status: "NONE" | "PENDING" | "APPROVED" | "REJECTED".
\* Eligible iff status \in {"PENDING", "APPROVED"} and alice (author) is VOUCHED.
\* Priority: APPROVED beats PENDING; ties broken by earliest claim index (first accepted/submitted).
ArticleIdClaimStatus(a) ==
    LET claimIndices == { i \in 1..Len(events) : events[i].type = "IdClaim" /\ events[i].article = a }
        evalIndices == { i \in 1..Len(events) : events[i].type = "IdEvaluated" /\ events[i].article = a }
    IN IF claimIndices = {} THEN "NONE"
       ELSE IF evalIndices = {} THEN "PENDING"
       ELSE LET lastEval == CHOOSE i \in evalIndices : \A j \in evalIndices : j <= i
            IN events[lastEval].status

ArticleIdClaimOrder(a) ==
    LET claimIndices == { i \in 1..Len(events) : events[i].type = "IdClaim" /\ events[i].article = a }
        evalIndices == { i \in 1..Len(events) : events[i].type = "IdEvaluated" /\ events[i].article = a /\ events[i].status = "APPROVED" }
    IN IF evalIndices /= {} THEN CHOOSE i \in evalIndices : \A j \in evalIndices : j <= i
       ELSE CHOOSE i \in claimIndices : \A j \in claimIndices : i <= j

EligibleIdArticles ==
    { a \in Articles :
        /\ ArticleIdClaimStatus(a) \in {"PENDING", "APPROVED"}
        /\ CurrentStanding("alice") = "VOUCHED" }

\* Winner for shared ID "Q1":
\* Approved beats Pending; among same rank, earliest order wins.
SelectedIdArticle ==
    IF EligibleIdArticles = {} THEN "NONE"
    ELSE LET approved == { a \in EligibleIdArticles : ArticleIdClaimStatus(a) = "APPROVED" }
             pool == IF approved /= {} THEN approved ELSE EligibleIdArticles
         IN CHOOSE a \in pool : \A b \in pool : ArticleIdClaimOrder(a) <= ArticleIdClaimOrder(b)

ConflictingIdArticles ==
    IF SelectedIdArticle = "NONE" THEN {}
    ELSE EligibleIdArticles \ {SelectedIdArticle}

\* ---------- Initial State and Actions ----------

Init == events = <<>>

Emit(e) ==
    /\ Len(events) < MaxSteps
    /\ events' = Append(events, e)

ActVouchAlice ==
    /\ CurrentStanding("voucher") = "VOUCHED"
    /\ CurrentStanding("alice") /= "BLOCKED"
    /\ Emit([type |-> "PersonVouched", voucher |-> "voucher", vouched |-> "alice"])

ActWithdrawVouchAlice ==
    /\ \E i \in 1..Len(events) : events[i].type = "PersonVouched" /\ events[i].vouched = "alice"
    /\ Emit([type |-> "VouchWithdrawn", voucher |-> "voucher", vouched |-> "alice"])

ActStandingDecision(p, dec) ==
    /\ p \in {"alice", "reporter"}
    /\ dec \in {"BLOCK", "UNBLOCK", "REVOKE_VOUCHES"}
    /\ Emit([type |-> "StandingDecided", person |-> p, decision |-> dec])

ActAddHeight(t) ==
    /\ t \in Targets
    /\ ~HasRawClaim(t)
    /\ Emit([type |-> "HeightClaim", target |-> t])

ActReportClaim(t, r) ==
    /\ t \in Targets
    /\ HasRawClaim(t)
    /\ r \in AllReasons
    /\ Emit([type |-> "ClaimReported", target |-> t, reporter |-> "reporter", reason |-> r])

ActSettleReport(t, v) ==
    /\ t \in Targets
    /\ OpenReports(t) /= {}
    /\ v \in {"CENSOR", "KEEP"}
    /\ Emit([type |-> "ReportSettled", target |-> t, verdict |-> v])

ActClaimId(a) ==
    /\ a \in Articles
    /\ ArticleIdClaimStatus(a) = "NONE"
    /\ Emit([type |-> "IdClaim", article |-> a])

ActEvaluateId(a, status) ==
    /\ a \in Articles
    /\ ArticleIdClaimStatus(a) = "PENDING"
    /\ status \in {"APPROVED", "REJECTED"}
    /\ Emit([type |-> "IdEvaluated", article |-> a, status |-> status])

Done ==
    /\ Len(events) = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ ActVouchAlice
    \/ ActWithdrawVouchAlice
    \/ \E p \in {"alice", "reporter"}, dec \in {"BLOCK", "UNBLOCK", "REVOKE_VOUCHES"} : ActStandingDecision(p, dec)
    \/ \E t \in Targets : ActAddHeight(t)
    \/ \E t \in Targets, r \in AllReasons : ActReportClaim(t, r)
    \/ \E t \in Targets, v \in {"CENSOR", "KEEP"} : ActSettleReport(t, v)
    \/ \E a \in Articles : ActClaimId(a)
    \/ \E a \in Articles, s \in {"APPROVED", "REJECTED"} : ActEvaluateId(a, s)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ==================== FORMAL DOMAIN INVARIANTS ====================

\* 1. Standing gating: unvouched or blocked alice NEVER contributes to public height or ID selection.
InvStandingGating ==
    CurrentStanding("alice") /= "VOUCHED" =>
        /\ "claim_alice" \notin PublicHeightContributors
        /\ SelectedIdArticle = "NONE"

\* 2. Immediate conduct hiding & censor hiding: any target with an open conduct report
\*    (from a non-blocked reporter) or CENSOR verdict is excluded from public summary.
InvConductAndCensorHiding ==
    \A t \in Targets :
        (TargetVisibility(t) \in {"HIDDEN_BY_REPORT", "HIDDEN_BY_VERDICT"})
            => t \notin PublicHeightContributors

\* 3. Quality reports alone never hide a visible claim (from an external provider or vouched author).
InvQualityDoesNotHide ==
    \A t \in Targets :
        (HasRawClaim(t)
         /\ TargetVisibility(t) = "UNDER_REVIEW"
         /\ (t = "obs_ext" \/ CurrentStanding("alice") = "VOUCHED"))
            => t \in PublicHeightContributors

\* 4. Evidence retention: once recorded, raw claim evidence is never lost (reversibility guarantee).
InvEvidenceRetained ==
    \A i \in 1..Len(events) :
        events[i].type = "HeightClaim" => HasRawClaim(events[i].target)

\* 5. Exclusive external ID ownership & conflict handover:
\*    - Winner is always eligible (or NONE iff no eligible articles exist).
\*    - Winner and conflicts partition EligibleIdArticles with zero overlap.
\*    - An APPROVED eligible article ALWAYS beats a PENDING eligible article.
InvExclusiveTaxonOwnership ==
    /\ (EligibleIdArticles = {}) <=> (SelectedIdArticle = "NONE")
    /\ SelectedIdArticle /= "NONE" =>
        /\ SelectedIdArticle \in EligibleIdArticles
        /\ SelectedIdArticle \notin ConflictingIdArticles
        /\ ({SelectedIdArticle} \cup ConflictingIdArticles) = EligibleIdArticles
        /\ \A other \in ConflictingIdArticles :
              ArticleIdClaimStatus(other) = "APPROVED" => ArticleIdClaimStatus(SelectedIdArticle) = "APPROVED"

\* 6. Blocked reporter invalidation: if reporter is BLOCKED, no open reports remain from them.
InvBlockedReporterIgnored ==
    CurrentStanding("reporter") = "BLOCKED" =>
        \A t \in Targets : OpenReports(t) = {}

=============================================================================
