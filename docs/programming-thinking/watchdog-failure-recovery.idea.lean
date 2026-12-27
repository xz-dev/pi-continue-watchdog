-- Std-only boundary model. Live ownership, authorization and branch receipts
-- are host observations; this model does not prove that the host supplied them.
set_option autoImplicit false

namespace WatchdogFailureRecovery

inductive Stage where
  | privateExecution | privateFormat | reviewNotSubmitted | reviewNoAnswer | reviewAbstained
  | reviewNextActionUnverified
  deriving DecidableEq, Repr

structure Ledger where
  primary : Nat
  primaryLimit : Nat
  total : Nat
  streak : Nat
  pending : Option Stage := none
  deriving DecidableEq, Repr

-- The hard total ceiling is derived, never independently configured.
def hardTotalLimit (ledger : Ledger) : Nat := 3 * ledger.primaryLimit

structure Authority where
  currentIdle : Bool
  outstandingAuthorized : Bool
  permissionBoundary : Bool
  verifiedWait : Bool
  deriving DecidableEq, Repr

def eligible (ledger : Ledger) (authority : Authority) : Bool :=
  authority.currentIdle && authority.outstandingAuthorized &&
    !authority.permissionBoundary && !authority.verifiedWait &&
    decide (ledger.primary < ledger.primaryLimit) &&
    decide (ledger.total < hardTotalLimit ledger) && decide (ledger.streak < 3)

def offer (ledger : Ledger) (authority : Authority) (stage : Stage) : Ledger :=
  if ledger.pending.isNone && eligible ledger authority then { ledger with pending := some stage }
  else ledger

-- A rejected/stale publication releases the reservation and does not charge.
-- A duplicate receipt cannot charge again since the pending offer is consumed.
def settle (ledger : Ledger) (current durable : Bool) : Ledger :=
  match ledger.pending with
  | none => ledger
  | some _ =>
    if current && durable then
      { ledger with total := ledger.total + 1, streak := ledger.streak + 1, pending := none }
    else { ledger with pending := none }

-- Only durable publication of a non-fallback outcome clears the recovery streak.
def publishNonFallbackOutcome (ledger : Ledger) : Ledger := { ledger with streak := 0 }

theorem no_authorized_work_no_offer (ledger : Ledger) (authority : Authority) (stage : Stage)
    (unknown : authority.outstandingAuthorized = false) : offer ledger authority stage = ledger := by
  simp [offer, eligible, unknown]

theorem no_fourth (ledger : Ledger) (authority : Authority) (stage : Stage)
    (cap : 3 ≤ ledger.streak) : offer ledger authority stage = ledger := by
  simp [offer, eligible, Nat.not_lt.mpr cap]

theorem primary_budget_wins (ledger : Ledger) (authority : Authority) (stage : Stage)
    (cap : ledger.primaryLimit ≤ ledger.primary) : offer ledger authority stage = ledger := by
  simp [offer, eligible, Nat.not_lt.mpr cap]

theorem hard_total_budget_wins (ledger : Ledger) (authority : Authority) (stage : Stage)
    (cap : hardTotalLimit ledger ≤ ledger.total) : offer ledger authority stage = ledger := by
  simp [offer, eligible, Nat.not_lt.mpr cap]

theorem receipt_once (ledger : Ledger) (current durable : Bool) :
    settle (settle ledger current durable) current durable = settle ledger current durable := by
  cases ledger with
  | mk primary primaryLimit total streak pending =>
    cases current <;> cases durable <;> cases pending <;> rfl

theorem no_charge_without_receipt (ledger : Ledger) (current : Bool) :
    (settle ledger current false).primary = ledger.primary ∧
    (settle ledger current false).total = ledger.total ∧
    (settle ledger current false).streak = ledger.streak := by
  cases ledger with
  | mk primary primaryLimit total streak pending => cases pending <;> simp [settle]

theorem non_fallback_reset_preserves_ledgers (ledger : Ledger) :
    (publishNonFallbackOutcome ledger).primary = ledger.primary ∧
    (publishNonFallbackOutcome ledger).total = ledger.total :=
  ⟨rfl, rfl⟩

-- Host-verified dependency state. `launchPromise` is a producer receipt or subscription that
-- merely promises notification; `unknownState` covers missing, stale or unverifiable evidence;
-- `confirmedFailure` is a failed start, failure, cancellation or lost registration;
-- `exitWithoutOutcome` is process termination whose result is not yet trustworthy.
inductive DependencyObservation where
  | exactLive | exactTerminal | confirmedFailure | exitWithoutOutcome
  | launchPromise | unknownState | missingTarget | missingPrerequisite | mismatched
  deriving DecidableEq, Repr

-- An exact current terminal receipt is a reason to reassess work, not proof
-- that the remaining deliverables are done. An observation is never permission.
inductive DependencyEffect where
  | suspend | verifyRemaining | recoverOrdinarily | pauseIncomplete
  deriving DecidableEq, Repr

-- Only an exact live observation suspends. A confirmed failure, an exit without a
-- trustworthy outcome, a bare launch promise or an unknown state can at most justify
-- one concrete authorized check; without one they produce a visible incomplete pause.
def resolveDependency (observation : DependencyObservation) (authorizedCheck : Bool) : DependencyEffect :=
  match observation with
  | .exactLive => .suspend
  | .exactTerminal => if authorizedCheck then .verifyRemaining else .pauseIncomplete
  | .missingTarget | .confirmedFailure | .exitWithoutOutcome | .launchPromise | .unknownState =>
    if authorizedCheck then .recoverOrdinarily else .pauseIncomplete
  | _ => .pauseIncomplete

theorem suspension_needs_live (observation : DependencyObservation) (authorizedCheck : Bool)
    (effect : resolveDependency observation authorizedCheck = .suspend) : observation = .exactLive := by
  cases observation <;> cases authorizedCheck <;> simp_all [resolveDependency]

-- Gate: a producer promise alone is never a wake certification.
theorem producer_promise_cannot_certify_live_wait (authorizedCheck : Bool) :
    resolveDependency .launchPromise authorizedCheck ≠ .suspend := by
  cases authorizedCheck <;> simp [resolveDependency]

-- Gate: unknown or failed status cannot certify a live wait.
theorem unknown_or_failed_cannot_certify_live_wait (authorizedCheck : Bool) :
    resolveDependency .unknownState authorizedCheck ≠ .suspend ∧
    resolveDependency .confirmedFailure authorizedCheck ≠ .suspend ∧
    resolveDependency .exitWithoutOutcome authorizedCheck ≠ .suspend := by
  cases authorizedCheck <;> simp [resolveDependency]

-- Process exit alone does not imply success: only an exact terminal receipt directs verification.
theorem exit_alone_is_not_success (authorizedCheck : Bool) :
    resolveDependency .exitWithoutOutcome authorizedCheck ≠ .verifyRemaining := by
  cases authorizedCheck <;> simp [resolveDependency]

theorem missing_target_with_next_step_recovers :
    resolveDependency .missingTarget true = .recoverOrdinarily := rfl

-- One-shot evidence identity: the exact dependency, its observed lifecycle or result revision
-- and the concrete authorized check. Prose wording, timestamps, decision IDs and notification
-- counts are not evidence identity, so reworded or repeated signals share one key.
structure CheckIdentity where
  dependency : Nat
  evidenceRevision : Nat
  check : Nat
  deriving DecidableEq, Repr

-- Tracks which verification handoffs were durably published in the current user cycle.
structure CheckMemory where
  handedOff : List CheckIdentity
  deriving DecidableEq, Repr

def alreadyHandedOff (memory : CheckMemory) (key : CheckIdentity) : Bool :=
  memory.handedOff.contains key

-- Only durable publication counts as delivery; recording is idempotent.
def recordHandoff (memory : CheckMemory) (key : CheckIdentity) : CheckMemory :=
  if alreadyHandedOff memory key then memory else ⟨key :: memory.handedOff⟩

-- At most one recovery handoff for the same check and evidence in the cycle.
def admitCheck (memory : CheckMemory) (key : CheckIdentity) : Bool :=
  !alreadyHandedOff memory key

-- A suppressed repeat becomes the single visible incomplete pause, never another turn.
def admissionFor (memory : CheckMemory) (key : CheckIdentity) (effect : DependencyEffect) : DependencyEffect :=
  if (effect == .recoverOrdinarily || effect == .verifyRemaining) && !admitCheck memory key then
    .pauseIncomplete
  else effect

theorem same_check_same_evidence_cannot_repeat (memory : CheckMemory) (key : CheckIdentity) :
    admitCheck (recordHandoff memory key) key = false := by
  by_cases h : key ∈ memory.handedOff <;> simp [admitCheck, recordHandoff, alreadyHandedOff, h]

theorem duplicate_publication_records_once (memory : CheckMemory) (key : CheckIdentity) :
    recordHandoff (recordHandoff memory key) key = recordHandoff memory key := by
  by_cases h : key ∈ memory.handedOff <;> simp [recordHandoff, alreadyHandedOff, h]

theorem repeated_same_check_becomes_incomplete_pause (memory : CheckMemory) (key : CheckIdentity) :
    admissionFor (recordHandoff memory key) key .recoverOrdinarily = .pauseIncomplete := by
  simp [admissionFor, same_check_same_evidence_cannot_repeat]

-- Recording one receipt neither suppresses new work nor reopens an earlier delivery.
theorem other_checks_keep_eligibility (memory : CheckMemory) (key other : CheckIdentity)
    (different : other ≠ key) :
    admitCheck (recordHandoff memory key) other = admitCheck memory other := by
  by_cases h : key ∈ memory.handedOff <;> simp [recordHandoff, admitCheck, alreadyHandedOff, h, different]

-- Only an owned, durable handoff changes eligibility. Route verification is a host input.
def settleCheck (m : CheckMemory) (key : CheckIdentity) (current durable : Bool) :=
  if current && durable then recordHandoff m key else m

theorem process_is_correct (m : CheckMemory) (k : CheckIdentity) :
    (∀ obs authorized, resolveDependency obs authorized = .suspend → obs = .exactLive) ∧
    (∀ current, settleCheck m k current false = m) ∧
    (∀ durable, settleCheck m k false durable = m) ∧
    admitCheck (settleCheck m k true true) k = false ∧
    (∀ other, other ≠ k → admitCheck (settleCheck m k true true) other = admitCheck m other) :=
  ⟨suspension_needs_live, fun current => by simp [settleCheck], fun _ => rfl,
   same_check_same_evidence_cannot_repeat m k, other_checks_keep_eligibility m k⟩

-- Changed evidence is eligible only if its own check has not already been delivered.
example : let m := recordHandoff (recordHandoff ⟨[]⟩ ⟨1, 1, 1⟩) ⟨1, 2, 1⟩
          admitCheck m ⟨1, 1, 1⟩ = false ∧ admitCheck m ⟨1, 3, 1⟩ = true ∧
          admitCheck m ⟨1, 2, 2⟩ = true := by decide

#print axioms process_is_correct

-- Select human-only status from an actual receipt, never from a proposal.
-- A handoff already has its ordinary agent-directed message.
inductive CycleOutcome where
  | continued
  | paused (locked : Bool) (reason : String) (resumesOn : String)
  | stopped (locked : Bool) (reason : String)
  deriving DecidableEq, Repr

structure HaltStatus where
  paused : Bool
  locked : Bool
  reason : String
  resumesOn : Option String
  deriving DecidableEq, Repr

def haltStatus (committed : Option CycleOutcome) : Option HaltStatus :=
  match committed with
  | none | some .continued => none
  | some (.paused locked reason resume) => some ⟨true, locked, reason, some resume⟩
  | some (.stopped locked reason) => some ⟨false, locked, reason, none⟩

theorem continuation_has_no_second_indication : haltStatus (some .continued) = none := rfl

theorem paused_status_preserves_lock_and_resume (locked : Bool) (reason resume : String) :
    haltStatus (some (.paused locked reason resume)) = some ⟨true, locked, reason, some resume⟩ := rfl

theorem uncommitted_proposal_has_no_status : haltStatus none = none := rfl

end WatchdogFailureRecovery

-- Executable examples illustrate the recovery offer, one receipt and halt status.
-- They do not add assumptions.
def main : IO Unit := do
  let ledger : WatchdogFailureRecovery.Ledger := ⟨0, 2, 0, 0, none⟩
  let ready : WatchdogFailureRecovery.Authority := ⟨true, true, false, false⟩
  let offered := WatchdogFailureRecovery.offer ledger ready .privateExecution
  let charged := WatchdogFailureRecovery.settle offered true true
  let again := WatchdogFailureRecovery.settle charged true true
  IO.println s!"Eligible failure reserves one recovery offer: {offered.pending == some .privateExecution}"
  IO.println s!"A durable receipt charges the hard total once: charged={charged.total}, streak={charged.streak}, repeat={again.total}"
  IO.println s!"No fourth offer: {WatchdogFailureRecovery.offer { charged with streak := 3 } ready .privateFormat == { charged with streak := 3 }}"
  IO.println s!"Continued work has no second halt notice: {WatchdogFailureRecovery.haltStatus (some .continued) == none}"
  IO.println s!"A live exact dependency suspends: {WatchdogFailureRecovery.resolveDependency .exactLive true == .suspend}"
