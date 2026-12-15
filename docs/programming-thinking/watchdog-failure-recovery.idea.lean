-- Std-only boundary model. Live ownership, authorization and branch receipts
-- are host observations; this model does not prove that the host supplied them.
namespace WatchdogFailureRecovery

inductive Stage where
  | privateExecution | privateFormat | reviewNotSubmitted | reviewNoAnswer | reviewAbstained
  | reviewNextActionUnverified | externalWakeVerification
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

inductive DependencyObservation where
  | exactLive | exactTerminal | missingTarget | missingPrerequisite | mismatched
  deriving DecidableEq, Repr

-- An exact current terminal receipt is a reason to reassess work, not proof
-- that the remaining deliverables are done. An observation is never permission.
inductive DependencyEffect where
  | suspend | verifyRemaining | recoverOrdinarily | pauseIncomplete
  deriving DecidableEq, Repr

def resolveDependency (observation : DependencyObservation) (authorizedCheck : Bool) : DependencyEffect :=
  match observation with
  | .exactLive => .suspend
  | .exactTerminal => .verifyRemaining
  | .missingTarget => if authorizedCheck then .recoverOrdinarily else .pauseIncomplete
  | _ => .pauseIncomplete

theorem suspension_needs_live (observation : DependencyObservation) (authorizedCheck : Bool)
    (effect : resolveDependency observation authorizedCheck = .suspend) : observation = .exactLive := by
  cases observation <;> cases authorizedCheck <;> simp_all [resolveDependency]

theorem missing_target_with_next_step_recovers :
    resolveDependency .missingTarget true = .recoverOrdinarily := rfl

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
