-- Std-only boundary model. Live ownership, authorization and branch receipts
-- are host observations; this model does not prove that the host supplied them.
namespace WatchdogFailureRecovery

inductive Stage where
  | privateExecution | privateFormat | reviewNotSubmitted | reviewNoAnswer | reviewAbstained
  deriving DecidableEq, Repr

structure Ledger where
  attempts : Nat
  limit : Nat
  streak : Nat
  pending : Option Stage := none
  deriving DecidableEq, Repr

structure Authority where
  currentIdle : Bool
  outstandingAuthorized : Bool
  permissionBoundary : Bool
  verifiedWait : Bool
  deriving DecidableEq, Repr

def eligible (ledger : Ledger) (authority : Authority) : Bool :=
  authority.currentIdle && authority.outstandingAuthorized &&
    !authority.permissionBoundary && !authority.verifiedWait &&
    decide (ledger.attempts < ledger.limit) && decide (ledger.streak < 3)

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
      { ledger with attempts := ledger.attempts + 1, streak := ledger.streak + 1, pending := none }
    else { ledger with pending := none }

def acceptOrdinaryDecision (ledger : Ledger) : Ledger := { ledger with streak := 0 }

theorem no_fourth (ledger : Ledger) (authority : Authority) (stage : Stage)
    (cap : 3 ≤ ledger.streak) : offer ledger authority stage = ledger := by
  simp [offer, eligible, Nat.not_lt.mpr cap]

theorem shared_budget_wins (ledger : Ledger) (authority : Authority) (stage : Stage)
    (cap : ledger.limit ≤ ledger.attempts) : offer ledger authority stage = ledger := by
  simp [offer, eligible, Nat.not_lt.mpr cap]

theorem receipt_once (ledger : Ledger) (current durable : Bool) :
    settle (settle ledger current durable) current durable = settle ledger current durable := by
  cases ledger with
  | mk attempts limit streak pending =>
    cases current <;> cases durable <;> cases pending <;> rfl

theorem no_charge_without_receipt (ledger : Ledger) (current : Bool) :
    (settle ledger current false).attempts = ledger.attempts ∧
    (settle ledger current false).streak = ledger.streak := by
  cases ledger with
  | mk attempts limit streak pending => cases pending <;> simp [settle]

theorem ordinary_reset_preserves_budget (ledger : Ledger) :
    (acceptOrdinaryDecision ledger).attempts = ledger.attempts := rfl

inductive DependencyObservation where
  | exactLive | exactTerminal | missingTarget | missingPrerequisite | mismatched
  deriving DecidableEq, Repr

-- An exact current terminal receipt is a reason to reassess work, not proof
-- that the remaining deliverables are done. An observation is never permission.
inductive DependencyEffect where
  | suspend | verifyRemaining | pauseIncomplete
  deriving DecidableEq, Repr

def resolveDependency (observation : DependencyObservation) : DependencyEffect :=
  match observation with
  | .exactLive => .suspend
  | .exactTerminal => .verifyRemaining
  | _ => .pauseIncomplete

theorem suspension_needs_live (observation : DependencyObservation)
    (effect : resolveDependency observation = .suspend) : observation = .exactLive := by
  cases observation <;> simp_all [resolveDependency]

end WatchdogFailureRecovery
