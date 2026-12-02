// -*- mode: Bluespec; -*-
//
// Deterministic and scenario tests for Gororobas Wiki Domain (wiki_domain.qnt).
// Run with: quint test experiments/single-node-rama/formal/wiki_domain_test.qnt

module wiki_domain_test {
  import wiki_domain_types.* from "./wiki_domain"
  import wiki_domain_spec(MAX_STEPS = 8).* from "./wiki_domain"

  run assumptionsTest =
    init.expect(ASSUMPTIONS_OK)

  // Standing gating + lossless reversibility:
  // Unvouched Alice's height claim stays stored, appears once vouched, hides when blocked,
  // and reappears cleanly when unblocked.
  run standingGatingAndLosslessReversibilityTest =
    init
      .then(addHeightClaim(TargetAliceHeight, NoContext))
      .expect(and {
        invAll,
        hasHeightClaim(state.events, TargetAliceHeight),
        not(publicHeightContributors(state.events).contains(TargetAliceHeight)),
      })
      .then(vouchAlice)
      .expect(and {
        invAll,
        publicHeightContributors(state.events).contains(TargetAliceHeight),
      })
      .then(decideStanding(PersonAlice, DecisionBlock))
      .expect(and {
        invAll,
        not(publicHeightContributors(state.events).contains(TargetAliceHeight)),
      })
      .then(decideStanding(PersonAlice, DecisionUnblock))
      .expect(and {
        invAll,
        publicHeightContributors(state.events).contains(TargetAliceHeight),
      })

  // Closes review gap #1 (blocked-reporter inoculation loophole):
  // Reporter1 reports SPAM and gets settled KEEP, then Reporter1 is BLOCKED.
  // Because Reporter1 is now blocked, SPAM is no longer in settledReasons,
  // so a fresh SPAM report from Reporter2 MUST reopen and hide the claim!
  run blockedReporterCannotInoculateTest =
    init
      .then(vouchAlice)
      .then(addHeightClaim(TargetAliceHeight, NoContext))
      .then(reportClaim(TargetAliceHeight, PersonReporter1, ReasonSpam))
      .expect(and {
        invAll,
        targetVisibility(state.events, TargetAliceHeight) == VisHiddenByReport,
      })
      .then(settleReport(TargetAliceHeight, VerdictKeep))
      .expect(and {
        invAll,
        targetVisibility(state.events, TargetAliceHeight) == VisVisible,
        settledReasons(state.events, TargetAliceHeight) == Set(ReasonSpam),
      })
      // Block Reporter1: their settled report no longer inoculates the target.
      .then(decideStanding(PersonReporter1, DecisionBlock))
      .expect(and {
        invAll,
        settledReasons(state.events, TargetAliceHeight) == Set(),
      })
      // Reporter2 files SPAM: it reopens and immediately hides the claim!
      .then(reportClaim(TargetAliceHeight, PersonReporter2, ReasonSpam))
      .expect(and {
        invAll,
        targetVisibility(state.events, TargetAliceHeight) == VisHiddenByReport,
        not(publicHeightContributors(state.events).contains(TargetAliceHeight)),
      })

  // Closes review gap #1b: a pre-existing report from a BLOCKED reporter is excluded
  // from latestVerdict.reportIds when settling an unrelated MISTAKEN report from Reporter2.
  run blockedReporterExcludedFromVerdictReportIdsTest =
    init
      .then(vouchAlice)
      .then(addHeightClaim(TargetAliceHeight, NoContext))
      .then(reportClaim(TargetAliceHeight, PersonReporter1, ReasonSpam))
      .then(decideStanding(PersonReporter1, DecisionBlock))
      .then(reportClaim(TargetAliceHeight, PersonReporter2, ReasonMistaken))
      .then(settleReport(TargetAliceHeight, VerdictKeep))
      .expect(and {
        invAll,
        settledReasons(state.events, TargetAliceHeight) == Set(ReasonMistaken),
      })
      .then(reportClaim(TargetAliceHeight, PersonReporter2, ReasonSpam))
      .expect(and {
        invAll,
        targetVisibility(state.events, TargetAliceHeight) == VisHiddenByReport,
      })

  // Closes review gap #2 (external provider name visibility):
  // External provider names are checked against ClaimVisibilityById just like heights.
  run externalNameRespectsClaimVisibilityTest =
    init
      .then(addArticleNameClaim(TargetExtName))
      .expect(and {
        invAll,
        publicArticleNames(state.events).contains(TargetExtName),
      })
      // Quality report marks UNDER_REVIEW but keeps external name visible.
      .then(reportClaim(TargetExtName, PersonReporter1, ReasonMistaken))
      .expect(and {
        invAll,
        targetVisibility(state.events, TargetExtName) == VisUnderReview,
        publicArticleNames(state.events).contains(TargetExtName),
      })
      // Conduct report hides external name immediately.
      .then(reportClaim(TargetExtName, PersonReporter2, ReasonAbusive))
      .expect(and {
        invAll,
        targetVisibility(state.events, TargetExtName) == VisHiddenByReport,
        not(publicArticleNames(state.events).contains(TargetExtName)),
      })
      // CENSOR verdict keeps external name hidden.
      .then(settleReport(TargetExtName, VerdictCensor))
      .expect(and {
        invAll,
        targetVisibility(state.events, TargetExtName) == VisHiddenByVerdict,
        not(publicArticleNames(state.events).contains(TargetExtName)),
      })

  // Closes review gap #3 (PRIVATE profile context privacy):
  // Alice records a PRIVATE context (id=2 after vouch id=1) and attaches it to her height claim.
  // Both Alice and Reader see the public height claim, but ONLY Alice sees affinity explanations
  // derived from her PRIVATE context.
  run privateContextNotLeakedInAffinityTest =
    init
      .then(vouchAlice)
      .then(recordProfileContext(PersonAlice, CtxPrivate))
      .then(addHeightClaim(TargetAliceHeight, ProfileContextRef(2)))
      .expect(and {
        invAll,
        publicHeightContributors(state.events).contains(TargetAliceHeight),
        affinityExplainedHeights(state.events, PersonAlice).contains(TargetAliceHeight),
        not(affinityExplainedHeights(state.events, PersonReader).contains(TargetAliceHeight)),
      })

  // Exclusive external ID ownership & conflict handover:
  // A1 pending wins first; A2 pending becomes conflicting; A2 approved overtakes A1;
  // rejecting A1 clears conflict cleanly.
  run exclusiveTaxonOwnershipHandoverTest =
    init
      .then(vouchAlice)
      .then(claimId(ArticleA1))
      .then(claimId(ArticleA2))
      .expect(and {
        invAll,
        selectedIdArticle(state.events) == ChosenArticle(ArticleA1),
        conflictingIdArticles(state.events) == Set(ArticleA2),
      })
      .then(evaluateId(ArticleA2, EvalApproved))
      .expect(and {
        invAll,
        selectedIdArticle(state.events) == ChosenArticle(ArticleA2),
        conflictingIdArticles(state.events) == Set(ArticleA1),
      })
      .then(evaluateId(ArticleA1, EvalRejected))
      .expect(and {
        invAll,
        selectedIdArticle(state.events) == ChosenArticle(ArticleA2),
        conflictingIdArticles(state.events) == Set(),
      })
}
