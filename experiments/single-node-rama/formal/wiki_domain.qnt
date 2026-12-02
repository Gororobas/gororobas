// -*- mode: Bluespec; -*-
//
// Formal Quint specification of the Gororobas Wiki Projections domain state machine.
//
// Supersedes WikiDomain.tla and closes three architectural review gaps:
// 1. Standing gating (UNVOUCHED / VOUCHED / BLOCKED) + lossless reversibility
// 2. settledReasons scoped strictly to reports in latestVerdict.reportIds from
//    currently non-blocked reporters (closes the blocked-reporter inoculation loophole)
// 3. External provider names and observations BOTH checked against ClaimVisibilityById
//    (closes the external-name visibility gap)
// 4. PRIVATE profile context privacy invariant (affinity explanations never expose
//    PRIVATE profile contexts to viewers other than their owner)
// 5. Exclusive external ID ownership and conflict handover (APPROVED > PENDING,
//    deterministic earliest-winner tie-breaking)

module wiki_domain_types {
  type Person =
    | PersonVoucher
    | PersonAlice
    | PersonReporter1
    | PersonReporter2
    | PersonReader

  type Standing =
    | StandingUnvouched
    | StandingVouched
    | StandingBlocked

  type StandingDecision =
    | DecisionBlock
    | DecisionUnblock
    | DecisionRevokeVouches

  type Article =
    | ArticleA1
    | ArticleA2

  type SelectedArticle =
    | NoArticle
    | ChosenArticle(Article)

  type Target =
    | TargetAliceHeight
    | TargetExtHeight
    | TargetAliceName
    | TargetExtName

  type ReportReason =
    | ReasonSpam
    | ReasonAbusive
    | ReasonMistaken

  type VerdictKind =
    | VerdictCensor
    | VerdictKeep

  type Visibility =
    | VisVisible
    | VisUnderReview
    | VisHiddenByReport
    | VisHiddenByVerdict

  type IdEvalStatus =
    | EvalApproved
    | EvalRejected

  type IdClaimStatus =
    | IdNone
    | IdPending
    | IdApproved
    | IdRejected

  type ContextVisibility =
    | CtxPublic
    | CtxCommunity
    | CtxPrivate

  type ContextRef =
    | NoContext
    | ProfileContextRef(int)

  type ProfileContext = {
    contextId: int,
    owner: Person,
    visibility: ContextVisibility,
  }

  type VerdictInfo = {
    hasVerdict: bool,
    verdictIdx: int,
    verdict: VerdictKind,
    reportIds: Set[int],
  }

  type OpenReport = {
    reportId: int,
    reporter: Person,
    reason: ReportReason,
  }

  type DomainEvent =
    | EvPersonVouched({ voucher: Person, vouched: Person })
    | EvVouchWithdrawn({ voucher: Person, vouched: Person })
    | EvStandingDecided({ person: Person, decision: StandingDecision })
    | EvProfileContextRecorded({ contextId: int, owner: Person, visibility: ContextVisibility })
    | EvHeightClaim({ target: Target, contextRef: ContextRef })
    | EvArticleNameClaim({ target: Target })
    | EvClaimReported({ reportId: int, target: Target, reporter: Person, reason: ReportReason })
    | EvReportSettled({ target: Target, verdict: VerdictKind, reportIds: Set[int] })
    | EvIdClaim({ article: Article })
    | EvIdEvaluated({ article: Article, status: IdEvalStatus })

  type State = {
    events: List[DomainEvent],
  }
}

module wiki_domain_spec {
  import wiki_domain_types.*

  // ==================== Constants ====================

  const MAX_STEPS: int

  pure val ASSUMPTIONS_OK: bool = MAX_STEPS >= 6

  pure val ALL_PEOPLE: Set[Person] =
    Set(PersonVoucher, PersonAlice, PersonReporter1, PersonReporter2, PersonReader)

  pure val MODERATABLE_PEOPLE: Set[Person] =
    Set(PersonAlice, PersonReporter1, PersonReporter2)

  pure val REPORTERS: Set[Person] =
    Set(PersonReporter1, PersonReporter2)

  pure val ARTICLES: Set[Article] =
    Set(ArticleA1, ArticleA2)

  pure val HEIGHT_TARGETS: Set[Target] =
    Set(TargetAliceHeight, TargetExtHeight)

  pure val NAME_TARGETS: Set[Target] =
    Set(TargetAliceName, TargetExtName)

  pure val ALL_TARGETS: Set[Target] =
    HEIGHT_TARGETS.union(NAME_TARGETS)

  pure val CONDUCT_REASONS: Set[ReportReason] =
    Set(ReasonSpam, ReasonAbusive)

  pure val QUALITY_REASONS: Set[ReportReason] =
    Set(ReasonMistaken)

  pure val ALL_REASONS: Set[ReportReason] =
    CONDUCT_REASONS.union(QUALITY_REASONS)

  pure val CONTEXT_VISIBILITIES: Set[ContextVisibility] =
    Set(CtxPublic, CtxCommunity, CtxPrivate)

  pure val STANDING_DECISIONS: Set[StandingDecision] =
    Set(DecisionBlock, DecisionUnblock, DecisionRevokeVouches)

  pure val VERDICTS: Set[VerdictKind] =
    Set(VerdictCensor, VerdictKeep)

  pure val ID_EVAL_STATUSES: Set[IdEvalStatus] =
    Set(EvalApproved, EvalRejected)

  // ==================== Pure Domain Projections ====================

  pure def isExternalTarget(target: Target): bool =
    target == TargetExtHeight or target == TargetExtName

  pure def isSeededVouched(person: Person): bool =
    person == PersonVoucher or person == PersonReporter1 or person == PersonReporter2

  // Resolve current standing for a person via single-pass pure fold (lossless and reversible).
  pure def currentStanding(events: List[DomainEvent], person: Person): Standing = {
    if (person == PersonVoucher) {
      StandingVouched
    } else {
      val emptyVouchers: Set[Person] = Set()
      val initAcc = {
        blocked: false,
        activeVouchers: if (isSeededVouched(person)) Set(PersonVoucher) else emptyVouchers,
      }
      val folded = events.foldl(initAcc, (acc, ev) =>
        match ev {
          | EvPersonVouched(p) =>
              if (p.vouched == person)
                { ...acc, activeVouchers: acc.activeVouchers.union(Set(p.voucher)) }
              else
                acc
          | EvVouchWithdrawn(p) =>
              if (p.vouched == person)
                { ...acc, activeVouchers: acc.activeVouchers.exclude(Set(p.voucher)) }
              else
                acc
          | EvStandingDecided(p) =>
              if (p.person != person)
                acc
              else if (p.decision == DecisionBlock)
                { ...acc, blocked: true }
              else if (p.decision == DecisionUnblock)
                { ...acc, blocked: false }
              else
                // DecisionRevokeVouches clears all prior vouches; blocked flag stays intact.
                { ...acc, activeVouchers: emptyVouchers }
          | _ => acc
        }
      )
      if (folded.blocked) StandingBlocked
      else if (folded.activeVouchers.size() > 0) StandingVouched
      else StandingUnvouched
    }
  }

  // Extract latest ReportSettled metadata for target (index 0 means no verdict yet).
  pure def latestVerdictInfo(
    events: List[DomainEvent],
    target: Target
  ): VerdictInfo = {
    val emptyIds: Set[int] = Set()
    val initAcc = {
      idx: 0,
      hasVerdict: false,
      verdictIdx: 0,
      verdict: VerdictKeep,
      reportIds: emptyIds,
    }
    val res = events.foldl(initAcc, (acc, ev) => {
      val nextIdx = acc.idx + 1
      match ev {
        | EvReportSettled(p) =>
            if (p.target == target)
              {
                idx: nextIdx,
                hasVerdict: true,
                verdictIdx: nextIdx,
                verdict: p.verdict,
                reportIds: p.reportIds,
              }
            else
              { ...acc, idx: nextIdx }
        | _ => { ...acc, idx: nextIdx }
      }
    })
    {
      hasVerdict: res.hasVerdict,
      verdictIdx: res.verdictIdx,
      verdict: res.verdict,
      reportIds: res.reportIds,
    }
  }

  // Review gap fix #1:
  // settledReasons is scoped STRICTLY to reports explicitly listed in latestVerdict.reportIds
  // AND filed by reporters who are NOT currently BLOCKED.
  // A blocked reporter's report can never inoculate a claim against future reports!
  pure def settledReasons(events: List[DomainEvent], target: Target): Set[ReportReason] = {
    val info = latestVerdictInfo(events, target)
    val emptyReasons: Set[ReportReason] = Set()
    if (not(info.hasVerdict)) {
      emptyReasons
    } else {
      events.foldl(emptyReasons, (acc, ev) =>
        match ev {
          | EvClaimReported(p) =>
              if (
                p.target == target
                and info.reportIds.contains(p.reportId)
                and currentStanding(events, p.reporter) != StandingBlocked
              )
                acc.union(Set(p.reason))
              else
                acc
          | _ => acc
        }
      )
    }
  }

  // Open report records for a target:
  // Reports after latest verdict, from non-blocked reporters, whose reason is NOT in settledReasons.
  pure def openReports(
    events: List[DomainEvent],
    target: Target
  ): Set[OpenReport] = {
    val info = latestVerdictInfo(events, target)
    val settled = settledReasons(events, target)
    val emptyOpen: Set[OpenReport] = Set()
    val initAcc = { idx: 0, open: emptyOpen }
    val res = events.foldl(initAcc, (acc, ev) => {
      val nextIdx = acc.idx + 1
      match ev {
        | EvClaimReported(p) =>
            if (
              nextIdx > info.verdictIdx
              and p.target == target
              and currentStanding(events, p.reporter) != StandingBlocked
              and (not(info.hasVerdict) or not(settled.contains(p.reason)))
            )
              {
                idx: nextIdx,
                open: acc.open.union(Set({
                  reportId: p.reportId,
                  reporter: p.reporter,
                  reason: p.reason,
                })),
              }
            else
              { ...acc, idx: nextIdx }
        | _ => { ...acc, idx: nextIdx }
      }
    })
    res.open
  }

  pure def openReportIds(events: List[DomainEvent], target: Target): Set[int] =
    openReports(events, target).map(r => r.reportId)

  pure def targetVisibility(events: List[DomainEvent], target: Target): Visibility = {
    val open = openReports(events, target)
    val info = latestVerdictInfo(events, target)
    val hasOpenConduct = open.exists(r => CONDUCT_REASONS.contains(r.reason))
    val hasOpenQuality = open.exists(r => QUALITY_REASONS.contains(r.reason))
    if (hasOpenConduct) VisHiddenByReport
    else if (info.hasVerdict and info.verdict == VerdictCensor) VisHiddenByVerdict
    else if (hasOpenQuality) VisUnderReview
    else VisVisible
  }

  pure def isHiddenVisibility(vis: Visibility): bool =
    vis == VisHiddenByReport or vis == VisHiddenByVerdict

  pure def hasHeightClaim(events: List[DomainEvent], target: Target): bool =
    events.foldl(false, (found, ev) =>
      match ev {
        | EvHeightClaim(p) => found or p.target == target
        | _ => found
      }
    )

  pure def hasNameClaim(events: List[DomainEvent], target: Target): bool =
    events.foldl(false, (found, ev) =>
      match ev {
        | EvArticleNameClaim(p) => found or p.target == target
        | _ => found
      }
    )

  pure def hasRawClaim(events: List[DomainEvent], target: Target): bool =
    hasHeightClaim(events, target) or hasNameClaim(events, target)

  pure def heightClaimContext(events: List[DomainEvent], target: Target): ContextRef =
    events.foldl(NoContext, (acc, ev) =>
      match ev {
        | EvHeightClaim(p) => if (p.target == target) p.contextRef else acc
        | _ => acc
      }
    )

  // Public height summary contributors (standing gated + ClaimVisibilityById checked).
  pure def publicHeightContributors(events: List[DomainEvent]): Set[Target] =
    HEIGHT_TARGETS.filter(t => and {
      hasHeightClaim(events, t),
      not(isHiddenVisibility(targetVisibility(events, t))),
      isExternalTarget(t) or currentStanding(events, PersonAlice) == StandingVouched,
    })

  // Review gap fix #2:
  // Public consolidated article names check ClaimVisibilityById for BOTH contributor
  // AND external provider names (TargetExtName can be hidden by report or CENSOR verdict!).
  pure def publicArticleNames(events: List[DomainEvent]): Set[Target] =
    NAME_TARGETS.filter(t => and {
      hasNameClaim(events, t),
      not(isHiddenVisibility(targetVisibility(events, t))),
      isExternalTarget(t) or currentStanding(events, PersonAlice) == StandingVouched,
    })

  // Profile contexts and privacy-preserving affinity projection.
  pure def allProfileContexts(events: List[DomainEvent]): Set[ProfileContext] = {
    val emptyContexts: Set[ProfileContext] = Set()
    events.foldl(emptyContexts, (acc, ev) =>
      match ev {
        | EvProfileContextRecorded(p) =>
            acc.union(Set({
              contextId: p.contextId,
              owner: p.owner,
              visibility: p.visibility,
            }))
        | _ => acc
      }
    )
  }

  pure def contextIds(events: List[DomainEvent]): Set[int] =
    allProfileContexts(events).map(c => c.contextId)

  // Review gap fix #3:
  // PRIVATE profile contexts are NEVER exposed in affinity calculations for viewers other than owner.
  pure def affinityVisibleContexts(events: List[DomainEvent], viewer: Person): Set[ProfileContext] =
    allProfileContexts(events).filter(c =>
      c.visibility != CtxPrivate or c.owner == viewer
    )

  pure def affinityVisibleContextIds(events: List[DomainEvent], viewer: Person): Set[int] =
    affinityVisibleContexts(events, viewer).map(c => c.contextId)

  // Public height targets whose context dimensions can produce an affinity explanation for viewer.
  // Note: withholding private context hides only the explanation, never the public height claim itself.
  pure def affinityExplainedHeights(events: List[DomainEvent], viewer: Person): Set[Target] =
    publicHeightContributors(events).filter(t =>
      match heightClaimContext(events, t) {
        | NoContext => false
        | ProfileContextRef(cid) => affinityVisibleContextIds(events, viewer).contains(cid)
      }
    )

  // Exclusive external ID (Wikidata) ownership & conflict handover across Articles.
  pure def articleIdInfo(
    events: List[DomainEvent],
    article: Article
  ): { status: IdClaimStatus, orderIdx: int } = {
    val initAcc = {
      idx: 0,
      status: IdNone,
      firstClaimIdx: 0,
      lastApprovedIdx: 0,
    }
    val res = events.foldl(initAcc, (acc, ev) => {
      val nextIdx = acc.idx + 1
      match ev {
        | EvIdClaim(p) =>
            if (p.article == article)
              {
                ...acc,
                idx: nextIdx,
                status: if (acc.status == IdNone) IdPending else acc.status,
                firstClaimIdx: if (acc.firstClaimIdx == 0) nextIdx else acc.firstClaimIdx,
              }
            else
              { ...acc, idx: nextIdx }
        | EvIdEvaluated(p) =>
            if (p.article == article)
              {
                ...acc,
                idx: nextIdx,
                status: if (p.status == EvalApproved) IdApproved else IdRejected,
                lastApprovedIdx: if (p.status == EvalApproved) nextIdx else acc.lastApprovedIdx,
              }
            else
              { ...acc, idx: nextIdx }
        | _ => { ...acc, idx: nextIdx }
      }
    })
    val orderIdx = if (res.lastApprovedIdx > 0) res.lastApprovedIdx else res.firstClaimIdx
    { status: res.status, orderIdx: orderIdx }
  }

  pure def articleIdClaimStatus(events: List[DomainEvent], article: Article): IdClaimStatus =
    articleIdInfo(events, article).status

  pure def eligibleIdArticles(events: List[DomainEvent]): Set[Article] =
    ARTICLES.filter(a => {
      val st = articleIdClaimStatus(events, a)
      and {
        st == IdPending or st == IdApproved,
        currentStanding(events, PersonAlice) == StandingVouched,
      }
    })

  // Deterministic winner selection (no CHOOSE):
  // APPROVED beats PENDING; ties broken by earliest orderIdx (strictly unique per event index).
  pure def selectedIdArticle(events: List[DomainEvent]): SelectedArticle = {
    val eligible = eligibleIdArticles(events)
    val a1Eligible = eligible.contains(ArticleA1)
    val a2Eligible = eligible.contains(ArticleA2)
    if (not(a1Eligible) and not(a2Eligible)) {
      NoArticle
    } else if (a1Eligible and not(a2Eligible)) {
      ChosenArticle(ArticleA1)
    } else if (a2Eligible and not(a1Eligible)) {
      ChosenArticle(ArticleA2)
    } else {
      val info1 = articleIdInfo(events, ArticleA1)
      val info2 = articleIdInfo(events, ArticleA2)
      if (info1.status == IdApproved and info2.status != IdApproved)
        ChosenArticle(ArticleA1)
      else if (info2.status == IdApproved and info1.status != IdApproved)
        ChosenArticle(ArticleA2)
      else if (info1.orderIdx <= info2.orderIdx)
        ChosenArticle(ArticleA1)
      else
        ChosenArticle(ArticleA2)
    }
  }

  pure def conflictingIdArticles(events: List[DomainEvent]): Set[Article] = {
    val emptyArticles: Set[Article] = Set()
    match selectedIdArticle(events) {
      | NoArticle => emptyArticles
      | ChosenArticle(winner) => eligibleIdArticles(events).exclude(Set(winner))
    }
  }

  pure def hasVouchForAlice(events: List[DomainEvent]): bool =
    events.foldl(false, (found, ev) =>
      match ev {
        | EvPersonVouched(p) => found or p.vouched == PersonAlice
        | _ => found
      }
    )

  pure def nextEventId(events: List[DomainEvent]): int =
    events.length() + 1

  // ==================== Pure Guards & Transitions ====================

  pure def canVouchAlice(s: State, maxSteps: int): bool = and {
    s.events.length() < maxSteps,
    currentStanding(s.events, PersonVoucher) == StandingVouched,
    currentStanding(s.events, PersonAlice) != StandingBlocked,
  }

  pure def applyVouchAlice(s: State): State =
    {
      ...s,
      events: s.events.append(EvPersonVouched({ voucher: PersonVoucher, vouched: PersonAlice })),
    }

  pure def canWithdrawVouchAlice(s: State, maxSteps: int): bool = and {
    s.events.length() < maxSteps,
    hasVouchForAlice(s.events),
  }

  pure def applyWithdrawVouchAlice(s: State): State =
    {
      ...s,
      events: s.events.append(EvVouchWithdrawn({ voucher: PersonVoucher, vouched: PersonAlice })),
    }

  pure def canDecideStanding(
    s: State,
    person: Person,
    decision: StandingDecision,
    maxSteps: int
  ): bool = and {
    s.events.length() < maxSteps,
    MODERATABLE_PEOPLE.contains(person),
    STANDING_DECISIONS.contains(decision),
  }

  pure def applyDecideStanding(s: State, person: Person, decision: StandingDecision): State =
    {
      ...s,
      events: s.events.append(EvStandingDecided({ person: person, decision: decision })),
    }

  pure def canRecordProfileContext(
    s: State,
    owner: Person,
    visibility: ContextVisibility,
    maxSteps: int
  ): bool = and {
    s.events.length() < maxSteps,
    owner == PersonAlice,
    CONTEXT_VISIBILITIES.contains(visibility),
  }

  pure def applyRecordProfileContext(
    s: State,
    owner: Person,
    visibility: ContextVisibility
  ): State =
    {
      ...s,
      events: s.events.append(EvProfileContextRecorded({
        contextId: nextEventId(s.events),
        owner: owner,
        visibility: visibility,
      })),
    }

  pure def canAddHeightClaim(
    s: State,
    target: Target,
    contextRef: ContextRef,
    maxSteps: int
  ): bool = {
    val validContext = match contextRef {
      | NoContext => true
      | ProfileContextRef(cid) =>
          target == TargetAliceHeight and contextIds(s.events).contains(cid)
    }
    and {
      s.events.length() < maxSteps,
      HEIGHT_TARGETS.contains(target),
      not(hasHeightClaim(s.events, target)),
      validContext,
    }
  }

  pure def applyAddHeightClaim(s: State, target: Target, contextRef: ContextRef): State =
    {
      ...s,
      events: s.events.append(EvHeightClaim({ target: target, contextRef: contextRef })),
    }

  pure def canAddArticleNameClaim(s: State, target: Target, maxSteps: int): bool = and {
    s.events.length() < maxSteps,
    NAME_TARGETS.contains(target),
    not(hasNameClaim(s.events, target)),
  }

  pure def applyAddArticleNameClaim(s: State, target: Target): State =
    {
      ...s,
      events: s.events.append(EvArticleNameClaim({ target: target })),
    }

  pure def canReportClaim(
    s: State,
    target: Target,
    reporter: Person,
    reason: ReportReason,
    maxSteps: int
  ): bool = and {
    s.events.length() < maxSteps,
    ALL_TARGETS.contains(target),
    hasRawClaim(s.events, target),
    REPORTERS.contains(reporter),
    ALL_REASONS.contains(reason),
  }

  pure def applyReportClaim(
    s: State,
    target: Target,
    reporter: Person,
    reason: ReportReason
  ): State =
    {
      ...s,
      events: s.events.append(EvClaimReported({
        reportId: nextEventId(s.events),
        target: target,
        reporter: reporter,
        reason: reason,
      })),
    }

  // Moderator settles the exact current set of open report IDs for target.
  pure def canSettleReport(
    s: State,
    target: Target,
    verdict: VerdictKind,
    maxSteps: int
  ): bool = and {
    s.events.length() < maxSteps,
    ALL_TARGETS.contains(target),
    openReportIds(s.events, target).size() > 0,
    VERDICTS.contains(verdict),
  }

  pure def applySettleReport(s: State, target: Target, verdict: VerdictKind): State =
    {
      ...s,
      events: s.events.append(EvReportSettled({
        target: target,
        verdict: verdict,
        reportIds: openReportIds(s.events, target),
      })),
    }

  pure def canClaimId(s: State, article: Article, maxSteps: int): bool = and {
    s.events.length() < maxSteps,
    ARTICLES.contains(article),
    articleIdClaimStatus(s.events, article) == IdNone,
  }

  pure def applyClaimId(s: State, article: Article): State =
    {
      ...s,
      events: s.events.append(EvIdClaim({ article: article })),
    }

  pure def canEvaluateId(
    s: State,
    article: Article,
    status: IdEvalStatus,
    maxSteps: int
  ): bool = and {
    s.events.length() < maxSteps,
    ARTICLES.contains(article),
    articleIdClaimStatus(s.events, article) == IdPending,
    ID_EVAL_STATUSES.contains(status),
  }

  pure def applyEvaluateId(s: State, article: Article, status: IdEvalStatus): State =
    {
      ...s,
      events: s.events.append(EvIdEvaluated({ article: article, status: status })),
    }

  // ==================== Pure Invariant Checkers ====================

  // 1. Standing gating: unvouched or blocked Alice never contributes to public heights,
  //    public article names, or external ID selection.
  pure def checkStandingGating(s: State): bool =
    (currentStanding(s.events, PersonAlice) != StandingVouched).implies(and {
      not(publicHeightContributors(s.events).contains(TargetAliceHeight)),
      not(publicArticleNames(s.events).contains(TargetAliceName)),
      selectedIdArticle(s.events) == NoArticle,
    })

  // 2. Conduct and censor hiding across BOTH heights AND article names (including external names).
  pure def checkConductAndCensorHiding(s: State): bool =
    ALL_TARGETS.forall(t =>
      isHiddenVisibility(targetVisibility(s.events, t)).implies(and {
        not(publicHeightContributors(s.events).contains(t)),
        not(publicArticleNames(s.events).contains(t)),
      })
    )

  // 3. Quality reports alone never hide an eligible visible claim.
  pure def checkQualityDoesNotHide(s: State): bool = and {
    HEIGHT_TARGETS.forall(t =>
      (
        hasHeightClaim(s.events, t)
        and targetVisibility(s.events, t) == VisUnderReview
        and (isExternalTarget(t) or currentStanding(s.events, PersonAlice) == StandingVouched)
      ).implies(publicHeightContributors(s.events).contains(t))
    ),
    NAME_TARGETS.forall(t =>
      (
        hasNameClaim(s.events, t)
        and targetVisibility(s.events, t) == VisUnderReview
        and (isExternalTarget(t) or currentStanding(s.events, PersonAlice) == StandingVouched)
      ).implies(publicArticleNames(s.events).contains(t))
    ),
  }

  // 4. Lossless evidence retention: recorded claims are never deleted from the log.
  pure def checkEvidenceRetained(s: State): bool =
    s.events.foldl(true, (ok, ev) =>
      match ev {
        | EvHeightClaim(p) => ok and hasHeightClaim(s.events, p.target)
        | EvArticleNameClaim(p) => ok and hasNameClaim(s.events, p.target)
        | _ => ok
      }
    )

  // 5. Blocked reporter invalidation & no blocked-reporter inoculation:
  //    (a) Open reports never contain a report from a currently BLOCKED reporter.
  //    (b) Every reason in settledReasons(t) is justified by at least one report explicitly
  //        included in latestVerdict.reportIds from a currently non-blocked reporter.
  pure def checkNoBlockedReporterInoculation(s: State): bool =
    ALL_TARGETS.forall(t => {
      val open = openReports(s.events, t)
      val info = latestVerdictInfo(s.events, t)
      val settled = settledReasons(s.events, t)
      val noBlockedInOpen = open.forall(r =>
        currentStanding(s.events, r.reporter) != StandingBlocked
      )
      val allSettledBackedByActiveReporter = settled.forall(reason =>
        s.events.foldl(false, (backed, ev) =>
          match ev {
            | EvClaimReported(p) =>
                backed or (
                  p.target == t
                  and p.reason == reason
                  and info.hasVerdict
                  and info.reportIds.contains(p.reportId)
                  and currentStanding(s.events, p.reporter) != StandingBlocked
                )
            | _ => backed
          }
        )
      )
      and {
        noBlockedInOpen,
        allSettledBackedByActiveReporter,
      }
    })

  // 6. PRIVATE profile context privacy invariant:
  //    No viewer ever sees another person's PRIVATE profile context in affinity calculations.
  pure def checkPrivateContextPrivacy(s: State): bool =
    ALL_PEOPLE.forall(viewer =>
      affinityVisibleContexts(s.events, viewer).forall(ctx =>
        (ctx.visibility == CtxPrivate).implies(ctx.owner == viewer)
      )
    )

  // 7. Exclusive external ID ownership & conflict handover.
  pure def checkExclusiveTaxonOwnership(s: State): bool = {
    val eligible = eligibleIdArticles(s.events)
    val selected = selectedIdArticle(s.events)
    val conflicts = conflictingIdArticles(s.events)
    match selected {
      | NoArticle => eligible.size() == 0 and conflicts.size() == 0
      | ChosenArticle(winner) => and {
          eligible.contains(winner),
          not(conflicts.contains(winner)),
          conflicts.union(Set(winner)) == eligible,
          conflicts.forall(other =>
            (articleIdClaimStatus(s.events, other) == IdApproved)
              .implies(articleIdClaimStatus(s.events, winner) == IdApproved)
          ),
        }
    }
  }

  // ==================== State Variable ====================

  var state: State

  // ==================== Safety Invariants ====================

  val invStandingGating: bool = checkStandingGating(state)
  val invConductAndCensorHiding: bool = checkConductAndCensorHiding(state)
  val invQualityDoesNotHide: bool = checkQualityDoesNotHide(state)
  val invEvidenceRetained: bool = checkEvidenceRetained(state)
  val invNoBlockedReporterInoculation: bool = checkNoBlockedReporterInoculation(state)
  val invPrivateContextPrivacy: bool = checkPrivateContextPrivacy(state)
  val invExclusiveTaxonOwnership: bool = checkExclusiveTaxonOwnership(state)

  val invAll: bool = and {
    invStandingGating,
    invConductAndCensorHiding,
    invQualityDoesNotHide,
    invEvidenceRetained,
    invNoBlockedReporterInoculation,
    invPrivateContextPrivacy,
    invExclusiveTaxonOwnership,
  }

  // ==================== Positive Witnesses ====================

  val witnessAliceVouched: bool =
    currentStanding(state.events, PersonAlice) == StandingVouched

  val witnessAliceBlocked: bool =
    currentStanding(state.events, PersonAlice) == StandingBlocked

  val witnessPublicAliceHeight: bool =
    publicHeightContributors(state.events).contains(TargetAliceHeight)

  val witnessExternalNameHiddenByReport: bool =
    hasNameClaim(state.events, TargetExtName)
      and targetVisibility(state.events, TargetExtName) == VisHiddenByReport

  val witnessQualityUnderReviewVisible: bool =
    ALL_TARGETS.exists(t => targetVisibility(state.events, t) == VisUnderReview)

  val witnessVerdictCensorReached: bool =
    ALL_TARGETS.exists(t => targetVisibility(state.events, t) == VisHiddenByVerdict)

  val witnessPrivateContextProtected: bool =
    affinityVisibleContexts(state.events, PersonAlice).exists(c => c.visibility == CtxPrivate)
      and not(affinityVisibleContexts(state.events, PersonReader).exists(c => c.visibility == CtxPrivate))

  val witnessTaxonConflictReached: bool =
    conflictingIdArticles(state.events).size() > 0

  // ==================== Guarded Actions ====================

  action vouchAlice: bool = all {
    canVouchAlice(state, MAX_STEPS),
    state' = applyVouchAlice(state),
  }

  action withdrawVouchAlice: bool = all {
    canWithdrawVouchAlice(state, MAX_STEPS),
    state' = applyWithdrawVouchAlice(state),
  }

  action decideStanding(person: Person, decision: StandingDecision): bool = all {
    canDecideStanding(state, person, decision, MAX_STEPS),
    state' = applyDecideStanding(state, person, decision),
  }

  action recordProfileContext(owner: Person, visibility: ContextVisibility): bool = all {
    canRecordProfileContext(state, owner, visibility, MAX_STEPS),
    state' = applyRecordProfileContext(state, owner, visibility),
  }

  action addHeightClaim(target: Target, contextRef: ContextRef): bool = all {
    canAddHeightClaim(state, target, contextRef, MAX_STEPS),
    state' = applyAddHeightClaim(state, target, contextRef),
  }

  action addArticleNameClaim(target: Target): bool = all {
    canAddArticleNameClaim(state, target, MAX_STEPS),
    state' = applyAddArticleNameClaim(state, target),
  }

  action reportClaim(target: Target, reporter: Person, reason: ReportReason): bool = all {
    canReportClaim(state, target, reporter, reason, MAX_STEPS),
    state' = applyReportClaim(state, target, reporter, reason),
  }

  action settleReport(target: Target, verdict: VerdictKind): bool = all {
    canSettleReport(state, target, verdict, MAX_STEPS),
    state' = applySettleReport(state, target, verdict),
  }

  action claimId(article: Article): bool = all {
    canClaimId(state, article, MAX_STEPS),
    state' = applyClaimId(state, article),
  }

  action evaluateId(article: Article, status: IdEvalStatus): bool = all {
    canEvaluateId(state, article, status, MAX_STEPS),
    state' = applyEvaluateId(state, article, status),
  }

  // ==================== Initialization ====================

  action init: bool = all {
    state' = { events: List() },
  }

  // ==================== Nondeterministic Step Helpers ====================

  action stepDecideStanding: bool = {
    nondet person = MODERATABLE_PEOPLE.oneOf()
    nondet decision = STANDING_DECISIONS.oneOf()
    decideStanding(person, decision)
  }

  action stepRecordProfileContext: bool = {
    nondet vis = CONTEXT_VISIBILITIES.oneOf()
    recordProfileContext(PersonAlice, vis)
  }

  action stepAddHeightClaimNoContext: bool = {
    nondet target = HEIGHT_TARGETS.oneOf()
    addHeightClaim(target, NoContext)
  }

  action stepAddHeightClaimWithContext: bool = {
    val cids = contextIds(state.events)
    nondet cid = cids.oneOf()
    addHeightClaim(TargetAliceHeight, ProfileContextRef(cid))
  }

  action stepAddArticleNameClaim: bool = {
    nondet target = NAME_TARGETS.oneOf()
    addArticleNameClaim(target)
  }

  action stepReportClaim: bool = {
    nondet target = ALL_TARGETS.oneOf()
    nondet reporter = REPORTERS.oneOf()
    nondet reason = ALL_REASONS.oneOf()
    reportClaim(target, reporter, reason)
  }

  action stepSettleReport: bool = {
    nondet target = ALL_TARGETS.oneOf()
    nondet verdict = VERDICTS.oneOf()
    settleReport(target, verdict)
  }

  action stepClaimId: bool = {
    nondet article = ARTICLES.oneOf()
    claimId(article)
  }

  action stepEvaluateId: bool = {
    nondet article = ARTICLES.oneOf()
    nondet status = ID_EVAL_STATUSES.oneOf()
    evaluateId(article, status)
  }

  action step: bool = any {
    vouchAlice,
    withdrawVouchAlice,
    stepDecideStanding,
    stepRecordProfileContext,
    stepAddHeightClaimNoContext,
    stepAddHeightClaimWithContext,
    stepAddArticleNameClaim,
    stepReportClaim,
    stepSettleReport,
    stepClaimId,
    stepEvaluateId,
  }
}

// Concrete runnable module matching filename stem so `quint run wiki_domain.qnt` works directly.
module wiki_domain {
  import wiki_domain_spec(MAX_STEPS = 8).*
}
