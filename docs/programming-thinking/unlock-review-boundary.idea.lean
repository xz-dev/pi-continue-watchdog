-- Std-only process model; host/provider observations are inputs, not implementation-refinement proofs.
import Std

set_option autoImplicit false

namespace UnlockReviewBoundary

-- Ordered parent facts keep source roles and provenance; candidates are normalized file claims, not evidence.
structure Fact where
  sourceId : String
  role : String
  body : String
  metadata : String
  deriving DecidableEq, Repr

inductive Action where
  | continueWork | blockedUser | blockedDependency | done
  deriving DecidableEq, Repr

structure Candidate where
  action : Action
  reasonContent : String
  deriving DecidableEq, Repr

-- The host supplies the whole eligible pre-decision branch; gaps here mean a required projection is unavailable.
structure EffectiveBranch where
  facts : List Fact
  gaps : List String
  parentSession : String
  contextHead : Option String
  compactionBoundary : Option String
  permitted : Bool
  deriving DecidableEq, Repr

-- One captured owner fixes child/model/source identity. Host observations attest fences, including permitted owned audit descendants, rather than proving host behavior.
structure Ownership where
  child : String
  auditor : String
  parentSession : String
  claim : Nat
  cycle : Nat
  sourceLeaf : String
  externalGeneration : Nat
  selectedModel : String
  thinking : String
  deriving DecidableEq, Repr

structure CurrentnessObservation where
  sameOwner : Bool
  sameCycle : Bool
  sourceAncestryCurrent : Bool
  sameSessionModelThinking : Bool
  sameExternalGeneration : Bool
  aggregateIdle : Bool
  notCancelled : Bool
  deriving DecidableEq, Repr

def current (observation : CurrentnessObservation) : Bool :=
  observation.sameOwner && observation.sameCycle && observation.sourceAncestryCurrent &&
  observation.sameSessionModelThinking && observation.sameExternalGeneration &&
  observation.aggregateIdle && observation.notCancelled

-- Auditor file observations distinguish abstention, invalid output and failure. Shape validation includes reason bounds;
-- sanitization and identifying the specific disputed claim are host/model observations, not natural-language proofs.
inductive AuditAnswer where
  | supported | challenged | askOnly | insufficient
  deriving DecidableEq, Repr

inductive AuditStop where
  | stop | capacityError | deadline | inactivity | error | aborted | malformed
  deriving DecidableEq, Repr

inductive IncompleteReason where
  | error | aborted | malformed | insufficient
  deriving DecidableEq, Repr

inductive Disposition where
  | supported | challenged (objection : String) | askOnly | abstained
  | notSubmitted (reason : IncompleteReason)
  | incomplete (reason : IncompleteReason) -- submitted without a usable answer
  deriving DecidableEq, Repr

structure AuditResult where
  stop : AuditStop
  requiredShapeValid : Bool
  requiredDropped : Bool
  safeReason : String
  specificObjection : Bool
  acceptedAnswer : Option AuditAnswer
  deriving DecidableEq, Repr

def blankReason (reason : String) : Bool := reason.toList.all Char.isWhitespace

def classify (result : AuditResult) : Disposition :=
  match result.stop with
  | .aborted => .incomplete .aborted
  | .capacityError | .deadline | .inactivity | .error => .incomplete .error
  | .malformed => .incomplete .malformed
  | .stop =>
    if !result.requiredShapeValid || blankReason result.safeReason then
      .incomplete .malformed
    else if result.requiredDropped then .incomplete .insufficient
    else match result.acceptedAnswer with
      | none => .incomplete .malformed
      | some .supported => .supported
      | some .challenged => if result.specificObjection then .challenged result.safeReason else .incomplete .malformed
      | some .askOnly => .askOnly
      | some .insufficient => .abstained

-- A rejection requires an explicit, valid, nonblank objection, not just an absent or negative answer.
def AcceptedChallenge (result : AuditResult) (objection : String) : Prop :=
  result.stop = .stop ∧ result.requiredShapeValid = true ∧ result.requiredDropped = false ∧
  result.acceptedAnswer = some .challenged ∧ result.safeReason = objection ∧
  blankReason objection = false ∧ result.specificObjection = true

theorem challenge_requires_valid_final_answer (result : AuditResult) (objection : String)
    (challenged : classify result = .challenged objection) : AcceptedChallenge result objection := by
  unfold classify at challenged
  repeat' split at challenged
  all_goals simp_all [AcceptedChallenge]

-- Each abstract attempt resets the file and authorizes one response in the same child; the provider/host must enforce this primitive and settle or quarantine writes before reuse.
-- Valid observations assume the existing file validator; waiting preserves pending state without assuming scheduler fairness or a wall-clock bound.
inductive ResponseOutcome (α : Type) where
  | valid (value : α)
  | invalid
  | executionError
  | cancelled
  | waiting
  deriving DecidableEq, Repr

structure AttemptObservation (α : Type) where
  beforeCurrent : CurrentnessObservation
  afterCurrent : CurrentnessObservation
  outcome : ResponseOutcome α
  deriving DecidableEq, Repr

structure AttemptAction where
  child : String
  resetFileTo : String
  authorizedModelResponses : Nat
  deriving DecidableEq, Repr

inductive InquiryOutcome (α : Type) where
  | valid (candidate : α)
  | formatExhausted | executionError | cancelled | pending
  deriving DecidableEq, Repr

structure InquiryRun (α : Type) where
  attempts : List AttemptAction
  outcome : InquiryOutcome α
  deriving DecidableEq, Repr

def oneResponse (child : String) : AttemptAction := ⟨child, "{}", 1⟩

def inquire {α : Type} (child : String) : Nat → (Nat → AttemptObservation α) → InquiryRun α
  | 0, _ => ⟨[], .formatExhausted⟩
  | fuel + 1, observations =>
    let observed := observations 0
    if !current observed.beforeCurrent then ⟨[], .cancelled⟩
    else
      let outcome := if current observed.afterCurrent then observed.outcome else .cancelled
      match outcome with
      | .invalid =>
        let next := inquire child fuel (fun index => observations (index + 1))
        ⟨oneResponse child :: next.attempts, next.outcome⟩
      | .valid candidate => ⟨[oneResponse child], .valid candidate⟩
      | .executionError => ⟨[oneResponse child], .executionError⟩
      | .cancelled => ⟨[oneResponse child], .cancelled⟩
      | .waiting => ⟨[oneResponse child], .pending⟩

-- Both roles share the file-attempt limit. Termination of an inquiry assumes responses actually settle.
def InquiryInvariant {α : Type} (child : String) (fuel : Nat) (result : InquiryRun α) : Prop :=
  result.attempts.length ≤ fuel ∧ ∀ attempt ∈ result.attempts, attempt = oneResponse child

theorem inquiry_invariant {α : Type} (child : String) (fuel : Nat) (observations : Nat → AttemptObservation α) :
    InquiryInvariant child fuel (inquire child fuel observations) := by
  induction fuel generalizing observations with
  | zero => simp [inquire, InquiryInvariant]
  | succ fuel induction =>
    have smaller := induction (fun index => observations (index + 1))
    simp only [inquire]
    split
    · simp [InquiryInvariant]
    · split <;> simp_all [InquiryInvariant, List.mem_cons]
      omega

def ResponsesSettle {α : Type} (observations : Nat → AttemptObservation α) : Prop :=
  ∀ index, (observations index).outcome ≠ .waiting

theorem inquiry_conditional_termination {α : Type} (child : String) (fuel : Nat)
    (observations : Nat → AttemptObservation α) (settled : ResponsesSettle observations) :
    (inquire child fuel observations).outcome ≠ .pending := by
  induction fuel generalizing observations with
  | zero => simp [inquire]
  | succ fuel induction =>
    have later : ResponsesSettle (fun index => observations (index + 1)) :=
      fun index => settled (index + 1)
    have next := induction (fun index => observations (index + 1)) later
    have own := settled 0
    by_cases before : current (observations 0).beforeCurrent = true
    · by_cases after : current (observations 0).afterCurrent = true
      · cases response : (observations 0).outcome <;> simp_all [inquire]
      · simp [inquire, before, after]
    · simp [inquire, before]

-- These outcomes end one round; a challenge is internal and never passed to the main publication path.
inductive TerminalOutcome where
  | decision (candidate : Candidate)
  | challenged (grounds objection : String) | askOnly | reviewIncomplete
  | decisionFailed | executionError | cancelled
  deriving DecidableEq, Repr

def terminalOf : InquiryOutcome Candidate → Option TerminalOutcome
  | .valid candidate => some (.decision candidate)
  | .formatExhausted => some .decisionFailed
  | .executionError => some .executionError
  | .cancelled => some .cancelled
  | .pending => none

-- A qualified decision owns one Advocate and a reserved Auditor identity. Both see only their own private
-- history and the host-routed proposal/objection pairs, not the other role’s transcript.
structure Operation where
  owner : Ownership
  frozenParent : Option EffectiveBranch
  qualifiedFullFork : Bool
  reviewEnabled : Bool
  deriving DecidableEq, Repr

structure Dispute where
  grounds : String
  objection : String
  deriving DecidableEq, Repr

structure ReviewRequest where
  owner : Ownership
  frozenParent : EffectiveBranch
  candidateClaim : Candidate
  history : List Dispute
  deriving DecidableEq, Repr

-- One optional, validated opinion per negotiation. Absence includes abstention, failure and timeout.
-- This models the prompt input, not plugin discovery, transport attempts or a deadline implementation.
-- YES or NO concerns authorized progress now. UNKNOWN and retired labels are absence.
inductive StopAdvice where
  | yes | no
  deriving DecidableEq, Repr

-- Count only newly appended advice. Corrections and revisions retain the Auditor's private history.
def newAdvice (history : List Dispute) (attempt : Nat) (advice : Option StopAdvice) : Option StopAdvice :=
  if history = [] ∧ attempt = 0 then advice else none

structure Observations where
  advocate : List Dispute → Nat → AttemptObservation Candidate
  advice : Option StopAdvice := none
  auditor : ReviewRequest → Nat → Option StopAdvice → AttemptObservation AuditResult
  lookupRequests : List Bool
  afterReviewCurrent : CurrentnessObservation
  afterCleanupCurrent : CurrentnessObservation

-- Attempt indices start at zero. Only the Auditor receives the extra prompt input.
def Observations.auditAttempt (obs : Observations) (request : ReviewRequest) (attempt : Nat) :=
  obs.auditor request attempt (newAdvice request.history attempt obs.advice)

theorem advice_only_on_first_prompt (history : List Dispute) (attempt : Nat)
    (advice : Option StopAdvice) (label : StopAdvice) :
    newAdvice history attempt advice = some label ↔ history = [] ∧ attempt = 0 ∧ advice = some label := by
  simp [newAdvice, and_assoc]

-- If the first response is unchanged, no other attempt receives a new label to distinguish the runs.
theorem unchanged_attempts (obs : Observations) (advice : Option StopAdvice)
    (unchanged : ∀ request : ReviewRequest, request.history = [] →
      obs.auditor request 0 advice = obs.auditor request 0 obs.advice) :
    { obs with advice }.auditAttempt = obs.auditAttempt := by
  funext request n
  by_cases first : request.history = [] ∧ n = 0
  · simp [Observations.auditAttempt, newAdvice, first.1, first.2, unchanged request first.1]
  · simp [Observations.auditAttempt, newAdvice, first]

-- A malformed Auditor submission spends format allowance, never rejection allowance.
def validatedAttempt (attempt : AttemptObservation AuditResult) : AttemptObservation Disposition :=
  let outcome := match attempt.outcome with
    | .valid result => match classify result with
      | .incomplete .malformed => .invalid
      | other => ResponseOutcome.valid other
    | .invalid => .invalid
    | .cancelled => .cancelled
    | .executionError => .executionError
    | .waiting => .waiting
  ⟨attempt.beforeCurrent, attempt.afterCurrent, outcome⟩

-- Only an admitted stop starts a logical review. Lookup flags attest vetted read-only rounds;
-- the host shares ten across the decision, separately from result attempts and unobserved transport costs.
structure ReviewRun where
  request : Option ReviewRequest
  attempts : List AttemptAction
  disposition : Option Disposition
  lookups : Nat
  deriving DecidableEq, Repr

def countLookups (used : Nat) (requests : List Bool) : Nat :=
  min (10 - used) (requests.filter id).length

def review (op : Operation) (obs : Observations) (history : List Dispute) (used : Nat)
    (candidate : Candidate) : ReviewRun :=
  match op.frozenParent with
  | none => ⟨none, [], some (.notSubmitted .error), 0⟩
  | some branch =>
    if !branch.permitted || branch.gaps != [] || branch.parentSession != op.owner.parentSession ||
        op.owner.auditor == op.owner.child || op.owner.auditor == op.owner.parentSession then
      ⟨none, [], some (.notSubmitted .insufficient), 0⟩
    else
      let request := { owner := op.owner, frozenParent := branch, candidateClaim := candidate, history }
      let result := inquire op.owner.auditor 3 (validatedAttempt ∘ obs.auditAttempt request)
      let disposition := match result.outcome with
        | .valid d => some d
        | .formatExhausted => some (.incomplete .malformed)
        | .executionError => some (.incomplete .error)
        | .cancelled => some (.incomplete .aborted)
        | .pending => none
      ⟨some request, result.attempts, disposition, countLookups used obs.lookupRequests⟩

-- A direct continuation bypasses review. Every revised stop returns to the same Auditor before host acceptance.
structure PrivateRun where
  advocate : InquiryRun Candidate
  review : Option ReviewRun
  outcome : Option TerminalOutcome
  deriving DecidableEq, Repr

def unlockCandidate (candidate : Candidate) : Bool :=
  match candidate.action with
  | .continueWork => false
  | .blockedUser | .blockedDependency | .done => true

def reviewedOutcome (candidate : Candidate) : Option Disposition → Option TerminalOutcome
  | none => none
  | some .supported => some (.decision candidate)
  | some (.challenged objection) => some (.challenged candidate.reasonContent objection)
  | some .askOnly => some .askOnly
  | some (.incomplete .aborted) => some .cancelled
  | _ => some .reviewIncomplete

def run (op : Operation) (obs : Observations) (history : List Dispute) (used : Nat) : PrivateRun :=
  if !op.qualifiedFullFork then ⟨⟨[], .executionError⟩, none, some .executionError⟩
  else
    let proposal := inquire op.owner.child 3 (obs.advocate history)
    match proposal.outcome with
    | .valid candidate =>
      if unlockCandidate candidate && op.reviewEnabled then
        let report := review op obs history used candidate
        ⟨proposal, some report, if current obs.afterReviewCurrent then reviewedOutcome candidate report.disposition
          else some .cancelled⟩
      else ⟨proposal, none, some (.decision candidate)⟩
    | other => ⟨proposal, none, terminalOf other⟩

def terminalHandoff (result : PrivateRun) (cleanup : CurrentnessObservation) : Option TerminalOutcome :=
  if current cleanup then result.outcome else some .cancelled

-- Verify the role, frozen effective source, prior disputes, exact proposal, lookup and submission bounds.
def AuditInvariant (op : Operation) (history : List Dispute) (used : Nat) (candidate : Candidate)
    (report : ReviewRun) : Prop :=
  report.attempts.length ≤ 3 ∧ (∀ a ∈ report.attempts, a = oneResponse op.owner.auditor) ∧
  report.lookups ≤ 10 - used ∧
  ∀ request ∈ report.request, request.owner = op.owner ∧ some request.frozenParent = op.frozenParent ∧
    request.candidateClaim = candidate ∧ request.history = history ∧ request.frozenParent.permitted = true ∧
    request.frozenParent.gaps = [] ∧ request.frozenParent.parentSession = op.owner.parentSession ∧
    request.owner.auditor ≠ op.owner.child ∧ request.owner.auditor ≠ op.owner.parentSession

theorem review_bound_and_frozen (op : Operation) (obs : Observations) (history : List Dispute)
    (used : Nat) (candidate : Candidate) :
    AuditInvariant op history used candidate (review op obs history used candidate) := by
  unfold review
  split
  · simp [AuditInvariant]
  · split
    · simp [AuditInvariant]
    · rename_i branch eq allowed
      have valid := inquiry_invariant op.owner.auditor 3
        (validatedAttempt ∘ obs.auditAttempt ⟨op.owner, branch, candidate, history⟩)
      refine ⟨valid.1, valid.2, Nat.min_le_left _ _, ?_⟩
      simp_all

-- Each handoff and rejection must originate in this round, not an earlier candidate or historical record.
def RunInvariant (op : Operation) (history : List Dispute) (used : Nat) (result : PrivateRun) : Prop :=
  InquiryInvariant op.owner.child 3 result.advocate ∧
  (∀ report ∈ result.review, ∃ candidate, result.advocate.outcome = .valid candidate ∧
    unlockCandidate candidate = true ∧ op.reviewEnabled = true ∧ AuditInvariant op history used candidate report) ∧
  (∀ candidate, result.outcome = some (.decision candidate) → result.advocate.outcome = .valid candidate) ∧
  (∀ grounds objection, result.outcome = some (.challenged grounds objection) →
    ∃ report, result.review = some report ∧ report.disposition = some (.challenged objection))

theorem run_invariant (op : Operation) (obs : Observations) (history : List Dispute) (used : Nat) :
    RunInvariant op history used (run op obs history used) := by
  have safe := inquiry_invariant op.owner.child 3 (obs.advocate history)
  unfold run
  split
  · simp [RunInvariant, InquiryInvariant]
  · simp only
    cases proposal : (inquire op.owner.child 3 (obs.advocate history)).outcome with
    | valid candidate =>
      simp only
      split
      · rename_i guard
        obtain ⟨stop, enabled⟩ := Bool.and_eq_true_iff.mp guard
        have report := review_bound_and_frozen op obs history used candidate
        refine ⟨safe, ?_, ?_, ?_⟩
        · simp [proposal, stop, enabled, report]
        · simp only [proposal]; split
          · unfold reviewedOutcome; split <;> simp
          · simp
        · simp only; split
          · unfold reviewedOutcome; split <;> simp_all
          · simp
      · simp [RunInvariant, proposal, safe]
    | _ => simp [RunInvariant, proposal, safe, terminalOf]

-- An outstanding response can remain pending. Settled observations suffice to reach a round outcome.
def ExternalSettlements (obs : Observations) : Prop :=
  (∀ history, ResponsesSettle (obs.advocate history)) ∧
  (∀ request, ResponsesSettle (validatedAttempt ∘ obs.auditAttempt request))

theorem review_conditional_termination (op : Operation) (obs : Observations) (history : List Dispute)
    (used : Nat) (candidate : Candidate) (settled : ExternalSettlements obs) :
    (review op obs history used candidate).disposition ≠ none := by
  unfold review
  split
  · simp
  · split
    · simp
    · rename_i branch eq allowed
      have done := inquiry_conditional_termination op.owner.auditor 3 _
        (settled.2 ⟨op.owner, branch, candidate, history⟩)
      simp only
      split <;> simp_all

theorem run_conditional_termination (op : Operation) (obs : Observations) (history : List Dispute)
    (used : Nat) (settled : ExternalSettlements obs) : (run op obs history used).outcome ≠ none := by
  have done := inquiry_conditional_termination op.owner.child 3 _ (settled.1 history)
  unfold run
  split
  · simp
  · simp only
    cases proposal : (inquire op.owner.child 3 (obs.advocate history)).outcome with
    | valid candidate =>
      have answer := review_conditional_termination op obs history used candidate settled
      simp only
      split
      · simp only; split
        · unfold reviewedOutcome; split <;> simp_all
        · simp
      · simp
    | _ => simp_all [terminalOf]

-- Parent accounting models the net state after the existing publication/rollback protocol, assuming truthful correlated receipts and currentness. This slice covers only non-recovery continuation and callback suspension, whose primary and hard-total charges move in lockstep; the counter below is therefore the primary `maxContinue` counter. Callback suspension is charged but is not continuation publication. The asymmetric WATCHDOG_RECOVERY charge is modeled in watchdog-failure-recovery.idea.lean.
inductive ReceiptObservation where
  | confirmed | absent | unknown | busyBeforeStart
  -- Exact current dependency, policy enabled, no alternative, live route including failure.
  | verifiedRoute
  deriving DecidableEq, Repr

inductive Effect where
  | continueMain | unlock | suspendCallback
  deriving DecidableEq, Repr

structure ParentState where
  current : Bool
  terminalApplied : Bool
  primaryUsed : Nat
  primaryLimit : Nat
  callbackSuspended : Bool
  locked : Bool
  effect : Option Effect
  deriving DecidableEq, Repr

def accept (state : ParentState) (terminal : Option TerminalOutcome)
    (receipt : ReceiptObservation) : ParentState :=
  if !state.current || !state.locked || state.terminalApplied then state
  else match terminal with
    | some (.decision candidate) =>
      match candidate.action with
      | .continueWork =>
        if receipt == .confirmed && state.primaryUsed < state.primaryLimit then
          { state with
            terminalApplied := true
            primaryUsed := state.primaryUsed + 1
            effect := some .continueMain }
        else state
      | .blockedDependency =>
        if receipt != .verifiedRoute then
          { state with terminalApplied := true, locked := false, effect := some .unlock }
        else if state.primaryUsed < state.primaryLimit then
          { state with
            terminalApplied := true
            primaryUsed := state.primaryUsed + 1
            callbackSuspended := true
            effect := some .suspendCallback }
        else state
      | .done | .blockedUser =>
        { state with terminalApplied := true, locked := false, effect := some .unlock }
    | _ => state

-- Wake registration and eligibility for a question-only turn are independent host checks.
-- Incomplete review is not approval; bounded recovery is separate from this ordinary acceptance path.
def applyTerminal (state : ParentState) (terminal : Option TerminalOutcome)
    (receipt : ReceiptObservation) (eligibleQuestion : Option String) : ParentState :=
  match terminal with
  | some .askOnly =>
    match eligibleQuestion with
    | some reason => accept state (some (.decision ⟨.continueWork, reason⟩)) receipt
    | none => state
  | some (.decision _) => accept state terminal receipt
  | _ => state

-- Historical review data cannot recreate a pending call, unlock, or grant execution authority.
def cancel (state : ParentState) : ParentState := { state with current := false }

def audit (_persisted : Bool) (state : ParentState) : ParentState := state

structure HistoryRecovery where
  history : List Disposition
  parent : ParentState
  activeChild : Option Ownership
  temporaryFileAuthority : Bool
  pendingResult : Option TerminalOutcome
  deriving DecidableEq, Repr

def recoverHistory (history : List Disposition) : HistoryRecovery :=
  ⟨history, ⟨false, false, 0, 0, false, false, none⟩, none, false, none⟩

def mainModelContextAfter (_result : PrivateRun) (parentContext : List Fact) : List Fact :=
  parentContext

-- Only live, unapplied handoffs can act, and a continuation requires a confirmed publication receipt.
theorem stale_parent_cannot_act (state : ParentState) (terminal : Option TerminalOutcome)
    (receipt : ReceiptObservation) (stale : state.current = false) :
    accept state terminal receipt = state := by simp [accept, stale]

theorem terminal_callback_is_inert (state : ParentState) (terminal : Option TerminalOutcome)
    (receipt : ReceiptObservation) (applied : state.terminalApplied = true) :
    accept state terminal receipt = state := by simp [accept, applied]

theorem no_receipt_no_continue_charge (state : ParentState) (candidate : Candidate)
    (receipt : ReceiptObservation) (continuation : candidate.action = .continueWork)
    (unconfirmed : receipt ≠ .confirmed) :
    accept state (some (.decision candidate)) receipt = state := by
  simp [accept, continuation, unconfirmed]

theorem nondecision_has_no_effect (state : ParentState) (outcome : InquiryOutcome Candidate)
    (notValid : ∀ candidate, outcome ≠ .valid candidate) (receipt : ReceiptObservation) :
    accept state (terminalOf outcome) receipt = state := by
  cases outcome <;> simp_all [terminalOf, accept]

theorem final_primary_budget_bound (state : ParentState) (terminal : Option TerminalOutcome)
    (receipt : ReceiptObservation) :
    (accept state terminal receipt).primaryUsed ≤ state.primaryUsed + 1 := by
  simp only [accept]
  repeat' split
  all_goals simp_all <;> omega

theorem parent_context_isolated (result : PrivateRun) (parentContext : List Fact) :
    mainModelContextAfter result parentContext = parentContext := by rfl

theorem no_authority_from_audit_or_recovery (state : ParentState) (persisted : Bool)
    (history : List Disposition) :
    audit persisted state = state ∧ (recoverHistory history).history = history ∧
    (recoverHistory history).parent.current = false ∧
    (recoverHistory history).parent.locked = false ∧
    (recoverHistory history).parent.effect = none ∧
    (recoverHistory history).activeChild = none ∧
    (recoverHistory history).temporaryFileAuthority = false ∧
    (recoverHistory history).pendingResult = none := by simp [audit, recoverHistory]

theorem callback_final_effect (state : ParentState) (candidate : Candidate) (receipt : ReceiptObservation)
    (live : state.current = true) (locked : state.locked = true)
    (fresh : state.terminalApplied = false) (budget : state.primaryUsed < state.primaryLimit)
    (callback : candidate.action = .blockedDependency) (route : receipt = .verifiedRoute) :
    (accept state (some (.decision candidate)) receipt).primaryUsed = state.primaryUsed + 1 ∧
    (accept state (some (.decision candidate)) receipt).callbackSuspended = true ∧
    (accept state (some (.decision candidate)) receipt).locked = true ∧
    (accept state (some (.decision candidate)) receipt).terminalApplied = true := by
  simp [accept, live, locked, fresh, budget, callback, route]

theorem unsupported_dependency_pauses (state : ParentState) (reason : String) (receipt : ReceiptObservation)
    (live : state.current = true) (locked : state.locked = true)
    (fresh : state.terminalApplied = false) (noRoute : receipt ≠ .verifiedRoute) :
    let next := accept state (some (.decision ⟨.blockedDependency, reason⟩)) receipt
    next.locked = false ∧ next.primaryUsed = state.primaryUsed := by
  simp [accept, live, locked, fresh, noRoute]

theorem cancelled_parent_stays_inert (state : ParentState) (terminal : Option TerminalOutcome)
    (receipt : ReceiptObservation) : accept (cancel state) terminal receipt = cancel state := by
  simp [cancel, accept]

theorem acceptance_idempotent (state : ParentState) (terminal : Option TerminalOutcome)
    (receipt : ReceiptObservation) :
    accept (accept state terminal receipt) terminal receipt = accept state terminal receipt := by
  simp only [accept]
  repeat' split
  all_goals simp_all <;> omega

-- Fence completeness, candidate provenance and review guards prevent stale or superseded claims from becoming terminal authority.
theorem current_requires_every_fence (observation : CurrentnessObservation)
    (live : current observation = true) :
    observation.sameOwner = true ∧ observation.sameCycle = true ∧
    observation.sourceAncestryCurrent = true ∧ observation.sameSessionModelThinking = true ∧
    observation.sameExternalGeneration = true ∧ observation.aggregateIdle = true ∧
    observation.notCancelled = true := by
  simpa only [current, Bool.and_eq_true, and_assoc] using live

-- The host owns the count across negotiations. Only trusted genuine user entry advances the cycle;
-- another qualified settlement or verified wake resets local history and lookup allowance alone.
structure Cycle where
  op : Operation
  parent : ParentState
  rejections : Nat
  history : List Dispute
  lookups : Nat
  closed : Bool
  humanOnlyThreeOfThree : Option Dispute
  deriving DecidableEq, Repr

def genuineUserEntry (previousCycle limit : Nat) (op : Operation) : Cycle :=
  ⟨{ op with owner := { op.owner with cycle := previousCycle + 1 } },
    ⟨true, false, 0, limit, false, true, none⟩, 0, [], 0, false, none⟩

def nextDecision (s : Cycle) (op : Operation) (verifiedWake : Bool) : Cycle :=
  if s.closed && s.parent.locked && s.parent.current && s.rejections < 3 &&
      (!s.parent.callbackSuspended || verifiedWake) && s.parent.primaryUsed < s.parent.primaryLimit then
    let owner := { op.owner with cycle := s.op.owner.cycle, claim := s.op.owner.claim + 1 }
    { s with
      op := { op with owner }, history := [], lookups := 0, closed := false,
      parent := { s.parent with terminalApplied := false, callbackSuspended := false, effect := none } }
  else s

-- One proposal per local round makes the host-issued cycle, decision and round its unique ticket.
structure Ticket where
  cycle : Nat
  decision : Nat
  round : Nat
  deriving DecidableEq, Repr

def pending (s : Cycle) : Ticket := ⟨s.op.owner.cycle, s.op.owner.claim, s.history.length + 1⟩

structure Settlement where
  obs : Observations
  receipt : ReceiptObservation
  eligibleQuestion : Option String

def canRespond (s : Cycle) : Bool :=
  !s.closed && s.parent.current && s.parent.locked && s.rejections < 3

-- Charge before terminal cleanup or publication. The third rejection records only the last sanitized dispute
-- for the human and unlocks, never entering ordinary recovery, a callback, or another response.
def resolve (s : Cycle) (input : Settlement) (r : PrivateRun) : Cycle :=
  match r.outcome with
  | none => s
  | some (.challenged grounds objection) =>
    let dispute := { grounds, objection : Dispute }
    if s.rejections + 1 = 3 then
      { s with
        rejections := 3, closed := true, humanOnlyThreeOfThree := some dispute,
        parent := { s.parent with
          locked := false, terminalApplied := true, callbackSuspended := false, effect := some .unlock } }
    else
      { s with
        rejections := s.rejections + 1, history := s.history ++ [dispute],
        lookups := s.lookups + (r.review.map ReviewRun.lookups).getD 0 }
  | _ =>
    { s with
      closed := true, parent := applyTerminal s.parent (terminalHandoff r input.obs.afterCleanupCurrent)
        input.receipt input.eligibleQuestion }

def deliver (s : Cycle) (key : Ticket) (input : Settlement) : Cycle :=
  if key = pending s ∧ canRespond s = true then
    resolve s input (run s.op input.obs s.history s.lookups)
  else s

-- Hold all other observations fixed. Advice may influence an Auditor, but has no separate route
-- to the host's lock, publication, callback, question handoff or rejection budget.
theorem advice_grants_nothing (s : Cycle) (key : Ticket) (input : Settlement) (advice : Option StopAdvice)
    (unchanged : ∀ request : ReviewRequest, request.history = [] →
      input.obs.auditor request 0 advice = input.obs.auditor request 0 input.obs.advice) :
    deliver s key { input with obs := { input.obs with advice } } = deliver s key input := by
  simp only [deliver, resolve, run, review, unchanged_attempts input.obs advice unchanged]

-- Within-cycle events cannot create a new genuine request. A pending observation leaves the live state alone.
inductive Event where
  | settled (key : Ticket) (input : Settlement)
  | next (op : Operation) (verifiedWake : Bool)
  | progressOrAutomatedMessage
  | takeover

def step (s : Cycle) : Event → Cycle
  | .settled key input => deliver s key input
  | .next op wake => nextDecision s op wake
  | .progressOrAutomatedMessage => s
  | .takeover => { s with closed := true, parent := cancel s.parent }

-- Induction over arbitrary finite event sequences bounds charges and keeps the user-cycle identity fixed.
def CycleInvariant (s : Cycle) : Prop :=
  s.rejections ≤ 3 ∧ s.history.length ≤ s.rejections ∧ s.lookups ≤ 10

theorem step_preserves (s : Cycle) (e : Event) (safe : CycleInvariant s) :
    CycleInvariant (step s e) ∧ s.rejections ≤ (step s e).rejections ∧
    (step s e).op.owner.cycle = s.op.owner.cycle := by
  obtain ⟨cap, rounds, lookups⟩ := safe
  cases e with
  | next op wake => simp only [step, nextDecision]; split <;> simp [CycleInvariant, cap, rounds, lookups]
  | progressOrAutomatedMessage | takeover => simp [step, CycleInvariant, cap, rounds, lookups]
  | settled key input =>
    simp only [step, deliver]
    split
    · rename_i guard
      have capacity : s.rejections < 3 := by simpa [canRespond] using (Bool.and_eq_true_iff.mp guard.2).2
      have bound : ((run s.op input.obs s.history s.lookups).review.map ReviewRun.lookups).getD 0 ≤
          10 - s.lookups := by
        cases eq : (run s.op input.obs s.history s.lookups).review with
        | none => simp
        | some report =>
          obtain ⟨_, _, _, _, valid⟩ := (run_invariant s.op input.obs s.history s.lookups).2.1 report (by simp [eq])
          exact valid.2.2.1
      unfold resolve
      split
      · simp [CycleInvariant, cap, rounds, lookups]
      · split <;> simp [CycleInvariant] <;> omega
      · simp [CycleInvariant, cap, rounds, lookups]
    · simp [CycleInvariant, cap, rounds, lookups]

theorem cycle_bound (events : List Event) (s : Cycle) (safe : CycleInvariant s) :
    CycleInvariant (events.foldl step s) ∧ s.rejections ≤ (events.foldl step s).rejections ∧
    (events.foldl step s).op.owner.cycle = s.op.owner.cycle := by
  induction events generalizing s with
  | nil => exact ⟨safe, Nat.le_refl _, rfl⟩
  | cons e events ih =>
    obtain ⟨next, charged, same⟩ := step_preserves s e safe
    obtain ⟨final, later, cycle⟩ := ih (step s e) next
    exact ⟨final, Nat.le_trans charged later, cycle.trans same⟩

-- The third current rejection precludes further replies, main work, and duplicate notice delivery.
theorem no_fourth_rejection (s : Cycle) (key : Ticket) (input : Settlement) (full : 3 ≤ s.rejections) :
    canRespond s = false ∧ deliver s key input = s := by
  simp [deliver, canRespond, Nat.not_lt.mpr full]

def ThirdStops (s : Cycle) (input : Settlement) (grounds objection : String) : Prop :=
    let final := deliver s (pending s) input
    final.rejections = 3 ∧ final.closed = true ∧ canRespond final = false ∧ final.parent.locked = false ∧
    final.parent.effect = some .unlock ∧ final.parent.callbackSuspended = false ∧
    final.parent.primaryUsed = s.parent.primaryUsed ∧ final.history = s.history ∧
    final.humanOnlyThreeOfThree = some ⟨grounds, objection⟩ ∧
    (∀ op wake, nextDecision final op wake = final) ∧
    (∀ key later, deliver final key later = final)

theorem third_stops_immediately (s : Cycle) (input : Settlement) (grounds objection : String)
    (ready : canRespond s = true) (two : s.rejections = 2)
    (rejected : (run s.op input.obs s.history s.lookups).outcome = some (.challenged grounds objection)) :
    ThirdStops s input grounds objection := by
  unfold ThirdStops
  simp only [deliver, ready, and_self, ↓reduceIte, resolve, rejected, two]
  simp [nextDecision, canRespond]

-- Earlier objections advance the private history once, leaving both roles and the primary ledger unchanged.
def ChargeOnce (s : Cycle) (input : Settlement) (grounds objection : String) : Prop :=
    let next := deliver s (pending s) input
    next.rejections = s.rejections + 1 ∧ (∀ late, deliver next (pending s) late = next) ∧
    (s.rejections < 2 → next.op = s.op ∧ next.parent = s.parent ∧
      next.history = s.history ++ [⟨grounds, objection⟩] ∧ canRespond next = true)

theorem valid_rejection_once (s : Cycle) (input : Settlement) (grounds objection : String)
    (ready : canRespond s = true)
    (rejected : (run s.op input.obs s.history s.lookups).outcome = some (.challenged grounds objection)) :
    ChargeOnce s input grounds objection := by
  unfold ChargeOnce
  have live := ready
  simp [canRespond] at live
  simp only [deliver, ready, and_self, ↓reduceIte, resolve, rejected]
  split
  · rename_i third; simp [canRespond]; omega
  · simp [pending, canRespond, live]; omega

-- Publication rollback cannot reverse a rejection. Even after more events, a stale ticket cannot charge a fresh cycle.
theorem concession_retains_count (s : Cycle) (key : Ticket) (input : Settlement) (candidate : Candidate)
    (concession : (run s.op input.obs s.history s.lookups).outcome = some (.decision candidate)) :
    (deliver s key input).rejections = s.rejections := by
  unfold deliver
  split <;> simp [resolve, concession]

theorem stale_after_genuine_entry (previous limit : Nat) (op : Operation) (events : List Event)
    (old : Ticket) (stale : old.cycle ≤ previous) (input : Settlement) :
    let fresh := genuineUserEntry previous limit op
    let later := events.foldl step fresh
    fresh.rejections = 0 ∧ CycleInvariant later ∧ deliver later old input = later := by
  let fresh := genuineUserEntry previous limit op
  obtain ⟨safe, _, same⟩ := cycle_bound events fresh (by simp [fresh, genuineUserEntry, CycleInvariant])
  refine ⟨rfl, safe, ?_⟩
  have wrong : old ≠ pending (events.foldl step fresh) := by
    intro eq
    have impossible := congrArg Ticket.cycle eq
    change old.cycle = (events.foldl step fresh).op.owner.cycle at impossible
    rw [same] at impossible
    change old.cycle = previous + 1 at impossible
    omega
  unfold deliver; split
  · rename_i guard; exact False.elim (wrong guard.1)
  · rfl

-- A settled current round either ends the negotiation or strictly reduces the remaining rejection allowance.
theorem settled_round_closes_or_decreases (s : Cycle) (input : Settlement)
    (ready : canRespond s = true) (done : ExternalSettlements input.obs) :
    let next := deliver s (pending s) input
    next.closed = true ∨ 3 - next.rejections < 3 - s.rejections := by
  have complete := run_conditional_termination s.op input.obs s.history s.lookups done
  have capacity := Bool.and_eq_true_iff.mp ready
  simp only [deliver, ready, and_self, ↓reduceIte, resolve]
  split
  · contradiction
  · split <;> simp_all
    omega
  · exact .inl rfl

theorem disabled_review_never_reconsiders (op : Operation) (obs : Observations) (history : List Dispute)
    (used : Nat) (disabled : op.reviewEnabled = false) : (run op obs history used).review = none := by
  cases eq : (run op obs history used).review with
  | none => rfl
  | some report =>
    obtain ⟨_, _, _, enabled, _⟩ := (run_invariant op obs history used).2.1 report (by simp [eq])
    simp [disabled] at enabled

theorem stale_cleanup_cannot_return_candidate (result : PrivateRun) (cleanup : CurrentnessObservation)
    (stale : current cleanup = false) : terminalHandoff result cleanup = some .cancelled := by
  simp [terminalHandoff, stale]

-- Collect both roles’ file attempts for one negotiation. A pending round stops observation without prompting again.
structure DecisionTrace where
  final : Cycle
  advocateAttempts : List AttemptAction
  auditorAttempts : List AttemptAction

def finishNegotiation (inputs : Cycle → Settlement) : Nat → Cycle → DecisionTrace
  | 0, s => ⟨s, [], []⟩
  | fuel + 1, s =>
    if canRespond s then
      let input := inputs s
      let r := run s.op input.obs s.history s.lookups
      let next := if r.outcome = none then DecisionTrace.mk s [] []
                  else finishNegotiation inputs fuel (deliver s (pending s) input)
      ⟨next.final, r.advocate.attempts ++ next.advocateAttempts,
        (r.review.map ReviewRun.attempts).getD [] ++ next.auditorAttempts⟩
    else ⟨s, [], []⟩

-- Three attempts per role per remaining round give at most nine each, always in the original role sessions.
def TraceBound (owner : Ownership) (fuel : Nat) (trace : DecisionTrace) : Prop :=
  trace.advocateAttempts.length ≤ 3 * fuel ∧ trace.auditorAttempts.length ≤ 3 * fuel ∧
  (∀ a ∈ trace.advocateAttempts, a = oneResponse owner.child) ∧
  (∀ a ∈ trace.auditorAttempts, a = oneResponse owner.auditor)

theorem same_child_response_bound (inputs : Cycle → Settlement) (fuel : Nat) (s : Cycle) :
    TraceBound s.op.owner fuel (finishNegotiation inputs fuel s) := by
  induction fuel generalizing s with
  | zero => simp [finishNegotiation, TraceBound]
  | succ fuel ih =>
    rw [finishNegotiation]
    split
    · let input := inputs s
      let r := run s.op input.obs s.history s.lookups
      have same : (deliver s (pending s) input).op = s.op := by
        unfold deliver; split
        · unfold resolve; split <;> try rfl
          split <;> rfl
        · rfl
      have next : TraceBound s.op.owner fuel (if r.outcome = none then DecisionTrace.mk s [] []
          else finishNegotiation inputs fuel (deliver s (pending s) input)) := by
        split
        · simp [TraceBound]
        · simpa only [same] using ih (deliver s (pending s) input)
      obtain ⟨laterA, laterB, sameA, sameB⟩ := next
      have valid : RunInvariant s.op s.history s.lookups r := run_invariant _ _ _ _
      obtain ⟨firstA, childA⟩ := valid.1
      have auditSafe : ((r.review.map ReviewRun.attempts).getD []).length ≤ 3 ∧
          ∀ a ∈ (r.review.map ReviewRun.attempts).getD [], a = oneResponse s.op.owner.auditor := by
        cases eq : r.review with
        | none => simp
        | some report =>
          obtain ⟨_, _, _, _, reviewSafe⟩ := valid.2.1 report (by simp [eq])
          exact ⟨reviewSafe.1, reviewSafe.2.1⟩
      obtain ⟨firstB, childB⟩ := auditSafe
      simp only [TraceBound, List.length_append]
      unfold r input at firstA firstB
      unfold r input at laterA laterB
      refine ⟨by omega, by omega, ?_, ?_⟩
      · intro a member; exact (List.mem_append.mp member).elim (childA a) (sameA a)
      · intro a member; exact (List.mem_append.mp member).elim (childB a) (sameB a)
    · simp [TraceBound]

-- Conditional progress covers only this negotiation, not the scheduler, provider or overall task.
theorem negotiation_terminates_when_settled (inputs : Cycle → Settlement)
    (settled : ∀ s, ExternalSettlements (inputs s).obs) (fuel : Nat) (s : Cycle)
    (enough : 3 - s.rejections ≤ fuel) : canRespond (finishNegotiation inputs fuel s).final = false := by
  induction fuel generalizing s with
  | zero => simp [finishNegotiation, canRespond, show ¬s.rejections < 3 by omega]
  | succ fuel ih =>
    rw [finishNegotiation]
    split
    · rename_i ready
      have complete := run_conditional_termination s.op (inputs s).obs s.history s.lookups (settled s)
      simp only [complete, ↓reduceIte]
      have progress := settled_round_closes_or_decreases s (inputs s) ready (settled s)
      rcases progress with closed | decreased
      · cases fuel <;> simp [finishNegotiation, canRespond, closed]
      · apply ih; omega
    · simp_all

-- An authorized, confirmed Advocate continuation uses one primary unit without consuming a rejection.
theorem ordinary_continuation (s : Cycle) (input : Settlement) (candidate : Candidate)
    (ready : canRespond s = true) (fresh : s.parent.terminalApplied = false)
    (capacity : s.parent.primaryUsed < s.parent.primaryLimit) (qualified : s.op.qualifiedFullFork = true)
    (valid : (inquire s.op.owner.child 3 (input.obs.advocate s.history)).outcome = .valid candidate)
    (work : candidate.action = .continueWork) (cleanup : current input.obs.afterCleanupCurrent = true)
    (receipt : input.receipt = .confirmed) :
    let next := deliver s (pending s) input
    (run s.op input.obs s.history s.lookups).review = none ∧ next.rejections = s.rejections ∧
    next.parent.primaryUsed = s.parent.primaryUsed + 1 ∧ next.parent.effect = some .continueMain := by
  have live := ready
  simp [canRespond] at live
  simp [deliver, ready, run, qualified, valid, unlockCandidate, work, resolve, applyTerminal,
    terminalHandoff, cleanup, accept, live, fresh, capacity, receipt]

theorem charged_only_on_challenge (s : Cycle) (key : Ticket) (input : Settlement)
    (charged : (deliver s key input).rejections ≠ s.rejections) :
    key = pending s ∧ canRespond s = true ∧
    ∃ grounds objection, (run s.op input.obs s.history s.lookups).outcome = some (.challenged grounds objection) := by
  unfold deliver at charged
  split at charged
  · rename_i gate
    refine ⟨gate.1, gate.2, ?_⟩
    unfold resolve at charged
    split at charged <;> simp_all
  · contradiction

-- Combine per-role safety, advisory isolation and conditional settlement with the cycle-wide laws.
-- Host observation accuracy, permission checks and physical persistence remain outside this model.
theorem process_is_correct (op : Operation) (obs : Observations) (history : List Dispute) (used : Nat) :
    RunInvariant op history used (run op obs history used) ∧
    (∀ attempt label, newAdvice history attempt obs.advice = some label ↔
      history = [] ∧ attempt = 0 ∧ obs.advice = some label) ∧
    (∀ s key (input : Settlement) advice, (∀ request : ReviewRequest, request.history = [] →
      input.obs.auditor request 0 advice = input.obs.auditor request 0 input.obs.advice) →
      deliver s key { input with obs := { input.obs with advice } } = deliver s key input) ∧
    (∀ result reason, classify result = .challenged reason → AcceptedChallenge result reason) ∧
    (∀ state terminal receipt, state.current = false → accept state terminal receipt = state) ∧
    (∀ state terminal receipt, state.terminalApplied = true → accept state terminal receipt = state) ∧
    (∀ state candidate receipt, candidate.action = .continueWork → receipt ≠ .confirmed →
      accept state (some (.decision candidate)) receipt = state) ∧
    (∀ state terminal receipt, (accept state terminal receipt).primaryUsed ≤ state.primaryUsed + 1) ∧
    (∀ parentContext, mainModelContextAfter (run op obs history used) parentContext = parentContext) ∧
    (ExternalSettlements obs → (run op obs history used).outcome ≠ none) ∧
    (∀ state persisted records, audit persisted state = state ∧
      (recoverHistory records).history = records ∧ (recoverHistory records).parent.current = false ∧
      (recoverHistory records).parent.locked = false ∧ (recoverHistory records).parent.effect = none ∧
      (recoverHistory records).activeChild = none ∧ (recoverHistory records).temporaryFileAuthority = false ∧
      (recoverHistory records).pendingResult = none) ∧
    (∀ previous limit (events : List Event) (old : Ticket) input, old.cycle ≤ previous →
      let fresh := genuineUserEntry previous limit op
      let later := events.foldl step fresh
      fresh.rejections = 0 ∧ CycleInvariant later ∧ deliver later old input = later) ∧
    (∀ s (input : Settlement) grounds objection, canRespond s = true →
      (run s.op input.obs s.history s.lookups).outcome = some (.challenged grounds objection) →
      ChargeOnce s input grounds objection ∧ (s.rejections = 2 → ThirdStops s input grounds objection)) ∧
    (∀ (s : Cycle) key (input : Settlement) candidate,
      (run s.op input.obs s.history s.lookups).outcome = some (.decision candidate) →
      (deliver s key input).rejections = s.rejections) ∧
    (∀ (inputs : Cycle → Settlement) (s : Cycle), (∀ state, ExternalSettlements (inputs state).obs) →
      canRespond (finishNegotiation inputs (3 - s.rejections) s).final = false) ∧
    (∀ inputs (s : Cycle), TraceBound s.op.owner (3 - s.rejections)
      (finishNegotiation inputs (3 - s.rejections) s)) ∧
    (∀ s key input, (deliver s key input).rejections ≠ s.rejections →
      key = pending s ∧ canRespond s = true ∧
      ∃ grounds objection, (run s.op input.obs s.history s.lookups).outcome = some (.challenged grounds objection)) ∧
    (∀ (s : Cycle) key input, 3 ≤ s.rejections → canRespond s = false ∧ deliver s key input = s) ∧
    (∀ s (input : Settlement), canRespond s = true → ExternalSettlements input.obs →
      let next := deliver s (pending s) input
      next.closed = true ∨ 3 - next.rejections < 3 - s.rejections) := by
  exact ⟨run_invariant op obs history used, fun attempt => advice_only_on_first_prompt history attempt obs.advice,
    advice_grants_nothing, challenge_requires_valid_final_answer, stale_parent_cannot_act,
    terminal_callback_is_inert, no_receipt_no_continue_charge, final_primary_budget_bound,
    parent_context_isolated (run op obs history used), run_conditional_termination op obs history used,
    no_authority_from_audit_or_recovery, fun previous limit events old input stale =>
      stale_after_genuine_entry previous limit op events old stale input,
    fun s input grounds objection ready rejected =>
      ⟨valid_rejection_once s input grounds objection ready rejected,
       fun two => third_stops_immediately s input grounds objection ready two rejected⟩,
    concession_retains_count, fun inputs s settled => negotiation_terminates_when_settled inputs settled _ s (Nat.le_refl _),
    fun inputs s => same_child_response_bound inputs _ s, charged_only_on_challenge,
    no_fourth_rejection, settled_round_closes_or_decreases⟩

-- Controlled examples use maxContinue=10 and distinct fork pairs, not real provider responses.
def demoLive : CurrentnessObservation := ⟨true, true, true, true, true, true, true⟩

def demoOperation (id : Nat) : Operation :=
  { owner := ⟨s!"advocate-{id}", s!"auditor-{id}", "parent", id, 1, "leaf", 2, "model", "selected"⟩
    frozenParent := some ⟨[], [], "parent", some "leaf", none, true⟩
    qualifiedFullFork := true
    reviewEnabled := true }

def demoInitial := genuineUserEntry 0 10 (demoOperation 0)

def demoSettlement (action : Action) (grounds := "waiting for GPG") : Settlement :=
  let candidate : Candidate := ⟨action, grounds⟩
  let rejected : AuditResult := ⟨.stop, true, false, "Independent work remains", true, some .challenged⟩
  { obs := {
      advocate := fun _ _ => ⟨demoLive, demoLive, .valid candidate⟩
      auditor := fun _ _ _ => ⟨demoLive, demoLive, .valid rejected⟩
      lookupRequests := List.replicate 6 true
      afterReviewCurrent := demoLive
      afterCleanupCurrent := demoLive }
    receipt := .confirmed
    eligibleQuestion := none }

-- NO says nothing about completion and cannot substitute for an Auditor verdict.
def demoMissingVerdict : Cycle :=
  let input := demoSettlement .done
  let obs := { input.obs with advice := some .no, auditor := fun _ _ _ =>
    ⟨demoLive, demoLive, .executionError⟩ }
  deliver demoInitial (pending demoInitial) { input with obs }

example : demoMissingVerdict.parent = demoInitial.parent ∧ demoMissingVerdict.rejections = 0 ∧
    demoMissingVerdict.closed = true := by decide

def demoRound (s : Cycle) (action : Action) (grounds := "waiting for GPG") : Cycle :=
  deliver s (pending s) (demoSettlement action grounds)

def demoNext (s : Cycle) : Cycle := nextDecision s (demoOperation (s.op.owner.claim + 1)) false

def demoConcession (s : Cycle) : Cycle := demoNext (demoRound (demoRound s .blockedUser) .continueWork)

def repeatedWait := demoRound (demoConcession (demoConcession demoInitial)) .blockedUser

def sustained := (finishNegotiation (fun _ => demoSettlement .blockedUser) 3 demoInitial).final

def ordinaryProgress := (List.range 10).foldl (fun s _ => demoNext (demoRound s .continueWork)) demoInitial

-- Contrast consecutive concessions, sustained objection, ordinary progress and mixed disputes.
example : repeatedWait.rejections = 3 ∧ repeatedWait.parent.primaryUsed = 2 ∧
    repeatedWait.parent.locked = false ∧ repeatedWait.history = [] ∧
    repeatedWait.humanOnlyThreeOfThree = some ⟨"waiting for GPG", "Independent work remains"⟩ := by decide

example : sustained.rejections = 3 ∧ sustained.parent.primaryUsed = 0 ∧ sustained.parent.locked = false ∧
    sustained.history.length = 2 ∧ sustained.lookups = 10 := by decide

example : ordinaryProgress.rejections = 0 ∧ ordinaryProgress.parent.primaryUsed = 10 := by decide

example : let mixed := demoRound (demoRound (demoConcession demoInitial) .blockedUser "pause") .blockedDependency "CI"
          mixed.rejections = 3 ∧ mixed.parent.primaryUsed = 1 ∧ mixed.parent.callbackSuspended = false ∧
          mixed.humanOnlyThreeOfThree = some ⟨"CI", "Independent work remains"⟩ := by decide

-- Check rollback, malformed results, revised acceptance, cancellation, callback wake and fresh user input.
example : let challenged := demoRound demoInitial .blockedUser
          let rolledBack := deliver challenged (pending challenged)
            { demoSettlement .continueWork with receipt := .absent }
          rolledBack.rejections = 1 ∧ rolledBack.parent.primaryUsed = 0 ∧
          (demoNext rolledBack).rejections = 1 := by decide

example : let input := demoSettlement .blockedUser
          let malformed := { input.obs with auditor := fun _ _ _ =>
            ⟨demoLive, demoLive, .valid ⟨.stop, true, false, " ", false, some .challenged⟩⟩ }
          let result := run demoInitial.op malformed [] 0
          (result.review.map fun r => r.attempts.length) = some 3 ∧ result.outcome = some .reviewIncomplete ∧
          (deliver demoInitial (pending demoInitial) { input with obs := malformed }).rejections = 0 := by decide

example : let input := demoSettlement .blockedUser
          let revised := demoRound demoInitial .blockedUser
          let accepted := { input.obs with auditor := fun _ _ _ =>
            ⟨demoLive, demoLive, .valid ⟨.stop, true, false, "Scope verified", false, some .supported⟩⟩ }
          let final := deliver revised (pending revised) { input with obs := accepted }
          final.rejections = 1 ∧ final.parent.locked = false ∧ final.humanOnlyThreeOfThree = none := by decide

example : let input := demoSettlement .blockedUser
          let pendingReview := { input.obs with auditor := fun _ _ _ => ⟨demoLive, demoLive, .waiting⟩ }
          let stale := { input.obs with afterReviewCurrent := { demoLive with notCancelled := false } }
          (run demoInitial.op pendingReview [] 0).outcome = none ∧
          (run demoInitial.op stale [] 0).outcome = some .cancelled ∧
          (run { demoInitial.op with frozenParent := none } input.obs [] 0).outcome = some .reviewIncomplete ∧
          (run { demoInitial.op with reviewEnabled := false } input.obs [] 0).review = none := by decide

example : let challenged := demoRound demoInitial .blockedUser
          let input := demoSettlement .blockedDependency
          let accepted := { input.obs with auditor := fun _ _ _ =>
            ⟨demoLive, demoLive, .valid ⟨.stop, true, false, "Dependency blocks all work", false, some .supported⟩⟩ }
          let suspended := deliver challenged (pending challenged) { input with obs := accepted, receipt := .verifiedRoute }
          let resumed := nextDecision suspended (demoOperation 1) true
          suspended.parent.callbackSuspended = true ∧ resumed.parent.callbackSuspended = false ∧
          resumed.parent.primaryUsed = 1 ∧ resumed.rejections = 1 ∧ (pending resumed).round = 1 := by decide

example : let previous := demoConcession (demoConcession demoInitial)
          let fresh := genuineUserEntry previous.op.owner.cycle 10 (demoOperation 2)
          previous.rejections = 2 ∧ (deliver fresh (pending previous) (demoSettlement .blockedUser)).rejections = 0 ∧
          (demoRound fresh .blockedUser).rejections = 1 := by decide

/-- Tool admission under an ask-only handoff. Before an answer only the questionnaire may run;
after a matching answer the handoff imposes nothing and ordinary Pi rules decide. -/
inductive AskTool where
  | questionnaire
  | dependent
  deriving DecidableEq, Repr

/-- The finalized result of the admitted questionnaire, observed at its own completed turn.
\`mismatched\` covers another call, question, branch, session or retired handoff. -/
inductive AskReply where
  | answer | decline | cancel | failed | empty | mismatched
  deriving DecidableEq, Repr

/-- Only a matching option, typed reply or nonempty selection counts. An explicit refusal is an
answer; cancellation, failure, empty data and unrelated results are not. Meaning is not judged. -/
def AskReply.isHumanAnswer : AskReply → Bool
  | .answer | .decline => true
  | _ => false

inductive AskAdmission where
  /-- The handoff imposes nothing; Pi's normal tool and permission rules apply. -/
  | ordinary
  /-- The single questionnaire this handoff may dispatch. -/
  | questionnaireOnly
  /-- The whole batch executes nothing. -/
  | rejected
  deriving DecidableEq, Repr

/-- Lock, budget, hook and authority facts are carried only to prove release leaves them alone. -/
structure AskOnlyRun where
  owned : Bool
  issued : Bool
  answered : Bool
  locked : Bool
  unitsSpent : Nat
  hooks : Nat
  approvals : Nat
  deriving DecidableEq, Repr

def AskOnlyRun.restricted (run : AskOnlyRun) : Bool := run.owned && !run.answered

/-- Admission applies to a whole batch; rejection does not execute any part of it. -/
def askBatch (run : AskOnlyRun) (batch : List AskTool) : AskOnlyRun × AskAdmission :=
  if run.restricted = false then (run, .ordinary)
  else if run.issued = false ∧ batch = [.questionnaire] then
    ({ run with issued := true }, .questionnaireOnly)
  else (run, .rejected)

/-- A matching human answer to the issued questionnaire ends only the restriction. -/
def observeAskReply (run : AskOnlyRun) (reply : AskReply) : AskOnlyRun :=
  if run.restricted = true ∧ run.issued = true ∧ reply.isHumanAnswer = true then
    { run with answered := true }
  else run

/-- Settlement, takeover and session replacement retire the handoff with the run. -/
def settleAsk (run : AskOnlyRun) : AskOnlyRun := { run with owned := false }

theorem restricted_ask_run_is_bounded (run : AskOnlyRun) (batch : List AskTool)
    (restricted : run.restricted = true) :
    (askBatch run batch).2 = .rejected ∨
      ((askBatch run batch).2 = .questionnaireOnly ∧ batch = [.questionnaire] ∧
        (askBatch run batch).1.issued = true) := by
  unfold askBatch
  simp only [restricted, Bool.true_eq_false, ↓reduceIte]
  split
  · next h => exact Or.inr ⟨rfl, h.2, rfl⟩
  · exact Or.inl rfl

theorem mixed_ask_batch_executes_nothing (run : AskOnlyRun) (rest : List AskTool)
    (restricted : run.restricted = true) (nonempty : rest ≠ []) :
    (askBatch run (.questionnaire :: rest)).2 = .rejected := by
  simp [askBatch, restricted, nonempty]

theorem non_answer_does_not_release (run : AskOnlyRun) (reply : AskReply)
    (notAnswer : reply.isHumanAnswer = false) :
    observeAskReply run reply = run := by
  simp [observeAskReply, notAnswer]

theorem non_answer_does_not_reopen_admission (run : AskOnlyRun) (reply : AskReply)
    (batch : List AskTool) (restricted : run.restricted = true) (issued : run.issued = true)
    (notAnswer : reply.isHumanAnswer = false) :
    (askBatch (observeAskReply run reply) batch).2 = .rejected := by
  simp [non_answer_does_not_release run reply notAnswer, askBatch, restricted, issued]

theorem unissued_question_cannot_be_answered (run : AskOnlyRun) (reply : AskReply)
    (unissued : run.issued = false) :
    observeAskReply run reply = run := by
  simp [observeAskReply, unissued]

theorem answer_releases_ordinary_handling (run : AskOnlyRun) (reply : AskReply)
    (batch : List AskTool) (restricted : run.restricted = true) (issued : run.issued = true)
    (answered : reply.isHumanAnswer = true) :
    (askBatch (observeAskReply run reply) batch).2 = .ordinary := by
  have released : observeAskReply run reply = { run with answered := true } := by
    simp [observeAskReply, restricted, issued, answered]
  rw [released]
  simp [askBatch, AskOnlyRun.restricted]

/-- Release changes nothing but the restriction: no lock, unit, hook or authority effect. -/
theorem release_grants_nothing (run : AskOnlyRun) (reply : AskReply) :
    let next := observeAskReply run reply
    next.owned = run.owned ∧ next.issued = run.issued ∧ next.locked = run.locked ∧
      next.unitsSpent = run.unitsSpent ∧ next.hooks = run.hooks ∧
      next.approvals = run.approvals := by
  unfold observeAskReply
  split <;> simp

theorem refusal_is_an_answer_not_approval (run : AskOnlyRun)
    (restricted : run.restricted = true) (issued : run.issued = true) :
    (observeAskReply run .decline).restricted = false ∧
      (observeAskReply run .decline).approvals = run.approvals := by
  have released : observeAskReply run .decline = { run with answered := true } := by
    simp [observeAskReply, restricted, issued, AskReply.isHumanAnswer]
  rw [released]
  simp [AskOnlyRun.restricted]

theorem duplicate_observation_is_inert (run : AskOnlyRun) (first second : AskReply) :
    observeAskReply (observeAskReply (observeAskReply run first) second) second =
      observeAskReply (observeAskReply run first) second := by
  unfold observeAskReply
  repeat (first | split | simp_all [AskOnlyRun.restricted])

theorem settled_ask_imposes_nothing_and_ignores_late_replies (run : AskOnlyRun)
    (batch : List AskTool) (reply : AskReply) :
    (askBatch (settleAsk run) batch).2 = .ordinary ∧
      observeAskReply (settleAsk run) reply = settleAsk run := by
  simp [askBatch, settleAsk, observeAskReply, AskOnlyRun.restricted]

def demoAsk : AskOnlyRun := ⟨true, false, false, true, 1, 0, 0⟩

example : (askBatch demoAsk [.questionnaire, .dependent]).2 = .rejected := by decide

example : (askBatch (observeAskReply (askBatch demoAsk [.questionnaire]).1 .cancel)
    [.dependent]).2 = .rejected := by decide

example : (askBatch (observeAskReply (askBatch demoAsk [.questionnaire]).1 .failed)
    [.dependent]).2 = .rejected := by decide

example : (askBatch (observeAskReply (askBatch demoAsk [.questionnaire]).1 .answer)
    [.dependent, .dependent, .dependent, .dependent]).2 = .ordinary := by decide

example : (askBatch (observeAskReply (askBatch demoAsk [.questionnaire]).1 .decline)
    [.dependent]).2 = .ordinary := by decide

end UnlockReviewBoundary

-- Inspect standard foundations (propext, Classical.choice, Quot.sound); no project-specific axioms.
#print axioms UnlockReviewBoundary.advice_grants_nothing
#print axioms UnlockReviewBoundary.process_is_correct

-- Deterministic computation and stdout illustrate the bounded workflow and net receipt accounting, without filesystem or provider effects.
def main : IO Unit := do
  let missing := UnlockReviewBoundary.demoMissingVerdict
  IO.println s!"NO advice with a failed Auditor: effect={repr missing.parent.effect}, rejections={missing.rejections}, units={missing.parent.primaryUsed}"
  let repeated := UnlockReviewBoundary.repeatedWait
  IO.println s!"GPG waits: rejections={repeated.rejections}/3; continuations={repeated.parent.primaryUsed}/10; locked={repeated.parent.locked}; human notice={repr repeated.humanOnlyThreeOfThree}"
  IO.println s!"One sustained dispute: continuations={UnlockReviewBoundary.sustained.parent.primaryUsed}. No rejections: ordinary continuations={UnlockReviewBoundary.ordinaryProgress.parent.primaryUsed}."
  IO.println "Three attempts per role submission, ten permitted lookups per negotiation. Settled rounds close or reduce the cycle allowance; neither provider nor task termination is guaranteed."
  let ask := UnlockReviewBoundary.askBatch UnlockReviewBoundary.demoAsk [.questionnaire]
  let after (reply : UnlockReviewBoundary.AskReply) :=
    (UnlockReviewBoundary.askBatch (UnlockReviewBoundary.observeAskReply ask.1 reply) [.dependent]).2
  let released := UnlockReviewBoundary.observeAskReply ask.1 .answer
  IO.println s!"Ask-only: admitted={repr ask.2}; mixed={repr (UnlockReviewBoundary.askBatch UnlockReviewBoundary.demoAsk [.questionnaire, .dependent]).2}; after answer={repr (after .answer)}; after refusal={repr (after .decline)}; after cancel={repr (after .cancel)}; after failure={repr (after .failed)}; after mismatch={repr (after .mismatched)}"
  IO.println s!"Ask-only release: locked={released.locked}, units={released.unitsSpent}, hooks={released.hooks}, approvals={released.approvals} (unchanged); settled owns={(UnlockReviewBoundary.settleAsk ask.1).owned}"
  IO.println "Scope assumptions: truthful host currentness/projection/validation/receipt observations; enforced provider/write boundary and draining; finite observed actions, not actual I/O, LLM quality, hardware, or final wire payload correctness."
