import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, "..")
const formalDir = join(rootDir, "formal")
const jarPath = join(rootDir, ".tools", "tla2tools.jar")

function runTlc(tlaPath, cfgPath, workDir) {
  try {
    const stdout = execFileSync(
      "java",
      [
        "-XX:+UseParallelGC",
        "-cp",
        jarPath,
        "tlc2.TLC",
        "-workers",
        "auto",
        "-cleanup",
        "-metadir",
        join(workDir, "states"),
        "-config",
        cfgPath,
        tlaPath,
      ],
      { cwd: workDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    )
    return { ok: true, output: stdout }
  } catch (err) {
    const output = `${err.stdout ?? ""}\n${err.stderr ?? ""}`
    return { ok: false, output }
  }
}

function parseStats(output) {
  const match = output.match(/(\d+) states generated, (\d+) distinct states found/)
  if (!match) return "stats unavailable"
  return `${match[1]} states generated, ${match[2]} distinct states`
}

function parseViolation(output) {
  const match = output.match(/Error: Invariant (\w+) is violated/)
  return match ? match[1] : null
}

function runSpec(name) {
  const workDir = mkdtempSync(join(tmpdir(), `tlc-${name}-`))
  try {
    const tlaSrc = join(formalDir, `${name}.tla`)
    const cfgSrc = join(formalDir, `${name}.cfg`)
    const tlaDst = join(workDir, `${name}.tla`)
    const cfgDst = join(workDir, `${name}.cfg`)
    copyFileSync(tlaSrc, tlaDst)
    copyFileSync(cfgSrc, cfgDst)

    const result = runTlc(tlaDst, cfgDst, workDir)
    if (!result.ok) {
      console.error(`FAIL ${name}:\n${result.output}`)
      process.exitCode = 1
      return false
    }
    console.log(`PASS ${name}: ${parseStats(result.output)}`)
    return true
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

/**
 * Negative ("able to fail") mutation checks per pstack create-formal-verification-skill:
 * verifies that each critical invariant ACTUALLY fails when its protection is broken.
 */
function runNegativeCheck({ spec, label, find, replace, expectedInvariant }) {
  const workDir = mkdtempSync(join(tmpdir(), `tlc-mut-${spec}-`))
  try {
    const tlaContent = readFileSync(join(formalDir, `${spec}.tla`), "utf8")
    if (!tlaContent.includes(find)) {
      console.error(`MUTATION SETUP ERROR (${label}): target snippet not found`)
      process.exitCode = 1
      return false
    }
    const mutated = tlaContent.replace(find, replace)
    const tlaDst = join(workDir, `${spec}.tla`)
    const cfgDst = join(workDir, `${spec}.cfg`)
    writeFileSync(tlaDst, mutated)
    copyFileSync(join(formalDir, `${spec}.cfg`), cfgDst)

    const result = runTlc(tlaDst, cfgDst, workDir)
    const violated = parseViolation(result.output)
    if (result.ok || violated !== expectedInvariant) {
      console.error(
        `MUTATION FAIL (${label}): expected ${expectedInvariant} to fail, got ok=${result.ok}, violated=${violated}`,
      )
      process.exitCode = 1
      return false
    }
    console.log(`PASS negative check [${label}] -> caught ${violated}`)
    return true
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

console.log("=== Formal Model Checking (TLC) ===")
const ok1 = runSpec("SingleNodeRama")
const ok2 = runSpec("WikiDomain")

console.log("\n=== Negative Mutation Checks (Able-to-Fail Proof) ===")
const muts = [
  {
    spec: "SingleNodeRama",
    label: "TOCTOU race: GuardedVouch skips catch-up check",
    find: "/\\ committedOffset = Len(depot)   \\* Must catch up before checking derived state!",
    replace: "/\\ TRUE   \\* BROKEN: skipped catch-up!",
    expectedInvariant: "InvGuardedCommandSafety",
  },
  {
    spec: "SingleNodeRama",
    label: "Phantom trigger: BeginMicrobatch writes outbox before commit",
    find: "IN staged' = [active |-> TRUE, endOffset |-> endOffset, nextState |-> nextState, newIntents |-> newIntents]\n    /\\ UNCHANGED <<depot, committedOffset, committedState, outbox, executedTriggers, ackWaiters, rebuild, conflictRejected>>",
    replace:
      "IN /\\ staged' = [active |-> TRUE, endOffset |-> endOffset, nextState |-> nextState, newIntents |-> newIntents]\n          /\\ outbox' = outbox \\cup newIntents\n    /\\ UNCHANGED <<depot, committedOffset, committedState, executedTriggers, ackWaiters, rebuild, conflictRejected>>",
    expectedInvariant: "InvNoPhantomTriggers",
  },
  {
    spec: "SingleNodeRama",
    label: "Non-atomic commit: CommitMicrobatch updates state without advancing offset",
    find: "/\\ committedOffset' = staged.endOffset\n    /\\ committedState' = staged.nextState",
    replace: "/\\ committedOffset' = committedOffset\n    /\\ committedState' = staged.nextState",
    expectedInvariant: "InvReplayEquivalence",
  },
  {
    spec: "SingleNodeRama",
    label: "Ack linearizability broken: ResolveAckWaiter unblocks before commit",
    find: "/\\ committedOffset >= ackWaiters[cmdId].offset",
    replace: "/\\ TRUE",
    expectedInvariant: "InvAckLinearizability",
  },
  {
    spec: "WikiDomain",
    label: "Blocked reporter not filtered from OpenReports",
    find: "/\\ CurrentStanding(events[i].reporter) /= \"BLOCKED\"",
    replace: "/\\ TRUE",
    expectedInvariant: "InvBlockedReporterIgnored",
  },
  {
    spec: "WikiDomain",
    label: "Unvouched author leaks into public height summary",
    find: "/\\ (t = \"obs_ext\" \\/ CurrentStanding(\"alice\") = \"VOUCHED\")",
    replace: "/\\ TRUE",
    expectedInvariant: "InvStandingGating",
  },
]

let allMutsOk = true
for (const mut of muts) {
  if (!runNegativeCheck(mut)) allMutsOk = false
}

if (!ok1 || !ok2 || !allMutsOk) {
  process.exit(1)
}
console.log("\nAll formal specs and negative mutation checks PASSED.")
