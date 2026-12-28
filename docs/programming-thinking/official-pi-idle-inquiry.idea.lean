-- Std-only executable process document; runtime, provider and filesystem actions remain observations.
import Std

set_option autoImplicit false

namespace OfficialPiIdleInquiry

-- File claims describe tasks only. The host supplies normalized fields after transport checks.
abbrev SessionId := Nat
abbrev ResultPath := Nat

inductive Blocker where
  | user
  | dependency (reference : Option Nat)
  deriving DecidableEq, Repr

inductive Action where
  | cont | blocked (byWhom : Blocker) | done
  deriving DecidableEq, Repr

structure Verdict where
  action : Action
  reason : String
  deriving DecidableEq, Repr

structure Policy where
  reasonLimit : Nat
  deriving DecidableEq, Repr

def validVerdict (policy : Policy) (v : Verdict) : Bool :=
  0 < v.reason.length && v.reason.length ≤ policy.reasonLimit

-- Normative decision guidance. The model assesses the report and its evidence;
-- the host does not parse the reason or enforce this classification.
inductive ReportedPrerequisite where
  | noneReported
  | resolved (evidence : String)
  | unresolved (prerequisite : String)
  deriving DecidableEq, Repr

inductive RepeatedActionGuidance where
  | unchanged
  | citeResolution (evidence : String)
  | chooseOtherActionOrNamePrerequisite (prerequisite : String)
  deriving DecidableEq, Repr

def repeatedActionGuidance : ReportedPrerequisite → RepeatedActionGuidance
  | .noneReported => .unchanged
  | .resolved evidence => .citeResolution evidence
  | .unresolved prerequisite => .chooseOtherActionOrNamePrerequisite prerequisite

theorem repeated_action_guidance_keeps_evidence_and_prerequisite (evidence prerequisite : String) :
    repeatedActionGuidance (.resolved evidence) = .citeResolution evidence ∧
    repeatedActionGuidance (.unresolved prerequisite) = .chooseOtherActionOrNamePrerequisite prerequisite ∧
    repeatedActionGuidance .noneReported = .unchanged := by
  exact ⟨rfl, rfl, rfl⟩

-- Captured effective source and host observations fence owner, ancestry, model and external activity.
structure Source where
  owner : Nat
  session : SessionId
  leaf : Nat
  cycle : Nat
  lifecycle : Nat
  externalGeneration : Nat
  providerModel : String
  thinking : String
  effectiveConversation : List String
  systemState : List String
  toolDeclarations : List String
  deriving DecidableEq, Repr

structure Observation where
  owner : Nat
  session : SessionId
  cycle : Nat
  lifecycle : Nat
  externalGeneration : Nat
  providerModel : String
  thinking : String
  sourceAnchorPresent : Bool
  descendantsAreContextExcluded : Bool
  aggregateIdle : Bool
  stopped : Bool
  cancelled : Bool
  deriving DecidableEq, Repr

def scopeCurrent (source : Source) (o : Observation) : Bool :=
  source.owner == o.owner && source.session == o.session &&
    source.cycle == o.cycle && source.lifecycle == o.lifecycle &&
    source.externalGeneration == o.externalGeneration &&
    source.providerModel == o.providerModel && source.thinking == o.thinking &&
    o.sourceAnchorPresent && o.descendantsAreContextExcluded && !o.stopped && !o.cancelled

def qualified (source : Source) (o : Observation) : Bool :=
  scopeCurrent source o && o.aggregateIdle

-- Full-fork construction preserves supplied effective conversation and declarations without ambient registration.
-- The frozen pre-child source owns compaction checkpoints even when their timestamp equals the fork timestamp.
structure Fork where
  child : SessionId
  resultPath : ResultPath
  -- Exact native session JSONL locator owned by this fork child.
  sessionFile : ResultPath
  conversation : List String
  systemState : List String
  declarations : List String
  providerModel : String
  thinking : String
  ambientExtensions : Bool
  publicRegistrations : List String
  deriving DecidableEq, Repr

-- The child thinking level is the main level lowered to the configured cap, never raised; unknown levels pass through.
def thinkingLevels : List String := ["off", "minimal", "low", "medium", "high", "xhigh", "max"]

def thinkingRank (level : String) : Nat := thinkingLevels.idxOf level

def capThinking (parent cap : String) : String :=
  if cap != "inherit" && thinkingLevels.contains parent && thinkingLevels.contains cap &&
      thinkingRank cap < thinkingRank parent then cap else parent

def fullFork (source : Source) (cap : String) (child : SessionId) (path : ResultPath)
    (sessionFile : ResultPath) : Fork :=
  { child, resultPath := path, sessionFile,
    conversation := source.effectiveConversation,
    systemState := source.systemState, declarations := source.toolDeclarations,
    providerModel := source.providerModel, thinking := capThinking source.thinking cap,
    ambientExtensions := false, publicRegistrations := [] }

-- Attempt inputs distinguish forbidden effects, decoded files, cancellation and host/provider failures.
inductive Effect where
  | write (path : ResultPath)
  | ordinaryWork
  | shell
  | delegate
  deriving DecidableEq, Repr

inductive FileValue where
  | emptyObject
  | malformed
  | object (v : Verdict)
  deriving DecidableEq, Repr

inductive AttemptOutcome where
  | valid (v : Verdict)
  | invalid (diagnostic : String)
  | cancelled
  | executionError
  deriving DecidableEq, Repr

inductive WriteObservation where
  | settled
  | hostFailure
  | cancelledAfterDrain
  deriving DecidableEq, Repr

inductive AttemptBoundary where
  | cancelledBeforeStart
  | resetFailure
  | providerFailure
  | normal (effects : List Effect) (regularFile : Bool)
      (write : WriteObservation) (file : FileValue) (afterJoin : Observation)
  deriving DecidableEq, Repr

structure AttemptInput where
  beforeReset : Observation
  beforePrompt : Observation
  boundary : AttemptBoundary
  deriving DecidableEq, Repr

-- One response and its admitted write join before reading; revocation permits draining, not reuse.
inductive JoinPhase where
  | fresh
  | ready
  | generating
  | writing
  | joined
  | revokedGenerating
  | revokedWriting
  | drained
  deriving DecidableEq, Repr

inductive JoinStep : JoinPhase → JoinPhase → Prop where
  | reset : JoinStep .fresh .ready
  | requestOneResponse : JoinStep .ready .generating
  | responseWithoutWrite : JoinStep .generating .joined
  | responseAdmitsOneWrite : JoinStep .generating .writing
  | writeSettles : JoinStep .writing .joined
  | revokeGeneration : JoinStep .generating .revokedGenerating
  | revokeWrite : JoinStep .writing .revokedWriting
  | drainGeneration : JoinStep .revokedGenerating .drained
  | drainWrite : JoinStep .revokedWriting .drained

inductive JoinTrace : JoinPhase → List JoinPhase → JoinPhase → Prop where
  | nil (phase : JoinPhase) : JoinTrace phase [] phase
  | cons {start next finish : JoinPhase} {tail : List JoinPhase} :
      JoinStep start next → JoinTrace next tail finish → JoinTrace start (next :: tail) finish

def allowsRead : JoinPhase → Bool
  | .joined => true
  | _ => false

def responseRequestsIn (trace : List JoinPhase) : Nat :=
  (trace.filter (· == .generating)).length

-- Join laws bound response requests and exclude reads or fresh work after revocation.
theorem join_step_rank_decreases (a b : JoinPhase) (step : JoinStep a b) :
    (match b with
      | .fresh => 5 | .ready => 4 | .generating => 3 | .writing => 2
      | .revokedGenerating | .revokedWriting => 1 | .joined | .drained => 0) <
    (match a with
      | .fresh => 5 | .ready => 4 | .generating => 3 | .writing => 2
      | .revokedGenerating | .revokedWriting => 1 | .joined | .drained => 0) := by
  cases step <;> decide

theorem no_step_after_join_or_drain (next : JoinPhase) :
    ¬JoinStep .joined next ∧ ¬JoinStep .drained next := by
  constructor <;> intro impossible <;> cases impossible

theorem revoked_write_cannot_read_or_reset :
    allowsRead .revokedWriting = false ∧ ¬JoinStep .revokedWriting .ready ∧
    ¬JoinStep .revokedWriting .generating ∧
    (∀ next, JoinStep .revokedWriting next → next = .drained) := by
  refine ⟨rfl, ?_, ?_, ?_⟩
  · intro impossible; cases impossible
  · intro impossible; cases impossible
  · intro next step; cases step; rfl

theorem read_requires_response_write_join (phase : JoinPhase) :
    allowsRead phase = true ↔ phase = .joined := by
  cases phase <;> simp [allowsRead]

theorem join_traces_have_at_most_one_response {start finish : JoinPhase}
    {trace : List JoinPhase} (execution : JoinTrace start trace finish) :
    responseRequestsIn trace ≤ (if start = .fresh ∨ start = .ready then 1 else 0) := by
  induction execution with
  | nil phase => simp [responseRequestsIn]
  | @cons start next finish tail step rest ih =>
      cases step <;>
        simp_all [responseRequestsIn]

theorem fresh_join_trace : JoinTrace .fresh [] .fresh := .nil .fresh

theorem response_join_trace : JoinTrace .fresh [.ready, .generating, .joined] .joined :=
  .cons .reset (.cons .requestOneResponse (.cons .responseWithoutWrite (.nil _)))

theorem write_join_trace : JoinTrace .fresh [.ready, .generating, .writing, .joined] .joined :=
  .cons .reset (.cons .requestOneResponse
    (.cons .responseAdmitsOneWrite (.cons .writeSettles (.nil _))))

theorem generation_drain_trace :
    JoinTrace .fresh [.ready, .generating, .revokedGenerating, .drained] .drained :=
  .cons .reset (.cons .requestOneResponse
    (.cons .revokeGeneration (.cons .drainGeneration (.nil _))))

theorem write_drain_trace :
    JoinTrace .fresh [.ready, .generating, .writing, .revokedWriting, .drained] .drained :=
  .cons .reset (.cons .requestOneResponse (.cons .responseAdmitsOneWrite
    (.cons .revokeWrite (.cons .drainWrite (.nil _)))))

-- Attempt traces record abstract enforced actions, not actual I/O; boundary observations must be truthful.
structure AttemptLog where
  child : SessionId
  path : ResultPath
  resetValue : Option String
  requestedResponses : Nat
  completedResponses : Nat
  executedEffects : List Effect
  writesDrained : Bool
  joinPhases : List JoinPhase
  finalJoinPhase : JoinPhase
  readFile : Option FileValue
  formatCharges : Nat
  outcome : AttemptOutcome
  deriving DecidableEq, Repr

def stoppedAttempt (fork : Fork) (outcome : AttemptOutcome) : AttemptLog :=
  { child := fork.child, path := fork.resultPath, resetValue := none,
    requestedResponses := 0, completedResponses := 0, executedEffects := [],
    writesDrained := true, joinPhases := [], finalJoinPhase := .fresh,
    readFile := none, formatCharges := 0, outcome }

def requestedAttempt (fork : Fork) : AttemptLog :=
  { stoppedAttempt fork .executionError with
    resetValue := some "{}", requestedResponses := 1,
    joinPhases := [.ready, .generating, .revokedGenerating, .drained], finalJoinPhase := .drained }

def decodeFile (policy : Policy) (file : FileValue) : AttemptOutcome :=
  match file with
  | .emptyObject => .invalid "Required decision fields are missing."
  | .malformed => .invalid "Expected one complete JSON object."
  | .object v =>
      if validVerdict policy v then .valid v
      else .invalid "Decision fields do not satisfy the active policy."

def runAttempt (source : Source) (policy : Policy) (fork : Fork)
    (input : AttemptInput) : AttemptLog :=
  if !qualified source input.beforeReset || !qualified source input.beforePrompt then
    stoppedAttempt fork .cancelled
  else match input.boundary with
  | .cancelledBeforeStart => stoppedAttempt fork .cancelled
  | .resetFailure => stoppedAttempt fork .executionError
  | .providerFailure => requestedAttempt fork
  | .normal effects regular write file afterJoin =>
      let response := { requestedAttempt fork with
        completedResponses := 1, joinPhases := [.ready, .generating, .joined], finalJoinPhase := .joined }
      if !qualified source afterJoin then { response with outcome := .cancelled }
      else if effects != [.write fork.resultPath] then
        { response with
          formatCharges := 1,
          outcome := .invalid "Expected exactly one designated result-file write." }
      else if !regular then { response with outcome := .executionError }
      else
        let admitted := { response with
          executedEffects := [.write fork.resultPath],
          joinPhases := [.ready, .generating, .writing, .revokedWriting, .drained],
          finalJoinPhase := .drained }
        match write with
        | .hostFailure => { admitted with outcome := .executionError }
        | .cancelledAfterDrain => { admitted with outcome := .cancelled }
        | .settled =>
            { admitted with
              readFile := some file, formatCharges := 1,
              joinPhases := [.ready, .generating, .writing, .joined], finalJoinPhase := .joined,
              outcome := decodeFile policy file }

-- Every modeled attempt preserves exact child/path, reset, effect and joined-read bounds.
def AttemptSafe (fork : Fork) (log : AttemptLog) : Prop :=
  log.child = fork.child ∧ log.path = fork.resultPath ∧
  log.requestedResponses ≤ 1 ∧ log.completedResponses ≤ log.requestedResponses ∧
  log.formatCharges ≤ log.completedResponses ∧ log.writesDrained = true ∧
  (log.requestedResponses = 1 → log.resetValue = some "{}") ∧
  (log.executedEffects = [] ∨ log.executedEffects = [.write fork.resultPath]) ∧
  (log.readFile ≠ none → log.completedResponses = 1 ∧
    log.executedEffects = [.write fork.resultPath] ∧ log.writesDrained = true ∧
    allowsRead log.finalJoinPhase = true) ∧
  JoinTrace .fresh log.joinPhases log.finalJoinPhase

theorem attempt_is_safe (source : Source) (policy : Policy) (fork : Fork)
    (input : AttemptInput) : AttemptSafe fork (runAttempt source policy fork input) := by
  rcases input with ⟨beforeReset, beforePrompt, boundary⟩
  simp only [runAttempt]
  split
  · simp [stoppedAttempt, AttemptSafe, fresh_join_trace]
  · cases boundary with
    | cancelledBeforeStart => simp [stoppedAttempt, AttemptSafe, fresh_join_trace]
    | resetFailure => simp [stoppedAttempt, AttemptSafe, fresh_join_trace]
    | providerFailure =>
        simp [requestedAttempt, stoppedAttempt, AttemptSafe, generation_drain_trace]
    | normal effects regular write file afterJoin =>
        simp only
        split
        · simp [AttemptSafe, requestedAttempt, stoppedAttempt, response_join_trace]
        · split
          · simp [AttemptSafe, requestedAttempt, stoppedAttempt, response_join_trace]
          · split
            · simp [AttemptSafe, requestedAttempt, stoppedAttempt, response_join_trace]
            · cases write <;>
                simp [AttemptSafe, requestedAttempt, stoppedAttempt, write_join_trace,
                  write_drain_trace, allowsRead]

theorem stale_attempt_cannot_supply_result (source : Source) (policy : Policy)
    (fork : Fork) (effects : List Effect) (regular : Bool) (write : WriteObservation)
    (file : FileValue) (o : Observation) (stale : qualified source o = false) :
    let log := runAttempt source policy fork ⟨o, o, .normal effects regular write file o⟩
    log.outcome = .cancelled ∧ log.readFile = none ∧ log.formatCharges = 0 := by
  simp [runAttempt, stale, stoppedAttempt]

theorem forbidden_batch_has_no_effects (source : Source) (policy : Policy)
    (fork : Fork) (effects : List Effect) (regular : Bool) (write : WriteObservation)
    (file : FileValue) (o : Observation)
    (forbidden : effects ≠ [.write fork.resultPath]) :
    (runAttempt source policy fork ⟨o, o, .normal effects regular write file o⟩).executedEffects = [] := by
  simp [runAttempt, forbidden, requestedAttempt, stoppedAttempt]
  split <;> rfl

theorem decode_accepts_only_valid_file (policy : Policy) (file : FileValue) (v : Verdict)
    (accepted : decodeFile policy file = .valid v) :
    file = .object v ∧ validVerdict policy v = true := by
  cases file with
  | emptyObject => simp [decodeFile] at accepted
  | malformed => simp [decodeFile] at accepted
  | object candidate =>
      simp only [decodeFile] at accepted
      split at accepted
      · cases accepted; exact ⟨rfl, by assumption⟩
      · contradiction

theorem attempt_accepts_only_joined_valid_file (source : Source) (policy : Policy)
    (fork : Fork) (input : AttemptInput) (v : Verdict)
    (accepted : (runAttempt source policy fork input).outcome = .valid v) :
    (runAttempt source policy fork input).readFile = some (.object v) ∧
    validVerdict policy v = true := by
  rcases input with ⟨beforeReset, beforePrompt, boundary⟩
  simp only [runAttempt] at accepted ⊢
  split at accepted
  · simp [stoppedAttempt] at accepted
  · rename_i current
    simp only [ite_eq_right current]
    cases boundary with
    | cancelledBeforeStart => simp [stoppedAttempt] at accepted
    | resetFailure => simp [stoppedAttempt] at accepted
    | providerFailure => simp [requestedAttempt, stoppedAttempt] at accepted
    | normal effects regular write file afterJoin =>
        simp only at accepted ⊢
        split at accepted
        · simp at accepted
        · rename_i afterCurrent
          simp only [ite_eq_right afterCurrent]
          split at accepted
          · simp at accepted
          · rename_i allowed
            simp only [ite_eq_right allowed]
            split at accepted
            · simp at accepted
            · rename_i regularFile
              simp only [ite_eq_right regularFile]
              cases write with
              | hostFailure => simp at accepted
              | cancelledAfterDrain => simp at accepted
              | settled =>
                  obtain ⟨fileEquals, valid⟩ := decode_accepts_only_valid_file policy file v accepted
                  exact ⟨congrArg some fileEquals, valid⟩

-- Bounded recursion appends concrete correction diagnostics in the same fork and stops on non-format outcomes.
structure InquiryResult where
  outcome : AttemptOutcome
  attempts : List AttemptLog
  corrections : List String
  deriving DecidableEq, Repr

def runInquiry (source : Source) (policy : Policy) (fork : Fork)
    (inputs : Nat → AttemptInput) : Nat → Nat → InquiryResult
  | 0, _ => ⟨.invalid "Three responses exhausted.", [], []⟩
  | fuel + 1, index =>
      let attempt := runAttempt source policy fork (inputs index)
      match attempt.outcome with
      | .invalid error =>
          match fuel with
          | 0 => ⟨attempt.outcome, [attempt], []⟩
          | rest + 1 =>
              let next := runInquiry source policy fork inputs (rest + 1) (index + 1)
              { next with
                attempts := attempt :: next.attempts,
                corrections := error :: next.corrections }
      | outcome => ⟨outcome, [attempt], []⟩

def responseRequests (attempts : List AttemptLog) : Nat :=
  (attempts.map (·.requestedResponses)).sum

def formatCharges (attempts : List AttemptLog) : Nat :=
  (attempts.map (·.formatCharges)).sum

def InquirySafe (fork : Fork) (fuel : Nat) (result : InquiryResult) : Prop :=
  (∀ log ∈ result.attempts, AttemptSafe fork log) ∧
  result.attempts.length ≤ fuel ∧ responseRequests result.attempts ≤ fuel ∧
  formatCharges result.attempts ≤ responseRequests result.attempts ∧
  result.corrections.length < fuel + 1

-- Inquiry laws preserve validation and prove exact exhaustion for observed invalid responses.
theorem inquiry_is_safe (source : Source) (policy : Policy) (fork : Fork)
    (inputs : Nat → AttemptInput) (fuel index : Nat) :
    InquirySafe fork fuel (runInquiry source policy fork inputs fuel index) := by
  induction fuel generalizing index with
  | zero => simp [InquirySafe, runInquiry, responseRequests, formatCharges]
  | succ fuel ih =>
      have safe := attempt_is_safe source policy fork (inputs index)
      have one := safe.2.2.1
      have completed := safe.2.2.2.1
      have charges := Nat.le_trans safe.2.2.2.2.1 completed
      cases outcome : (runAttempt source policy fork (inputs index)).outcome with
      | valid v =>
          simp [runInquiry, outcome, InquirySafe, responseRequests, formatCharges, safe, charges]
          omega
      | cancelled =>
          simp [runInquiry, outcome, InquirySafe, responseRequests, formatCharges, safe, charges]
          omega
      | executionError =>
          simp [runInquiry, outcome, InquirySafe, responseRequests, formatCharges, safe, charges]
          omega
      | invalid error =>
          cases fuel with
          | zero =>
              simp [runInquiry, outcome, InquirySafe, responseRequests, formatCharges]
              exact ⟨safe, one, charges⟩
          | succ rest =>
              obtain ⟨allSafe, lengthBound, requestBound, chargeBound, correctionBound⟩ :=
                ih (index + 1)
              rw [runInquiry]
              simp only [outcome, InquirySafe, List.mem_cons,
                List.length_cons, responseRequests, formatCharges, List.map_cons,
                List.sum_cons]
              unfold responseRequests at requestBound chargeBound
              unfold formatCharges at chargeBound
              refine ⟨?_, by omega, by omega, by omega, by omega⟩
              intro log member
              rcases member with same | later
              · subst log; exact safe
              · exact allSafe log later

theorem inquiry_accepts_only_valid_candidate (source : Source) (policy : Policy)
    (fork : Fork) (inputs : Nat → AttemptInput) (fuel index : Nat) (v : Verdict)
    (accepted : (runInquiry source policy fork inputs fuel index).outcome = .valid v) :
    validVerdict policy v = true := by
  induction fuel generalizing index with
  | zero => simp [runInquiry] at accepted
  | succ fuel ih =>
      rw [runInquiry] at accepted
      cases outcome : (runAttempt source policy fork (inputs index)).outcome with
      | valid candidate =>
          simp only [outcome] at accepted
          cases accepted
          exact (attempt_accepts_only_joined_valid_file source policy fork (inputs index) v outcome).2
      | cancelled => simp [outcome] at accepted
      | executionError => simp [outcome] at accepted
      | invalid error =>
          cases fuel with
          | zero => simp [outcome] at accepted
          | succ rest =>
              simp only [outcome] at accepted
              exact ih (index + 1) accepted

def invalidOutcome (o : AttemptOutcome) : Bool :=
  match o with | .invalid _ => true | _ => false

theorem invalid_responses_exhaust_exact_allowance (source : Source) (policy : Policy)
    (fork : Fork) (inputs : Nat → AttemptInput)
    (invalid : ∀ index, ∃ diagnostic,
      (runAttempt source policy fork (inputs index)).outcome = .invalid diagnostic ∧
      (runAttempt source policy fork (inputs index)).requestedResponses = 1 ∧
      (runAttempt source policy fork (inputs index)).formatCharges = 1)
    (fuel index : Nat) :
    let r := runInquiry source policy fork inputs fuel index
    invalidOutcome r.outcome = true ∧ responseRequests r.attempts = fuel ∧
    formatCharges r.attempts = fuel ∧ r.corrections.length = fuel - 1 := by
  induction fuel generalizing index with
  | zero => simp [runInquiry, invalidOutcome, responseRequests, formatCharges]
  | succ fuel ih =>
      obtain ⟨diagnostic, outcome, requests, charges⟩ := invalid index
      rw [runInquiry]
      cases fuel with
      | zero => simp [outcome, invalidOutcome, responseRequests, formatCharges, requests, charges]
      | succ rest =>
          have next := ih (index + 1)
          simp only [outcome, responseRequests, formatCharges, List.map_cons, List.sum_cons,
            List.length_cons, requests, charges]
          dsimp only at next
          unfold responseRequests formatCharges at next
          exact ⟨next.1, by omega, by omega, by omega⟩

-- Review is the host-validated, proposal-matched Auditor output, not a raw model reply.
inductive Review where
  | supported | incomplete | askOnly | challenged (safeObjection : String)
  deriving DecidableEq, Repr

inductive Terminal where
  | decision (v : Verdict)
  | decisionFailed | cancelled | executionError | reviewIncomplete | askOnly | disagreement
  deriving DecidableEq, Repr

def terminalOf : AttemptOutcome → Terminal
  | .valid v => .decision v
  | .invalid _ => .decisionFailed
  | .cancelled => .cancelled
  | .executionError => .executionError

-- Failure-session evidence is a host-verified diagnostic input, never an execution authority.
inductive SessionEvidence where
  | unavailable
  | retained (file : ResultPath)
  deriving DecidableEq, Repr

-- One bounded human-only notice: safe summary plus truthful session availability.
structure HumanNotice where
  summary : String
  evidence : SessionEvidence
  deriving DecidableEq, Repr

-- Availability is a host observation at cleanup time; verified evidence can only be the exact fork's own file.
def evidenceOf (fork : Fork) (verified : Bool) : SessionEvidence :=
  if verified then .retained fork.sessionFile else .unavailable

-- Setup refuses absent full projection, non-distinct children or unavailable private resources without fallback.
structure Setup where
  child : SessionId
  resultPath : ResultPath
  sessionFile : ResultPath
  fullProjectionAvailable : Bool
  freshPrivateLocation : Bool
  filesystemReady : Bool
  thinkingCap : String
  -- Host observation: blacklisted or cache-sensitive model whose level change would re-bill the prefix.
  skipThinkingCap : Bool
  deriving DecidableEq, Repr

def effectiveThinkingCap (setup : Setup) : String :=
  if setup.skipThinkingCap then "inherit" else setup.thinkingCap

def setupAdmitted (source : Source) (setup : Setup) : Bool :=
  setup.child != source.session && setup.fullProjectionAvailable &&
    setup.freshPrivateLocation && setup.filesystemReady

-- The host supplies the cycle count, the same pre-decision source and separate role histories.
-- Audit validation, lookup limits and cycle transitions are refined in unlock-review-boundary.
structure DecisionInputs where
  priorRejections : Nat
  advocate : List String → Nat → AttemptInput
  reviewEnabled : Bool
  auditor : Setup
  audit : Fork → List String → Verdict → Review × Observation
  evidenceVerified : Bool
  afterCleanup : Observation

def auditorFork (source : Source) (advocate : Fork) (setup : Setup) : Option Fork :=
  if setupAdmitted source setup && setup.child != advocate.child &&
      setup.resultPath != advocate.resultPath && setup.sessionFile != advocate.sessionFile then
    some { advocate with child := setup.child, resultPath := setup.resultPath, sessionFile := setup.sessionFile }
  else none

theorem distinct_private_roles (source : Source) (advocate auditor : Fork) (setup : Setup)
    (created : auditorFork source advocate setup = some auditor) :
    auditor.child ≠ advocate.child ∧ auditor.child ≠ source.session ∧
    auditor.resultPath ≠ advocate.resultPath ∧ auditor.conversation = advocate.conversation ∧
    auditor.providerModel = advocate.providerModel ∧ auditor.thinking = advocate.thinking := by
  unfold auditorFork at created
  split at created <;> simp_all [setupAdmitted]
  subst auditor; simp_all

-- Count Advocate file responses and logical audit submissions separately, not transport retries or billing.
structure Negotiation where
  terminal : Terminal
  attempts : List AttemptLog
  corrections : List String
  reviewCalls : Nat
  reconsiderations : Nat
  newRejections : Nat
  deriving DecidableEq, Repr

def conclude (r : InquiryResult) (t : Terminal) (reviews charges : Nat := 0) : Negotiation :=
  ⟨t, r.attempts, r.corrections, reviews, 0, charges⟩

def reconsider (r : InquiryResult) (next : Negotiation) : Negotiation :=
  { next with
    attempts := r.attempts ++ next.attempts, corrections := r.corrections ++ next.corrections,
    reviewCalls := next.reviewCalls + 1, reconsiderations := next.reconsiderations + 1,
    newRejections := next.newRejections + 1 }

-- Only a reviewed stop can spend rejection fuel. Feedback stays private; a concession bypasses further audit.
def negotiate (source : Source) (policy : Policy) (fork : Fork) (inputs : DecisionInputs) :
    Nat → List String → Negotiation
  | 0, _ => ⟨.cancelled, [], [], 0, 0, 0⟩
  | fuel + 1, feedback =>
    let r := runInquiry source policy fork (inputs.advocate feedback) 3 0
    match r.outcome with
    | .valid v =>
      if v.action != .cont && inputs.reviewEnabled then
        match auditorFork source fork inputs.auditor with
        | none => conclude r .reviewIncomplete
        | some auditor =>
          let (answer, observed) := inputs.audit auditor feedback v
          if !qualified source observed then conclude r .cancelled 1
          else match answer with
            | .supported => conclude r (.decision v) 1
            | .incomplete => conclude r .reviewIncomplete 1
            | .askOnly => conclude r .askOnly 1
            | .challenged objection =>
              if fuel = 0 then conclude r .disagreement 1 1
              else reconsider r (negotiate source policy fork inputs fuel (feedback ++ [objection]))
      else conclude r (.decision v)
    | .executionError => conclude r .executionError
    | .cancelled => conclude r .cancelled
    | .invalid _ => conclude r .decisionFailed

-- Every rebuttal consumes one prior rejection; spending the last unit ends the decision without a reply.
def NegotiationSafe (policy : Policy) (fork : Fork) (fuel : Nat) (n : Negotiation) : Prop :=
  (∀ log ∈ n.attempts, AttemptSafe fork log) ∧
  responseRequests n.attempts ≤ 3 * fuel ∧ formatCharges n.attempts ≤ responseRequests n.attempts ∧
  n.reviewCalls ≤ fuel ∧ n.reconsiderations ≤ fuel - 1 ∧
  n.reconsiderations ≤ n.newRejections ∧ n.newRejections ≤ n.reviewCalls ∧
  (∀ v, n.terminal = .decision v → validVerdict policy v = true) ∧
  (0 < fuel → n.newRejections = fuel → n.terminal = .disagreement)

theorem negotiation_is_safe (source : Source) (policy : Policy) (fork : Fork) (inputs : DecisionInputs)
    (fuel : Nat) (feedback : List String) :
    NegotiationSafe policy fork fuel (negotiate source policy fork inputs fuel feedback) := by
  induction fuel generalizing feedback with
  | zero => simp [negotiate, NegotiationSafe, responseRequests, formatCharges]
  | succ fuel ih =>
    obtain ⟨safe, _, bound, costs, _⟩ := inquiry_is_safe source policy fork (inputs.advocate feedback) 3 0
    have valid := inquiry_accepts_only_valid_candidate source policy fork (inputs.advocate feedback) 3 0
    rw [negotiate]
    simp only
    split
    · rename_i v accepted
      have ok := valid v accepted
      split
      · split
        · exact ⟨safe, by simp only [conclude]; omega, costs, by simp [conclude] <;> omega⟩
        · split
          · exact ⟨safe, by simp only [conclude]; omega, costs, by simp [conclude] <;> omega⟩
          · split
            · exact ⟨safe, by simp only [conclude]; omega, costs, by simp [conclude, ok] <;> omega⟩
            · exact ⟨safe, by simp only [conclude]; omega, costs, by simp [conclude] <;> omega⟩
            · exact ⟨safe, by simp only [conclude]; omega, costs, by simp [conclude] <;> omega⟩
            · rename_i objection _
              split
              · exact ⟨safe, by simp only [conclude]; omega, costs, by simp [conclude] <;> omega⟩
              · obtain ⟨later, limit, charges, reviews, retries, lower, upper, origin, third⟩ :=
                  ih (feedback ++ [objection])
                simp only [reconsider, NegotiationSafe, responseRequests, formatCharges,
                  List.map_append, List.sum_append]
                unfold responseRequests at bound costs limit charges
                unfold formatCharges at costs charges
                refine ⟨?_, by omega, by omega, by omega, by omega, by omega, by omega, origin, ?_⟩
                · intro log member
                  exact (List.mem_append.mp member).elim (safe log) (later log)
                · intro _ full; exact third (by omega) (by omega)
      · exact ⟨safe, by simp only [conclude]; omega, costs, by simp [conclude, ok] <;> omega⟩
    all_goals refine ⟨safe, by simp only [conclude]; omega, costs, ?_⟩; simp [conclude]

-- Release both owned roles on the single terminal handoff. Only technical failures have session-file evidence.
structure PrivateResult extends Negotiation where
  mainConversation : List String
  notices : List HumanNotice
  child : SessionId
  cleanupDrained : Bool
  revokedFileAuthority : Bool
  cancelledSessions : List SessionId
  selectedSession : SessionId
  handoffs : List Terminal
  deriving DecidableEq, Repr

def ownedChildren (fork : Fork) (inputs : DecisionInputs) (reviews : Nat) : List SessionId :=
  if reviews = 0 then [fork.child] else [fork.child, inputs.auditor.child]

def finish (source : Source) (fork : Fork) (inputs : DecisionInputs) (n : Negotiation) : PrivateResult :=
  let terminal := if qualified source inputs.afterCleanup then n.terminal else .cancelled
  let notices := match terminal with
    | .decisionFailed | .executionError =>
        [{ summary := "private decision failed", evidence := evidenceOf fork inputs.evidenceVerified }]
    | _ => []
  { n with
    terminal, mainConversation := source.effectiveConversation, notices, child := fork.child,
    cleanupDrained := true, revokedFileAuthority := true,
    cancelledSessions := ownedChildren fork inputs n.reviewCalls,
    selectedSession := source.session, handoffs := [terminal] }

def executePrivate (source : Source) (policy : Policy) (fork : Fork) (inputs : DecisionInputs) : PrivateResult :=
  finish source fork inputs (negotiate source policy fork inputs (3 - inputs.priorRejections) [])

-- Bounds compose across all joined attempts; stale cleanup suppresses publication, not earlier charges.
def PrivateSafe (source : Source) (policy : Policy) (fork : Fork) (inputs : DecisionInputs)
    (r : PrivateResult) : Prop :=
  (∀ log ∈ r.attempts, AttemptSafe fork log) ∧
  responseRequests r.attempts ≤ 9 ∧ formatCharges r.attempts ≤ responseRequests r.attempts ∧
  r.reviewCalls ≤ 3 - inputs.priorRejections ∧ r.reconsiderations ≤ 2 ∧
  r.reconsiderations ≤ r.newRejections ∧ r.newRejections ≤ r.reviewCalls ∧
  (∀ v, r.terminal = .decision v → validVerdict policy v = true) ∧
  r.mainConversation = source.effectiveConversation ∧ r.child = fork.child ∧
  r.cleanupDrained = true ∧ r.handoffs = [r.terminal] ∧
  r.revokedFileAuthority = true ∧ r.cancelledSessions = ownedChildren fork inputs r.reviewCalls ∧
  r.selectedSession = source.session ∧ r.notices.length ≤ 1 ∧
  (∀ notice ∈ r.notices,
    notice.evidence = .unavailable ∨ notice.evidence = .retained fork.sessionFile) ∧
  ((r.terminal = .decisionFailed ∨ r.terminal = .executionError) ↔ r.notices.length = 1)

theorem finish_is_safe (source : Source) (policy : Policy) (fork : Fork) (inputs : DecisionInputs)
    (n : Negotiation) (safe : NegotiationSafe policy fork (3 - inputs.priorRejections) n) :
    PrivateSafe source policy fork inputs (finish source fork inputs n) := by
  obtain ⟨logs, bound, charges, reviews, retries, lower, upper, origin, _⟩ := safe
  refine ⟨logs, Nat.le_trans bound (by omega), charges, reviews, Nat.le_trans retries (by omega),
    lower, upper, ?_, rfl, rfl, rfl, rfl, rfl, rfl, rfl, ?_⟩
  · simp only [finish]; split
    · exact origin
    · simp
  · simp only [finish]
    cases qualified source inputs.afterCleanup <;> cases n.terminal <;>
      cases inputs.evidenceVerified <;> simp [evidenceOf]

theorem private_execution_is_safe (source : Source) (policy : Policy) (fork : Fork) (inputs : DecisionInputs) :
    PrivateSafe source policy fork inputs (executePrivate source policy fork inputs) :=
  finish_is_safe source policy fork inputs _ (negotiation_is_safe source policy fork inputs _ [])

theorem finish_rechecks_currentness (source : Source) (fork : Fork) (inputs : DecisionInputs)
    (n : Negotiation) (stale : qualified source inputs.afterCleanup = false) :
    (finish source fork inputs n).terminal = .cancelled ∧ (finish source fork inputs n).notices = [] := by
  simp [finish, stale]

-- An unavailable Advocate setup fails closed, without a fresh-context fallback.
def runOwnedDecision (source : Source) (policy : Policy) (setup : Setup) (inputs : DecisionInputs) : PrivateResult :=
  let fork := fullFork source (effectiveThinkingCap setup) setup.child setup.resultPath setup.sessionFile
  if setupAdmitted source setup then executePrivate source policy fork inputs
  else finish source fork inputs ⟨.executionError, [], [], 0, 0, 0⟩

theorem owned_execution_is_safe (source : Source) (policy : Policy) (setup : Setup) (inputs : DecisionInputs) :
    PrivateSafe source policy (fullFork source (effectiveThinkingCap setup) setup.child setup.resultPath setup.sessionFile)
      inputs (runOwnedDecision source policy setup inputs) := by
  unfold runOwnedDecision
  split
  · exact private_execution_is_safe source policy _ inputs
  · apply finish_is_safe; simp [NegotiationSafe, responseRequests, formatCharges]; omega

theorem no_fresh_context_fallback (source : Source) (policy : Policy) (setup : Setup)
    (inputs : DecisionInputs) (unavailable : setup.fullProjectionAvailable = false) :
    (runOwnedDecision source policy setup inputs).attempts = [] := by
  simp [runOwnedDecision, setupAdmitted, unavailable, finish]

theorem owned_child_is_distinct (source : Source) (setup : Setup)
    (admitted : setupAdmitted source setup = true) : setup.child ≠ source.session := by
  simp only [setupAdmitted, Bool.and_eq_true, bne_iff_ne] at admitted
  exact admitted.1.1.1

-- These environmental contracts explain refinement and eventual settlement assumptions, not additional proven liveness.
structure EnvironmentAssumptions where
  qualifiedFenceDelivered : Prop
  completeResponseBoundaryObserved : Prop
  nativeFollowupPrevented : Prop
  admittedWritesJoinedBeforeReadResetOrCleanup : Prop
  authenticSourceAndOwnershipObservations : Prop
  fullEffectiveForkProjectionAvailable : Prop
  descriptorAndDecodedFileObservationsAuthentic : Prop
  parentPublicationReceiptsAuthentic : Prop
  allBoundariesEventuallyReturnOrCancel : Prop

def EnvironmentAdmitted (e : EnvironmentAssumptions) : Prop :=
  e.qualifiedFenceDelivered ∧ e.completeResponseBoundaryObserved ∧
  e.nativeFollowupPrevented ∧ e.admittedWritesJoinedBeforeReadResetOrCleanup ∧
  e.authenticSourceAndOwnershipObservations ∧ e.fullEffectiveForkProjectionAvailable ∧
  e.descriptorAndDecodedFileObservationsAuthentic ∧ e.parentPublicationReceiptsAuthentic ∧
  e.allBoundariesEventuallyReturnOrCancel

-- Main state models replaceable idle qualification and primary non-recovery
-- continue/callback units; private activity is inert. In this non-recovery
-- slice the hard-total ledger moves in lockstep with the primary ledger.
-- The asymmetric WATCHDOG_RECOVERY charge and independent streak are modeled
-- in watchdog-failure-recovery.idea.lean.
structure RuntimeState where
  locked : Bool
  primaryAttempt : Nat
  maxContinue : Nat
  callbackSuspended : Bool
  decisionFailed : Bool
  decisionOpen : Bool
  mainIdle : Bool
  busyChildren : List Nat
  pendingMessages : Bool
  fenceToken : Nat
  fenceRemaining : Option Nat
  deriving DecidableEq, Repr

def initialState (maxContinue : Nat) : RuntimeState :=
  { locked := true, primaryAttempt := 0, maxContinue, callbackSuspended := false,
    decisionFailed := false, decisionOpen := false, mainIdle := true,
    busyChildren := [], pendingMessages := false, fenceToken := 0, fenceRemaining := none }

def aggregateIdle (s : RuntimeState) : Bool :=
  s.mainIdle && s.busyChildren.isEmpty && !s.pendingMessages

def eligible (s : RuntimeState) : Bool :=
  s.locked && aggregateIdle s && !s.callbackSuspended && s.primaryAttempt < s.maxContinue &&
    !s.decisionFailed && !s.decisionOpen

def replaceFence (s : RuntimeState) : RuntimeState :=
  { s with
    fenceToken := s.fenceToken + 1,
    fenceRemaining := if eligible s then some 10 else none }

def reportMain (_eventLabel : String) (idle : Bool) (s : RuntimeState) : RuntimeState :=
  replaceFence { s with mainIdle := idle }

-- The optional host snapshot refines foreground idle. An unavailable read is not a stock host.
inductive SessionActivity where
  | stock
  | unavailable
  | observed (idlePhase : Bool) (ordinary longTurn : Nat)

def reportActivity (foregroundIdle : Bool) (activity : SessionActivity) (s : RuntimeState) : RuntimeState :=
  let effective := match activity with
    | .stock => foregroundIdle
    | .unavailable => false
    | .observed idlePhase ordinary longTurn =>
      foregroundIdle && idlePhase && ordinary + longTurn == 0
  reportMain "activity" effective s

def reportExternalChild (id : Nat) (idle : Bool) (s : RuntimeState) : RuntimeState :=
  replaceFence { s with busyChildren :=
    if idle then s.busyChildren.filter (· != id)
    else if s.busyChildren.contains id then s.busyChildren else s.busyChildren ++ [id] }

def reportPrivateChild (_id : Nat) (_idle : Bool) (s : RuntimeState) : RuntimeState := s

def connectionOnly (_id : Nat) (s : RuntimeState) : RuntimeState := s

def timerExpiry (token : Nat) (s : RuntimeState) : RuntimeState :=
  if token == s.fenceToken && s.fenceRemaining == some 0 && eligible s then
    { s with decisionOpen := true, fenceRemaining := none }
  else s

def tick (s : RuntimeState) : RuntimeState :=
  { s with fenceRemaining := s.fenceRemaining.map (· - 1) }

def exhaustionEligible (s : RuntimeState) : Bool :=
  s.locked && aggregateIdle s && !s.callbackSuspended && s.maxContinue ≤ s.primaryAttempt

inductive ExhaustionPublication where
  | awaitingReceipt | recorded | emitted
  deriving DecidableEq

def confirmExhaustionReceipt (p : ExhaustionPublication) (confirmed : Bool) : ExhaustionPublication :=
  if p = .awaitingReceipt ∧ confirmed = true then .recorded else p

def publishExhaustionHook (p : ExhaustionPublication) (sameCycle eligible : Bool) :
    ExhaustionPublication × Bool :=
  if p = .recorded ∧ sameCycle = true ∧ eligible = true then (.emitted, true) else (p, false)

def ExhaustionPublicationSafety : Prop :=
  (∀ sameCycle eligible, publishExhaustionHook .awaitingReceipt sameCycle eligible =
    (.awaitingReceipt, false)) ∧
  (∀ p eligible, publishExhaustionHook p false eligible = (p, false)) ∧
  (∀ p, publishExhaustionHook p true false = (p, false)) ∧
  (∀ sameCycle eligible,
    publishExhaustionHook (confirmExhaustionReceipt .emitted true) sameCycle eligible =
      (.emitted, false)) ∧
  publishExhaustionHook (confirmExhaustionReceipt .awaitingReceipt true) true true = (.emitted, true)

theorem exhaustion_publication_is_safe : ExhaustionPublicationSafety := by
  refine ⟨?_, ?_, ?_, ?_, rfl⟩
  · intro sameCycle eligible
    simp [publishExhaustionHook]
  · intro p eligible
    simp [publishExhaustionHook]
  · intro p
    simp [publishExhaustionHook]
  · intro sameCycle eligible
    simp [confirmExhaustionReceipt, publishExhaustionHook]

def cancelDecision (s : RuntimeState) : RuntimeState :=
  { s with decisionOpen := false, fenceRemaining := none }

def manualUnlock (s : RuntimeState) : RuntimeState :=
  { cancelDecision s with locked := false, callbackSuspended := false }

def freshLockCycle (s : RuntimeState) : RuntimeState :=
  { s with
    locked := true, primaryAttempt := 0, callbackSuspended := false,
    decisionFailed := false, decisionOpen := false, fenceRemaining := none }

def resumeFromCallback (s : RuntimeState) : RuntimeState :=
  if s.locked && s.callbackSuspended then { s with callbackSuspended := false } else s

-- A notice is not a start. The host rechecks the live scope, receipt and instance at parent start.
-- A late receipt is a retained paid association after an incomplete pause, never recovered history.
structure ChildDelivery where
  ownerSessionCycleCurrent : Bool
  branchAndReceiptCurrent : Bool
  sameRunInstance : Bool
  outcomeVerified : Bool
  announced : Bool
  parentStarted : Bool
  lateReceipt : Bool

def matchesChildStart (d : ChildDelivery) : Bool :=
  d.ownerSessionCycleCurrent && d.branchAndReceiptCurrent && d.sameRunInstance &&
    d.outcomeVerified && d.announced && d.parentStarted

def resumeManagedChild (s : RuntimeState) (d : ChildDelivery) : RuntimeState :=
  if matchesChildStart d && ((s.locked && s.callbackSuspended) ||
      (d.lateReceipt && !s.locked && 0 < s.primaryAttempt)) then
    { s with locked := true, callbackSuspended := false }
  else s

-- Unmatched observations have no resumption effect. Replaying a matched start cannot change the paid budget.
def ChildDeliverySafety : Prop :=
  (∀ s d, matchesChildStart d = false → resumeManagedChild s d = s) ∧
  (∀ s d, (resumeManagedChild s d).primaryAttempt = s.primaryAttempt) ∧
  (∀ s d, matchesChildStart d = true → d.lateReceipt = true → s.locked = false →
    0 < s.primaryAttempt → (resumeManagedChild s d).locked = true ∧
    (resumeManagedChild s d).callbackSuspended = false) ∧
  (∀ s d, resumeManagedChild (resumeManagedChild s d) d = resumeManagedChild s d)

theorem child_delivery_is_safe : ChildDeliverySafety := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro s d stale; simp [resumeManagedChild, stale]
  · intro s d; unfold resumeManagedChild; split <;> rfl
  · intro s d current late unlocked paid
    simp [resumeManagedChild, current, late, unlocked, paid]
  · intro s d
    unfold resumeManagedChild
    split <;> simp_all

-- This separate compatibility path classifies ordinary user-role wakes, not managed child notices.
def callbackWakeTexts : List String :=
  ["Inspect subagent updates above. Answer pending supervisor requests within your authority. For completed work, read saved results and resume the already-authorized parent task, or report completion. If approval is required, explicitly ask the user. Do not silently yield, rerun completed work, or infer new authorization.",
   "New intercom message above."]

def observeUserStart (text : String) (s : RuntimeState) : RuntimeState :=
  if callbackWakeTexts.contains text then resumeFromCallback s else freshLockCycle s

-- Preserve the remote ownership fix: blank user/custom rows are inert, while missing or non-text payloads are work.
-- Content classification is a host observation here; busy activity remains independently qualified.
def carriesContent (hasContentField textOnly blankText : Bool) : Bool :=
  if !hasContentField then true else if !textOnly then true else !blankText

def classifyMessageStart (roleIsUserOrCustom hasContentField textOnly blankText : Bool) : Bool :=
  roleIsUserOrCustom && carriesContent hasContentField textOnly blankText

def preemptOnMessageStart (foreignInput : Bool) (s : RuntimeState) : RuntimeState :=
  if foreignInput then cancelDecision s else s

def observeClassifiedUserMessageStart (hasContentField textOnly blankText : Bool)
    (text : String) (s : RuntimeState) : RuntimeState :=
  if classifyMessageStart true hasContentField textOnly blankText then
    if hasContentField && textOnly then observeUserStart text s else freshLockCycle s
  else s

-- Publication separates provisional accounting from confirmed-receipt main work; absent receipts alone permit exact non-recovery refund/retry.
inductive Receipt where
  | confirmed
  | absent
  | unreadable
  deriving DecidableEq, Repr

-- Registration attests active work and exact owner delivery including failure, not just a launch.
structure Publication where
  source : Source
  terminal : Terminal
  reasonType : String
  callbackEnabled : Bool
  verifiedReference : Option Nat
  noIndependentAction : Bool
  charged : Bool
  acknowledged : Bool
  receipt : Receipt
  deriving DecidableEq, Repr

def isCallback (p : Publication) (v : Verdict) : Bool :=
  match v.action with
  | .blocked (.dependency (some ref)) =>
    p.callbackEnabled && p.noIndependentAction && p.verifiedReference == some ref
  | _ => false

theorem no_registration_no_wait (p : Publication) (v : Verdict) (missing : p.verifiedReference = none) :
    isCallback p v = false := by
  unfold isCallback; split <;> simp [missing]

inductive MainEntry where
  | ordinary (text : String)
  | continuation (reasonType reason : String)
  | decisionFailed
  | exhaustion
  | quietUnlock (reasonType reason : String)
  | quietCallback (reasonType reason : String)
  | humanDisagreement
  | excludedAudit
  | legacyPrivateExchange
  deriving DecidableEq, Repr

def modelProjection : MainEntry → List String
  | .ordinary text => [text]
  | .continuation kind reason =>
      [s!"Extension guidance ({kind}): resume all unfinished work the user still authorizes. Check latest delivery. Suggested starting point, not a limit: {reason}. After each step or callback, continue independent authorized work until done or blocked. Stop only the affected action at a user boundary. This grants no new permission."]
  | .decisionFailed => ["Watchdog decision failed."]
  | .exhaustion => ["Watchdog continuation budget exhausted."]
  | _ => []

structure CommitResult where
  state : RuntimeState
  publication : Publication
  entries : List MainEntry
  mainWorkRequested : Bool
  deriving DecidableEq, Repr

-- Non-recovery commit path. The parent gate for a live tracked task is modeled
-- in watchdog-failure-recovery.idea.lean; it can consume a safe failure as an
-- ordinary continuation before this untracked/final stop path is reached.
-- Ask-only and incomplete review are routed by separate host gates, never by accepting the original proposal here.
def commitTerminal (o : Observation) (s : RuntimeState) (p : Publication) : CommitResult :=
  let unchanged : CommitResult := ⟨s, p, [], false⟩
  if !qualified p.source o || !s.locked || !s.decisionOpen || p.acknowledged then unchanged
  else
    match p.terminal with
    | .cancelled | .reviewIncomplete | .askOnly => ⟨cancelDecision s, p, [], false⟩
    | .disagreement => ⟨manualUnlock s, { p with acknowledged := true }, [.humanDisagreement], false⟩
    | .executionError => ⟨manualUnlock s, p, [], false⟩
    | .decisionFailed =>
        ⟨{ s with decisionOpen := false, decisionFailed := true },
          { p with acknowledged := true }, [.decisionFailed], false⟩
    | .decision v =>
        if v.action == .cont then
          if s.maxContinue ≤ s.primaryAttempt then unchanged
          else
            ⟨{ s with decisionOpen := false, primaryAttempt := s.primaryAttempt + 1 },
              { p with charged := true, acknowledged := true },
              [.continuation p.reasonType v.reason], p.receipt == .confirmed⟩
        else if isCallback p v then
          if s.maxContinue ≤ s.primaryAttempt then unchanged
          else
            ⟨{ s with
              decisionOpen := false, primaryAttempt := s.primaryAttempt + 1,
              callbackSuspended := true }, { p with charged := true, acknowledged := true },
              [.quietCallback "WAIT_CALLBACK" v.reason], false⟩
        else
          ⟨{ s with locked := false, decisionOpen := false },
            { p with acknowledged := true }, [.quietUnlock p.reasonType v.reason], false⟩

def isContinuationTerminal : Terminal → Bool
  | .decision v => v.action == .cont
  | _ => false

def reconcileReceipt (ledgerCurrent : Bool) (p : Publication) (s : RuntimeState) :
    Publication × RuntimeState :=
  if ledgerCurrent && p.charged && !s.callbackSuspended && p.receipt == .absent &&
      isContinuationTerminal p.terminal &&
      !s.decisionOpen && 0 < s.primaryAttempt then
    ({ p with charged := false }, { s with primaryAttempt := s.primaryAttempt - 1 })
  else (p, s)

def receiptAllowsRetry (p : Publication) : Bool := p.receipt == .absent

def reapplyContinuation (o : Observation) (ledgerCurrent : Bool) (previousPrimaryAttempt : Nat)
    (p : Publication) (s : RuntimeState) : Publication × RuntimeState :=
  if qualified p.source o && ledgerCurrent && receiptAllowsRetry p && !p.charged &&
      p.acknowledged && s.locked && !s.callbackSuspended && !s.decisionOpen &&
      !s.decisionFailed && s.primaryAttempt == previousPrimaryAttempt && previousPrimaryAttempt < s.maxContinue &&
      isContinuationTerminal p.terminal then
    ({ p with charged := true }, { s with primaryAttempt := previousPrimaryAttempt + 1 })
  else (p, s)

-- Historical projection retains ordinary/canonical facts but restores no operational or temporary-file authority.
structure RecoveredHistory where
  entries : List MainEntry
  activeChild : Option SessionId
  resultAuthority : Option ResultPath
  locked : Bool
  responseAllowance : Nat
  publicationPending : Bool
  deriving DecidableEq, Repr

def recoverHistory (entries : List MainEntry) : RecoveredHistory :=
  ⟨entries, none, none, false, 0, false⟩

-- Main-boundary laws preserve inherited source, qualification, accounting, receipt and callback safeguards.
theorem full_fork_preserves_effective_source (source : Source) (cap : String) (child : SessionId)
    (path sessionFile : ResultPath) :
    let fork := fullFork source cap child path sessionFile
    fork.conversation = source.effectiveConversation ∧
    fork.systemState = source.systemState ∧ fork.declarations = source.toolDeclarations ∧
    fork.providerModel = source.providerModel ∧ fork.thinking = capThinking source.thinking cap ∧
    fork.ambientExtensions = false ∧ fork.publicRegistrations = [] := by
  simp [fullFork]

theorem cap_never_raises_thinking (parent cap : String) :
    capThinking parent cap = parent ∨
      (capThinking parent cap = cap ∧ thinkingRank cap < thinkingRank parent) := by
  unfold capThinking
  split
  · next h => simp only [Bool.and_eq_true, decide_eq_true_eq] at h; exact .inr ⟨rfl, h.2⟩
  · exact .inl rfl

theorem inherit_keeps_thinking (parent : String) : capThinking parent "inherit" = parent := by
  simp [capThinking]

theorem skipped_cap_keeps_source_thinking (source : Source) (setup : Setup)
    (skipped : setup.skipThinkingCap = true) :
    (fullFork source (effectiveThinkingCap setup) setup.child setup.resultPath
      setup.sessionFile).thinking = source.thinking := by
  simp [fullFork, effectiveThinkingCap, skipped, capThinking]

theorem default_cap_lowers_high_levels :
    capThinking "high" "medium" = "medium" ∧ capThinking "xhigh" "medium" = "medium" ∧
      capThinking "max" "medium" = "medium" ∧ capThinking "low" "medium" = "low" := by
  decide

theorem main_activity_cancels_fence (s : RuntimeState) (label : String) :
    (reportMain label false s).fenceRemaining = none := by
  simp [reportMain, replaceFence, eligible, aggregateIdle]

theorem event_labels_do_not_determine_activity (a b : String) (idle : Bool)
    (s : RuntimeState) : reportMain a idle s = reportMain b idle s := rfl

theorem private_activity_does_not_invalidate (id : Nat) (idle : Bool) (s : RuntimeState) :
    reportPrivateChild id idle s = s ∧ connectionOnly id s = s := ⟨rfl, rfl⟩

theorem stale_timer_is_inert (token : Nat) (s : RuntimeState)
    (stale : token ≠ s.fenceToken) : timerExpiry token s = s := by
  simp [timerExpiry, stale]

theorem fixed_fence_and_busy_guard (s : RuntimeState) :
    (eligible s = true → (replaceFence s).fenceRemaining = some 10) ∧
    (aggregateIdle s = false → eligible s = false) := by
  constructor
  · intro h; simp [replaceFence, h]
  · intro h; simp [eligible, h]

-- The TUI owner publishes row activity, independent of the lock, pending messages and inquiry timer.
def publishedRunning (ownsTui : Bool) (s : RuntimeState) : Option Bool :=
  if ownsTui then some (!s.mainIdle || !s.busyChildren.isEmpty) else none

theorem published_activity_matches_row (s : RuntimeState) :
    publishedRunning false s = none ∧
    (publishedRunning true s = some false ↔ s.mainIdle = true ∧ s.busyChildren.isEmpty = true) := by
  simp [publishedRunning]

-- Herdr follows the whole automatic cycle. The host supplies prompt state and any final paid handoff still in flight.
inductive PaneState where
  | blocked | working | idle
  deriving DecidableEq, Repr

def paneState (ownsTui blocked finalHandoff : Bool) (s : RuntimeState) : Option PaneState :=
  if !ownsTui then none
  else if blocked then some .blocked
  else if !s.mainIdle || !s.busyChildren.isEmpty ||
      (s.locked && !s.callbackSuspended && !s.decisionFailed &&
        (s.primaryAttempt < s.maxContinue || finalHandoff)) then some .working
  else some .idle

-- Only an owner can report. A prompt outranks work, and a quiet callback suspension is not execution.
def PaneSafety : Prop :=
  (∀ s b h, paneState false b h s = none) ∧
  (∀ s h, paneState true true h s = some .blocked) ∧
  (∀ s h, s.locked = true → s.callbackSuspended = false → s.decisionFailed = false →
    (s.primaryAttempt < s.maxContinue ∨ h = true) → paneState true false h s = some .working) ∧
  (∀ s h, s.mainIdle = true → s.busyChildren.isEmpty = true → s.callbackSuspended = true →
    paneState true false h s = some .idle)

theorem pane_is_safe : PaneSafety := by
  refine ⟨fun _ _ _ => rfl, fun _ _ => rfl, ?_, ?_⟩
  · intro s h locked active valid remaining
    rcases remaining with budget | handoff <;> simp_all [paneState]
  · intro s h idle quiet suspended
    simp [paneState, idle, quiet, suspended]

-- An observed busy edge retires the old generation even if the next observation is idle.
def ActivitySafety : Prop :=
  (∀ s, publishedRunning false s = none ∧
    (publishedRunning true s = some false ↔ s.mainIdle = true ∧ s.busyChildren.isEmpty = true)) ∧
  (∀ s idle, reportActivity idle .stock s = reportMain "stock" idle s) ∧
  (∀ s idle, eligible (reportActivity idle .unavailable s) = false) ∧
  (∀ s phase ordinary longTurn, ordinary + longTurn ≠ 0 →
    let busy := reportActivity true (.observed phase ordinary longTurn) s
    let resumed := reportActivity true (.observed true 0 0) busy
    eligible busy = false ∧ busy.fenceRemaining = none ∧
    timerExpiry s.fenceToken resumed = resumed ∧
    (eligible resumed = true → resumed.fenceRemaining = some 10))

theorem activity_is_safe : ActivitySafety := by
  refine ⟨published_activity_matches_row, fun _ _ => rfl, fun s idle => ?_, fun s phase ordinary longTurn active => ?_⟩
  · simp [reportActivity, reportMain, replaceFence, eligible, aggregateIdle]
  · simp [reportActivity, reportMain, replaceFence, eligible, aggregateIdle, timerExpiry]
    grind

theorem cancellation_preserves_budgets (s : RuntimeState) :
    (cancelDecision s).primaryAttempt = s.primaryAttempt ∧
    (cancelDecision s).decisionOpen = false ∧
    (manualUnlock s).primaryAttempt = s.primaryAttempt ∧ (manualUnlock s).locked = false := by
  simp [cancelDecision, manualUnlock]

theorem stale_terminal_has_no_effect (o : Observation) (s : RuntimeState) (p : Publication)
    (stale : qualified p.source o = false) :
    commitTerminal o s p = ⟨s, p, [], false⟩ := by
  simp [commitTerminal, stale]

theorem duplicate_terminal_has_no_effect (o : Observation) (s : RuntimeState) (p : Publication)
    (done : p.acknowledged = true) : commitTerminal o s p = ⟨s, p, [], false⟩ := by
  simp [commitTerminal, done]

theorem commit_budget_is_bounded (o : Observation) (s : RuntimeState) (p : Publication)
    (bound : s.primaryAttempt ≤ s.maxContinue) :
    (commitTerminal o s p).state.primaryAttempt ≤ s.maxContinue := by
  unfold commitTerminal
  split
  · exact bound
  · cases terminal : p.terminal with
    | cancelled | reviewIncomplete | askOnly => simpa only [terminal, cancelDecision] using bound
    | executionError | disagreement => simpa only [terminal, manualUnlock, cancelDecision] using bound
    | decisionFailed => simpa only [terminal] using bound
    | decision v =>
        simp only
        split
        · split
          · exact bound
          · simp only; omega
        · split
          · split
            · exact bound
            · simp only; omega
          · exact bound

theorem confirmed_or_unknown_receipt_never_refunds (current : Bool)
    (p : Publication) (s : RuntimeState) (notAbsent : p.receipt ≠ .absent) :
    reconcileReceipt current p s = (p, s) := by
  simp [reconcileReceipt, notAbsent]

theorem callback_unit_never_refunds (current : Bool) (p : Publication) (s : RuntimeState)
    (suspended : s.callbackSuspended = true) : reconcileReceipt current p s = (p, s) := by
  simp [reconcileReceipt, suspended]

theorem callback_suspension_blocks_inquiry_and_exhaustion (s : RuntimeState)
    (suspended : s.callbackSuspended = true) :
    eligible s = false ∧ exhaustionEligible s = false := by
  simp [eligible, exhaustionEligible, suspended]

theorem callback_resumption_does_not_replenish (s : RuntimeState) :
    (observeUserStart "New intercom message above." s).primaryAttempt = s.primaryAttempt ∧
    (observeUserStart "New intercom message above." s).locked = s.locked := by
  simp [observeUserStart, callbackWakeTexts, resumeFromCallback]
  split <;> simp

theorem near_match_starts_fresh_cycle (s : RuntimeState) :
    observeUserStart "New intercom message above. " s = freshLockCycle s ∧
    observeUserStart "new intercom message above." s = freshLockCycle s := by
  simp [observeUserStart, callbackWakeTexts]

theorem final_callback_unit_waits (s : RuntimeState) (locked : s.locked = true)
    (suspended : s.callbackSuspended = true) (spent : s.maxContinue ≤ s.primaryAttempt)
    (idle : aggregateIdle s = true) :
    exhaustionEligible s = false ∧ exhaustionEligible (resumeFromCallback s) = true ∧
    (resumeFromCallback s).primaryAttempt = s.primaryAttempt := by
  have idleFields := idle
  unfold aggregateIdle at idleFields
  simp [exhaustionEligible, resumeFromCallback, locked, suspended, aggregateIdle, idleFields, spent]

theorem initialization_establishes_budget_invariant (maxContinue : Nat) :
    (initialState maxContinue).primaryAttempt ≤ maxContinue ∧
    (initialState maxContinue).decisionOpen = false ∧
    (initialState maxContinue).callbackSuspended = false := by
  simp [initialState]

theorem busy_child_and_active_decision_block_entry (s : RuntimeState) :
    (s.busyChildren.isEmpty = false → eligible s = false) ∧
    (s.decisionOpen = true → eligible s = false) := by
  constructor
  · intro busy; simp [eligible, aggregateIdle, busy]
  · intro active; simp [eligible, active]

theorem accepted_continuation_spends_one (o : Observation) (s : RuntimeState) (p : Publication)
    (v : Verdict) (current : qualified p.source o = true) (locked : s.locked = true)
    (openWindow : s.decisionOpen = true) (fresh : p.acknowledged = false)
    (terminal : p.terminal = .decision v) (action : v.action = .cont)
    (capacity : s.primaryAttempt < s.maxContinue) (receipt : p.receipt = .confirmed) :
    (commitTerminal o s p).state.primaryAttempt = s.primaryAttempt + 1 ∧
    (commitTerminal o s p).entries = [.continuation p.reasonType v.reason] ∧
    (commitTerminal o s p).mainWorkRequested = true := by
  simp [commitTerminal, current, locked, openWindow, fresh, terminal, action,
    Nat.not_le_of_gt capacity, receipt]

theorem accepted_callback_spends_one_without_main_work (o : Observation)
    (s : RuntimeState) (p : Publication) (v : Verdict)
    (current : qualified p.source o = true) (locked : s.locked = true)
    (openWindow : s.decisionOpen = true) (fresh : p.acknowledged = false)
    (terminal : p.terminal = .decision v) (action : v.action ≠ .cont)
    (callback : isCallback p v = true) (capacity : s.primaryAttempt < s.maxContinue) :
    (commitTerminal o s p).state.primaryAttempt = s.primaryAttempt + 1 ∧
    (commitTerminal o s p).state.locked = true ∧
    (commitTerminal o s p).state.callbackSuspended = true ∧
    (commitTerminal o s p).mainWorkRequested = false ∧
    (commitTerminal o s p).entries = [.quietCallback "WAIT_CALLBACK" v.reason] := by
  simp [commitTerminal, current, locked, openWindow, fresh, terminal, action, callback,
    Nat.not_le_of_gt capacity]

theorem accepted_unlock_spends_nothing (o : Observation) (s : RuntimeState) (p : Publication)
    (v : Verdict) (current : qualified p.source o = true) (locked : s.locked = true)
    (openWindow : s.decisionOpen = true) (fresh : p.acknowledged = false)
    (terminal : p.terminal = .decision v) (action : v.action ≠ .cont)
    (notCallback : isCallback p v = false) :
    (commitTerminal o s p).state.primaryAttempt = s.primaryAttempt ∧
    (commitTerminal o s p).state.locked = false ∧
    (commitTerminal o s p).entries = [.quietUnlock p.reasonType v.reason] := by
  simp [commitTerminal, current, locked, openWindow, fresh, terminal, action, notCallback]

theorem failures_spend_no_continuation_unit (o : Observation) (s : RuntimeState)
    (p : Publication) (failure : p.terminal = .decisionFailed ∨ p.terminal = .executionError ∨
      p.terminal = .cancelled) : (commitTerminal o s p).state.primaryAttempt = s.primaryAttempt := by
  unfold commitTerminal
  split
  · rfl
  · rcases failure with failed | failed | cancelled <;>
      simp_all [manualUnlock, cancelDecision]

theorem unconfirmed_receipt_cannot_start_main_work (o : Observation) (s : RuntimeState)
    (p : Publication) (unconfirmed : p.receipt ≠ .confirmed) :
    (commitTerminal o s p).mainWorkRequested = false := by
  unfold commitTerminal
  split
  · rfl
  · cases p.terminal with
    | cancelled | executionError | decisionFailed | disagreement | reviewIncomplete | askOnly => rfl
    | decision v =>
        simp only
        split
        · split
          · rfl
          · simp [unconfirmed]
        · split
          · split <;> rfl
          · rfl

theorem receipt_refund_requires_current_absence (current : Bool) (p : Publication)
    (s : RuntimeState) (changed : (reconcileReceipt current p s).2.primaryAttempt ≠ s.primaryAttempt) :
    current = true ∧ p.receipt = .absent ∧
    (reconcileReceipt current p s).2.primaryAttempt = s.primaryAttempt - 1 := by
  unfold reconcileReceipt at changed ⊢
  split
  · rename_i guard
    simp only [Bool.and_eq_true, beq_iff_eq] at guard
    exact ⟨guard.1.1.1.1.1.1, guard.1.1.1.2, rfl⟩
  · rename_i noRefund
    simp only [ite_eq_right noRefund] at changed
    exact absurd rfl changed

theorem reapply_preserves_budget_bound (o : Observation) (current : Bool)
    (previousPrimaryAttempt : Nat) (p : Publication) (s : RuntimeState)
    (bound : s.primaryAttempt ≤ s.maxContinue) :
    (reapplyContinuation o current previousPrimaryAttempt p s).2.primaryAttempt ≤ s.maxContinue := by
  unfold reapplyContinuation
  split
  · rename_i guard
    simp only [Bool.and_eq_true, decide_eq_true_eq] at guard
    have capacity := guard.1.2
    dsimp
    omega
  · exact bound

theorem uncertain_publication_never_resends (o : Observation) (current : Bool)
    (previousPrimaryAttempt : Nat) (p : Publication) (s : RuntimeState)
    (notAbsent : p.receipt ≠ .absent) :
    receiptAllowsRetry p = false ∧ reapplyContinuation o current previousPrimaryAttempt p s = (p, s) := by
  simp [receiptAllowsRetry, notAbsent, reapplyContinuation]

theorem recovery_is_history_only (entries : List MainEntry) :
    let recovered := recoverHistory entries
    recovered.entries = entries ∧ recovered.activeChild = none ∧
    recovered.resultAuthority = none ∧ recovered.locked = false ∧
    recovered.responseAllowance = 0 ∧ recovered.publicationPending = false := by
  simp [recoverHistory]

theorem private_and_quiet_entries_are_not_model_input (kind reason : String) :
    modelProjection (.quietUnlock kind reason) = [] ∧
    modelProjection (.quietCallback kind reason) = [] ∧
    modelProjection .humanDisagreement = [] ∧ modelProjection .excludedAudit = [] ∧ modelProjection .legacyPrivateExchange = [] := by
  simp [modelProjection]

-- Deterministic examples illustrate three invalid responses and two corrections without proving LLM judgment.
def demoObservation : Observation :=
  ⟨1, 1, 1, 1, 0, "parent/model", "parent-thinking", true, true, true, false, false⟩

def allInvalid : Nat → AttemptInput := fun _ =>
  ⟨demoObservation, demoObservation, .normal [] true .settled .emptyObject demoObservation⟩

def demoSource : Source :=
  ⟨1, 1, 10, 1, 1, 0, "parent/model", "parent-thinking", ["Retained effective parent history"],
    ["Parent system state"], ["write", "read", "shell"]⟩

def demoPolicy : Policy := ⟨1000⟩

def demoFork : Fork := fullFork demoSource "medium" 2 99 100

theorem three_invalid_responses_fail :
    let r := runInquiry demoSource demoPolicy demoFork allInvalid 3 0
    invalidOutcome r.outcome = true ∧ responseRequests r.attempts = 3 ∧
    formatCharges r.attempts = 3 ∧ r.corrections.length = 2 := by
  simp [runInquiry, runAttempt, allInvalid, demoSource, demoPolicy, demoFork,
    qualified, scopeCurrent, demoObservation, requestedAttempt, stoppedAttempt, invalidOutcome,
    responseRequests, formatCharges]

-- Shared classification protects both takeover and later auto-lock; real content still closes the decision without spending budget.
theorem empty_custom_message_does_not_preempt (s : RuntimeState) :
    preemptOnMessageStart (classifyMessageStart true true true true) s = s := by
  simp [preemptOnMessageStart, classifyMessageStart, carriesContent]

theorem whitespace_only_custom_message_does_not_preempt (s : RuntimeState) :
    preemptOnMessageStart (classifyMessageStart true true true true) s = s := by
  simp [preemptOnMessageStart, classifyMessageStart, carriesContent]

theorem content_bearing_custom_message_preempts (s : RuntimeState) :
    (preemptOnMessageStart (classifyMessageStart true true true false) s).decisionOpen = false ∧
    (preemptOnMessageStart (classifyMessageStart true true true false) s).primaryAttempt = s.primaryAttempt := by
  simp [preemptOnMessageStart, classifyMessageStart, carriesContent, cancelDecision]

theorem image_bearing_custom_message_preempts (s : RuntimeState) :
    (preemptOnMessageStart (classifyMessageStart true true false true) s).decisionOpen = false ∧
    (preemptOnMessageStart (classifyMessageStart true true false true) s).primaryAttempt = s.primaryAttempt := by
  simp [preemptOnMessageStart, classifyMessageStart, carriesContent, cancelDecision]

theorem non_user_or_custom_message_never_preempts (s : RuntimeState)
    (hasContentField textOnly blankText : Bool) :
    preemptOnMessageStart (classifyMessageStart false hasContentField textOnly blankText) s = s := by
  simp [preemptOnMessageStart, classifyMessageStart]

theorem empty_user_message_is_inert_through_both_handlers (text : String) (s : RuntimeState) :
    observeClassifiedUserMessageStart true true true text
      (preemptOnMessageStart (classifyMessageStart true true true true) s) = s := by
  simp [observeClassifiedUserMessageStart, preemptOnMessageStart, classifyMessageStart, carriesContent]

theorem missing_payload_is_foreign (textOnly blankText : Bool) :
    classifyMessageStart true false textOnly blankText = true := by
  simp [classifyMessageStart, carriesContent]

-- Carry those ownership laws into combined private-process correctness, not merely executable examples.
def PresentationSafety : Prop :=
  (∀ s, preemptOnMessageStart (classifyMessageStart true true true true) s = s) ∧
  (∀ s, (preemptOnMessageStart (classifyMessageStart true true true false) s).decisionOpen = false ∧
    (preemptOnMessageStart (classifyMessageStart true true true false) s).primaryAttempt = s.primaryAttempt) ∧
  (∀ s, (preemptOnMessageStart (classifyMessageStart true true false true) s).decisionOpen = false ∧
    (preemptOnMessageStart (classifyMessageStart true true false true) s).primaryAttempt = s.primaryAttempt) ∧
  (∀ s hasContentField textOnly blankText,
    preemptOnMessageStart (classifyMessageStart false hasContentField textOnly blankText) s = s) ∧
  (∀ text s, observeClassifiedUserMessageStart true true true text
    (preemptOnMessageStart (classifyMessageStart true true true true) s) = s) ∧
  (∀ textOnly blankText, classifyMessageStart true false textOnly blankText = true)

theorem presentation_is_correct : PresentationSafety :=
  ⟨empty_custom_message_does_not_preempt, content_bearing_custom_message_preempts,
    image_bearing_custom_message_preempts, non_user_or_custom_message_never_preempts,
    empty_user_message_is_inert_through_both_handlers, missing_payload_is_foreign⟩

-- Top theorem combines finite modeled safety and unconfirmed-receipt non-start; it is not a TypeScript or wire-payload proof.
def ProcessSafety : Prop :=
  (∀ source policy fork input, AttemptSafe fork (runAttempt source policy fork input)) ∧
  (∀ source policy fork inputs fuel index,
    InquirySafe fork fuel (runInquiry source policy fork inputs fuel index)) ∧
  (∀ source policy fork inputs, PrivateSafe source policy fork inputs (executePrivate source policy fork inputs)) ∧
  (∀ source policy fork inputs fuel feedback,
    NegotiationSafe policy fork fuel (negotiate source policy fork inputs fuel feedback)) ∧
  (∀ o s p, qualified p.source o = false → commitTerminal o s p = ⟨s, p, [], false⟩) ∧
  (∀ o s p, p.acknowledged = true → commitTerminal o s p = ⟨s, p, [], false⟩) ∧
  (∀ o s p, s.primaryAttempt ≤ s.maxContinue →
    (commitTerminal o s p).state.primaryAttempt ≤ s.maxContinue) ∧
  (∀ current p s, p.receipt ≠ .absent → reconcileReceipt current p s = (p, s)) ∧
  (∀ s, s.callbackSuspended = true → eligible s = false ∧ exhaustionEligible s = false) ∧
  (∀ o s p, p.receipt ≠ .confirmed → (commitTerminal o s p).mainWorkRequested = false) ∧
  ExhaustionPublicationSafety ∧
  ChildDeliverySafety ∧
  PresentationSafety ∧
  PaneSafety ∧
  ActivitySafety ∧
  (∀ entries, (recoverHistory entries).activeChild = none ∧
    (recoverHistory entries).resultAuthority = none ∧ (recoverHistory entries).locked = false)

theorem process_is_correct : ProcessSafety := by
  exact ⟨attempt_is_safe, inquiry_is_safe, private_execution_is_safe, negotiation_is_safe,
    stale_terminal_has_no_effect, duplicate_terminal_has_no_effect, commit_budget_is_bounded,
    confirmed_or_unknown_receipt_never_refunds, callback_suspension_blocks_inquiry_and_exhaustion,
    unconfirmed_receipt_cannot_start_main_work, exhaustion_publication_is_safe,
    child_delivery_is_safe, presentation_is_correct, pane_is_safe, activity_is_safe,
    fun _ => ⟨rfl, rfl, rfl⟩⟩

end OfficialPiIdleInquiry

-- Report standard foundations (propext, Classical.choice, Quot.sound) and deterministic outcomes only.
#print axioms OfficialPiIdleInquiry.no_registration_no_wait
#print axioms OfficialPiIdleInquiry.process_is_correct

def main : IO Unit := do
  let first := OfficialPiIdleInquiry.runInquiry OfficialPiIdleInquiry.demoSource
    OfficialPiIdleInquiry.demoPolicy OfficialPiIdleInquiry.demoFork OfficialPiIdleInquiry.allInvalid 3 0
  IO.println s!"same-child invalid inquiry: responses={OfficialPiIdleInquiry.responseRequests first.attempts}, corrections={first.corrections.length}, terminal={repr (OfficialPiIdleInquiry.terminalOf first.outcome)}"
  let parent := { OfficialPiIdleInquiry.initialState 3 with decisionOpen := true }
  let blank := OfficialPiIdleInquiry.observeClassifiedUserMessageStart true true true ""
    (OfficialPiIdleInquiry.preemptOnMessageStart
      (OfficialPiIdleInquiry.classifyMessageStart true true true true) parent)
  IO.println s!"Presentation-only row keeps both ownership handlers inert: {decide (blank = parent)}"
  IO.println "Activity: managed work blocks idle; a new idle interval rejects the former timer. Herdr tracks the automatic cycle, not just ordinary work."
  IO.println s!"Reported prerequisite guidance: {repr (OfficialPiIdleInquiry.repeatedActionGuidance (.unresolved "fresh user apply invocation"))}"
  IO.println "process_is_correct: modeled one-response/write join, three responses per Advocate submission, at most nine per decision, up to two same-child rebuttals within the remaining cycle allowance, separate private Auditor, terminal-only handoff, one bounded human-only failure notice naming the exact fork's session file, source guards, primary continuation accounting, receipt uncertainty, callback suspension, matched native starts including late paid resumption, presentation-only ownership, history-only recovery. Host/provider boundary observations and eventual return are assumptions; no overall task termination, LLM-quality, hardware, or final-wire claim."
