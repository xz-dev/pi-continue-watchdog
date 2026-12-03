import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import {
	type AgentEndEvent,
	convertToLlm,
	type ExtensionAPI,
	type ExtensionCommandContext,
	type ExtensionContext,
	getAgentDir,
	type InputEvent,
	type MessageEndEvent,
	SettingsManager,
	sessionEntryToContextMessages,
} from "@earendil-works/pi-coding-agent";
import {
	Key,
	matchesKey,
	stripTerminalSequences,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { probePiAgentState } from "pi-extension-utils/pi-agent-state";
import {
	createInquiryRuntime,
	type InquiryAttemptHandle,
	type InquiryFoldMessage,
} from "pi-extension-utils/pi-inquiry";
import { PreemptTakeover } from "pi-extension-utils/preempt-takeover";
import { formatInquiryFailure } from "pi-extension-utils/private-inquiry-feedback";
import { createWatchdogRuntime } from "private-inquiry-subagents-runtime/watchdog-runtime";

import {
	type ActivityGeneration,
	createActivityGraceCoordinator,
} from "./activity-grace.js";
import { isPresentationOnlyMessage } from "./auto-lock.js";
import {
	AI_UNLOCK_ENTRY_TYPE,
	type AiUnlockEntry,
	WATCHDOG_STATUS_ENTRY_TYPE,
	type WatchdogStatusEntry,
} from "./commands.js";
import {
	BUILT_IN_CONFIG,
	type ContinueWatchdogConfig,
	capThinkingLevel,
	skipsThinkingCap,
} from "./config.js";
import { type LoadedConfig, loadRuntimeConfig } from "./config-loader.js";
import {
	CANCELLED_WATCHDOG_RUN_ERROR,
	CONTINUATION_MESSAGE_TYPE,
	createDecisionFoldMessage,
	DECISION_FOLD_MESSAGE_TYPE,
	DECISION_INQUIRY_NAMESPACE,
	findCancelledContinuationAssistantEntryId,
	findDecisionAssistantEntryId,
	findPreemptedDecisionAssistantEntryIds,
	foldDecisionContext,
	INQUIRY_MARKER_ENTRY_TYPE,
	markerDetails,
	neutralizeDecisionAssistant,
	PREEMPTED_DECISION_ERROR,
	parseDecisionFoldDetails,
} from "./context-fold.js";
import {
	type ControllerEffect,
	type ControllerTransition,
	createLockDecisionController,
	type LockDecisionController,
} from "./controller.js";
import {
	buildDecisionFilePrompt,
	buildDecisionFileReaskPrompt,
	buildDecisionPrompt,
	buildDecisionReaskPrompt,
	createDecisionProtocolSession,
	DECISION_TOOL_NAME,
	type DecisionProtocolPlan,
	type DecisionProtocolSession,
	type DecisionValidation,
	formatDecisionFailedNotification,
	isWaitCallbackReasonType,
	MALFORMED_DECISION_RESPONSE_ERROR,
	MISSING_DECISION_CALL_ERROR,
	normalizeAssistantDecisionResponse,
	type ValidDecision,
	validateDecisionArguments,
} from "./decision-protocol.js";
import type { FatalExitAdapter } from "./fatal-exit.js";
import {
	bindObservedGitHubRun,
	type GitHubWatchRegistration,
	inspectRelatedGitHubRuns,
	sameGitHubRun,
	verifyMainAtGitHubRun,
	watchGitHubRun,
} from "./github-run-watcher.js";
import type {
	HubAttachment,
	HubAttachmentInstance,
	HubMainClaim,
	ObservableAgentHub,
} from "./hub.js";
import {
	captureTaskAssessmentFrame,
	captureTaskRunEvidence,
	draftImplicitTask,
	isMainBranchObligation,
	taskAssessmentPrompt,
	unresolvedTaskScope,
} from "./implicit-task-assessment.js";
import { publishTaskState, readTaskBranch } from "./implicit-task-state.js";
import {
	type PrivateDecisionProgress,
	type PrivateDecisionStream,
	type PrivateSessionEvidence,
	runPrivateDecision,
} from "./private-decision.js";
import {
	type DomainFence,
	isProcessDomainFatalError,
	type ProcessDomainCoordinator,
} from "./process-domain.js";
import {
	buildReviewSourceView,
	createReviewSourceMetadata,
	type ReviewAuditMetadata,
	type ReviewSourceMetadata,
	readReviewHistory,
} from "./review-context.js";
import {
	createUserReadyEnvelope,
	createWatchdogContinuedEnvelope,
	emitSemanticHook,
	type UserReadyValues,
} from "./semantic-hook.js";
import {
	buildReviewPacket,
	buildUnlockReviewProjection,
	discoverUnlockReviewService,
	type JudgeUsage,
	REVIEW_PACKET_ADMISSION_BYTES,
	type ReviewServiceLike,
	runUnlockReview,
	UNLOCK_REVIEW_PROJECTION_VERSION,
	type UnlockReviewCandidate,
	type UnlockReviewProjection,
	type UnlockReviewReport,
} from "./unlock-review.js";
import {
	createContinueWatchdogEvent,
	createDecisionFailedWatchdogEvent,
	createExhaustedWatchdogEvent,
	formatContinueWatchdogEvent,
	formatDecisionFailedWatchdogEvent,
	formatExhaustedWatchdogEvent,
	WATCHDOG_EVENT_MESSAGE_TYPE,
} from "./watchdog-event.js";

export interface RuntimeControllerHolder {
	controller: LockDecisionController | null;
}

export interface RuntimeTimerHandle {
	unref?: () => void;
}

export interface RuntimeClock {
	setTimeout(callback: () => void, delayMs: number): RuntimeTimerHandle;
	clearTimeout(handle: RuntimeTimerHandle): void;
	now?(): number;
	/** Display elapsed time only; never used by accounting or scheduling. */
	monotonicNow?(): number;
}

const nodeClock: RuntimeClock = {
	setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
	clearTimeout: (handle) =>
		clearTimeout(handle as ReturnType<typeof setTimeout>),
	now: () => Date.now(),
	monotonicNow: () => performance.now(),
};

const WATCHDOG_STATE_WIDGET_KEY = "pi-continue-watchdog:state";

/** Context-excluded persisted metadata for one model decision response. */
export const DECISION_AUDIT_ENTRY_TYPE = "pi-continue-watchdog:decision-audit";

export type DecisionAuditEntry =
	| {
			readonly version: 1;
			readonly exchangeId: string;
			readonly cycleId: number;
			readonly outcome: "continue";
			readonly reasonType: string;
			readonly reason: string;
	  }
	| {
			readonly version: 1;
			readonly exchangeId: string;
			readonly cycleId: number;
			readonly outcome: "unlock";
			readonly reasonType: string;
			readonly reason: string;
	  }
	| {
			readonly version: 1;
			readonly exchangeId: string;
			readonly cycleId: number;
			readonly outcome: "invalid";
			readonly error: string;
	  };

interface ActiveDecision {
	readonly decisionId: number;
	readonly exchangeId: string;
	readonly claim: HubMainClaim;
	protocol: DecisionProtocolSession;
	readonly domainFence: DomainFence;
	privateRun?: {
		readonly abort: AbortController;
		readonly progress: {
			readonly admittedAt: number;
			readonly lifecycle: number;
			readonly ownerSessionId: string;
			stage:
				| PrivateDecisionProgress["stage"]
				| "preparing"
				| "reviewing"
				| "publishing"
				| "cancelling";
			inquiry?: PrivateDecisionProgress["inquiry"];
			attempt?: number;
			limit?: number;
			stream?: PrivateDecisionStream;
		};
		started: boolean;
		drained: boolean;
		stopProgress?: () => void;
		completed: boolean;
		isCurrent?: () => boolean;
		/** Branch and task revision, without the pre-commit open-decision gate. */
		taskPublicationCurrent?: () => boolean;
		sessionId?: string;
		inquiry?: "initial" | "reconsideration";
	};
	inquiry: InquiryAttemptHandle;
	aggregateGeneration: ActivityGeneration;
	invalidated: boolean;
	/** True while a public fire-and-forget dispatch awaits matching lifecycle. */
	dispatchPending: boolean;
	/** True only after Pi emits this decision's correlated custom message_start. */
	submitted: boolean;
	/** Review metadata recorded on the latest inquiry marker append, if any. */
	reviewMetadata: ReviewSourceMetadata | null;
	/** Persisted entry id of that marker, resolved post-append when readable. */
	markerEntryId: string | null;
	/** Persisted entry id of the correlated inquiry prompt record, if seen. */
	promptEntryId: string | null;
	/**
	 * Matching prompt observed at this extension's context callback. This is
	 * provisional evidence: Pi 0.85.1 can replace it in a later handler in the
	 * same emission. It does not satisfy the final-request consumption contract.
	 */
	contextConfirmed: boolean;
	/** Tool-call ids recorded from the finalized assistant batch before execution. */
	responseToolCallIds: ReadonlySet<string>;
	/** Result already staged by execute for the current attempt, once. */
	stagedResult: {
		readonly toolCallId: string;
		readonly validation: DecisionValidation;
	} | null;
	/**
	 * Exchange id of the initial decision inquiry this logical decision
	 * belongs to; a reconsideration carries the origin id so at most one
	 * semantic recheck can ever run for one logical decision.
	 */
	readonly logicalRootExchangeId: string;
	/** True when this inquiry is the single permitted semantic reconsideration. */
	isReconsideration: boolean;
	/** Review disposition of the superseded candidate, for audit/history. */
	readonly challengedByReview?: UnlockReviewRecord;
	/** Challenge feedback text carried by this reconsideration inquiry. */
	readonly reconsiderationFeedback?: string;
}

type WatchdogFailure = {
	readonly stage:
		| "private-execution"
		| "private-format"
		| "review-not-submitted"
		| "review-no-answer"
		| "review-insufficient-evidence";
	readonly remaining: readonly string[];
};

interface PendingFinalization {
	readonly failure?: WatchdogFailure;
	readonly active: ActiveDecision;
	readonly cycleId: number;
	readonly plan: DecisionProtocolPlan;
	readonly applyTaskSnapshot?: () => boolean;
	readonly taskScopeStopped?: boolean;
	readonly taskPauseNotice?: string;
	/**
	 * True when this unlock plan came from the semantic reconsideration
	 * inquiry; such a result is committed without another review.
	 */
	readonly reconsidered?: boolean;
	/** Set once the optional review (if any) reached a terminal disposition. */
	reviewSettled?: boolean;
	/** Terminal review disposition for audit/history; absent = not reviewed. */
	reviewDisposition?: "supported" | "challenged" | "abstained" | "incomplete";
	/**
	 * Exact failed child's session evidence from the private inquiry result.
	 * Undefined for non-private (main-session) decision paths.
	 */
	readonly session?: PrivateSessionEvidence;
}

/** One in-flight optional unlock review operation. */
interface PendingUnlockReview {
	readonly active: ActiveDecision;
	readonly cycleId: number;
	readonly plan: Extract<DecisionProtocolPlan, { readonly outcome: "unlock" }>;
	readonly abort: AbortController;
	/** Settled once the service call resolved and disposition was applied. */
	settled: boolean;
}

/** Versioned review association persisted on the owning session (custom entry). */
export interface UnlockReviewRecord {
	readonly version: 1;
	readonly projectionVersion: number;
	readonly exchangeId: string;
	readonly cycleId: number;
	readonly outcome: "supported" | "challenged" | "abstained" | "incomplete";
	readonly incompleteReason?: string;
	/** not-submitted: refused before any business call; submitted: no usable answer. */
	readonly incompleteStage?: "not-submitted" | "submitted";
	readonly packetBytes?: number;
	readonly packetLimitBytes?: number;
	readonly backend?: string;
	readonly model?: string;
	readonly sourceHeadId?: string;
	readonly gaps?: number;
	/**
	 * Backend-reported terminal-attempt usage forwarded by the version-two
	 * service. Absent stays absent: never a complete-operation charge or
	 * zero-cost claim.
	 */
	readonly usage?: JudgeUsage;
	readonly errorMessage?: string;
	readonly contextOverflow?: boolean;
	/** Exchange id of the replacement inquiry a challenge opened, once known. */
	readonly reconsiderExchangeId?: string;
}

export const UNLOCK_REVIEW_ENTRY_TYPE = "pi-continue-watchdog:unlock-review";

/**
 * Reconsideration feedback appended after the normal fixed decision prompt
 * following a definite challenge. It names the challenged claim,
 * distinguishes reviewer opinion from evidence, and re-asserts the unchanged
 * cw contract — the reviewer never authors the replacement verdict. The base
 * prompt must already contain the full configured reason lists, field limits
 * and assessment/delivery boundaries: appending challenge text after the
 * fixed contract keeps a custom decisionPrompt from silently dropping them.
 */
function buildReconsiderationFeedback(
	candidate: UnlockReviewCandidate,
): string {
	return (
		`An independent reviewer challenged your previous unlock decision ` +
		`(${JSON.stringify(candidate.reasonType)}: ${JSON.stringify(candidate.reason)}). ` +
		`The reviewer's challenge is an opinion, not new evidence and not a user decision; it may be wrong. ` +
		`Recheck the original user instructions, deliveries, tool envelopes and recorded human answers in this conversation. ` +
		`Then submit exactly one ${DECISION_TOOL_NAME} call under the same contract: keep unlock only if the stated stopping basis still holds on the evidence, otherwise choose an authorized continue. Do not let the reviewer's wording become your reason.`
	);
}

interface InquiryMarkerEntry {
	readonly version: 1;
	readonly exchangeId: string;
	readonly cycleId: number;
	/** Nested versioned review metadata; absent on legacy markers. */
	readonly review?: ReturnType<typeof createReviewSourceMetadata>;
}

interface SpliceEntryAPI {
	spliceEntry(entryId: string): void;
}

interface UninterruptibleMessageEndAPI {
	on(
		event: "message_end",
		handler: (
			event: MessageEndEvent,
			ctx: ExtensionContext,
		) => { readonly message: MessageEndEvent["message"] } | undefined,
		options: { readonly uninterruptible: true },
	): void;
}

type SelfDecisionRun =
	| { readonly kind: "none" }
	| {
			readonly kind: "provisional" | "confirmed";
			readonly exchangeId: string;
			readonly cycleId: number;
	  };

type WatchdogOwnedRun = {
	readonly kind: "continuation";
	readonly claim: HubMainClaim;
	readonly exchangeId: string;
	readonly cycleId: number;
	phase: "pending-start" | "running";
	cancelRequested: boolean;
};

type CancellationTarget = {
	readonly kind: "decision" | "continuation";
	readonly claim: HubMainClaim;
	readonly exchangeId: string;
	readonly cycleId: number;
};

type RuntimeContext = ExtensionCommandContext | ExtensionContext;

export interface DecisionRuntimeOptions {
	readonly pi: ExtensionAPI;
	readonly hub: ObservableAgentHub;
	readonly processDomain?: ProcessDomainCoordinator;
	readonly fatalExit?: FatalExitAdapter;
	readonly attachmentInstance: HubAttachmentInstance;
	readonly controllerHolder: RuntimeControllerHolder;
	readonly injectedController?: boolean;
	readonly initialConfig?: ContinueWatchdogConfig;
	readonly clock?: RuntimeClock;
	readonly createExchangeId?: () => string;
	readonly loadConfig?: typeof loadRuntimeConfig;
	readonly agentDir?: string;
	/** Fired once per control acquisition when the effective config is committed. */
	readonly onConfigReady?: (config: ContinueWatchdogConfig) => void;
	/**
	 * Test seam: deterministic review service override. Production callers
	 * leave this unset so call-time `getJudgmentService()` discovery runs.
	 */
	readonly reviewService?: import("./unlock-review.js").ReviewServiceLike;
	/** Lifecycle-test seam; production always uses the private file operation. */
	readonly executePrivateDecision?: typeof runPrivateDecision;
	readonly watchGitHubRun?: typeof watchGitHubRun;
}

export type WatchdogTriggerBlocker =
	| "not-main"
	| "config-loading"
	| "unlocked"
	| "callback-suspended"
	| "exhausted"
	| "decision-failed"
	| "observable-agent-busy"
	| "local-agent-busy"
	| "pending-messages"
	| "decision-open"
	| "decision-finalizing";

export interface WatchdogTriggerStatus {
	readonly main: boolean;
	readonly locked: boolean | null;
	readonly attempt: number | null;
	readonly maxContinue: number;
	readonly blocker: WatchdogTriggerBlocker | null;
	readonly gracePhase: "blocked" | "grace" | "ready";
	readonly graceRemainingMs: number | null;
	readonly observableBusyCount: number;
	readonly domainBusyParticipants: number | null;
}

export interface DecisionRuntime {
	readonly controller: LockDecisionController | null;
	readonly config: ContinueWatchdogConfig;
	getTriggerStatus(): WatchdogTriggerStatus;
	isCurrentMain(): boolean;
	getMainClaim(): HubMainClaim | null;
	isCurrentMainClaim(claim: HubMainClaim): boolean;
	/**
	 * Drop in-flight decision finalization/timer work after a controller
	 * lock/unlock transition so a later settle cannot continue stale work.
	 */
	clearOperationalPendingWork(): void;
	/** Cancel only an exact watchdog-owned run during a human unlock. */
	handleManualUnlock(ctx: RuntimeContext, claim: HubMainClaim): void;
	/** Retain terminal-error unlock intent; publication waits for aggregate idle. */
	retainErrorUnlock(claim: HubMainClaim): void;
	/**
	 * Atomically consume the marker suppressing a watchdog decision aborted by
	 * user input. Returns true once; afterwards a later unrelated abort is never
	 * suppressed. Used by the abort-outcome path to avoid emitting an unlock.
	 */
	consumeDecisionAbortSuppression(): boolean;
	/**
	 * Start a fresh cycle through the full silent unlock-cleanup-lock sequence.
	 * The exact current-main claim is fenced across every re-entrant effect.
	 */
	restartLockCycle(
		ctx?: RuntimeContext,
		options?: { readonly notifyLocked?: boolean },
	): void;
	applyEffect(
		effect: Exclude<ControllerEffect, { kind: "notify" }>,
		ctx?: RuntimeContext,
	): void;
	applyTransition(
		transition: ControllerTransition,
		ctx?: RuntimeContext,
		options?: {
			readonly suppressNotify?: boolean;
			readonly claim?: HubMainClaim;
		},
	): void;
	reconcileIdle(): void;
	handleMessageStart(
		event: { readonly message: unknown },
		ctx?: ExtensionContext,
	): Promise<void>;
	registerLifecycle(): void;
	shutdown(ctx?: ExtensionContext): Promise<void>;
}

function terminalAssistant(messages: readonly unknown[]): unknown | undefined {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (
			typeof message === "object" &&
			message !== null &&
			(message as { readonly role?: unknown }).role === "assistant"
		) {
			return message;
		}
	}
	return undefined;
}

function hasAssistantStopReason(message: unknown, stopReason: string): boolean {
	return (
		typeof message === "object" &&
		message !== null &&
		(message as { readonly stopReason?: unknown }).stopReason === stopReason
	);
}

function isAbortedAssistant(message: unknown): boolean {
	return hasAssistantStopReason(message, "aborted");
}

function isPreemptedAssistant(message: unknown): boolean {
	return (
		hasAssistantStopReason(message, "stop") &&
		typeof message === "object" &&
		message !== null &&
		(message as { readonly errorMessage?: unknown }).errorMessage ===
			PREEMPTED_DECISION_ERROR
	);
}

function isErroredAssistant(message: unknown): boolean {
	return hasAssistantStopReason(message, "error");
}

function originalErrorMessage(error: unknown): string {
	if (error instanceof Error && error.message.trim().length > 0) {
		return error.message;
	}
	return typeof error === "string" && error.trim().length > 0
		? error
		: "Unknown error";
}

/**
 * Bounded human-only second line of a terminal private-failure notice: the
 * verified absolute retained JSONL path, or an honest unavailable/no-session
 * reason. Never echoes provider bodies or private content.
 */
function privateSessionNoticeLine(
	session: PrivateSessionEvidence | undefined,
): string {
	if (session?.kind === "available") {
		return `Private session JSONL retained: ${session.path}`;
	}
	if (session?.kind === "unavailable" && session.reason === "no-session") {
		return "No private session was created; nothing was retained.";
	}
	return `Private session evidence unavailable (${session?.kind === "unavailable" ? session.reason : "unverified"}).`;
}

/**
 * One human-only terminal private-failure notice. A throwing host notify
 * facility must never alter failure recovery or resource release.
 */
function notifyPrivateFailureEvidence(
	ctx: ExtensionContext,
	summary: string,
	session: PrivateSessionEvidence | undefined,
): void {
	try {
		// Continue deliberately does not release provider text into this warning.
		const notice = formatInquiryFailure({
			summary: `Continue watchdog ${summary}`,
			...(session === undefined ? {} : { session }),
			text: {
				strip: stripTerminalSequences,
				wrap: wrapTextWithAnsi,
				truncate: truncateToWidth,
			},
		});
		ctx.ui.notify(notice, "warning");
	} catch {
		// Non-TUI hosts may reject notify; the failure path is already final.
	}
}

/**
 * Re-present the argument snapshot a staged verdict already validated,
 * preserving the accepted input identity — action kind, matched configured
 * reason spelling, and trimmed reason — so planResponse revalidates exactly
 * what execute accepted for this attempt instead of reconstructing arguments
 * from the uppercase outcome representation.
 */
function stagedVerdictArguments(validation: DecisionValidation): unknown {
	if (!validation.valid) return null;
	const decision = validation.decision;
	return {
		action: decision.kind,
		reason_type: decision.matchedReasonType,
		reason_content: decision.reason,
	};
}

/**
 * Compose one attachment's idle timer, decision protocol, and Pi lifecycle.
 * The process hub remains the only cross-attachment coordination seam.
 */
export function createDecisionRuntime(
	options: DecisionRuntimeOptions,
): DecisionRuntime {
	const clock = options.clock ?? nodeClock;
	const now = (): number => clock.now?.() ?? Date.now();
	const elapsedNow = (): number =>
		clock.monotonicNow?.() ?? clock.now?.() ?? performance.now();
	const createExchangeId = options.createExchangeId ?? randomUUID;
	const loadConfig = options.loadConfig ?? loadRuntimeConfig;
	const injectedController = options.injectedController
		? options.controllerHolder.controller
		: null;
	let config: ContinueWatchdogConfig = {
		...(options.initialConfig ?? BUILT_IN_CONFIG),
	};
	let attachment: HubAttachment | null = null;
	let domainAttached = false;
	let domainReady = options.processDomain === undefined;
	let domainFatal = false;
	let ownedClaim: HubMainClaim | null = null;
	let sessionContext: ExtensionContext | null = null;
	let configLoad: Promise<void> | null = null;
	let configReady = options.injectedController === true;
	let lifecycleGeneration = 0;
	let localActivityGeneration = 0;
	/** Binary AI lifecycle state: agent_start = busy, true agent_settled = idle. */
	let localAiBusy = true;
	let stopped = false;
	let activeDecision: ActiveDecision | null = null;
	let privateRuntime: ReturnType<typeof createWatchdogRuntime> | null = null;
	let unsubscribeTerminalInput: (() => void) | undefined;
	let selfDecisionRun: SelfDecisionRun = { kind: "none" };
	/** Suppress an aborted internal decision after user takeover or domain failure. */
	let suppressDecisionAbort = false;
	/** Keep one failed-domain decision turn quarantined until its lifecycle ends. */
	let quarantinedDecision: {
		readonly exchangeId: string;
		readonly cycleId: number;
		inputObserved: boolean;
	} | null = null;
	let capturedDecisionResponse: {
		readonly active: ActiveDecision;
		readonly cycleId: number;
		readonly plan: DecisionProtocolPlan;
	} | null = null;
	let decisionAssistantToSplice: CancellationTarget | null = null;
	let watchdogOwnedRun: WatchdogOwnedRun | null = null;
	let manualCancellation: CancellationTarget | null = null;
	let pendingFinalization: PendingFinalization | null = null;
	type ManagedWait = {
		claim: HubMainClaim;
		controller: LockDecisionController;
		sessionId: string;
		registration: Extract<GitHubWatchRegistration, { kind: "watching" }>;
		recordId: string | null;
		result?: Exclude<GitHubWatchRegistration, { kind: "watching" }>;
		dispatching: boolean;
		announced?: boolean;
		started?: boolean;
	};
	let managedWait: ManagedWait | undefined;
	let pendingTaskPause:
		| { sessionId: string; recordId: string; leafId: string; reason: string }
		| undefined;
	let pendingContinuationPublication: {
		readonly active: ActiveDecision;
		readonly cycleId: number;
		confirmed: (() => boolean | undefined) | null;
		charged: boolean;
		sending: boolean;
		readonly publicationCycle: number;
		readonly lifecycleGeneration: number;
		readonly generation: ActivityGeneration;
		readonly message: Parameters<ExtensionAPI["sendMessage"]>[0];
		readonly watchdogEvent: ReturnType<typeof createContinueWatchdogEvent>;
		readonly controller: LockDecisionController;
		readonly attempt: number;
		readonly body: string;
		readonly reasonType: string;
		readonly reason: string;
		readonly failureRecovery: boolean;
	} | null = null;
	let failureRecoveryStreak = 0;
	/**
	 * User takeover capture shared from pi-extension-utils. 0.85.1 aborts
	 * asynchronously and drops queued steering, so the watchdog re-issues the
	 * takeover as a fresh turn after the preempted decision settles. The
	 * shared guard prevents the re-issued prompt from re-entering this
	 * capture path (re-entrancy guard).
	 */
	const pendingTakeover = new PreemptTakeover();
	let pendingTakeoverImages: InputEvent["images"];
	/** Retried until Pi accepts the exact correlated remove-fold. */
	let pendingInquiryCleanup: InquiryFoldMessage | null = null;
	/** Retained for automatic unlock until the next all-idle settle. */
	let pendingUnlock: UserReadyValues | null = null;
	/** Shared non-triggering events require a correlated branch receipt. */
	type SharedPublication = {
		readonly claim: HubMainClaim;
		readonly controller: LockDecisionController | null;
		readonly cycle: number;
		readonly message: Parameters<ExtensionAPI["sendMessage"]>[0];
		readonly taskCurrent?: () => boolean;
		receipt: (() => boolean | undefined) | null;
		sending: boolean;
	};
	let publicationCycle = 0;
	let pendingTerminalPublication: {
		readonly publication: SharedPublication;
		readonly values: UserReadyValues;
		readonly active?: ActiveDecision;
		readonly content?: string;
		/**
		 * Quiet AI-unlock second artifact: the UI-only status entry. Publication
		 * completes only after the correlated remove-fold receipt AND this new
		 * branch entry are both confirmed; neither substitutes for the other.
		 */
		readonly statusEntry?: {
			readonly data: AiUnlockEntry;
			receipt: (() => boolean | undefined) | null;
			/**
			 * In-flight guard, mirroring SharedPublication.sending: a
			 * synchronous reentry (for example a hub state report triggered
			 * from inside appendEntry) must not create a second receipt or
			 * append a second status while the current confirmation is still
			 * executing.
			 */
			sending: boolean;
		};
	} | null = null;
	/** At-most-once semantic publication guard for the current aggregate-idle epoch. */
	let publishedForIdleEpoch = false;
	/** Retry exhaustion is persisted once per lock cycle, even across re-entrant activity. */
	let exhaustionEventPublished = false;
	let exhaustionEventPublicationInFlight = false;
	let visiblePrivateDecision: ActiveDecision | null = null;
	let stateStatusTui: { requestRender(): void } | null = null;
	let stateStatusWidgetRegistered = false;
	let stateStatusWidgetOwner: object | null = null;
	/** Distinguishes this runtime's synchronous hub report from child reports. */
	let publishingOwnHubObservation = false;

	const isRootProcess = (): boolean =>
		domainReady &&
		!domainFatal &&
		(options.processDomain?.isRootProcess ?? true);

	const getMainClaim = (): HubMainClaim | null =>
		!isRootProcess() || attachment === null
			? null
			: options.hub.mainClaimFor(attachment);

	const owns = (claim: HubMainClaim): boolean =>
		!stopped && isRootProcess() && options.hub.isCurrentMain(claim);

	const domainIdle = (): boolean =>
		options.processDomain?.snapshot.allIdle ??
		options.hub.snapshot.allObservableIdle;

	const isCurrentMain = (): boolean => {
		const claim = getMainClaim();
		return claim !== null && owns(claim);
	};

	const currentController = (
		claim?: HubMainClaim | null,
	): LockDecisionController | null => {
		const controller = options.controllerHolder.controller;
		if (controller === null) return null;
		const effectiveClaim = claim ?? getMainClaim();
		return effectiveClaim !== null && options.hub.isCurrentMain(effectiveClaim)
			? controller
			: null;
	};

	const privateProgressVisible = (active: ActiveDecision): boolean => {
		try {
			const progress = active.privateRun?.progress;
			return (
				visiblePrivateDecision === active &&
				progress !== undefined &&
				progress.lifecycle === lifecycleGeneration &&
				owns(active.claim) &&
				progress.ownerSessionId ===
					sessionContext?.sessionManager.getSessionId()
			);
		} catch {
			return false;
		}
	};

	const PRIVATE_STREAM_FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

	/** Content-free streaming label; only kind + count reach the row. */
	const privateStreamLabel = (stream: PrivateDecisionStream): string =>
		`${stream.kind} ${PRIVATE_STREAM_FRAMES[Math.floor(stream.count / 24) % PRIVATE_STREAM_FRAMES.length]} ${stream.count < 1000 ? `${stream.count}` : `${(stream.count / 1000).toFixed(1)}k`}`;

	const privateStatusProjection = (): {
		readonly stage: string;
		readonly elapsedSeconds: number;
		readonly attempt: number | undefined;
		readonly limit: number | undefined;
	} | null => {
		const active = visiblePrivateDecision;
		if (active === null || !privateProgressVisible(active)) return null;
		const progress = active.privateRun?.progress;
		if (progress === undefined) return null;
		const reconsidering =
			progress.inquiry === "reconsideration" && progress.stage !== "cancelling";
		const waiting =
			progress.stage === "waiting for model" || progress.stage === "correcting";
		const correcting =
			waiting && progress.attempt !== undefined && progress.attempt > 1;
		const stageText = waiting
			? progress.stream === undefined
				? "waiting for model"
				: privateStreamLabel(progress.stream)
			: progress.stage;
		return {
			stage: `${reconsidering ? "reconsidering · " : ""}${correcting ? "correcting · " : ""}${stageText}`,
			elapsedSeconds: Math.floor(
				Math.max(0, elapsedNow() - progress.admittedAt) / 1000,
			),
			attempt: progress.attempt,
			limit: progress.limit,
		};
	};

	const stateStatusProjection = (): {
		readonly activity: "idle" | "running";
		readonly enabled: boolean;
		readonly rootRunning: boolean;
		readonly busySubagents: number;
		readonly decision: "asking" | { readonly askInMs: number } | null;
		readonly progress: ReturnType<typeof privateStatusProjection>;
	} | null => {
		const ctx = sessionContext;
		const claim = getMainClaim();
		const controller = currentController(claim);
		if (
			stopped ||
			ctx === null ||
			ctx.mode !== "tui" ||
			!ctx.hasUI ||
			claim === null ||
			!owns(claim) ||
			!configReady ||
			controller === null
		) {
			return null;
		}
		const rootRunning = localAiBusy;
		const localBusySubagents = Math.max(
			0,
			options.hub.snapshot.busyCount - (rootRunning ? 1 : 0),
		);
		const busySubagents =
			localBusySubagents +
			Math.max(0, options.processDomain?.snapshot.busyParticipants ?? 0);
		let decision: "asking" | { readonly askInMs: number } | null = null;
		if (
			activeDecision !== null ||
			selfDecisionRun.kind !== "none" ||
			pendingFinalization !== null
		) {
			decision = "asking";
		} else {
			const grace = graceCoordinator.snapshot;
			if (grace.phase === "grace" && grace.deadlineMs !== null) {
				decision = { askInMs: Math.max(0, grace.deadlineMs - now()) };
			}
		}
		return {
			activity: rootRunning || busySubagents > 0 ? "running" : "idle",
			enabled: controller.snapshot.locked,
			rootRunning,
			busySubagents,
			decision,
			progress: privateStatusProjection(),
		};
	};

	const stateStatusActors = (
		rootRunning: boolean,
		busySubagents: number,
		compact = false,
	): string => {
		if (compact) {
			if (rootRunning && busySubagents > 0) return `R+${busySubagents}`;
			if (rootRunning) return "R";
			return busySubagents > 0 ? `S${busySubagents}` : "-";
		}
		const subagents = `${busySubagents} observed subagent${busySubagents === 1 ? "" : "s"}`;
		if (rootRunning && busySubagents > 0) return `root + ${subagents}`;
		if (rootRunning) return "root";
		return busySubagents > 0 ? subagents : "none";
	};

	const decisionLabel = (
		decision: "asking" | { readonly askInMs: number } | null,
		compact = false,
	): string => {
		if (decision === "asking") return "asking";
		if (decision === null) return "";
		const seconds = Math.ceil(decision.askInMs / 1000);
		return compact ? `T-${seconds}s` : `asking in ${seconds}s`;
	};

	const renderStateStatus = (
		width: number,
		theme: ExtensionContext["ui"]["theme"],
	): string[] => {
		const status = stateStatusProjection();
		if (status === null) return [];
		const safeWidth = Math.max(1, Math.floor(width));
		const third =
			status.decision === null
				? stateStatusActors(status.rootRunning, status.busySubagents)
				: decisionLabel(status.decision);
		const thirdCompact =
			status.decision === null
				? stateStatusActors(status.rootRunning, status.busySubagents, true)
				: decisionLabel(status.decision, true);
		const unlockHint = status.enabled
			? config.unlockShortcut === false
				? " · /unlock-continue-watchdog"
				: ` · ${config.unlockShortcut} unlock`
			: "";
		const progress = status.progress;
		const detail =
			progress === null
				? ""
				: `${progress.stage} · ${progress.elapsedSeconds}s${progress.attempt === undefined || progress.limit === undefined ? "" : ` · attempt ${progress.attempt}/${progress.limit}`}`;
		// Same order as Reflect at every width: identity, progress, then controls.
		const full = `Continue Watchdog${progress === null ? "" : ` | ${detail}`} | ${status.activity} (${status.enabled ? "enabled" : "disabled"}${unlockHint}) | ${third}`;
		const controls = `${status.activity === "running" ? "run" : "idle"}/${status.enabled ? "on" : "off"} | ${thirdCompact}`;
		const compact =
			progress === null ? `CW | ${controls}` : `CW | ${detail} | ${controls}`;
		const line =
			[full, compact].find((line) => visibleWidth(line) <= safeWidth) ??
			(progress === null ? compact : `CW | ${detail}`);
		const clipped = truncateToWidth(line, safeWidth);
		return [
			progress === null
				? theme.fg("dim", clipped)
				: theme.bg(
						"toolPendingBg",
						theme.fg(
							"accent",
							clipped +
								" ".repeat(Math.max(0, safeWidth - visibleWidth(clipped))),
						),
					),
		];
	};

	const clearStateStatus = (): void => {
		const ctx = sessionContext;
		stateStatusWidgetOwner = null;
		if (
			ctx !== null &&
			stateStatusWidgetRegistered &&
			typeof ctx.ui.setWidget === "function"
		) {
			try {
				ctx.ui.setWidget(WATCHDOG_STATE_WIDGET_KEY, undefined);
			} catch {
				// A stale host may reject cleanup during shutdown or demotion.
			}
		}
		stateStatusWidgetRegistered = false;
		stateStatusTui = null;
		stopStateStatusTick();
	};

	let stateStatusTick: RuntimeTimerHandle | null = null;
	const stopStateStatusTick = (): void => {
		const handle = stateStatusTick;
		stateStatusTick = null;
		if (handle !== null) clock.clearTimeout(handle);
	};
	const stateStatusTickNeeded = (): boolean => {
		const status = stateStatusProjection();
		return (
			stateStatusTui !== null &&
			status !== null &&
			(status.progress !== null ||
				(status.decision !== null && status.decision !== "asking"))
		);
	};
	const scheduleStateStatusTick = (): void => {
		if (stateStatusTick !== null || !stateStatusTickNeeded()) return;
		const handle = clock.setTimeout(() => {
			// A cleared tick delivered late cannot redraw or restart a successor.
			if (stateStatusTick !== handle) return;
			stateStatusTick = null;
			refreshStateStatus();
		}, 1000);
		stateStatusTick = handle;
		handle.unref?.();
	};

	const refreshStateStatus = (): void => {
		try {
			const ctx = sessionContext;
			if (
				stateStatusProjection() === null ||
				ctx === null ||
				typeof ctx.ui.setWidget !== "function"
			) {
				clearStateStatus();
				return;
			}
			if (stateStatusTickNeeded()) scheduleStateStatusTick();
			else stopStateStatusTick();
			if (!stateStatusWidgetRegistered) {
				ctx.ui.setWidget(
					WATCHDOG_STATE_WIDGET_KEY,
					(tui, theme) => {
						const owner = {};
						stateStatusWidgetOwner = owner;
						stateStatusTui = tui;
						scheduleStateStatusTick();
						return {
							render: (width: number) => {
								try {
									return stateStatusWidgetOwner === owner
										? renderStateStatus(width, theme)
										: [];
								} catch {
									return [];
								}
							},
							invalidate() {},
							dispose() {
								if (stateStatusWidgetOwner !== owner) return;
								stateStatusWidgetOwner = null;
								stateStatusTui = null;
								stateStatusWidgetRegistered = false;
								stopStateStatusTick();
							},
						};
					},
					{ placement: "belowEditor" },
				);
				stateStatusWidgetRegistered = true;
				return;
			}
			stateStatusTui?.requestRender();
		} catch {
			// Widgets and redraws are observations, never decision failures.
		}
	};

	const finishPrivateProgress = (active: ActiveDecision): void => {
		active.privateRun?.stopProgress?.();
		if (visiblePrivateDecision !== active) return;
		visiblePrivateDecision = null;
		refreshStateStatus();
	};

	const observePrivateProgress = (
		active: ActiveDecision,
		progress:
			| Pick<NonNullable<ActiveDecision["privateRun"]>["progress"], "stage">
			| PrivateDecisionProgress,
	): void => {
		try {
			const operation = active.privateRun;
			if (
				operation === undefined ||
				active.invalidated ||
				operation.abort.signal.aborted ||
				!privateProgressVisible(active)
			)
				return;
			operation.progress.stream = undefined;
			Object.assign(operation.progress, progress);
			refreshStateStatus();
		} catch {
			// A display observation cannot acquire or revoke result authority.
		}
	};

	const retirePrivateProgress = (active: ActiveDecision | null): void => {
		if (active === null || visiblePrivateDecision !== active) return;
		const operation = active.privateRun;
		if (
			operation?.started &&
			!operation.drained &&
			operation.abort.signal.aborted &&
			privateProgressVisible(active)
		) {
			operation.progress.stage = "cancelling";
			refreshStateStatus();
		} else {
			finishPrivateProgress(active);
		}
	};

	const admitPrivateProgress = (active: ActiveDecision): void => {
		const operation = active.privateRun;
		if (operation === undefined) return;
		if (visiblePrivateDecision !== null)
			finishPrivateProgress(visiblePrivateDecision);
		visiblePrivateDecision = active;
		const onAbort = (): void => retirePrivateProgress(active);
		operation.abort.signal.addEventListener("abort", onAbort, { once: true });
		operation.stopProgress = () =>
			operation.abort.signal.removeEventListener("abort", onAbort);
		refreshStateStatus();
	};

	const appendStatus = (status: WatchdogStatusEntry): boolean => {
		try {
			options.pi.appendEntry<WatchdogStatusEntry>(
				WATCHDOG_STATUS_ENTRY_TYPE,
				status,
			);
			return true;
		} catch {
			return false;
		}
	};

	const retainInquiryCleanup = (
		active: ActiveDecision,
		watchdogOutcome: "invalidated" | "preempted" = "invalidated",
	): InquiryFoldMessage | null => {
		if (active.privateRun !== undefined) {
			active.privateRun.abort.abort();
			return null;
		}
		const fold = active.inquiry.cancel();
		if (fold === null) return null;
		pendingInquiryCleanup = {
			...fold,
			details: {
				...fold.details,
				watchdogOutcome,
			} as InquiryFoldMessage["details"],
		};
		return pendingInquiryCleanup;
	};

	const retryInquiryCleanup = (): void => {
		const cleanup = pendingInquiryCleanup;
		if (cleanup === null) return;
		try {
			options.pi.sendMessage(cleanup, {
				triggerTurn: false,
				deliverAs: "steer",
			});
			if (pendingInquiryCleanup === cleanup) pendingInquiryCleanup = null;
		} catch {
			// The same idempotent remove-fold is retried at terminal public events.
		}
	};

	/**
	 * Invalidate runtime-local decision state after a controller transition.
	 * Does not change controller lock/cycle accounting.
	 */
	const cancelManagedWait = (): void => {
		const wait = managedWait;
		managedWait = undefined;
		wait?.registration.cancel();
	};

	const clearOperationalPendingWork = (): void => {
		cancelManagedWait();
		const displayed = visiblePrivateDecision;
		const previousPublicationCycle = publicationCycle;
		publicationCycle += 1;
		failureRecoveryStreak = 0;
		pendingUnlockReview?.abort.abort();
		pendingUnlockReview = null;
		deferredReconsideration = undefined;
		const terminalDecision = pendingTerminalPublication?.active;
		pendingTerminalPublication = null;
		if (terminalDecision !== undefined) {
			retainInquiryCleanup(terminalDecision);
			retryInquiryCleanup();
		}
		const publication = pendingContinuationPublication;
		if (
			publication?.charged &&
			publication.publicationCycle === previousPublicationCycle &&
			publication.lifecycleGeneration === lifecycleGeneration &&
			owns(publication.active.claim) &&
			options.controllerHolder.controller === publication.controller &&
			(publication.confirmed === null || publication.confirmed() === false) &&
			publicationCycle === previousPublicationCycle + 1 &&
			options.controllerHolder.controller === publication.controller &&
			publication.controller.snapshot.attempt === publication.attempt &&
			!publication.controller.snapshot.decisionOpen
		) {
			publication.controller.rollbackValidContinue();
		}
		pendingContinuationPublication = null;
		localActivityGeneration += 1;
		if (activeDecision !== null) {
			retainInquiryCleanup(activeDecision);
			retryInquiryCleanup();
		}
		activeDecision = null;
		selfDecisionRun = { kind: "none" };
		if (manualCancellation === null) {
			suppressDecisionAbort = false;
			decisionAssistantToSplice = null;
		}
		capturedDecisionResponse = null;
		pendingFinalization = null;
		pendingContinuationPublication = null;
		retirePrivateProgress(displayed);
		// Human/abort unlock must not inherit automatic terminal publication intent.
		pendingUnlock = null;
		exhaustionEventPublished = false;
		exhaustionEventPublicationInFlight = false;
		observeAggregate();
	};

	const disableDomain = (): void => {
		if (domainFatal) return;
		const active = activeDecision;
		const quarantine =
			active !== null &&
			localAiBusy &&
			(active.dispatchPending || active.submitted);
		if (quarantine && active !== null) {
			quarantinedDecision = {
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
				inputObserved: active.submitted,
			};
		}
		if (active !== null) invalidateActiveDecision(true);
		domainFatal = true;
		domainReady = false;
		clearOperationalPendingWork();
		if (quarantine) {
			// The trigger turn already started. Abort it and retain both tool blocking
			// and assistant hiding until its agent lifecycle actually ends.
			suppressDecisionAbort = true;
			try {
				sessionContext?.abort();
			} catch {
				// Quarantine remains authoritative when host abort is unavailable.
			}
		}
	};

	const handleRuntimeDomainFailure = (): void => {
		const active = activeDecision;
		const shouldAbort =
			localAiBusy &&
			(quarantinedDecision !== null ||
				(active !== null && (active.dispatchPending || active.submitted)));
		invalidateActiveDecision(true);
		observeAggregate();
		if (!shouldAbort || suppressDecisionAbort) return;
		suppressDecisionAbort = true;
		try {
			sessionContext?.abort();
		} catch {
			// Quarantine remains authoritative when host abort is unavailable.
		}
	};

	const domainWrite = async (
		operation: () => Promise<void>,
	): Promise<boolean> => {
		if (!domainReady || domainFatal || options.processDomain === undefined)
			return false;
		try {
			await operation();
			return true;
		} catch {
			handleRuntimeDomainFailure();
			return false;
		}
	};

	/** Last live public Pi activity observation for this attachment. */
	const localIdle = (): boolean => !localAiBusy;
	/** Public queued-message signal present in every supported upstream Pi. */
	const hasPendingMessages = (): boolean =>
		sessionContext === null
			? false
			: probePiAgentState(sessionContext).pendingMessages;

	const spliceDecisionAssistant = (ctx: ExtensionContext): void => {
		const pending = decisionAssistantToSplice;
		decisionAssistantToSplice = null;
		if (pending === null) return;

		try {
			const spliceEntry = (options.pi as ExtensionAPI & Partial<SpliceEntryAPI>)
				.spliceEntry;
			if (typeof spliceEntry !== "function") return;
			const branch = ctx.sessionManager.getBranch();
			const entryId =
				pending.kind === "continuation"
					? findCancelledContinuationAssistantEntryId(
							branch,
							pending.exchangeId,
							pending.cycleId,
						)
					: findDecisionAssistantEntryId(
							branch,
							pending.exchangeId,
							pending.cycleId,
						);
			if (entryId !== null) spliceEntry.call(options.pi, entryId);
		} catch {
			// Tree cleanup is best effort and never replaces message clearing/folding.
		}
	};

	const recoverPreemptedDecisionAssistants = (ctx: ExtensionContext): void => {
		try {
			const spliceEntry = (options.pi as ExtensionAPI & Partial<SpliceEntryAPI>)
				.spliceEntry;
			if (typeof spliceEntry !== "function" || !probePiAgentState(ctx).idle)
				return;
			for (const entryId of findPreemptedDecisionAssistantEntryIds(
				ctx.sessionManager.getBranch(),
			)) {
				spliceEntry.call(options.pi, entryId);
			}
		} catch {
			// Resume recovery is best effort; context folding remains authoritative.
		}
	};

	const sameActivityGeneration = (
		left: ActivityGeneration | null,
		right: ActivityGeneration,
	): boolean =>
		left !== null &&
		left.domainEpoch === right.domainEpoch &&
		left.activityGeneration === right.activityGeneration &&
		left.ownershipGeneration === right.ownershipGeneration &&
		left.localActivityGeneration === right.localActivityGeneration;

	const selfRunFor = (active: ActiveDecision): boolean =>
		selfDecisionRun.kind !== "none" &&
		selfDecisionRun.exchangeId === active.exchangeId &&
		selfDecisionRun.cycleId === active.protocol.currentCycleId;

	/** Exact submitted decision or running continuation, excluding other cancellation paths. */
	const isCurrentWatchdogOwnedRun = (): boolean => {
		if (stopped || quarantinedDecision !== null || suppressDecisionAbort)
			return false;
		return (
			(activeDecision !== null &&
				!activeDecision.invalidated &&
				activeDecision.submitted &&
				owns(activeDecision.claim)) ||
			(watchdogOwnedRun?.phase === "running" &&
				!watchdogOwnedRun.cancelRequested &&
				owns(watchdogOwnedRun.claim))
		);
	};

	/**
	 * Local guard. Final-request authority itself rests on the accepted
	 * production seams: correlated-run matching plus the recorded batch
	 * identity at message_end, enforced with the fold/projection pipeline.
	 * External scheduling, authentic consumption metadata, and durable I/O
	 * remain explicit external assumptions, not local guarantees.
	 */
	const currentConsumedDecision = (): ActiveDecision | null => {
		const active = activeDecision;
		return !stopped &&
			active !== null &&
			!active.invalidated &&
			active.submitted &&
			quarantinedDecision === null &&
			owns(active.claim) &&
			(active.privateRun !== undefined
				? active.privateRun.completed &&
					active.privateRun.isCurrent?.() === true
				: active.contextConfirmed &&
					selfDecisionRun.kind === "confirmed" &&
					selfRunFor(active))
			? active
			: null;
	};

	const externalHubIdle = (): boolean => {
		const snapshot = options.hub.snapshot;
		const selfBusy =
			selfDecisionRun.kind !== "none" && attachment !== null && !localIdle();
		return (
			snapshot.main !== null && snapshot.busyCount - (selfBusy ? 1 : 0) === 0
		);
	};

	const allIdleForClaim = (claim: HubMainClaim): boolean =>
		owns(claim) &&
		externalHubIdle() &&
		domainIdle() &&
		(localIdle() || selfDecisionRun.kind !== "none") &&
		!hasPendingMessages() &&
		selfDecisionRun.kind !== "provisional";

	let observeAggregate = (): void => {};
	let readyGeneration: ActivityGeneration | null = null;
	let qualifyReady = (_generation: ActivityGeneration): void => {};
	const createGraceCoordinator = () =>
		createActivityGraceCoordinator({
			clock: {
				setTimeout: (callback, delayMs) => clock.setTimeout(callback, delayMs),
				clearTimeout: (handle) => clock.clearTimeout(handle),
				now,
			},
			onReady: (generation) => qualifyReady(generation),
		});
	let graceCoordinator = createGraceCoordinator();

	/**
	 * Defer an open decision because local Pi became busy (user input took over or
	 * an unrelated run started). Stay locked, close the decision window, consume
	 * no continue/invalid retry, append no error card, and recover after the next
	 * genuine agent_settled.
	 */
	const deferDecisionOnBusy = (
		active: ActiveDecision,
		cleanupOutcome?: "preempted",
		deferCleanupSend = false,
	): void => {
		if (active.invalidated || activeDecision !== active) return;
		const pending = pendingFinalization;
		// BUSY delays committing an already-consumed plan in its real window;
		// generation/ownership replacement still takes the invalidation path.
		if (
			cleanupOutcome === undefined &&
			(active.isReconsideration || active.privateRun?.completed === true) &&
			pending?.active === active &&
			pending.cycleId === active.protocol.currentCycleId &&
			pending.plan.outcome !== "ignored" &&
			currentConsumedDecision() === active &&
			activeGenerationCurrent(active) &&
			options.controllerHolder.controller?.snapshot.decisionOpen === true
		) {
			return;
		}
		active.privateRun?.abort.abort();
		// Do not preserve a phase across a lifecycle/currentness replacement.
		if (
			cleanupOutcome === "preempted" ||
			!activeGenerationCurrent(active) ||
			!owns(active.claim)
		) {
			deferredReconsideration = undefined;
		}
		if (pendingUnlockReview?.active === active) {
			pendingUnlockReview.abort.abort();
			pendingUnlockReview = null;
		}
		if (
			cleanupOutcome === undefined &&
			activeGenerationCurrent(active) &&
			owns(active.claim) &&
			active.isReconsideration &&
			active.challengedByReview !== undefined &&
			active.reconsiderationFeedback !== undefined &&
			deferredReconsideration === undefined
		) {
			// Controller count is consumed responses, not dispatched attempt ids.
			const controllerSnapshot = options.controllerHolder.controller?.snapshot;
			const sameWindow = controllerSnapshot?.decisionOpen === true;
			deferredReconsideration = {
				feedback: active.reconsiderationFeedback,
				rootExchangeId: active.logicalRootExchangeId,
				challengedBy: active.challengedByReview,
				claim: active.claim,
				resumeCycleId: sameWindow
					? controllerSnapshot.invalidDecisionAttempts + 1
					: active.protocol.currentCycleId,
				invalidAttempts: sameWindow
					? controllerSnapshot.invalidDecisionAttempts
					: 0,
				lastInvalidError: sameWindow
					? controllerSnapshot.lastInvalidDecisionError
					: null,
			};
		}
		if (
			cleanupOutcome === undefined &&
			active.contextConfirmed &&
			(active.submitted || selfRunFor(active))
		) {
			quarantinedDecision = {
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
				inputObserved: active.submitted,
			};
		}
		active.invalidated = true;
		retainInquiryCleanup(active, cleanupOutcome ?? "invalidated");
		if (!deferCleanupSend) retryInquiryCleanup();
		const controller = options.controllerHolder.controller;
		capturedDecisionResponse = null;
		pendingFinalization = null;
		retirePrivateProgress(active);
		if (controller !== null) {
			applyTransition(
				controller.invalidateDecision(active.decisionId),
				undefined,
				{
					claim: active.claim,
				},
			);
		}
		activeDecision = null;
		selfDecisionRun = { kind: "none" };
		localActivityGeneration += 1;
		observeAggregate();
		// suppressDecisionAbort is owned by the user-takeover input hook and is
		// intentionally not cleared here.
	};

	/**
	 * Atomically consume the suppression marker for the watchdog decision that user
	 * input preempted. True only once; afterwards the marker is clear so a later
	 * unrelated user abort is never suppressed.
	 */
	const consumeDecisionAbortSuppression = (): boolean => {
		if (!suppressDecisionAbort) return false;
		suppressDecisionAbort = false;
		return true;
	};

	const flushTaskPause = (ctx: ExtensionContext): void => {
		const pause = pendingTaskPause;
		if (pause === undefined || !isCurrentMain() || !ctx.isIdle()) return;
		pendingTaskPause = undefined;
		try {
			const branch = ctx.sessionManager.getBranch();
			const current = readTaskBranch(ctx.sessionManager, branch);
			const state = current.state;
			const boundary = branch.findIndex((entry) => entry.id === pause.leafId);
			if (
				state === null ||
				current.sessionId !== pause.sessionId ||
				current.recordId !== pause.recordId ||
				boundary < 0 ||
				branch
					.slice(boundary + 1)
					.some(
						(entry) =>
							entry.type === "message" && entry.message.role === "user",
					)
			)
				return;
			publishTaskState(options.pi, ctx, current, {
				...state,
				revision: state.revision + 1,
				disposition: "paused",
				reason: pause.reason,
			});
		} catch {
			// A history read failure must never delay the user's stop.
		}
	};

	const requestTaskPause = (ctx: ExtensionContext, reason: string): void => {
		try {
			const current = readTaskBranch(ctx.sessionManager);
			if (
				(current.state?.disposition !== "active" &&
					current.state?.disposition !== "waiting") ||
				current.recordId === null ||
				current.leafId === null
			)
				return;
			pendingTaskPause = {
				sessionId: current.sessionId,
				recordId: current.recordId,
				leafId: current.leafId,
				reason,
			};
			flushTaskPause(ctx);
		} catch {
			// Stop authority is independent of task history.
		}
	};

	const drainManagedWait = (): void => {
		const wait = managedWait;
		const ctx = sessionContext;
		if (
			wait === undefined ||
			ctx === null ||
			wait.recordId === null ||
			wait.result === undefined ||
			wait.dispatching
		)
			return;
		if (
			!owns(wait.claim) ||
			ctx.sessionManager.getSessionId() !== wait.sessionId ||
			currentController(wait.claim) !== wait.controller ||
			!wait.controller.snapshot.callbackSuspended
		) {
			cancelManagedWait();
			return;
		}
		if (!allIdleForClaim(wait.claim) || !ctx.isIdle() || hasPendingMessages())
			return;
		try {
			const position = readTaskBranch(ctx.sessionManager);
			const task = position.state;
			if (
				task === null ||
				position.recordId !== wait.recordId ||
				task.dependency?.runId !== wait.registration.run.runId ||
				task.dependency.repository.toLowerCase() !==
					wait.registration.run.repository.toLowerCase()
			) {
				cancelManagedWait();
				return;
			}
			const result = wait.result;
			if (
				result.kind === "terminal" &&
				(!sameGitHubRun(result.run, wait.registration.run) ||
					(wait.registration.run.expectedHeadSha !== undefined &&
						result.headSha.toLowerCase() !==
							wait.registration.run.expectedHeadSha.toLowerCase()))
			) {
				wait.result = {
					kind: "unavailable",
					reason: "The watcher did not return its bound GitHub Actions run.",
				};
				drainManagedWait();
				return;
			}
			if (result.kind === "unavailable") {
				requestTaskPause(
					ctx,
					`${result.reason} This task will not resume automatically.`,
				);
				if (managedWait !== wait || !owns(wait.claim)) return;
				const transition = wait.controller.unlock();
				clearOperationalPendingWork();
				applyTransition(transition, ctx, {
					claim: wait.claim,
					suppressNotify: true,
				});
				ctx.ui.notify(
					`${result.reason} Still open: ${task.remaining.join("; ")}`,
					"warning",
				);
				return;
			}
			if (task.disposition === "waiting") {
				wait.dispatching = true;
				const receipt = publishTaskState(options.pi, ctx, position, {
					...task,
					revision: task.revision + 1,
					// A durable CI result is not proof that Pi started the next turn.
					disposition: "paused",
					reason: `GitHub Actions run ${result.run.runId} finished: ${result.conclusion}. Resume has not been confirmed.`,
					ciResult: {
						headSha: result.headSha,
						success: result.conclusion === "success",
					},
				});
				wait.dispatching = false;
				if (receipt === null || managedWait !== wait || !owns(wait.claim))
					return;
				wait.recordId = receipt.recordId;
			}
			if (!allIdleForClaim(wait.claim) || !ctx.isIdle() || hasPendingMessages())
				return;
			wait.dispatching = true;
			options.pi.sendMessage(
				{
					customType: "pi-continue-watchdog:managed-ci-ready",
					display: false,
					content: `GitHub Actions ${result.run.repository} run ${result.run.runId} concluded ${result.conclusion}. Recheck the other outstanding deliverables before deciding the task is complete. This wake grants no new authority.`,
					details: {
						taskRecordId: wait.recordId,
						runId: result.run.runId,
						repository: result.run.repository,
					},
				},
				{ triggerTurn: true },
			);
			// One observation can disclose an idle, unconfirmed handoff. Do not
			// retry or expire a launch that Pi deferred until after settlement.
			setImmediate(() => {
				if (
					managedWait !== wait ||
					wait.started ||
					!owns(wait.claim) ||
					!ctx.isIdle()
				)
					return;
				try {
					const branch = readTaskBranch(ctx.sessionManager);
					if (
						branch.sessionId !== wait.sessionId ||
						branch.recordId !== wait.recordId
					)
						return;
					ctx.ui.notify(
						"CI finished, but Pi has not confirmed the resume. The task remains open.",
						"warning",
					);
				} catch {
					/* The durable task is still paused. */
				}
			});
		} catch {
			if (managedWait !== wait || !owns(wait.claim)) return;
			requestTaskPause(
				ctx,
				"The CI result could not be delivered to the current task.",
			);
			const transition = wait.controller.unlock();
			clearOperationalPendingWork();
			applyTransition(transition, ctx, {
				claim: wait.claim,
				suppressNotify: true,
			});
		}
	};

	const settleManagedWake = (ctx: ExtensionContext, aborted: boolean): void => {
		const wait = managedWait;
		if (wait === undefined || !wait.started) return;
		cancelManagedWait();
		if (
			aborted ||
			!owns(wait.claim) ||
			!ctx.isIdle() ||
			!wait.controller.snapshot.locked
		)
			return;
		try {
			const branch = readTaskBranch(ctx.sessionManager);
			const task = branch.state;
			if (
				branch.sessionId !== wait.sessionId ||
				branch.recordId !== wait.recordId ||
				task?.disposition !== "paused" ||
				task.ciResult === undefined
			)
				return;
			publishTaskState(options.pi, ctx, branch, {
				...task,
				revision: task.revision + 1,
				disposition: "active",
				reason: "Pi resumed after the GitHub Actions result.",
			});
		} catch {
			/* An unobservable branch cannot prove the resume. */
		}
	};

	const handleManualUnlock = (
		ctx: RuntimeContext,
		claim: HubMainClaim,
	): void => {
		if (!owns(claim)) return;
		requestTaskPause(ctx, "Automation paused by the user.");
		let target: CancellationTarget | null = null;
		const active = activeDecision;
		if (active?.privateRun !== undefined) {
			clearOperationalPendingWork();
			return;
		}
		if (active?.submitted && owns(active.claim)) {
			target = {
				kind: "decision",
				claim: active.claim,
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
			};
			active.invalidated = true;
			retainInquiryCleanup(active, "preempted");
			activeDecision = null;
		} else if (
			watchdogOwnedRun?.phase === "running" &&
			!watchdogOwnedRun.cancelRequested &&
			owns(watchdogOwnedRun.claim)
		) {
			target = {
				kind: "continuation",
				claim: watchdogOwnedRun.claim,
				exchangeId: watchdogOwnedRun.exchangeId,
				cycleId: watchdogOwnedRun.cycleId,
			};
			watchdogOwnedRun.cancelRequested = true;
		}
		clearOperationalPendingWork();
		if (target === null || !owns(target.claim)) return;
		manualCancellation = target;
		decisionAssistantToSplice = target;
		suppressDecisionAbort = true;
		try {
			ctx.abort();
		} catch {
			// The correlated cancellation target remains authoritative for cleanup.
		}
		retryInquiryCleanup();
	};

	const silentlyAbandonDecision = (): void => {
		// Unlock first so locked=false is authoritative, then clear runtime work.
		options.controllerHolder.controller?.unlock();
		clearOperationalPendingWork();
	};

	/**
	 * Explicitly reclaim main when the hub has none. Detach never auto-promotes;
	 * remaining attachments elect the deterministic preferred candidate here.
	 */
	const ensureMain = (): void => {
		if (stopped || attachment === null) return;
		if (options.hub.snapshot.main !== null) return;
		options.hub.reclaimMain(attachment);
	};

	let pendingUnlockReview: PendingUnlockReview | null = null;
	// A deferred reconsideration dispatch retains its semantic phase and
	// remaining format allowance. Valid pending publication stays in its
	// original consumed window; lifecycle replacement discards both.
	let deferredReconsideration:
		| {
				readonly feedback: string;
				readonly rootExchangeId: string;
				readonly challengedBy: UnlockReviewRecord;
				readonly claim: HubMainClaim;
				/** Cycle the resumed window re-enters at (retry same attempt). */
				readonly resumeCycleId: number;
				/** Already-charged invalid responses; restored after reopen. */
				readonly invalidAttempts: number;
				/** Last safe validator diagnostic for the deferred correction. */
				readonly lastInvalidError: string | null;
		  }
		| undefined;
	let pendingReconsiderationForOpen:
		| {
				readonly feedback: string;
				readonly rootExchangeId: string;
				readonly challengedBy: UnlockReviewRecord;
				readonly resumeCycleId?: number;
				readonly invalidAttempts?: number;
				readonly lastInvalidError?: string | null;
		  }
		| undefined;

	// A missing/incompatible service is reported once per runtime; other skips each time.
	let reviewUnavailableWarned = false;
	const warnReviewSkipped = (
		ctx: ExtensionContext,
		reason: string | undefined,
		stage?: UnlockReviewRecord["incompleteStage"] | "answered",
		bytes?: number,
	): void => {
		const missing = reason === "unavailable" || reason === "incompatible";
		if (missing && reviewUnavailableWarned) return;
		if (missing) reviewUnavailableWarned = true;
		try {
			ctx.ui.notify(
				missing
					? `Unlock review skipped: pi-llm-as-jev review service is ${reason}; no packet submitted.`
					: stage === "answered"
						? "Unlock reviewer answered: insufficient evidence to support or challenge the stated stop."
						: stage === "submitted"
							? `Unlock review returned no usable answer (${reason ?? "incomplete"}).`
							: bytes !== undefined
								? `Unlock review skipped: ${bytes} bytes exceeds the ${REVIEW_PACKET_ADMISSION_BYTES}-byte local limit; no packet submitted.`
								: `Unlock review skipped (${reason ?? "incomplete"}): no packet submitted.`,
				"warning",
			);
		} catch {
			// Non-TUI hosts may reject notify; the warning never gates the unlock.
		}
	};

	// Each check rereads the whole ancestry; disclose one unchanged gap set once.
	let reportedHistoryDiagnostic: string | undefined;
	const reportReviewHistory = (ctx: ExtensionContext): void => {
		try {
			const history = readReviewHistory(ctx.sessionManager);
			const claim = getMainClaim();
			if (
				history.diagnostic === undefined ||
				history.diagnostic === reportedHistoryDiagnostic ||
				claim === null ||
				!owns(claim)
			)
				return;
			// Diagnostics are emitted in record order; attribute the card to the first gap.
			const affected = history.records.find((record) =>
				history.diagnostic?.startsWith(
					`exchange ${record.exchangeId} attempt ${record.cycleId}:`,
				),
			);
			if (
				appendStatus({
					kind: "other-error",
					exchangeId: affected?.exchangeId ?? "recovery",
					cycleId: affected?.cycleId ?? 0,
					message:
						"Review history incomplete: some native records or source associations are unavailable.",
				})
			)
				reportedHistoryDiagnostic = history.diagnostic;
		} catch {
			// Diagnostic reads never restore authority or gate execution.
		}
	};

	/**
	 * Append one versioned review-association entry on the owning session.
	 * Optional persistence: failures disclose via bounded diagnostics and
	 * never relock, charge budget, or gate the outcome path.
	 */
	const appendUnlockReviewRecord = (
		recordCtx: ExtensionContext,
		record: UnlockReviewRecord,
	): void => {
		if (record.outcome === "incomplete")
			warnReviewSkipped(
				recordCtx,
				record.incompleteReason,
				record.incompleteStage,
				record.packetBytes,
			);
		else if (record.outcome === "abstained")
			warnReviewSkipped(recordCtx, undefined, "answered");
		try {
			options.pi.appendEntry<UnlockReviewRecord>(
				UNLOCK_REVIEW_ENTRY_TYPE,
				record,
			);
		} catch {
			try {
				appendStatus({
					kind: "other-error",
					exchangeId: record.exchangeId,
					cycleId: record.cycleId,
					message: "Unlock review history incomplete.",
				});
			} catch {
				// Diagnostics never gate execution.
			}
		}
	};

	/**
	 * Apply a settled service report to its pending review. Runs only inside
	 * deliverPending's guards: lifecycle invalidation aborts the in-flight
	 * request, and a stale settle that lands anyway cannot publish, relock,
	 * or charge the replacement cycle.
	 */
	const applyReviewOutcome = (
		ctx: ExtensionContext,
		state: PendingUnlockReview,
		projection: UnlockReviewProjection,
		report: UnlockReviewReport,
	): void => {
		const { active, cycleId, plan } = state;
		const recordBase = {
			version: 1 as const,
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			exchangeId: active.exchangeId,
			cycleId,
			...(report.backend === undefined ? {} : { backend: report.backend }),
			...(report.model === undefined ? {} : { model: report.model }),
			...(projection.sourceHeadId === null
				? {}
				: { sourceHeadId: projection.sourceHeadId }),
			...(projection.gaps.length === 0 ? {} : { gaps: projection.gaps.length }),
			...(report.usage === undefined ? {} : { usage: report.usage }),
			...(report.errorMessage === undefined
				? {}
				: { errorMessage: report.errorMessage }),
			...(report.contextOverflow === true ? { contextOverflow: true } : {}),
		};
		const pending = pendingFinalization;
		// Stale callback fence: the logical decision may have been replaced,
		// invalidated, or already committed. Only a still-current candidate
		// with the same pending finalization may proceed.
		if (
			pending === null ||
			pending.active !== active ||
			pending.cycleId !== cycleId ||
			active.invalidated ||
			currentConsumedDecision() !== active
		) {
			return;
		}
		pending.reviewSettled = true;
		if (report.outcome.kind === "challenged") {
			pending.reviewDisposition = "challenged";
			const record: UnlockReviewRecord = {
				...recordBase,
				outcome: "challenged",
			};
			openReconsideration(ctx, active, plan, record);
			return;
		}
		pending.reviewDisposition = report.outcome.kind;
		appendUnlockReviewRecord(ctx, {
			...recordBase,
			outcome: report.outcome.kind,
			...(report.outcome.kind === "incomplete"
				? {
						incompleteReason: report.outcome.reason,
						incompleteStage: report.outcome.stage,
					}
				: {}),
		});
		// The still-current original candidate proceeds through the unchanged
		// commit path; incomplete is recorded, never relabelled as approval.
		void deliverPending(ctx).then(() => {
			// This settlement runs detached from any agent_settled handler; the
			// terminal user-ready publication must be scheduled here or it waits
			// for the next external input/hub event.
			void maybePublishUserReady();
		});
	};

	/**
	 * A definite challenge supersedes the initial candidate without
	 * committing it and opens at most one separately owned reconsideration
	 * inquiry bound to the same logical decision.
	 */
	const openReconsideration = (
		ctx: ExtensionContext,
		active: ActiveDecision,
		plan: Extract<DecisionProtocolPlan, { readonly outcome: "unlock" }>,
		reviewRecord: UnlockReviewRecord,
	): void => {
		const claim = active.claim;
		const controller = options.controllerHolder.controller;
		if (
			controller === null ||
			!owns(claim) ||
			active.invalidated ||
			currentConsumedDecision() !== active
		)
			return;
		// The superseded initial candidate never commits. Close this decision
		// window without attempts, then begin the replacement inquiry under
		// the same lock cycle; only an accepted durable continuation may spend
		// continuation budget.
		pendingFinalization = null;
		// Capture the local generation before any external boundary: manual
		// unlock, takeover or restartLockCycle all run
		// clearOperationalPendingWork which bumps localActivityGeneration, so a
		// mismatch after the boundary proves this challenge is stale for the
		// replacement cycle.
		const challengeGeneration = localActivityGeneration;
		const reconsideration = {
			feedback: buildReconsiderationFeedback({
				action: "unlock",
				reasonType: plan.reasonType,
				reason: plan.reason,
			}),
			rootExchangeId: active.logicalRootExchangeId,
			challengedBy: reviewRecord,
		};
		// Retire the old phase BEFORE the reentrant fold dispatch: a user
		// takeover, manual unlock or lock-cycle restart inside sendMessage must
		// find no live review candidate and no usable challenge state. After the
		// boundary the exact fences are rechecked; ownership alone is not proof
		// the decision epoch survived.
		const fold = active.inquiry.cancel();
		active.invalidated = true;
		activeDecision = null;
		selfDecisionRun = { kind: "none" };
		if (fold !== null) {
			pendingInquiryCleanup = {
				...fold,
				details: {
					...fold.details,
					watchdogOutcome: "invalidated" as const,
				} as InquiryFoldMessage["details"],
			};
			retryInquiryCleanup();
		}
		// Exact post-boundary fences: a restartLockCycle or takeover fired from
		// the cleanup boundary must leave this stale challenge unable to open,
		// charge, publish or unlock on the replacement cycle.
		const liveController = options.controllerHolder.controller;
		const stillCurrent =
			liveController === controller &&
			owns(claim) &&
			!stopped &&
			isCurrentMain() &&
			liveController !== null &&
			// Any lifecycle replacement after the boundary bumps the local
			// generation; a mismatch strands the stale challenge.
			localActivityGeneration === challengeGeneration &&
			pendingFinalization === null &&
			activeDecision === null &&
			pendingUnlockReview === null;
		if (!stillCurrent) {
			// Old candidate never commits; the lock cycle stays under whatever
			// terminal state the boundary callback produced.
			return;
		}
		applyTransition(
			controller.invalidateDecision(active.decisionId),
			undefined,
			{ claim },
		);
		const transition = controller.beginDecision(now());
		if (!transition.applied) {
			// Cannot open the replacement inquiry: the superseded candidate is
			// never released; the lock cycle stays under existing accounting.
			silentlyAbandonDecision();
			return;
		}
		pendingReconsiderationForOpen = reconsideration;
		applyTransition(transition, undefined, { claim });
		pendingReconsiderationForOpen = undefined;
		const newActive: ActiveDecision | null =
			activeDecision as ActiveDecision | null;
		if (newActive !== null && owns(claim)) {
			const opened: ActiveDecision = newActive;
			appendUnlockReviewRecord(ctx, {
				...reviewRecord,
				reconsiderExchangeId: opened.exchangeId,
			});
		}
	};

	const sendDecisionPrompt = (
		active: ActiveDecision,
		cycleId: number,
		decisionPrompt: string,
		sendOptions?: { readonly deferOnBusy?: boolean },
	): boolean => {
		if (
			active.invalidated ||
			!activeGenerationCurrent(active) ||
			hasPendingMessages()
		)
			return false;
		if (!allIdleForClaim(active.claim)) {
			// A transactional re-ask caller rolls accounting back before deferring.
			if (sendOptions?.deferOnBusy !== false) deferDecisionOnBusy(active);
			return false;
		}

		if (!allIdleForClaim(active.claim)) {
			if (sendOptions?.deferOnBusy !== false) deferDecisionOnBusy(active);
			return false;
		}
		active.dispatchPending = true;
		active.submitted = false;
		const ctx = sessionContext;
		if (ctx !== null) reportReviewHistory(ctx);
		const review = (() => {
			if (ctx === null) return null;
			try {
				const view = buildReviewSourceView(
					ctx.sessionManager.buildContextEntries(),
				);
				// An empty evidence selection adds no model-facing supplement and
				// leaves the marker in its legacy shape; a failed projection takes
				// the same path so dispatch is never blocked by review data.
				if (view.selected.length === 0) return null;
				const metadata = createReviewSourceMetadata(view, {
					sessionId: ctx.sessionManager.getSessionId(),
					sessionFile: ctx.sessionManager.getSessionFile(),
				});
				return {
					prompt: `${decisionPrompt}\n\n${view.text}`,
					metadata,
					supplement: view.text,
				};
			} catch {
				if (owns(active.claim))
					appendStatus({
						kind: "other-error",
						exchangeId: active.exchangeId,
						cycleId,
						message:
							"Review source view unavailable; native conversation retained.",
					});
				return null;
			}
		})();
		// Diagnostic appends can be reentrant, just like other status effects.
		if (
			active.invalidated ||
			(ctx !== null && !probePiAgentState(ctx).idle) ||
			!activeGenerationCurrent(active) ||
			!allIdleForClaim(active.claim)
		) {
			active.dispatchPending = false;
			if (sendOptions?.deferOnBusy !== false) deferDecisionOnBusy(active);
			return false;
		}
		active.reviewMetadata = review?.metadata ?? null;
		try {
			options.pi.appendEntry<InquiryMarkerEntry>(INQUIRY_MARKER_ENTRY_TYPE, {
				version: 1,
				exchangeId: active.exchangeId,
				cycleId,
				...(review === null ? {} : { review: review.metadata }),
			});
			active.markerEntryId = null;
			active.promptEntryId = null;
			if (ctx !== null) {
				try {
					for (const entry of ctx.sessionManager.getBranch().toReversed()) {
						if (
							entry.type === "custom" &&
							entry.customType === INQUIRY_MARKER_ENTRY_TYPE
						) {
							const correlation = markerDetails(entry.data);
							if (
								correlation?.exchangeId !== active.exchangeId ||
								correlation.cycleId !== cycleId
							)
								continue;
							active.markerEntryId = entry.id;
							break;
						}
					}
				} catch {
					// Optional association id stays unresolved.
				}
			}
		} catch {
			try {
				ctx?.ui.notify("Private decision history incomplete.", "warning");
			} catch {
				/* Optional association must not gate file execution. */
			}
		}
		if (ctx === null)
			throw new Error("A private decision requires its owning session.");
		active.dispatchPending = false;
		void startPrivateDecision(active, ctx, review?.supplement ?? "");
		return true;
	};

	const startPrivateDecision = async (
		active: ActiveDecision,
		ctx: ExtensionContext,
		supplement: string,
	): Promise<void> => {
		const operation = active.privateRun;
		const controller = options.controllerHolder.controller;
		if (operation === undefined || controller === null) return;
		operation.started = true;
		const sourceSession = ctx.sessionManager.getSessionId();
		const sourceLeaf = ctx.sessionManager.getLeafId();
		let taskFrame: ReturnType<typeof captureTaskAssessmentFrame> | undefined;
		let taskRecordAtStart: string | null | undefined;
		let taskPrompt = "";
		try {
			taskFrame = captureTaskAssessmentFrame(ctx.sessionManager);
			taskRecordAtStart = taskFrame.position.recordId;
			taskPrompt = taskAssessmentPrompt(taskFrame);
		} catch {
			// No task can be recovered from an unavailable branch.
		}
		operation.taskPublicationCurrent = (): boolean => {
			if (taskRecordAtStart == null) return true;
			try {
				const session = sessionContext?.sessionManager;
				if (session?.getSessionId() !== sourceSession) return false;
				const branch = session.getBranch();
				return (
					branch.some((entry) => entry.id === sourceLeaf) &&
					readTaskBranch(session, branch).recordId === taskRecordAtStart
				);
			} catch {
				return false;
			}
		};
		const sourceModel =
			ctx.model === undefined
				? undefined
				: `${ctx.model.provider}/${ctx.model.id}`;
		const sourceThinking = options.pi.getThinkingLevel();
		const sourceCurrent = (): boolean => {
			if (
				sessionContext?.sessionManager.getSessionId() !== sourceSession ||
				sourceLeaf === null
			)
				return false;
			if (
				(ctx.model === undefined
					? undefined
					: `${ctx.model.provider}/${ctx.model.id}`) !== sourceModel ||
				options.pi.getThinkingLevel() !== sourceThinking
			)
				return false;
			const branch = ctx.sessionManager.getBranch();
			if (
				taskRecordAtStart !== undefined &&
				readTaskBranch(ctx.sessionManager, branch).recordId !==
					taskRecordAtStart
			)
				return false;
			const index = branch.findIndex((entry) => entry.id === sourceLeaf);
			// Context-excluded audit/usage metadata is not a new model source.
			return (
				index >= 0 &&
				branch
					.slice(index + 1)
					.every(
						(entry) =>
							(entry.type === "custom_message" &&
								entry.id === taskRecordAtStart) ||
							sessionEntryToContextMessages(entry).every(
								(message) => convertToLlm([message]).length === 0,
							),
					)
			);
		};
		const scopeCurrent = (): boolean =>
			!stopped &&
			activeDecision === active &&
			!active.invalidated &&
			!operation.abort.signal.aborted &&
			owns(active.claim) &&
			options.controllerHolder.controller === controller &&
			controller.snapshot.decisionOpen &&
			activeGenerationCurrent(active) &&
			sourceCurrent();
		const current = (): boolean =>
			scopeCurrent() && allIdleForClaim(active.claim);
		operation.isCurrent = () =>
			operation.completed ? scopeCurrent() : current();
		let historyWarned = false;
		const audit = (type: string, data: Record<string, unknown>): void => {
			try {
				options.pi.appendEntry(type, data);
			} catch {
				if (!historyWarned) {
					historyWarned = true;
					try {
						ctx.ui.notify("Private decision history incomplete.", "warning");
					} catch {
						/* Optional history never gates execution. */
					}
				}
			}
		};
		const planFor = (decision: ValidDecision): DecisionProtocolPlan =>
			decision.kind === "continue"
				? {
						outcome: "continue",
						cycleId: active.protocol.currentCycleId,
						reasonType: decision.reasonType,
						reason: decision.reason,
					}
				: {
						outcome: "unlock",
						cycleId: active.protocol.currentCycleId,
						reasonType: decision.reasonType,
						reason: decision.reason,
						callback: isWaitCallbackReasonType(decision.matchedReasonType),
					};
		const waitAtReviewBoundary = managedWait;
		let macro: UnlockReviewProjection | undefined;
		if (config.unlockReviewEnabled) {
			try {
				macro = buildUnlockReviewProjection(
					ctx.sessionManager.buildContextEntries(),
				);
			} catch {
				/* Incomplete review releases the current candidate. */
			}
		}
		let reviewFailure: WatchdogFailure["stage"] | undefined;
		let reviewDisposition:
			| "supported"
			| "challenged"
			| "abstained"
			| "incomplete"
			| undefined;
		try {
			if (!ctx.model)
				throw new Error("The main session has no selected model.");
			const retryEnabled = SettingsManager.create(
				ctx.cwd,
				options.agentDir ?? getAgentDir(),
				{ projectTrusted: ctx.isProjectTrusted() },
			).getRetryEnabled();
			privateRuntime ??= createWatchdogRuntime();
			const result = await (
				options.executePrivateDecision ?? runPrivateDecision
			)({
				runtime: privateRuntime,
				fork: {
					parent: ctx.sessionManager,
					parentProviderRegistry: ctx.modelRegistry,
					cwd: ctx.cwd,
					retryPolicy: retryEnabled ? "native" : "disabled",
					// Only the child is capped; sourceCurrent() keeps the main level.
					// Cache-sensitive models inherit: lowering would re-bill the prefix.
					model: `${ctx.model.provider}/${ctx.model.id}:${capThinkingLevel(
						options.pi.getThinkingLevel(),
						skipsThinkingCap(ctx.model, config.decisionThinkingCapExclude)
							? "inherit"
							: config.decisionThinkingCap,
					)}`,
					signal: operation.abort.signal,
					projectContext: (messages) => foldDecisionContext(messages),
				},
				reasonTypes: config.reasonTypes,
				continueReasonTypes: config.continueReasonTypes,
				assessImplicitTask: taskPrompt !== "",
				signal: operation.abort.signal,
				isCurrent: current,
				prompt: (file, feedback) =>
					buildDecisionFilePrompt(
						config.decisionPrompt,
						config.reasonTypes,
						config.continueReasonTypes,
						file,
					) +
					(supplement ? `\n\n${supplement}` : "") +
					taskPrompt +
					(feedback ? `\n\n${feedback}` : ""),
				correction: (error, file, rejection) =>
					buildDecisionFileReaskPrompt(
						config.decisionPrompt,
						config.reasonTypes,
						config.continueReasonTypes,
						file,
						error,
						rejection,
					),
				onProgress: (progress) => {
					if (current()) observePrivateProgress(active, progress);
				},
				onStarted: ({ inquiry, sessionId }) => {
					if (!current()) return;
					if (
						(operation.sessionId !== undefined &&
							operation.sessionId !== sessionId) ||
						(inquiry === "initial" && operation.inquiry !== undefined) ||
						(inquiry === "reconsideration" && operation.inquiry !== "initial")
					) {
						deferDecisionOnBusy(active);
						return;
					}
					operation.sessionId = sessionId;
					operation.inquiry = inquiry;
					active.isReconsideration = inquiry === "reconsideration";
					active.submitted = true;
					controller.restoreInvalidDecisionAttempts(active.decisionId, 0, null);
					audit("pi-continue-watchdog:private-decision", {
						version: 1,
						exchangeId: active.exchangeId,
						childSessionId: sessionId,
						cycleId: active.protocol.currentCycleId,
						inquiry,
						phase: "started",
						sourceView: supplement,
						...(active.reviewMetadata === null
							? {}
							: { review: active.reviewMetadata }),
					});
				},
				onResponse: (observation) => {
					if (!current()) return;
					if (
						observation.sessionId !== operation.sessionId ||
						observation.inquiry !== operation.inquiry
					) {
						deferDecisionOnBusy(active);
						return;
					}
					if (observation.outcome.kind === "invalid" && observation.attempt < 3)
						controller.restoreInvalidDecisionAttempts(
							active.decisionId,
							observation.attempt,
							observation.outcome.error,
						);
					audit("pi-continue-watchdog:private-response", {
						version: 1,
						exchangeId: active.exchangeId,
						cycleId: active.protocol.currentCycleId,
						...observation,
					});
				},
				review: config.unlockReviewEnabled
					? async (candidate) => {
							if (!current() || candidate.kind !== "unlock") return undefined;
							const discovery =
								options.reviewService !== undefined
									? {
											status: "available" as const,
											service: options.reviewService,
										}
									: discoverUnlockReviewService();
							const base = {
								version: 1,
								projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
								exchangeId: active.exchangeId,
								cycleId: active.protocol.currentCycleId,
								childSessionId: operation.sessionId,
							};
							if (discovery.status !== "available" || macro === undefined) {
								const reason =
									discovery.status === "available" ? "error" : discovery.status;
								reviewDisposition = "incomplete";
								reviewFailure = "review-not-submitted";
								warnReviewSkipped(ctx, reason);
								audit(UNLOCK_REVIEW_ENTRY_TYPE, {
									...base,
									outcome: "incomplete",
									incompleteReason: reason,
									incompleteStage: "not-submitted",
								});
								return undefined;
							}
							const plan = planFor(candidate);
							if (plan.outcome !== "unlock") return undefined;
							const state: PendingUnlockReview = {
								active,
								cycleId: active.protocol.currentCycleId,
								plan,
								abort: operation.abort,
								settled: false,
							};
							pendingUnlockReview = state;
							observePrivateProgress(active, { stage: "reviewing" });
							const proposal = {
								action: "unlock" as const,
								reasonType: candidate.reasonType,
								reason: candidate.reason,
							};
							const assessment = candidate.taskAssessment;
							const frame = taskFrame;
							const previous = frame?.position.state;
							const inScope =
								frame !== undefined &&
								(previous?.disposition === "active" ||
									previous?.disposition === "waiting" ||
									(assessment?.scope === "track" && frame.inputs.length !== 0));
							const dependency = assessment?.dependency ?? previous?.dependency;
							const verifiedWake =
								dependency !== undefined &&
								waitAtReviewBoundary !== undefined &&
								managedWait === waitAtReviewBoundary &&
								waitAtReviewBoundary.controller.snapshot.callbackSuspended &&
								waitAtReviewBoundary.sessionId === frame?.position.sessionId &&
								waitAtReviewBoundary.recordId === frame?.position.recordId &&
								waitAtReviewBoundary.registration.run.runId ===
									dependency.runId &&
								waitAtReviewBoundary.registration.run.repository.toLowerCase() ===
									dependency.repository.toLowerCase();
							const packet = buildReviewPacket(
								macro,
								proposal,
								inScope
									? {
											authorityEntryIds: [
												...new Set([
													...(previous?.sourceEntryIds ?? []),
													...frame.inputs.map((entry) => entry.id),
												]),
											],
											inputEntryIds: frame.inputs.map((entry) => entry.id),
											outstandingBefore: previous?.remaining ?? [],
											remainingClaim:
												assessment?.remaining ?? previous?.remaining ?? [],
											constraints:
												assessment?.constraints ?? previous?.constraints ?? [],
											evidenceEntryIds: assessment?.evidence ?? [],
											proposedCoverage: assessment?.verified ?? [],
											dependency,
											wake: {
												registered: verifiedWake,
												detail: verifiedWake
													? "Matching managed wait registered at the review boundary."
													: "No matching host-verified registration at the review boundary; other wakes are unknown.",
											},
										}
									: undefined,
							);
							const report: UnlockReviewReport =
								packet.kind === "inadmissible"
									? {
											outcome: {
												kind: "incomplete",
												reason: packet.reason,
												stage: "not-submitted",
											},
										}
									: await runUnlockReview(
											discovery.service,
											packet.request,
											operation.abort.signal,
										);
							state.settled = true;
							if (pendingUnlockReview === state) pendingUnlockReview = null;
							if (!current()) return undefined;
							reviewDisposition = report.outcome.kind;
							if (report.outcome.kind === "abstained") {
								reviewFailure = "review-insufficient-evidence";
								warnReviewSkipped(ctx, undefined, "answered");
							}
							if (report.outcome.kind === "incomplete") {
								reviewFailure =
									report.outcome.stage === "not-submitted"
										? "review-not-submitted"
										: "review-no-answer";
								warnReviewSkipped(
									ctx,
									report.outcome.reason,
									report.outcome.stage,
									packet.kind === "inadmissible" ? packet.bytes : undefined,
								);
							}
							audit(UNLOCK_REVIEW_ENTRY_TYPE, {
								...base,
								outcome: reviewDisposition,
								...(report.outcome.kind === "incomplete"
									? {
											incompleteReason: report.outcome.reason,
											incompleteStage: report.outcome.stage,
										}
									: {}),
								...(packet.kind === "inadmissible" && packet.bytes !== undefined
									? {
											packetBytes: packet.bytes,
											packetLimitBytes: REVIEW_PACKET_ADMISSION_BYTES,
										}
									: {}),
								backend: report.backend,
								model: report.model,
								usage: report.usage,
								...(report.contextOverflow === true
									? { contextOverflow: true }
									: {}),
							});
							return report.outcome.kind === "challenged"
								? `An independent reviewer challenged your previous unlock (${candidate.reasonType}: ${candidate.reason}). The reviewer's challenge is an opinion, not new evidence or a user decision; it may be wrong. Recheck the original permitted facts, then write the replacement result under the same file contract. The reviewer does not choose your action.`
								: undefined;
						}
					: undefined,
			});
			operation.drained = true;
			if (!scopeCurrent()) {
				if (
					activeDecision === active &&
					!active.invalidated &&
					owns(active.claim)
				)
					deferDecisionOnBusy(active);
				return;
			}
			if (result.kind === "cancelled") {
				deferDecisionOnBusy(active);
				return;
			}
			if (result.kind === "execution-error") {
				if (!active.submitted || result.sessionId !== operation.sessionId)
					throw new Error("Private decision execution failed.");
				notifyPrivateFailureEvidence(
					ctx,
					"failed: the private decision inquiry ended in an execution error.",
					result.session,
				);
				if (!scopeCurrent()) return;
				operation.completed = true;
				const cycleId = active.protocol.currentCycleId;
				const before = taskFrame?.position.state;
				pendingFinalization = {
					active,
					cycleId,
					plan: { outcome: "ignored" },
					failure: {
						stage: "private-execution",
						remaining: before?.disposition === "active" ? before.remaining : [],
					},
				};
				await deliverPending(ctx);
				return;
			}
			if (
				!active.submitted ||
				result.sessionId !== operation.sessionId ||
				result.reconsidered !== (operation.inquiry === "reconsideration")
			)
				throw new Error("Private decision owner mismatch.");
			operation.completed = true;
			let plan: DecisionProtocolPlan;
			let draft: ReturnType<typeof draftImplicitTask> = null;
			if (result.kind === "decision-failed") {
				controller.restoreInvalidDecisionAttempts(
					active.decisionId,
					2,
					result.error,
				);
				plan = {
					outcome: "invalid",
					cycleId: active.protocol.currentCycleId,
					error: result.error,
				};
			} else {
				const validation = validateDecisionArguments(
					{
						action: result.decision.kind,
						reason_type: result.decision.matchedReasonType,
						reason_content: result.decision.reason,
					},
					config.reasonTypes,
					config.continueReasonTypes,
				);
				if (!validation.valid)
					throw new Error(
						"The private decision no longer satisfies the active reason policy.",
					);
				plan = planFor(validation.decision);
				if (
					taskFrame !== undefined &&
					result.decision.taskAssessment !== undefined
				) {
					const assessment = result.decision.taskAssessment;
					const previous = taskFrame.position.state;
					const run = previous?.dependency;
					const ci = previous?.ciResult;
					const needsMainCheck =
						plan.outcome === "unlock" &&
						plan.reasonType === "JOB_DONE" &&
						ci?.success &&
						run !== undefined &&
						ctx.isProjectTrusted() &&
						(assessment.dependency === undefined ||
							sameGitHubRun(assessment.dependency, run)) &&
						assessment.verified.some(
							({ deliverable }) =>
								isMainBranchObligation(deliverable) &&
								previous?.remaining.includes(deliverable),
						);
					const mainVerified = needsMainCheck
						? await verifyMainAtGitHubRun(
								options.pi,
								run,
								ci.headSha,
								ctx.cwd,
								operation.abort.signal,
							)
						: false;
					if (!scopeCurrent()) {
						if (
							activeDecision === active &&
							!active.invalidated &&
							owns(active.claim)
						)
							deferDecisionOnBusy(active);
						return;
					}
					draft = draftImplicitTask(
						taskFrame,
						assessment,
						reviewDisposition === "supported",
						mainVerified,
					);
				}
			}
			const previousTask = taskFrame?.position.state;
			const openTask =
				previousTask?.disposition === "active" ||
				previousTask?.disposition === "waiting";
			let taskPauseNotice: string | undefined;
			if (
				draft === null &&
				result.kind === "decision" &&
				openTask &&
				result.decision.taskAssessment?.scope !== "unchanged"
			) {
				taskPauseNotice = "The next task scope could not be verified.";
				draft = {
					...previousTask,
					revision: previousTask.revision + 1,
					disposition: "paused",
					reason: taskPauseNotice,
				};
			}
			const task =
				draft ??
				(openTask
					? { ...previousTask, revision: previousTask.revision + 1 }
					: null);
			const explicitScopeStop =
				(task ?? previousTask)?.disposition === "paused" ||
				task?.disposition === "cancelled";
			let watchForTask: ManagedWait | undefined;
			let externalCheckBlocked = false;
			if (
				task !== null &&
				!explicitScopeStop &&
				plan.outcome === "unlock" &&
				task.dependency !== undefined &&
				task.ciResult === undefined &&
				plan.reasonType !== "WAIT_USER" &&
				taskFrame !== undefined &&
				ctx.isProjectTrusted() &&
				config.reasonTypes.some(isWaitCallbackReasonType)
			) {
				const runEvidence = captureTaskRunEvidence(
					ctx.sessionManager,
					taskFrame,
				);
				const run = await bindObservedGitHubRun(
					options.pi,
					task.dependency,
					runEvidence,
					ctx.cwd,
					operation.abort.signal,
				);
				const canVerify = config.continueReasonTypes.some(
					(item) => item.toUpperCase() === "VERIFYING",
				);
				const related =
					run !== null && current() && canVerify && task.remaining.length > 1
						? await inspectRelatedGitHubRuns(
								options.pi,
								run,
								runEvidence.latestReport,
								task.queriedRunIds ?? [],
								ctx.cwd,
								operation.abort.signal,
							)
						: null;
				const registered =
					run === null || related !== null || !current()
						? undefined
						: await (options.watchGitHubRun ?? watchGitHubRun)(
								options.pi,
								run,
								ctx.cwd,
								operation.abort.signal,
							);
				const mismatched =
					run !== null &&
					registered !== undefined &&
					registered.kind !== "unavailable" &&
					(!sameGitHubRun(run, registered.run) ||
						(run.expectedHeadSha !== undefined &&
							(registered.kind === "terminal"
								? registered.headSha
								: registered.run.expectedHeadSha
							)?.toLowerCase() !== run.expectedHeadSha.toLowerCase()));
				if (mismatched && registered?.kind === "watching") registered.cancel();
				const registration = mismatched ? undefined : registered;
				if (!current()) {
					if (registration?.kind === "watching") registration.cancel();
					if (
						activeDecision === active &&
						!active.invalidated &&
						owns(active.claim)
					)
						deferDecisionOnBusy(active);
					return;
				}
				if (related?.kind === "checked") {
					const reason = `Inspected related GitHub Actions runs (${related.summary}). Verify the remaining authorized work before waiting.`;
					plan = {
						outcome: "continue",
						cycleId: plan.cycleId,
						reasonType: "VERIFYING",
						reason,
					};
					draft = {
						...task,
						disposition: "active",
						reason,
						queriedRunIds: [
							...new Set([...(task.queriedRunIds ?? []), ...related.runIds]),
						],
						...(related.primaryResult === undefined
							? {}
							: {
									ciResult: {
										headSha: related.primaryResult.headSha,
										success: related.primaryResult.conclusion === "success",
									},
								}),
					};
				} else if (registration?.kind === "watching") {
					const wait: ManagedWait = {
						claim: active.claim,
						controller,
						sessionId: sourceSession,
						registration,
						recordId: null,
						dispatching: false,
					};
					managedWait = wait;
					watchForTask = wait;
					const remember = (
						observation: NonNullable<ManagedWait["result"]>,
					): void => {
						if (managedWait !== wait) return;
						wait.result = observation;
						drainManagedWait();
					};
					void registration.completion.then(remember, () =>
						remember({
							kind: "unavailable",
							reason: "The watcher failed to deliver its run result.",
						}),
					);
					const reason = `Waiting for GitHub Actions ${registration.run.repository} run ${registration.run.runId}.`;
					plan = {
						...plan,
						reasonType: "WAIT_CALLBACK",
						reason,
						callback: true,
					};
					draft = { ...task, disposition: "waiting", reason };
				} else if (registration?.kind === "terminal" && canVerify) {
					const reason = `GitHub Actions run ${registration.run.runId} already concluded ${registration.conclusion}; verify the remaining work.`;
					plan = {
						outcome: "continue",
						cycleId: plan.cycleId,
						reasonType: "VERIFYING",
						reason,
					};
					draft = {
						...task,
						disposition: "active",
						reason,
						ciResult: {
							headSha: registration.headSha,
							success: registration.conclusion === "success",
						},
					};
				} else {
					externalCheckBlocked =
						related?.kind === "unavailable" ||
						registration?.kind === "unavailable" ||
						mismatched;
					const missing =
						related?.kind === "unavailable"
							? related.reason
							: registration?.kind === "unavailable"
								? registration.reason
								: run === null
									? "Cannot verify the exact GitHub Actions run from authorized branch evidence. Supply the exact run URL or an attributable run result."
									: mismatched
										? "The watcher returned a different run or revision. Verify the exact intended run before resuming."
										: "The run result did not establish a safe automatic next step. Verify the remaining work before resuming.";
					taskPauseNotice = `${missing} This task will not resume automatically.`;
					draft = { ...task, disposition: "paused", reason: taskPauseNotice };
				}
			}
			if (
				watchForTask === undefined &&
				taskPauseNotice === undefined &&
				task !== null &&
				!explicitScopeStop &&
				plan.outcome === "unlock"
			) {
				const acceptsReview =
					!config.unlockReviewEnabled ||
					reviewDisposition === "supported" ||
					(reviewDisposition === "challenged" && result.reconsidered);
				if (plan.callback) {
					// Managed waits need an owned registration, not the model's promise.
					taskPauseNotice =
						"No current verified dependency is available to register a wake. Identify the exact dependency or resume the remaining authorized work manually.";
					draft = { ...task, disposition: "paused", reason: taskPauseNotice };
				} else if (plan.reasonType === "JOB_DONE") {
					if (
						task.remaining.length !== 0 ||
						draft === null ||
						task.evidenceEntryIds.length === 0 ||
						(task.dependency !== undefined &&
							task.ciResult?.success !== true) ||
						(!openTask && reviewDisposition !== "supported") ||
						!acceptsReview
					) {
						taskPauseNotice =
							"Completion is unverified. The task remains open.";
						draft = {
							...task,
							remaining:
								task.remaining.length > 0 && acceptsReview
									? task.remaining
									: taskFrame
										? [
												...new Set([
													...unresolvedTaskScope(taskFrame),
													...task.remaining,
												]),
											]
										: task.remaining,
							disposition: "paused",
							reason: taskPauseNotice,
						};
					} else {
						draft = { ...task, disposition: "completed", reason: plan.reason };
					}
				} else {
					draft = { ...task, disposition: "paused", reason: plan.reason };
				}
			} else if (
				task !== null &&
				!explicitScopeStop &&
				plan.outcome === "invalid"
			) {
				draft = {
					...task,
					disposition: "paused",
					reason: "The private decision did not settle with a valid outcome.",
				};
			}
			const taskDraft = draft;
			const failureStage =
				result.kind === "decision-failed"
					? "private-format"
					: plan.outcome === "unlock" &&
							(plan.reasonType === "JOB_DONE" || plan.callback) &&
							watchForTask === undefined &&
							!externalCheckBlocked
						? reviewFailure
						: undefined;
			const remaining =
				previousTask?.disposition === "active" ? previousTask.remaining : [];
			pendingFinalization = {
				active,
				...(!explicitScopeStop &&
				failureStage !== undefined &&
				remaining.length > 0
					? { failure: { stage: failureStage, remaining } }
					: {}),
				cycleId: active.protocol.currentCycleId,
				plan,
				reconsidered: result.reconsidered,
				reviewSettled: true,
				reviewDisposition,
				session: result.session,
				taskScopeStopped: explicitScopeStop || taskPauseNotice !== undefined,
				taskPauseNotice:
					taskPauseNotice === undefined ||
					taskDraft === null ||
					taskDraft.remaining.length === 0
						? taskPauseNotice
						: `${taskPauseNotice}\nStill open: ${taskDraft.remaining.join("; ")}`,
				...(taskDraft === null
					? {}
					: {
							applyTaskSnapshot: () => {
								const before = readTaskBranch(ctx.sessionManager);
								if (before.recordId !== taskRecordAtStart) return false;
								const receipt = publishTaskState(
									options.pi,
									ctx,
									before,
									taskDraft,
								);
								if (receipt === null) {
									if (
										watchForTask !== undefined &&
										managedWait === watchForTask
									)
										cancelManagedWait();
									return false;
								}
								taskRecordAtStart = receipt.recordId;
								if (watchForTask !== undefined)
									watchForTask.recordId = receipt.recordId;
								return true;
							},
						}),
			};
			await deliverPending(ctx);
			drainManagedWait();
			await maybePublishUserReady();
		} catch {
			if (activeDecision !== active || !owns(active.claim)) return;
			appendStatus({
				kind: "other-error",
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
				message: "Private decision execution failed; no outcome was accepted.",
			});
			silentlyAbandonDecision();
		} finally {
			operation.drained = true;
			if (
				operation.abort.signal.aborted ||
				active.invalidated ||
				!privateProgressVisible(active) ||
				(activeDecision !== active &&
					pendingFinalization?.active !== active &&
					pendingContinuationPublication?.active !== active &&
					pendingTerminalPublication?.active !== active)
			) {
				finishPrivateProgress(active);
			}
		}
	};

	const openDecision = (
		decisionId: number,
		reconsideration?: {
			readonly feedback: string;
			readonly rootExchangeId: string;
			readonly challengedBy: UnlockReviewRecord;
			readonly resumeCycleId?: number;
			readonly invalidAttempts?: number;
			readonly lastInvalidError?: string | null;
		},
	): void => {
		// Exact claim fence for this open attempt — not a live re-lookup later.
		const claim = getMainClaim();
		const controller = currentController(claim);
		if (claim === null || controller === null || !owns(claim)) {
			silentlyAbandonDecision();
			return;
		}
		const stillOwns = (): boolean => owns(claim);

		// A deferred semantic reconsideration resumes the same phase through
		// any open path — busy dispatch, correction or final-publication
		// deferral all re-enter here with no explicit reconsideration arg.
		// Lifecycle replacement has already cleared deferredReconsideration.
		if (
			reconsideration === undefined &&
			deferredReconsideration !== undefined
		) {
			const deferred = deferredReconsideration;
			deferredReconsideration = undefined;
			if (
				deferred.claim.attachmentId === claim.attachmentId &&
				deferred.claim.generation === claim.generation &&
				owns(claim) &&
				controller === options.controllerHolder.controller
			) {
				reconsideration = {
					feedback: deferred.feedback,
					rootExchangeId: deferred.rootExchangeId,
					challengedBy: deferred.challengedBy,
					resumeCycleId: deferred.resumeCycleId,
					invalidAttempts: deferred.invalidAttempts,
					lastInvalidError: deferred.lastInvalidError,
				};
			}
		}

		// Keep ordinary active tools and system prompt unchanged. Decision answers
		// are final function-call text, not temporary decision tools.
		// Both inquiry kinds share the same fixed protocol guidance; a
		// reconsideration only appends discrete challenge feedback after the
		// unchanged reason lists, field limits and assessment/delivery rules.
		const decisionPrompt =
			buildDecisionPrompt(
				config.decisionPrompt,
				config.reasonTypes,
				config.continueReasonTypes,
			) +
			(reconsideration === undefined ? "" : `\n\n${reconsideration.feedback}`);
		const domainFence = options.processDomain?.snapshot.fence ?? {
			domainEpoch: "local",
			activityGeneration: 0n,
		};
		const exchangeId = createExchangeId();
		const protocol = createDecisionProtocolSession({
			controller,
			decisionId,
			decisionPrompt,
			reasonTypes: config.reasonTypes,
			continueReasonTypes: config.continueReasonTypes,
			...(reconsideration?.resumeCycleId === undefined
				? {}
				: {
						initialCycleId: reconsideration.resumeCycleId,
						invalidAttempts: reconsideration.invalidAttempts,
						lastInvalidError: reconsideration.lastInvalidError,
					}),
		});
		const active: ActiveDecision = {
			decisionId,
			exchangeId,
			claim,
			domainFence,
			privateRun: {
				abort: new AbortController(),
				completed: false,
				started: false,
				drained: false,
				progress: {
					admittedAt: elapsedNow(),
					lifecycle: lifecycleGeneration,
					ownerSessionId: sessionContext?.sessionManager.getSessionId() ?? "",
					stage: "preparing",
				},
			},
			inquiry: createInquiryRuntime(DECISION_INQUIRY_NAMESPACE, {
				inquiryId: exchangeId,
			}).attempt(protocol.currentCycleId),
			aggregateGeneration: readyGeneration ??
				graceCoordinator.snapshot.generation ?? {
					domainEpoch: domainFence.domainEpoch,
					activityGeneration: domainFence.activityGeneration,
					ownershipGeneration: claim.generation,
					localActivityGeneration,
				},
			invalidated: false,
			dispatchPending: false,
			submitted: false,
			reviewMetadata: null,
			markerEntryId: null,
			promptEntryId: null,
			contextConfirmed: false,
			responseToolCallIds: new Set<string>(),
			stagedResult: null,
			logicalRootExchangeId: reconsideration?.rootExchangeId ?? exchangeId,
			isReconsideration: reconsideration !== undefined,
			...(reconsideration === undefined
				? {}
				: {
						challengedByReview: reconsideration.challengedBy,
						reconsiderationFeedback: reconsideration.feedback,
					}),
			protocol,
		};
		activeDecision = active;
		admitPrivateProgress(active);
		try {
			if (!stillOwns()) {
				silentlyAbandonDecision();
				return;
			}
			if (!allIdleForClaim(claim)) {
				deferDecisionOnBusy(active);
				return;
			}
			if (!allIdleForClaim(claim)) {
				deferDecisionOnBusy(active);
				return;
			}
			sendDecisionPrompt(
				active,
				active.protocol.currentCycleId,
				reconsideration?.lastInvalidError == null
					? decisionPrompt
					: buildDecisionReaskPrompt(
							decisionPrompt,
							reconsideration.lastInvalidError,
						),
			);
			// A demotion that lands during/after send must not leave a live exchange.
			if (!stillOwns()) {
				silentlyAbandonDecision();
			}
		} catch (error) {
			if (stillOwns() && localIdle()) {
				appendStatus({
					kind: "other-error",
					exchangeId: active.exchangeId,
					cycleId: active.protocol.currentCycleId,
					message: originalErrorMessage(error),
				});
			}
			silentlyAbandonDecision();
		}
	};

	const applyEffect = (
		effect: Exclude<ControllerEffect, { kind: "notify" }>,
		_ctx?: RuntimeContext,
	): void => {
		if (currentController() === null) return;
		switch (effect.kind) {
			case "openDecisionWindow":
				openDecision(effect.decisionId, pendingReconsiderationForOpen);
				break;
			case "restoreDecisionTools":
				// Historical effect name: closes the decision window; no tool swap.
				if (activeDecision?.decisionId === effect.decisionId) {
					activeDecision = null;
					capturedDecisionResponse = null;
					pendingFinalization = null;
				}
				break;
			case "reaskDecision":
			case "decisionFailed":
				// Final decision effects are delivered only after agent_settled.
				break;
		}
	};

	const applyTransition = (
		transition: ControllerTransition,
		ctx?: RuntimeContext,
		applyOptions?: {
			readonly suppressNotify?: boolean;
			readonly claim?: HubMainClaim;
		},
	): ActiveDecision | null => {
		const claim = applyOptions?.claim ?? getMainClaim();
		if (claim === null || !options.hub.isCurrentMain(claim)) return null;
		let opened: ActiveDecision | null = null;
		for (const effect of transition.effects) {
			if (!options.hub.isCurrentMain(claim)) return opened;
			if (effect.kind === "notify") {
				if (!applyOptions?.suppressNotify && ctx !== undefined) {
					ctx.ui.notify(
						effect.notification === "locked"
							? "Continue watchdog locked"
							: "Continue watchdog unlocked",
					);
				}
				continue;
			}
			if (effect.kind === "openDecisionWindow") {
				openDecision(effect.decisionId, pendingReconsiderationForOpen);
				opened = activeDecision;
			} else {
				applyEffect(effect, ctx);
			}
		}
		if (transition.applied) {
			localActivityGeneration += 1;
			observeAggregate();
		}
		const latestGeneration = graceCoordinator.snapshot.generation;
		if (opened !== null && latestGeneration !== null) {
			opened.aggregateGeneration = latestGeneration;
		}
		return opened;
	};

	const getTriggerStatus = (): WatchdogTriggerStatus => {
		const claim = getMainClaim();
		const controller = currentController(claim);
		const controllerSnapshot = controller?.snapshot;
		const domain = options.processDomain?.snapshot;
		const pendingMessages = hasPendingMessages();
		let blocker: WatchdogTriggerBlocker | null = null;
		if (claim === null || !owns(claim)) blocker = "not-main";
		else if (!configReady || controllerSnapshot === undefined)
			blocker = "config-loading";
		else if (!controllerSnapshot.locked) blocker = "unlocked";
		else if (controllerSnapshot.callbackSuspended)
			blocker = "callback-suspended";
		else if (controllerSnapshot.exhausted) blocker = "exhausted";
		else if (controllerSnapshot.decisionFailed) blocker = "decision-failed";
		else if (
			pendingFinalization !== null ||
			pendingContinuationPublication?.confirmed === null
		)
			blocker = "decision-finalizing";
		else if (
			controllerSnapshot.decisionOpen ||
			activeDecision !== null ||
			selfDecisionRun.kind !== "none"
		)
			blocker = "decision-open";
		else if (pendingMessages) blocker = "pending-messages";
		else if (!localIdle()) blocker = "local-agent-busy";
		else if (!externalHubIdle() || domain?.allIdle === false)
			blocker = "observable-agent-busy";

		const grace = graceCoordinator.snapshot;
		return {
			main: claim !== null && owns(claim),
			locked: controllerSnapshot?.locked ?? null,
			attempt: controllerSnapshot?.attempt ?? null,
			maxContinue: config.maxContinue,
			blocker,
			gracePhase: grace.phase,
			graceRemainingMs:
				grace.phase === "grace" && grace.deadlineMs !== null
					? Math.max(0, Math.ceil(grace.deadlineMs - now()))
					: null,
			observableBusyCount: options.hub.snapshot.busyCount,
			domainBusyParticipants: domain?.busyParticipants ?? null,
		};
	};

	const aggregateInput = (): {
		readonly allIdle: boolean;
		readonly generation: ActivityGeneration;
		readonly claim: HubMainClaim | null;
		readonly fence: DomainFence;
	} => {
		const claim = getMainClaim();
		const controller = currentController(claim);
		const domain = options.processDomain?.snapshot;
		const fence = domain?.fence ?? {
			domainEpoch: "local",
			activityGeneration: 0n,
		};
		const controllerEligible =
			controller?.snapshot.locked === true &&
			!controller.snapshot.callbackSuspended &&
			!controller.snapshot.exhausted &&
			!controller.snapshot.decisionFailed &&
			!controller.snapshot.decisionOpen;
		const pendingMessages = hasPendingMessages();
		const allIdle =
			!stopped &&
			configReady &&
			claim !== null &&
			owns(claim) &&
			(domain === undefined
				? options.hub.snapshot.allObservableIdle
				: domain.allIdle) &&
			externalHubIdle() &&
			localIdle() &&
			!pendingMessages &&
			controllerEligible &&
			activeDecision === null &&
			pendingFinalization === null &&
			pendingContinuationPublication?.confirmed !== null &&
			pendingInquiryCleanup === null &&
			selfDecisionRun.kind === "none";
		return {
			allIdle,
			generation: {
				domainEpoch: fence.domainEpoch,
				activityGeneration: fence.activityGeneration,
				ownershipGeneration: claim?.generation ?? 0,
				localActivityGeneration,
			},
			claim,
			fence,
		};
	};

	observeAggregate = (): void => {
		const input = aggregateInput();
		graceCoordinator.update({
			allIdle: input.allIdle,
			generation: input.generation,
		});
		refreshStateStatus();
	};

	qualifyReady = (generation): void => {
		void (async () => {
			// Timer expiry performs a fresh official Pi query before any decision logic.
			const ctx = sessionContext;
			if (ctx === null || !probePiAgentState(ctx).idle) return;
			const before = aggregateInput();
			if (
				!before.allIdle ||
				before.claim === null ||
				!sameActivityGeneration(
					graceCoordinator.snapshot.generation,
					generation,
				)
			) {
				return;
			}
			if (options.processDomain !== undefined) {
				let confirmed = false;
				try {
					confirmed = await options.processDomain.confirm(before.fence);
				} catch {
					disableDomain();
					return;
				}
				if (!confirmed) {
					if (
						graceCoordinator.snapshot.phase !== "ready" ||
						!sameActivityGeneration(
							graceCoordinator.snapshot.generation,
							generation,
						)
					) {
						return;
					}
					graceCoordinator.invalidate();
					return;
				}
			}
			if (!probePiAgentState(ctx).idle) return;
			const after = aggregateInput();
			if (
				!after.allIdle ||
				after.claim === null ||
				!sameActivityGeneration(after.generation, generation) ||
				!sameActivityGeneration(
					graceCoordinator.snapshot.generation,
					generation,
				) ||
				graceCoordinator.snapshot.phase !== "ready"
			) {
				return;
			}
			readyGeneration = generation;
			const controller = currentController(after.claim);
			if (controller !== null) {
				const transition = controller.beginDecision(now());
				if (!transition.applied) {
					readyGeneration = null;
					return;
				}
				applyTransition(transition, undefined, {
					claim: after.claim,
				});
			}
			readyGeneration = null;
		})();
	};

	const reconcileIdle = (): void => observeAggregate();

	/**
	 * Fresh lock is deliberately a real unlock followed by cleanup and a new
	 * lock. Capturing one claim prevents either a command or message_start from
	 * transferring control to a replacement main halfway through the sequence.
	 */
	const restartLockCycle = (
		ctx?: RuntimeContext,
		restartOptions?: { readonly notifyLocked?: boolean },
	): void => {
		const claim = getMainClaim();
		const controller = currentController(claim);
		if (claim === null || controller === null || !owns(claim)) return;

		const unlockTransition = controller.unlock();
		if (stopIfStale(claim)) return;

		clearOperationalPendingWork();
		if (stopIfStale(claim)) return;

		applyTransition(unlockTransition, ctx, {
			suppressNotify: true,
			claim,
		});
		if (stopIfStale(claim)) return;

		const lockTransition = controller.lock();
		if (stopIfStale(claim)) return;
		applyTransition(lockTransition, ctx, {
			suppressNotify: restartOptions?.notifyLocked !== true,
			claim,
		});
		if (stopIfStale(claim)) return;
		reconcileIdle();
	};

	/**
	 * Publish neutral `user-ready` at most once for the current all-idle epoch.
	 * Only automatic unlock, exhausted, and decision-failed terminal states
	 * produce a signal. Ordinary unlocked idle never publishes by inference.
	 */
	const maybePublishUserReady = async (): Promise<void> => {
		confirmTerminalPublication();
		if (
			pendingTerminalPublication !== null ||
			stopped ||
			!configReady ||
			!isCurrentMain() ||
			!options.hub.snapshot.allObservableIdle ||
			!domainIdle() ||
			!localIdle() ||
			pendingFinalization !== null ||
			publishedForIdleEpoch
		) {
			return;
		}

		const claim = getMainClaim();
		const controller = currentController(claim);
		if (claim === null || controller === null) return;

		let envelope = null as ReturnType<typeof createUserReadyEnvelope> | null;
		const unlockIntent = pendingUnlock;
		if (
			unlockIntent?.STOP_KIND === "WAIT_CALLBACK" &&
			!(controller.snapshot.locked && controller.snapshot.callbackSuspended)
		) {
			// Callback work already resumed: the old waiting signal is retired.
			pendingUnlock = null;
			return;
		}
		if (unlockIntent !== null) {
			envelope = createUserReadyEnvelope(unlockIntent);
		} else {
			const snapshot = controller.snapshot;
			// A final-unit callback wait keeps WAIT_CALLBACK precedence: exhaustion
			// becomes eligible only after resumed callback work settles.
			if (
				snapshot.locked &&
				snapshot.exhausted &&
				!snapshot.callbackSuspended
			) {
				envelope = createUserReadyEnvelope({ STOP_KIND: "EXHAUSTED" });
			}
		}

		if (envelope === null || !allIdleForClaim(claim)) return;
		if (options.processDomain !== undefined) {
			const publicationGeneration = localActivityGeneration;
			const snapshot = options.processDomain.snapshot;
			if (!snapshot.allIdle) return;
			try {
				if (!(await options.processDomain.confirm(snapshot.fence))) return;
			} catch {
				disableDomain();
				return;
			}
			if (!allIdleForClaim(claim)) return;
			// A lock-cycle reset (unlock or fresh lock) may have run while the
			// cross-process confirmation was pending. Require the exact captured
			// claim, controller, and local generation, then re-derive the terminal
			// envelope from live state before publishing.
			if (localActivityGeneration !== publicationGeneration) return;
			const liveController = currentController(claim);
			if (liveController !== controller) return;
			if (unlockIntent !== null) {
				if (pendingUnlock !== unlockIntent) return;
				if (
					unlockIntent.STOP_KIND === "WAIT_CALLBACK" &&
					!liveController.snapshot.callbackSuspended
				)
					return;
			} else {
				const live = liveController.snapshot;
				let liveEnvelope: ReturnType<typeof createUserReadyEnvelope> | null =
					null;
				if (live.locked && live.exhausted && !live.callbackSuspended) {
					liveEnvelope = createUserReadyEnvelope({ STOP_KIND: "EXHAUSTED" });
				} else if (live.locked && live.decisionFailed) {
					liveEnvelope = createUserReadyEnvelope({
						STOP_KIND: "DECISION_FAILED",
					});
				}
				if (
					liveEnvelope === null ||
					liveEnvelope.values?.STOP_KIND !== envelope.values?.STOP_KIND
				) {
					return;
				}
				envelope = liveEnvelope;
			}
			if (publishedForIdleEpoch) return;
		}
		if (envelope.values?.STOP_KIND === "EXHAUSTED") {
			if (!exhaustionEventPublished) {
				if (exhaustionEventPublicationInFlight) return;
				exhaustionEventPublicationInFlight = true;
				if (sessionContext !== null)
					requestTaskPause(
						sessionContext,
						"The continuation budget was exhausted.",
					);
				try {
					const exhaustedEvent = createExhaustedWatchdogEvent({
						occurredAtMs: now(),
					});
					pendingTerminalPublication = {
						publication: createSharedPublication(claim, {
							customType: WATCHDOG_EVENT_MESSAGE_TYPE,
							content: formatExhaustedWatchdogEvent(exhaustedEvent),
							display: true,
							details: exhaustedEvent,
						}),
						values: { STOP_KIND: "EXHAUSTED" },
					};
					confirmTerminalPublication();
					if (!exhaustionEventPublished) return;
				} catch {
					return;
				} finally {
					exhaustionEventPublicationInFlight = false;
				}
			}
			if (!allIdleForClaim(claim)) return;
			const live = currentController(claim)?.snapshot;
			if (
				live === undefined ||
				!live.locked ||
				!live.exhausted ||
				live.callbackSuspended
			) {
				return;
			}
		}
		if (unlockIntent !== null) {
			if (pendingUnlock !== unlockIntent) return;
			pendingUnlock = null;
		}
		publishedForIdleEpoch = true;
		try {
			emitSemanticHook(options.pi.events, envelope);
		} catch {
			// Listener failures are contained by Pi's bus; emission itself must
			// never escape into controller/runtime control flow.
		}
	};

	const dropControl = (): void => {
		// Ownership has already been invalidated by the hub before cleanup starts.
		// Safe to call again after re-entrant demotion — every step is idempotent.
		options.controllerHolder.controller?.unlock();
		clearOperationalPendingWork();
		watchdogOwnedRun = null;
		manualCancellation = null;
		decisionAssistantToSplice = null;
		suppressDecisionAbort = false;
		options.controllerHolder.controller = null;
		configReady = false;
		configLoad = null;
		ownedClaim = null;
		publishedForIdleEpoch = false;
	};

	/**
	 * After an ownership-dependent external/re-entrant call, stop further work if
	 * the captured claim is no longer current. Ensures local control cleanup when
	 * demotion did not already drop us via the hub subscription.
	 */
	const stopIfStale = (claim: HubMainClaim): boolean => {
		if (owns(claim)) return false;
		if (ownedClaim !== null) dropControl();
		else clearOperationalPendingWork();
		return true;
	};

	/** Check attempt and recorded call identity before validating arguments. */
	const acquireControl = (claim: HubMainClaim): void => {
		if (stopped || !options.hub.isCurrentMain(claim)) return;
		ownedClaim = claim;
		if (options.injectedController) {
			options.controllerHolder.controller = injectedController;
			configReady = injectedController !== null;
			if (configReady) {
				options.onConfigReady?.(config);
			}
			syncHubState();
			return;
		}
		if (configReady && options.controllerHolder.controller !== null) {
			syncHubState();
			return;
		}
		if (configLoad !== null || sessionContext === null) return;

		const ctx = sessionContext;
		const generation = lifecycleGeneration;
		configLoad = (async () => {
			const loaded: LoadedConfig = await loadConfig({
				cwd: ctx.cwd,
				trusted: ctx.isProjectTrusted(),
				agentDir: options.agentDir ?? getAgentDir(),
			});
			if (
				stopped ||
				generation !== lifecycleGeneration ||
				attachment === null ||
				ownedClaim !== claim ||
				!options.hub.isCurrentMain(claim)
			) {
				return;
			}
			config = { ...loaded.config };
			graceCoordinator.dispose();
			graceCoordinator = createGraceCoordinator();
			readyGeneration = null;
			localActivityGeneration += 1;
			options.controllerHolder.controller =
				createLockDecisionController(config);
			configReady = true;
			for (const diagnostic of loaded.diagnostics) {
				if (!owns(claim)) {
					dropControl();
					return;
				}
				try {
					ctx.ui.notify(
						diagnostic.message,
						diagnostic.severity === "error" ? "error" : "warning",
					);
				} catch {
					// Configuration remains usable when a non-TUI host rejects notify.
				}
				// Revalidate after notify: a synchronous demotion must not emit later
				// diagnostics or continue into control-plane sync.
				if (!owns(claim)) {
					dropControl();
					return;
				}
			}
			if (owns(claim)) {
				options.onConfigReady?.(config);
				syncHubState();
			}
		})().finally(() => {
			if (ownedClaim === claim) configLoad = null;
		});
	};

	const syncHubState = (): void => {
		ensureMain();
		const claim = getMainClaim();
		if (ownedClaim !== null && !options.hub.isCurrentMain(ownedClaim)) {
			dropControl();
		}
		if (claim === null) return;
		if (ownedClaim === null) {
			acquireControl(claim);
			return;
		}
		const controller = currentController(claim);
		if (!configReady || controller === null) return;
		if (options.hub.snapshot.allObservableIdle && domainIdle()) {
			drainManagedWait();
			reconcileIdle();
			void maybePublishUserReady();
		} else {
			publishedForIdleEpoch = false;
			observeAggregate();
		}
	};

	const unsubscribe = options.hub.subscribe(() => {
		if (stopped) return;
		if (!publishingOwnHubObservation) {
			localActivityGeneration += 1;
			invalidateActiveDecision(true);
		}
		syncHubState();
	});

	function invalidateActiveDecision(force = false): void {
		const active = activeDecision;
		const controller = options.controllerHolder.controller;
		if (active === null || active.invalidated || controller === null) return;
		active.privateRun?.abort.abort();
		if (pendingUnlockReview?.active === active) {
			pendingUnlockReview.abort.abort();
			pendingUnlockReview = null;
		}
		const snapshot = options.processDomain?.snapshot;
		if (
			!force &&
			snapshot !== undefined &&
			snapshot.fence.domainEpoch === active.domainFence.domainEpoch &&
			snapshot.fence.activityGeneration ===
				active.domainFence.activityGeneration
		) {
			return;
		}
		if (
			active.privateRun === undefined &&
			(active.submitted || selfRunFor(active))
		) {
			// Invalidating the decision rejects its outcome, but an assistant run that
			// has already started still belongs to this internal exchange. Retain only
			// its redaction identity until message_end/agent_settled so stale XML cannot
			// enter TUI history or session persistence. `selfRunFor` covers the narrow
			// agent_start -> correlated message_start interval.
			quarantinedDecision = {
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
				inputObserved: active.submitted,
			};
		}
		active.invalidated = true;
		const fold = retainInquiryCleanup(active, "invalidated");
		localActivityGeneration += 1;
		selfDecisionRun = { kind: "none" };
		capturedDecisionResponse = null;
		decisionAssistantToSplice = null;
		pendingFinalization = null;
		retirePrivateProgress(active);
		applyTransition(
			controller.invalidateDecision(active.decisionId),
			undefined,
			{
				claim: active.claim,
			},
		);
		if (fold !== null) retryInquiryCleanup();
		observeAggregate();
	}

	const unsubscribeDomain = options.processDomain?.subscribe(
		(_snapshot, source) => {
			if (stopped || !domainReady || source === "local") return;
			const active = activeDecision;
			invalidateActiveDecision();
			// A submitted check already spent a model response; say why it vanished.
			if (active?.invalidated && active.submitted && owns(active.claim))
				appendStatus({
					kind: "other-error",
					exchangeId: active.exchangeId,
					cycleId: active.protocol.currentCycleId,
					message:
						"Decision check invalidated by subagent activity; its answer was discarded. The check will run again when all agents are idle.",
				});
			syncHubState();
		},
	);

	const activeGenerationCurrent = (active: ActiveDecision): boolean => {
		const current = graceCoordinator.snapshot.generation;
		return (
			current !== null &&
			sameActivityGeneration(current, active.aggregateGeneration)
		);
	};

	const withDecisionFence = async (
		active: ActiveDecision,
		effect: () => void,
	): Promise<boolean> => {
		if (!activeGenerationCurrent(active) || !allIdleForClaim(active.claim))
			return false;
		if (options.processDomain !== undefined) {
			let confirmed = false;
			try {
				confirmed = await options.processDomain.confirm(active.domainFence);
			} catch {
				disableDomain();
				return false;
			}
			if (!confirmed) {
				invalidateActiveDecision(true);
				return false;
			}
		}
		observeAggregate();
		if (!activeGenerationCurrent(active) || !allIdleForClaim(active.claim))
			return false;
		effect();
		return activeGenerationCurrent(active) && allIdleForClaim(active.claim);
	};

	const createSharedPublication = (
		claim: HubMainClaim,
		message: Parameters<ExtensionAPI["sendMessage"]>[0],
		taskCurrent?: () => boolean,
	): SharedPublication => ({
		claim,
		controller: currentController(claim),
		cycle: publicationCycle,
		message,
		taskCurrent,
		receipt: null,
		sending: false,
	});

	const sharedPublicationCurrent = (pending: SharedPublication): boolean =>
		pending.controller !== null &&
		owns(pending.claim) &&
		publicationCycle === pending.cycle &&
		currentController(pending.claim) === pending.controller &&
		(pending.taskCurrent?.() ?? true);

	/** Retry only confirmed absence; retain unknown receipts without duplicate sends. */
	const publishSharedMessage = (pending: SharedPublication): boolean => {
		const ctx = sessionContext;
		if (ctx === null || pending.sending || !sharedPublicationCurrent(pending))
			return false;
		pending.sending = true;
		try {
			if (pending.receipt !== null) {
				const receipt = pending.receipt();
				if (!sharedPublicationCurrent(pending)) return false;
				if (receipt !== false) return receipt === true;
			}
			if (!allIdleForClaim(pending.claim)) return false;
			pending.receipt = observeBranchPublication(
				ctx,
				pending.message.customType,
				(details) => isDeepStrictEqual(details, pending.message.details),
			);
			if (!sharedPublicationCurrent(pending) || !allIdleForClaim(pending.claim))
				return false;
			options.pi.sendMessage(pending.message, {
				triggerTurn: false,
				deliverAs: "steer",
			});
			const receipt = pending.receipt();
			return receipt === true && sharedPublicationCurrent(pending);
		} catch {
			// Preserve any receipt: a thrown callback need not mean append failed.
			const receipt = pending.receipt?.();
			return receipt === true && sharedPublicationCurrent(pending);
		} finally {
			pending.sending = false;
		}
	};

	const confirmTerminalPublication = (): void => {
		const pending = pendingTerminalPublication;
		if (pending === null) return;
		const snapshot = pending.publication.controller?.snapshot;
		const terminalCurrent =
			pending.values.STOP_KIND === "AI_UNLOCK"
				? snapshot?.locked === false
				: pending.values.STOP_KIND === "WAIT_CALLBACK"
					? snapshot?.locked === true && snapshot.callbackSuspended
					: snapshot?.locked === true &&
						(pending.values.STOP_KIND === "DECISION_FAILED"
							? snapshot.decisionFailed
							: snapshot.exhausted);
		if (!terminalCurrent || !sharedPublicationCurrent(pending.publication)) {
			pendingTerminalPublication = null;
			if (pending.active !== undefined) finishPrivateProgress(pending.active);
			return;
		}
		if (
			!publishSharedMessage(pending.publication) ||
			pendingTerminalPublication !== pending
		)
			return;
		// The live inquiry completes with removal semantics: a quiet AI unlock
		// has no model-bound replacement body. Exhaustion and decision failure
		// keep their existing shared outcome events.
		pending.active?.inquiry.complete(
			pending.content === undefined
				? undefined
				: { customType: WATCHDOG_EVENT_MESSAGE_TYPE, content: pending.content },
		);
		if (
			pendingTerminalPublication !== pending ||
			!sharedPublicationCurrent(pending.publication)
		)
			return;
		// Second artifact: the UI-only unlock status entry. Confirm the remove
		// fold first, then this entry; the terminal intent stays pending until
		// both are durably observed, retrying only confirmed absence.
		const status = pending.statusEntry;
		if (status !== undefined) {
			if (!confirmUnlockStatusEntry(pending, status)) return;
			if (pendingTerminalPublication !== pending) return;
		}
		pendingTerminalPublication = null;
		if (pending.active !== undefined) finishPrivateProgress(pending.active);
		if (pending.values.STOP_KIND === "EXHAUSTED")
			exhaustionEventPublished = true;
		else pendingUnlock = pending.values;
	};

	/**
	 * Publish and confirm the quiet AI-unlock status entry. Returns true only
	 * when a new correlated branch entry of the exact kind is observed. A void
	 * appendEntry return is not persistence evidence; retry only a confirmed
	 * absence while the current claim and cycle still hold.
	 */
	const confirmUnlockStatusEntry = (
		pending: NonNullable<typeof pendingTerminalPublication>,
		status: NonNullable<
			NonNullable<typeof pendingTerminalPublication>["statusEntry"]
		>,
	): boolean => {
		const ctx = sessionContext;
		if (
			ctx === null ||
			status.sending ||
			!sharedPublicationCurrent(pending.publication)
		)
			return false;
		status.sending = true;
		try {
			if (status.receipt !== null) {
				const receipt = status.receipt();
				if (!sharedPublicationCurrent(pending.publication)) return false;
				if (receipt !== false) return receipt === true;
			}
			if (!allIdleForClaim(pending.publication.claim)) return false;
			status.receipt = observeBranchEntryPublication(
				ctx,
				AI_UNLOCK_ENTRY_TYPE,
				(entry) => {
					if (typeof entry !== "object" || entry === null) return false;
					const record = entry as {
						readonly type?: unknown;
						readonly data?: unknown;
					};
					return (
						record.type === "custom" &&
						record.data !== undefined &&
						isDeepStrictEqual(record.data, status.data)
					);
				},
			);
			if (
				!sharedPublicationCurrent(pending.publication) ||
				!allIdleForClaim(pending.publication.claim)
			)
				return false;
			options.pi.appendEntry<AiUnlockEntry>(AI_UNLOCK_ENTRY_TYPE, status.data);
			const receipt = status.receipt();
			return receipt === true && sharedPublicationCurrent(pending.publication);
		} catch {
			// Preserve any receipt: a thrown callback need not mean append failed.
			const receipt = status.receipt?.();
			return receipt === true && sharedPublicationCurrent(pending.publication);
		} finally {
			status.sending = false;
		}
	};

	/** A new public branch entry of an exact custom-entry kind, observed on the
	 * active branch, acknowledges TUI-only entry publication. */
	const observeBranchEntryPublication = (
		ctx: ExtensionContext,
		customType: string,
		matches: (entry: unknown) => boolean,
	): (() => boolean | undefined) => {
		const previousIds = new Set(
			ctx.sessionManager.getBranch().map((entry) => entry.id),
		);
		return () => {
			try {
				return ctx.sessionManager
					.getBranch()
					.some(
						(entry) =>
							!previousIds.has(entry.id) &&
							entry.type === "custom" &&
							entry.customType === customType &&
							matches(entry),
					);
			} catch {
				// An unavailable read is not evidence that publication failed.
				return undefined;
			}
		};
	};

	/** A new public branch entry, not sendMessage's void return, acknowledges publication. */
	const observeBranchPublication = (
		ctx: ExtensionContext,
		customType: string,
		matches: (details: unknown) => boolean,
	): (() => boolean | undefined) => {
		const previousIds = new Set(
			ctx.sessionManager.getBranch().map((entry) => entry.id),
		);
		return () => {
			try {
				return ctx.sessionManager
					.getBranch()
					.some(
						(entry) =>
							!previousIds.has(entry.id) &&
							entry.type === "custom_message" &&
							entry.customType === customType &&
							matches(entry.details),
					);
			} catch {
				// An unavailable read is not evidence that publication failed.
				return undefined;
			}
		};
	};

	const observeOutcomePublication = (
		ctx: ExtensionContext,
		active: ActiveDecision,
		cycleId: number,
		watchdogEvent: unknown,
	): (() => boolean | undefined) =>
		observeBranchPublication(ctx, DECISION_FOLD_MESSAGE_TYPE, (value) => {
			const details = parseDecisionFoldDetails(value);
			return (
				details?.inquiryId === active.exchangeId &&
				details.attempt === cycleId &&
				isDeepStrictEqual(details.watchdogEvent, watchdogEvent)
			);
		});

	const confirmContinuationPublication = (settled = false): void => {
		const pending = pendingContinuationPublication;
		if (pending === null || pending.confirmed === null || pending.sending)
			return;
		if (
			!owns(pending.active.claim) ||
			options.controllerHolder.controller !== pending.controller ||
			publicationCycle !== pending.publicationCycle ||
			lifecycleGeneration !== pending.lifecycleGeneration ||
			watchdogOwnedRun?.exchangeId !== pending.active.exchangeId ||
			watchdogOwnedRun.cycleId !== pending.cycleId
		) {
			pendingContinuationPublication = null;
			finishPrivateProgress(pending.active);
			return;
		}
		const confirmed = pending.confirmed();
		if (
			pendingContinuationPublication !== pending ||
			!owns(pending.active.claim) ||
			options.controllerHolder.controller !== pending.controller ||
			publicationCycle !== pending.publicationCycle ||
			lifecycleGeneration !== pending.lifecycleGeneration
		)
			return;
		if (confirmed !== true) {
			if (confirmed === false && settled) {
				pendingContinuationPublication = null;
				if (
					options.controllerHolder.controller === pending.controller &&
					pending.controller.snapshot.attempt === pending.attempt &&
					!pending.controller.snapshot.decisionOpen
				) {
					pending.controller.rollbackValidContinue();
				}
				retainInquiryCleanup(pending.active);
				retryInquiryCleanup();
				finishPrivateProgress(pending.active);
			}
			return;
		}
		if (pendingContinuationPublication === pending) {
			pendingContinuationPublication = null;
			failureRecoveryStreak = pending.failureRecovery
				? failureRecoveryStreak + 1
				: 0;
			pending.active.inquiry.complete({
				customType: CONTINUATION_MESSAGE_TYPE,
				content: pending.body,
			});
			finishPrivateProgress(pending.active);
		}
		if (
			!owns(pending.active.claim) ||
			options.controllerHolder.controller !== pending.controller ||
			publicationCycle !== pending.publicationCycle ||
			lifecycleGeneration !== pending.lifecycleGeneration
		)
			return;
		try {
			emitSemanticHook(
				options.pi.events,
				createWatchdogContinuedEnvelope({
					REASON_TYPE: pending.reasonType,
					REASON: pending.reason,
				}),
			);
		} catch {
			// Listener failures cannot undo a persisted continuation.
		}
	};

	/** Send only a not-yet-sent accepted continuation under its original fences. */
	const sendPendingContinuation = async (
		ctx: ExtensionContext,
	): Promise<boolean> => {
		const pending = pendingContinuationPublication;
		if (pending === null || pending.confirmed !== null || pending.sending)
			return false;
		const ledgerCurrent = (): boolean =>
			pendingContinuationPublication === pending &&
			owns(pending.active.claim) &&
			options.controllerHolder.controller === pending.controller &&
			publicationCycle === pending.publicationCycle &&
			lifecycleGeneration === pending.lifecycleGeneration &&
			pending.controller.snapshot.locked &&
			!pending.controller.snapshot.decisionOpen &&
			!pending.controller.snapshot.decisionFailed &&
			pending.controller.snapshot.attempt ===
				pending.attempt - (pending.charged ? 0 : 1);
		const current = (): boolean => {
			const fence = options.processDomain?.snapshot.fence;
			return (
				ledgerCurrent() &&
				(pending.active.privateRun?.taskPublicationCurrent?.() ?? true) &&
				!stopped &&
				!pending.active.invalidated &&
				localActivityGeneration ===
					pending.generation.localActivityGeneration &&
				sameActivityGeneration(
					graceCoordinator.snapshot.generation,
					pending.generation,
				) &&
				(fence === undefined ||
					(fence.domainEpoch === pending.active.domainFence.domainEpoch &&
						fence.activityGeneration ===
							pending.active.domainFence.activityGeneration))
			);
		};
		const refund = (): void => {
			if (
				pending.charged &&
				ledgerCurrent() &&
				pending.controller.rollbackValidContinue().applied
			)
				pending.charged = false;
		};
		const discard = (): false => {
			refund();
			if (pendingContinuationPublication === pending) {
				pendingContinuationPublication = null;
				pending.active.invalidated = true;
				finishPrivateProgress(pending.active);
				if (selfRunFor(pending.active)) selfDecisionRun = { kind: "none" };
			}
			return false;
		};
		const defer = (): false => {
			if (!current()) return discard();
			refund();
			if (
				!pending.active.isReconsideration &&
				pending.active.privateRun?.completed !== true
			) {
				pending.active.invalidated = true;
				if (pendingContinuationPublication === pending)
					pendingContinuationPublication = null;
			}
			return false;
		};
		pending.sending = true;
		try {
			if (!current()) return discard();
			if (!allIdleForClaim(pending.active.claim)) return defer();
			if (!current()) return discard();
			if (options.processDomain !== undefined) {
				let confirmed = false;
				try {
					confirmed = await options.processDomain.confirm(
						pending.active.domainFence,
					);
				} catch {
					disableDomain();
					return false;
				}
				if (!current()) return discard();
				if (!confirmed || !allIdleForClaim(pending.active.claim))
					return defer();
			}
			if (!current()) return discard();
			if (!allIdleForClaim(pending.active.claim)) return defer();
			if (!current()) return discard();
			if (!pending.charged) {
				if (
					!pending.controller.reapplyValidContinue(pending.attempt - 1).applied
				)
					return discard();
				pending.charged = true;
			}
			const failSend = (): false => {
				if (!ledgerCurrent()) return false;
				refund();
				pendingContinuationPublication = null;
				watchdogOwnedRun = null;
				pending.active.invalidated = true;
				finishPrivateProgress(pending.active);
				if (!allIdleForClaim(pending.active.claim)) return false;
				if (
					!owns(pending.active.claim) ||
					options.controllerHolder.controller !== pending.controller ||
					publicationCycle !== pending.publicationCycle ||
					lifecycleGeneration !== pending.lifecycleGeneration
				)
					return false;
				retainInquiryCleanup(pending.active);
				retryInquiryCleanup();
				if (
					owns(pending.active.claim) &&
					options.controllerHolder.controller === pending.controller &&
					publicationCycle === pending.publicationCycle &&
					lifecycleGeneration === pending.lifecycleGeneration
				)
					silentlyAbandonDecision();
				return false;
			};
			let receipt: () => boolean | undefined;
			try {
				receipt = observeOutcomePublication(
					ctx,
					pending.active,
					pending.cycleId,
					pending.watchdogEvent,
				);
			} catch {
				return failSend();
			}
			if (!current()) return discard();
			if (!allIdleForClaim(pending.active.claim)) return defer();
			if (!current()) return discard();
			pending.confirmed = receipt;
			watchdogOwnedRun = {
				kind: "continuation",
				claim: pending.active.claim,
				exchangeId: pending.active.exchangeId,
				cycleId: pending.cycleId,
				phase: "pending-start",
				cancelRequested: false,
			};
			try {
				options.pi.sendMessage(pending.message, {
					triggerTurn: true,
					deliverAs: "steer",
				});
			} catch {
				return failSend();
			}
			if (
				pendingContinuationPublication !== pending ||
				!owns(pending.active.claim)
			)
				return false;
			try {
				// Publication receipt affects display only; existing outcome authority
				// and hooks still settle through confirmContinuationPublication.
				if (receipt() === true) finishPrivateProgress(pending.active);
			} catch {
				// An unavailable receipt is not proof of completion.
			}
			reconcileIdle();
			return true;
		} finally {
			pending.sending = false;
		}
	};

	/**
	 * Deliver a cached decision finalization. Returns true when a valid continue
	 * was dispatched so this settle stays intermediate and must not publish
	 * terminal `user-ready` yet.
	 *
	 * Captures the decision exchange claim and revalidates it immediately before
	 * and after every ownership-dependent external/re-entrant call so a
	 * synchronous demotion cannot continue into later messages, UI, or entries.
	 */
	const deliverPending = async (ctx: ExtensionContext): Promise<boolean> => {
		const pending = pendingFinalization;
		if (
			pending === null ||
			currentConsumedDecision() !== pending.active ||
			pending.active.invalidated
		) {
			return false;
		}
		const { active, cycleId, plan, failure } = pending;
		if (active.invalidated) {
			pendingFinalization = null;
			invalidateActiveDecision();
			return false;
		}
		const readyToFinalize = (): boolean =>
			(active.privateRun?.isCurrent?.() ?? true) &&
			activeGenerationCurrent(active) &&
			owns(active.claim) &&
			domainIdle() &&
			externalHubIdle() &&
			localIdle() &&
			!hasPendingMessages();
		if (!readyToFinalize()) {
			deferDecisionOnBusy(active);
			return false;
		}

		// Optional AI-unlock review: only a current, valid, initial unlock
		// candidate from a non-reconsideration inquiry is eligible, exactly
		// once per logical decision, before its effect is committed. Every
		// other outcome and a reconsidered result skip this branch entirely.
		if (
			plan.outcome === "unlock" &&
			config.unlockReviewEnabled &&
			!active.isReconsideration &&
			pending.reconsidered !== true &&
			active.logicalRootExchangeId === active.exchangeId &&
			pending.reviewSettled !== true
		) {
			if (pendingUnlockReview === null) {
				const service: ReviewServiceLike | undefined = options.reviewService;
				const discovery =
					service !== undefined
						? ({ status: "available", service } as const)
						: discoverUnlockReviewService();
				if (discovery.status !== "available") {
					pending.reviewSettled = true;
					pending.reviewDisposition = "incomplete";
					appendUnlockReviewRecord(ctx, {
						version: 1,
						projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
						exchangeId: active.exchangeId,
						cycleId,
						outcome: "incomplete",
						incompleteReason: discovery.status,
						incompleteStage: "not-submitted",
					});
				} else {
					let snapshotEntries: ReturnType<
						typeof ctx.sessionManager.buildContextEntries
					>;
					try {
						snapshotEntries = ctx.sessionManager.buildContextEntries();
					} catch {
						pending.reviewSettled = true;
						pending.reviewDisposition = "incomplete";
						appendUnlockReviewRecord(ctx, {
							version: 1,
							projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
							exchangeId: active.exchangeId,
							cycleId,
							outcome: "incomplete",
							incompleteReason: "error",
							incompleteStage: "not-submitted",
							errorMessage: "macro snapshot projection failed",
						});
						return deliverPending(ctx);
					}
					// Synchronous snapshot call can be reentrant: a host callback
					// may have demoted, unlocked or replaced the lock cycle. Recheck
					// exact fences before installing a new pending review.
					if (
						pendingFinalization !== pending ||
						active.invalidated ||
						currentConsumedDecision() !== active ||
						!readyToFinalize()
					) {
						return false;
					}
					let projection: UnlockReviewProjection;
					try {
						projection = buildUnlockReviewProjection(snapshotEntries);
					} catch {
						pending.reviewSettled = true;
						pending.reviewDisposition = "incomplete";
						appendUnlockReviewRecord(ctx, {
							version: 1,
							projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
							exchangeId: active.exchangeId,
							cycleId,
							outcome: "incomplete",
							incompleteReason: "error",
							incompleteStage: "not-submitted",
							errorMessage: "macro snapshot projection failed",
						});
						return deliverPending(ctx);
					}
					const packet = buildReviewPacket(projection, {
						action: "unlock",
						reasonType: plan.reasonType,
						reason: plan.reason,
					});
					if (packet.kind === "inadmissible") {
						pending.reviewSettled = true;
						pending.reviewDisposition = "incomplete";
						appendUnlockReviewRecord(ctx, {
							version: 1,
							projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
							exchangeId: active.exchangeId,
							cycleId,
							outcome: "incomplete",
							incompleteReason: packet.reason,
							incompleteStage: "not-submitted",
							...(packet.bytes === undefined
								? {}
								: {
										packetBytes: packet.bytes,
										packetLimitBytes: REVIEW_PACKET_ADMISSION_BYTES,
									}),
						});
						return deliverPending(ctx);
					}
					const reviewState: PendingUnlockReview = {
						active,
						cycleId,
						plan,
						abort: new AbortController(),
						settled: false,
					};
					pendingUnlockReview = reviewState;
					observePrivateProgress(active, { stage: "reviewing" });
					void (async () => {
						const report = await runUnlockReview(
							discovery.service,
							packet.request,
							reviewState.abort.signal,
						);
						if (reviewState.settled) return;
						reviewState.settled = true;
						if (pendingUnlockReview === reviewState) pendingUnlockReview = null;
						applyReviewOutcome(ctx, reviewState, projection, report);
					})();
					// The pending review is one business operation per logical
					// decision; settlement callbacks re-enter via applyReviewOutcome.
					return false;
				}
			}
			if (pendingUnlockReview !== null) return false;
		}
		// Exact claim carried by this decision exchange — not a live re-lookup.
		const claim = active.claim;
		if (options.processDomain !== undefined) {
			if (!readyToFinalize()) return false;
			let confirmed = false;
			try {
				confirmed = await options.processDomain.confirm(active.domainFence);
			} catch {
				disableDomain();
				return false;
			}
			if (!confirmed) {
				invalidateActiveDecision(true);
				return false;
			}
			if (!readyToFinalize()) {
				deferDecisionOnBusy(active);
				return false;
			}
		}
		// Local Pi and every observable attachment must still be idle to finalize;
		// a busy race must not commit an invalid response or dispatch a re-ask.
		if (!readyToFinalize()) {
			deferDecisionOnBusy(active);
			return false;
		}
		if (currentConsumedDecision() !== active) return false;
		if (failure === undefined && pending.applyTaskSnapshot !== undefined) {
			if (
				!pending.applyTaskSnapshot() ||
				!readyToFinalize() ||
				currentConsumedDecision() !== active
			) {
				deferDecisionOnBusy(active);
				return false;
			}
		}
		if (failure === undefined && pending.taskScopeStopped) {
			const controller = currentController(claim);
			if (controller === null) return false;
			const transition = controller.unlock();
			clearOperationalPendingWork();
			applyTransition(transition, ctx, { claim, suppressNotify: true });
			if (pending.taskPauseNotice && owns(claim)) {
				try {
					ctx.ui.notify(pending.taskPauseNotice, "warning");
				} catch {
					/* A headless host may not render notices. */
				}
			}
			return false;
		}
		const controllerAtCommit = options.controllerHolder.controller;
		const publicationCycleAtCommit = publicationCycle;
		const lifecycleAtCommit = lifecycleGeneration;
		const controllerBeforeCommit = controllerAtCommit?.snapshot;
		const recover =
			failure !== undefined &&
			failure.remaining.length > 0 &&
			failureRecoveryStreak < 3 &&
			controllerBeforeCommit?.locked === true &&
			!controllerBeforeCommit.exhausted &&
			!controllerBeforeCommit.callbackSuspended;
		pendingFinalization = null;
		if (failure !== undefined) {
			if (
				!appendStatus({
					kind: "other-error",
					exchangeId: active.exchangeId,
					cycleId,
					message:
						failure.stage === "private-execution"
							? "Private decision execution failed; no outcome was accepted."
							: `Watchdog decision failed (${failure.stage}); no outcome was accepted.`,
				}) ||
				!readyToFinalize() ||
				currentConsumedDecision() !== active
			) {
				if (activeDecision === active && owns(claim))
					deferDecisionOnBusy(active);
				return false;
			}
			if (!recover) {
				const stopReason =
					failureRecoveryStreak >= 3
						? "All three watchdog recovery turns were used."
						: controllerBeforeCommit?.exhausted
							? "The continuation budget was exhausted."
							: null;
				silentlyAbandonDecision();
				if (stopReason !== null && owns(claim)) {
					try {
						ctx.ui.notify(
							`${stopReason} Last failure: ${failure.stage}. Still open: ${failure.remaining.join("; ")}`,
							"warning",
						);
					} catch {
						/* Headless hosts may reject UI. */
					}
				}
				return false;
			}
		}
		const finalization =
			recover && controllerAtCommit !== null && failure !== undefined
				? {
						outcome: "continue" as const,
						cycleId,
						reasonType: "WATCHDOG_RECOVERY",
						reason:
							`Watchdog failed (${failure.stage}); no stop decision was accepted. ` +
							`Reconcile and advance only outstanding authorized work: ${failure.remaining.join("; ")}. ` +
							"Stop at a user approval, permission, or verified wait boundary.",
						transition: controllerAtCommit.recordValidContinue(
							active.decisionId,
						),
					}
				: active.protocol.commitResponse(cycleId, plan);
		if (recover && !finalization.transition.applied) return false;

		if (finalization.outcome === "reask") {
			if (stopIfStale(claim)) return false;
			if (!readyToFinalize()) {
				// Local Pi became busy after this invalid response was committed but
				// before the re-ask could dispatch. Defer the whole exchange so the
				// next settle cannot re-commit or consume another attempt.
				deferDecisionOnBusy(active);
				return false;
			}
			if (
				stopIfStale(claim) ||
				!readyToFinalize() ||
				finalization.reaskPrompt === undefined ||
				!active.protocol.advanceAfterReask(cycleId)
			) {
				silentlyAbandonDecision();
				return false;
			}
			if (stopIfStale(claim) || !readyToFinalize()) {
				deferDecisionOnBusy(active);
				return false;
			}
			active.inquiry.complete();
			active.inquiry = createInquiryRuntime(DECISION_INQUIRY_NAMESPACE, {
				inquiryId: active.exchangeId,
			}).attempt(active.protocol.currentCycleId);
			// A fresh attempt requires its own consumption evidence: reset the
			// recorded batch identity, staged result, and context confirmation.
			active.responseToolCallIds = new Set<string>();
			active.stagedResult = null;
			active.contextConfirmed = false;
			try {
				if (
					!sendDecisionPrompt(
						active,
						active.protocol.currentCycleId,
						finalization.reaskPrompt,
						{ deferOnBusy: false },
					)
				) {
					if (!active.isReconsideration) {
						const cycleRolledBack = active.protocol.rollbackAfterReask(cycleId);
						const controllerRolledBack =
							controllerBeforeCommit !== undefined &&
							options.controllerHolder.controller?.rollbackInvalidDecision(
								active.decisionId,
								controllerBeforeCommit.invalidDecisionAttempts,
								controllerBeforeCommit.lastInvalidDecisionError,
							).applied === true;
						if (!cycleRolledBack || !controllerRolledBack) {
							silentlyAbandonDecision();
							return false;
						}
					}
					// A reconsideration response already consumed its format slot;
					// failure to send the next prompt cannot replenish that slot.
					deferDecisionOnBusy(active);
					return false;
				}
			} catch (error) {
				if (owns(claim)) {
					appendStatus({
						kind: "other-error",
						exchangeId: active.exchangeId,
						cycleId: active.protocol.currentCycleId,
						message: originalErrorMessage(error),
					});
				}
				silentlyAbandonDecision();
				return false;
			}
			if (stopIfStale(claim)) return false;
			appendStatus({
				kind: "validation-error",
				exchangeId: active.exchangeId,
				cycleId,
				message: finalization.error ?? "Invalid watchdog decision response.",
			});
			// Re-ask is still an open decision cycle, not a terminal epoch.
			return false;
		}

		if (stopIfStale(claim)) return false;
		observePrivateProgress(active, { stage: "publishing" });
		if (stopIfStale(claim)) return false;

		if (finalization.outcome === "decision-failed") {
			activeDecision = null;
			capturedDecisionResponse = null;
			if (finalization.cycleId === undefined) return false;
			const error = finalization.error ?? "Continue watchdog decision failed.";
			const watchdogEvent = createDecisionFailedWatchdogEvent({
				occurredAtMs: now(),
				error,
			});
			const eventContent = formatDecisionFailedWatchdogEvent(watchdogEvent);
			if (
				options.processDomain !== undefined &&
				!(await withDecisionFence(active, () => {}))
			)
				return false;
			if (
				!appendStatus({
					kind: "decision-failed",
					exchangeId: active.exchangeId,
					cycleId: finalization.cycleId,
					message: error,
				})
			) {
				silentlyAbandonDecision();
				return false;
			}
			if (stopIfStale(claim)) return false;
			pendingTerminalPublication = {
				publication: createSharedPublication(
					claim,
					createDecisionFoldMessage({
						exchangeId: active.exchangeId,
						cycleId: finalization.cycleId,
						outcome: "decision-failed",
						eventContent,
						watchdogEvent,
					}),
				),
				values: { STOP_KIND: "DECISION_FAILED" },
				active,
			};
			confirmTerminalPublication();
			if (stopIfStale(claim)) return false;
			try {
				const notification =
					finalization.notification ??
					formatDecisionFailedNotification(
						finalization.error ?? "Invalid decision.",
					);
				ctx.ui.notify(
					pending.session === undefined
						? notification
						: `${notification}\n${privateSessionNoticeLine(pending.session)}`,
					"warning",
				);
			} catch {
				// Non-TUI hosts may reject notify; decision-failed is already final.
			}
			stopIfStale(claim);
			return false;
		}

		if (
			(finalization.outcome !== "continue" &&
				finalization.outcome !== "unlock" &&
				finalization.outcome !== "callback") ||
			finalization.cycleId === undefined
		) {
			return false;
		}

		if (finalization.outcome === "continue") {
			const finalCycleId = finalization.cycleId;
			const reasonType = finalization.reasonType;
			const reason = finalization.reason;
			if (
				controllerAtCommit === null ||
				typeof reasonType !== "string" ||
				reasonType.length === 0 ||
				typeof reason !== "string" ||
				reason.length === 0
			)
				return false;
			const watchdogEvent = createContinueWatchdogEvent({
				occurredAtMs: now(),
				reasonType,
				reason,
			});
			const body = formatContinueWatchdogEvent(
				watchdogEvent,
				config.continuePrompt,
			);
			pendingContinuationPublication = {
				active,
				cycleId: finalCycleId,
				controller: controllerAtCommit,
				attempt: finalization.transition.snapshot.attempt,
				publicationCycle: publicationCycleAtCommit,
				lifecycleGeneration: lifecycleAtCommit,
				generation: active.aggregateGeneration,
				confirmed: null,
				charged: true,
				sending: false,
				failureRecovery: recover,
				body,
				reasonType,
				reason,
				watchdogEvent,
				message: createDecisionFoldMessage({
					exchangeId: active.exchangeId,
					cycleId: finalCycleId,
					outcome: "continue",
					continuePrompt: body,
					watchdogEvent,
				}),
			};
			activeDecision = null;
			capturedDecisionResponse = null;
			return sendPendingContinuation(ctx);
		}

		failureRecoveryStreak = 0;
		activeDecision = null;
		capturedDecisionResponse = null;
		// Valid AI unlock must carry both fields; never invent empty fallbacks.
		const reasonType =
			typeof finalization.reasonType === "string" &&
			finalization.reasonType.length > 0
				? finalization.reasonType
				: null;
		const reason =
			typeof finalization.reason === "string" && finalization.reason.length > 0
				? finalization.reason
				: null;
		if (reasonType === null || reason === null) {
			stopIfStale(claim);
			return false;
		}
		if (stopIfStale(claim)) return false;
		// Quiet AI unlock: the persisted fold is remove-only (no model-bound
		// replacement), and the human-visible outcome is one UI-only status
		// entry excluded from model context by the host. No shared unlock body
		// is sent to the model.
		pendingTerminalPublication = {
			publication: createSharedPublication(
				claim,
				createDecisionFoldMessage({
					exchangeId: active.exchangeId,
					cycleId: finalization.cycleId,
					outcome: "unlock",
				}),
				active.privateRun?.taskPublicationCurrent,
			),
			// A final callback result retains the lock: same quiet path, its own
			// stop kind and an explicit applied-effect record (never `unlocked`).
			values: {
				STOP_KIND:
					finalization.outcome === "callback" ? "WAIT_CALLBACK" : "AI_UNLOCK",
				REASON_TYPE: reasonType,
				REASON: reason,
			},
			active,
			statusEntry: {
				data: {
					reasonType,
					reason,
					exchangeId: active.exchangeId,
					cycleId: finalization.cycleId,
					...(finalization.outcome === "callback"
						? { effect: "callback-suspended" as const }
						: {}),
				},
				receipt: null,
				sending: false,
			},
		};
		confirmTerminalPublication();
		stopIfStale(claim);
		// The quiet status is the sole visible reasoned automatic-unlock output.
		return false;
	};

	/**
	 * Idempotent finalization for the active current decision. Safe to call from
	 * agent_end and true-idle settle; no-ops when already finalized or inactive.
	 */
	const finalizeActiveDecision = (
		response:
			| ReturnType<typeof normalizeAssistantDecisionResponse>
			| "missing"
			| { readonly preplanned: DecisionProtocolPlan },
	): void => {
		const active = currentConsumedDecision();
		if (active === null || pendingFinalization !== null) return;
		const cycleId = active.protocol.currentCycleId;
		pendingFinalization = {
			active,
			cycleId,
			plan:
				typeof response === "object" && "preplanned" in response
					? response.preplanned
					: active.protocol.planResponse(
							cycleId,
							response === "missing"
								? { content: [{ type: "malformed" }] }
								: response,
						),
			// A reconsidered unlock is committed directly: the single permitted
			// review already ran for this logical decision.
			reconsidered: active.isReconsideration,
		};
	};

	const handleDecisionMessageEnd = (
		event: MessageEndEvent,
		ctx?: ExtensionContext,
	) => {
		if (activeDecision?.privateRun !== undefined) return;
		if (ctx !== undefined) {
			retryInquiryCleanup();
			observeLiveState(ctx, {
				preserveGeneration: selfDecisionRun.kind !== "none",
			});
		}
		if (quarantinedDecision !== null && event.message.role === "assistant") {
			return {
				message: neutralizeDecisionAssistant(
					{
						...event.message,
						...(isAbortedAssistant(event.message)
							? { stopReason: "stop" as const }
							: {}),
					},
					quarantinedDecision.exchangeId,
					quarantinedDecision.cycleId,
				),
			};
		}
		const cancellation = manualCancellation;
		if (
			cancellation !== null &&
			event.message.role === "assistant" &&
			isAbortedAssistant(event.message)
		) {
			return {
				message: neutralizeDecisionAssistant(
					{
						...event.message,
						stopReason: "stop" as const,
						errorMessage: CANCELLED_WATCHDOG_RUN_ERROR,
					},
					cancellation.exchangeId,
					cancellation.cycleId,
				),
			};
		}
		// Suppress the aborted assistant of a watchdog decision preempted by user
		// input so the TUI does not show `Operation aborted` for the internal run.
		// The TUI renders abort text from `stopReason`, so neutralize both fields;
		// this only ever applies to the watchdog's own preempted internal turn.
		if (
			event.message.role === "assistant" &&
			((suppressDecisionAbort && isAbortedAssistant(event.message)) ||
				isPreemptedAssistant(event.message)) &&
			decisionAssistantToSplice !== null
		) {
			return {
				message: neutralizeDecisionAssistant(
					{
						...event.message,
						stopReason: "stop" as const,
						errorMessage: PREEMPTED_DECISION_ERROR,
					},
					decisionAssistantToSplice.exchangeId,
					decisionAssistantToSplice.cycleId,
				),
			};
		}
		if (
			event.message.role === "assistant" &&
			isAbortedAssistant(event.message) &&
			isCurrentWatchdogOwnedRun()
		) {
			// Preserve Pi's abort control (tools, queues and compaction) and the
			// existing unlock gate. Empty text falls back to `Operation aborted`;
			// a nonempty blank renders no text, leaving only the host's spacing.
			return {
				message: {
					...event.message,
					content: activeDecision === null ? event.message.content : [],
					errorMessage: " ",
				},
			};
		}
		const active = currentConsumedDecision();
		if (
			active === null ||
			pendingFinalization !== null ||
			event.message.role !== "assistant" ||
			isErroredAssistant(event.message)
		) {
			return undefined;
		}
		if (isAbortedAssistant(event.message)) {
			return {
				message: {
					...event.message,
					content: [],
				},
			};
		}
		const cycleId = active.protocol.currentCycleId;
		if (
			capturedDecisionResponse?.active === active &&
			capturedDecisionResponse.cycleId === cycleId
		) {
			// A response already owns this attempt. Never replace its outcome with
			// a native follow-up or repeated callback before settlement.
			return {
				message: {
					...active.inquiry.neutralize(event.message),
					content: [],
					stopReason: "stop" as const,
				},
			};
		}
		const captured = active.inquiry.capture(event.message);
		if (captured === null) return undefined;
		// Preflight the complete response batch before any of its tools run:
		// exactly one reserved cw call and no other tool call. Tool-call identity
		// is recorded here so execute(toolCallId, ...) can correlate to this
		// message and attempt; replayed identifiers from other runs never match.
		const toolCalls = (event.message.content ?? []).filter(
			(
				block,
			): block is Extract<
				(typeof event.message.content)[number],
				{ readonly type: "toolCall" }
			> =>
				typeof block === "object" &&
				block !== null &&
				(block as { readonly type?: unknown }).type === "toolCall",
		);
		const call = toolCalls[0];
		const batchValid =
			toolCalls.length === 1 &&
			call?.name === DECISION_TOOL_NAME &&
			typeof call.id === "string" &&
			call.id.length > 0 &&
			call.arguments !== null &&
			typeof call.arguments === "object" &&
			!Array.isArray(call.arguments) &&
			event.message.stopReason !== "length" &&
			event.message.content.every(
				(block) =>
					block.type === "toolCall" ||
					block.type === "thinking" ||
					(block.type === "text" && block.text.trim() === ""),
			);
		active.responseToolCallIds = new Set(
			batchValid ? toolCalls.map((call) => call.id) : [],
		);
		const staged = active.stagedResult;
		// The response plan comes from the staged validation when execute already
		// ran for the one authorized call; zero, mixed, or duplicate calls make
		// the whole response invalid.
		const plan: DecisionProtocolPlan =
			event.message.stopReason === "length"
				? {
						outcome: "invalid",
						cycleId,
						error: MALFORMED_DECISION_RESPONSE_ERROR,
					}
				: staged !== null && batchValid
					? staged.validation.valid
						? active.protocol.planResponse(cycleId, {
								content: [
									{
										type: "toolCall",
										toolCallId: staged.toolCallId,
										name: DECISION_TOOL_NAME,
										arguments: stagedVerdictArguments(staged.validation),
									},
								],
							})
						: { outcome: "invalid", cycleId, error: staged.validation.error }
					: active.protocol.planResponse(
							cycleId,
							normalizeAssistantDecisionResponse(event.message),
						);
		capturedDecisionResponse = { active, cycleId, plan };
		// The current prompt's run is over; the recorded batch identity now guards
		// which calls may still submit for this attempt. `submitted` stays true so
		// the correlated run's own execute handlers remain authorized until
		// settlement; a later unrelated run cannot match the recorded ids.
		active.dispatchPending = false;

		let audit: DecisionAuditEntry;
		if (plan.outcome === "invalid") {
			audit = {
				version: 1,
				exchangeId: active.exchangeId,
				cycleId,
				outcome: "invalid",
				error: plan.error,
			};
		} else if (plan.outcome === "continue") {
			audit = {
				version: 1,
				exchangeId: active.exchangeId,
				cycleId,
				outcome: "continue",
				reasonType: plan.reasonType,
				reason: plan.reason,
			};
		} else if (plan.outcome === "unlock") {
			audit = {
				version: 1,
				exchangeId: active.exchangeId,
				cycleId,
				outcome: "unlock",
				reasonType: plan.reasonType,
				reason: plan.reason,
			};
		} else {
			// Ignored plans (stale cycle) keep no audit record.
			return {
				message: {
					...active.inquiry.neutralize(event.message),
					content:
						toolCalls.length === 0
							? []
							: (event.message.content ?? []).filter(
									(block) =>
										block.type === "toolCall" || block.type === "thinking",
								),
				},
			};
		}
		try {
			const review: ReviewAuditMetadata | undefined =
				active.reviewMetadata === null
					? undefined
					: {
							version: 1,
							...(active.markerEntryId === null
								? {}
								: { markerEntryId: active.markerEntryId }),
							...(active.promptEntryId === null
								? {}
								: { promptEntryId: active.promptEntryId }),
							...(active.reviewMetadata.sourceHeadId === null
								? {}
								: { sourceHeadId: active.reviewMetadata.sourceHeadId }),
							sourceDigest: active.reviewMetadata.digest,
						};
			const record: DecisionAuditEntry & {
				readonly review?: ReviewAuditMetadata;
			} = review === undefined ? audit : { ...audit, review };
			options.pi.appendEntry<DecisionAuditEntry>(
				DECISION_AUDIT_ENTRY_TYPE,
				record,
			);
		} catch {
			// Optional diagnostics do not retry, relock, or gate publication.
			if (owns(active.claim))
				appendStatus({
					kind: "other-error",
					exchangeId: active.exchangeId,
					cycleId,
					message: "Review history incomplete: response audit unavailable.",
				});
		}

		// Invalid owned transports end here, before native schema/unknown-tool
		// and length fast paths can bypass tool_call and request another reply.
		// A batch-shape failure and a payload-invalid singleton are stopped the
		// same way: no executable calls, a normal stop, and the captured
		// diagnostic charged once at settlement — never a native schema-error
		// follow-up or an unbudgeted ordinary retry. Only valid plans retain
		// their executable call and required thinking for dispatch.
		const executable = batchValid && plan.outcome !== "invalid";
		return {
			message: {
				...active.inquiry.neutralize(event.message),
				...(executable ? {} : { stopReason: "stop" as const }),
				content: executable
					? event.message.content.filter(
							(block) => block.type === "toolCall" || block.type === "thinking",
						)
					: [],
			},
		};
	};

	const handleAgentEnd = (event: AgentEndEvent): void => {
		if (quarantinedDecision !== null) {
			// Keep blocking and hiding until authoritative agent_settled. Some hosts
			// emit message_end after agent_end, so clearing here could leak output.
			return;
		}
		const active = activeDecision;
		if (active?.dispatchPending && !active.submitted && !active.invalidated) {
			// A foreign run may end before the correlated decision message_start is
			// observed. It cannot supply or consume the watchdog decision response.
			deferDecisionOnBusy(active);
			return;
		}
		if (active === null || currentConsumedDecision() !== active) return;
		const assistant = terminalAssistant(event.messages);
		// Aborts are owned by the abort-outcome path. Provider errors remain
		// provisional because Pi may automatically retry within the same run;
		// only a successful response or the final settled no-result may consume a
		// decision attempt.
		if (assistant !== undefined && isAbortedAssistant(assistant)) return;
		if (assistant !== undefined && isErroredAssistant(assistant)) return;
		const captured = capturedDecisionResponse;
		if (
			captured !== null &&
			captured.active === activeDecision &&
			captured.cycleId === activeDecision.protocol.currentCycleId
		) {
			capturedDecisionResponse = null;
			// A valid preflight verdict must have been submitted through the
			// reserved function; a response whose call never executed counts as a
			// missing result, which is invalid.
			const plan =
				captured.plan.outcome !== "invalid" &&
				captured.plan.outcome !== "ignored" &&
				captured.active.stagedResult === null
					? {
							outcome: "invalid" as const,
							cycleId: captured.cycleId,
							error: MISSING_DECISION_CALL_ERROR,
						}
					: captured.plan;
			finalizeActiveDecision({ preplanned: plan });
			return;
		}
		finalizeActiveDecision(
			assistant === undefined
				? "missing"
				: normalizeAssistantDecisionResponse(assistant),
		);
	};

	const handleMessageStart = async (
		event: { readonly message: unknown },
		ctx?: ExtensionContext,
	): Promise<void> => {
		const message = event.message as
			| {
					readonly role?: unknown;
					readonly customType?: unknown;
					readonly content?: unknown;
					readonly details?: {
						readonly inquiryId?: unknown;
						readonly attempt?: unknown;
					};
			  }
			| undefined;
		const presentationOnly = isPresentationOnlyMessage(message);
		const isForeignInput =
			(message?.role === "user" || message?.role === "custom") &&
			!presentationOnly;
		if (pendingContinuationPublication?.confirmed === null && isForeignInput) {
			clearOperationalPendingWork();
		}
		const current = activeDecision;
		if (ctx !== undefined) {
			observeLiveState(ctx, {
				preserveGeneration:
					current?.inquiry.matchesPrompt(message) === true ||
					(current !== null && selfRunFor(current)),
				preserveUnchangedGeneration: presentationOnly,
			});
		}
		// Observe actual host busy changes, but blank rows cannot change message ownership.
		if (presentationOnly) return;
		if (quarantinedDecision !== null) {
			// Once the exact custom input has correlated this quarantine to a Pi run,
			// retain it across every assistant/tool-result message until agent_settled.
			// Before correlation, fail closed on the first non-matching input so an
			// unrelated run can never have its assistant redacted.
			if (quarantinedDecision.inputObserved) return;
			const matchesQuarantine =
				message?.role === "custom" &&
				message?.customType === "pi-continue-watchdog:inquiry" &&
				message?.details?.inquiryId === quarantinedDecision.exchangeId &&
				message?.details?.attempt === quarantinedDecision.cycleId;
			if (matchesQuarantine) quarantinedDecision.inputObserved = true;
			else quarantinedDecision = null;
			return;
		}
		const ownedRun = watchdogOwnedRun;
		if (ownedRun?.phase === "running" && isForeignInput) {
			// A foreign input can start inside the same Pi agent lifecycle, without a
			// new agent_start/agent_settled pair. From this message onward the active
			// run is no longer solely watchdog-owned, so a later manual unlock must
			// not abort it under stale continuation identity.
			watchdogOwnedRun = null;
		}
		if (ownedRun?.phase === "pending-start") {
			// Host system bookkeeping can precede the actual continuation input.
			if (message?.role === "system") return;
			const fold =
				message?.role === "custom" &&
				message?.customType === DECISION_FOLD_MESSAGE_TYPE
					? parseDecisionFoldDetails(message.details)
					: undefined;
			const matches =
				fold?.inquiryId === ownedRun.exchangeId &&
				fold.attempt === ownedRun.cycleId &&
				fold.watchdogOutcome === "continue" &&
				fold.replacement?.customType === CONTINUATION_MESSAGE_TYPE &&
				owns(ownedRun.claim);
			if (matches) ownedRun.phase = "running";
			else watchdogOwnedRun = null;
			const pending = pendingContinuationPublication;
			if (
				pending?.active.exchangeId === ownedRun.exchangeId &&
				pending.cycleId === ownedRun.cycleId
			) {
				// End display at handoff or loss of correlation; the receipt is separate.
				finishPrivateProgress(pending.active);
			}
			if (matches) return;
		}
		const active = activeDecision;
		if (active === null || active.invalidated || !owns(active.claim)) return;
		const isCurrentDecision = active.inquiry.matchesPrompt(message);
		if (active.submitted && !isCurrentDecision && isForeignInput) {
			deferDecisionOnBusy(
				active,
				active.isReconsideration ? "preempted" : undefined,
			);
			return;
		}
		if (!active.dispatchPending) return;
		if (!isCurrentDecision) {
			deferDecisionOnBusy(
				active,
				active.isReconsideration ? "preempted" : undefined,
			);
			return;
		}
		active.dispatchPending = false;
		active.submitted = true;
		// The observed persisted prompt id, when the host surfaces the entry id,
		// enriches the optional audit association without a second append.
		const promptEntryId = (message as { readonly id?: unknown }).id;
		if (typeof promptEntryId === "string") active.promptEntryId = promptEntryId;
		selfDecisionRun = {
			kind: "confirmed",
			exchangeId: active.exchangeId,
			cycleId: active.protocol.currentCycleId,
		};
		observeAggregate();
	};

	/**
	 * Replace provisional context evidence for each observed projection. Exact
	 * metadata prevents reuse across attempts, but a later Pi context handler
	 * can still remove this message without notifying us. This observer alone
	 * is not proof of final provider-request consumption.
	 */
	const handleContextProjection = (event: {
		readonly messages?: unknown;
	}): void => {
		if (stopped || activeDecision?.privateRun !== undefined) return;
		confirmContinuationPublication();
		const active = activeDecision;
		if (
			active === null ||
			active.invalidated ||
			!active.submitted ||
			!options.hub.isCurrentMain(active.claim) ||
			selfDecisionRun.kind !== "confirmed" ||
			selfDecisionRun.exchangeId !== active.exchangeId ||
			selfDecisionRun.cycleId !== active.protocol.currentCycleId
		) {
			return;
		}
		const messages = event.messages;
		active.contextConfirmed =
			Array.isArray(messages) &&
			messages.some((message) => active.inquiry.matchesPrompt(message));
	};

	const observeLiveState = (
		ctx = sessionContext,
		observationOptions?: {
			readonly preserveGeneration?: boolean;
			readonly preserveUnchangedGeneration?: boolean;
		},
	): boolean => {
		if (ctx === null || stopped) return false;
		retryInquiryCleanup();
		const { idle, busy } = probePiAgentState(ctx);
		const preserveGeneration =
			observationOptions?.preserveGeneration ||
			(observationOptions?.preserveUnchangedGeneration && busy === localAiBusy);
		localAiBusy = busy;
		if (!preserveGeneration) localActivityGeneration += 1;
		if (attachment !== null) {
			publishingOwnHubObservation = true;
			try {
				if (idle) options.hub.markIdle(attachment);
				else options.hub.markBusy(attachment);
			} finally {
				publishingOwnHubObservation = false;
			}
		} else {
			observeAggregate();
		}
		if (domainReady && !domainFatal && options.processDomain !== undefined) {
			void domainWrite(
				() =>
					options.processDomain?.reportIdle(options.attachmentInstance, idle) ??
					Promise.resolve(),
			);
		}
		return idle;
	};

	const resumeSelectedTask = (ctx: ExtensionContext): void => {
		const claim = getMainClaim();
		if (claim === null || !owns(claim) || !probePiAgentState(ctx).idle) return;
		try {
			const task = readTaskBranch(ctx.sessionManager).state;
			if (task?.disposition === "waiting" && managedWait === undefined) {
				requestTaskPause(
					ctx,
					"The previous watcher is no longer registered. This task will not resume automatically.",
				);
				return;
			}
			if (task?.disposition !== "active") return;
		} catch {
			return;
		}
		restartLockCycle(ctx, { notifyLocked: false });
	};

	const registerLifecycle = (): void => {
		options.pi.on("session_start", async (_event, ctx: ExtensionContext) => {
			unsubscribeTerminalInput?.();
			unsubscribeTerminalInput = undefined;
			if (visiblePrivateDecision !== null)
				finishPrivateProgress(visiblePrivateDecision);
			clearStateStatus();
			++lifecycleGeneration;
			localActivityGeneration += 1;
			sessionContext = ctx;
			localAiBusy = probePiAgentState(ctx).busy;
			if (options.processDomain !== undefined) {
				let initialAttachComplete = false;
				let initialDomainExitRequested = false;
				const exitForInitialDomainFailure = (error: Error): boolean => {
					if (
						initialAttachComplete ||
						initialDomainExitRequested ||
						!isProcessDomainFatalError(error)
					) {
						return false;
					}
					initialDomainExitRequested = true;
					options.fatalExit?.fail(error, ctx);
					return true;
				};
				try {
					await options.processDomain.attach(options.attachmentInstance, {
						getIdle: () =>
							sessionContext === null
								? false
								: probePiAgentState(sessionContext).idle,
						onFatal: (error) => {
							if (exitForInitialDomainFailure(error)) {
								disableDomain();
								return;
							}
							handleRuntimeDomainFailure();
						},
					});
					initialAttachComplete = true;
					domainAttached = true;
					domainReady = true;
				} catch (error) {
					const attachError =
						error instanceof Error ? error : new Error("process domain failed");
					disableDomain();
					exitForInitialDomainFailure(attachError);
					return;
				}
			}
			if (stopped || domainFatal) return;
			const bound = options.hub.bind({
				instance: options.attachmentInstance,
				sessionId: ctx.sessionManager.getSessionId(),
				hasUI: ctx.hasUI,
				initialBusy: localAiBusy,
			});
			attachment = bound.attachment;
			syncHubState();
			await configLoad;
			if (!stopped && probePiAgentState(ctx).idle)
				recoverPreemptedDecisionAssistants(ctx);
			// Recover review history once from the host-selected active ancestry:
			// audit/history data only, never restored locks, ownership, counters,
			// timers, dispatch, or staged actions. A read failure or unsupported
			// record stays diagnostic; nothing is repaired, migrated, or staged.
			reportReviewHistory(ctx);
			if (!stopped) resumeSelectedTask(ctx);
			if (ctx.mode === "tui" && sessionContext === ctx && !stopped) {
				unsubscribeTerminalInput = ctx.ui.onTerminalInput((data) => {
					const active = activeDecision;
					if (
						!matchesKey(data, Key.escape) ||
						sessionContext !== ctx ||
						stopped ||
						active?.privateRun === undefined ||
						active.privateRun.completed ||
						active.invalidated ||
						!owns(active.claim) ||
						!probePiAgentState(ctx).idle
					)
						return undefined;
					const controller = currentController(active.claim);
					if (!controller?.snapshot.decisionOpen) return undefined;
					// Native main Escape sees this session as idle. Revoke only the
					// exact private operation; ordinary/main continuation keys pass through.
					requestTaskPause(ctx, "Automation paused by the user.");
					const transition = controller.unlock();
					clearOperationalPendingWork();
					applyTransition(transition, ctx, { claim: active.claim });
					return { consume: true };
				});
			}
		});

		options.pi.on("session_tree", (event, ctx) => {
			if (event.oldLeafId === event.newLeafId) return;
			pendingTaskPause = undefined;
			const claim = getMainClaim();
			const controller = currentController(claim);
			if (claim === null || controller === null || !owns(claim)) return;
			localActivityGeneration += 1;
			clearOperationalPendingWork();
			applyTransition(controller.unlock(), ctx, {
				claim,
				suppressNotify: true,
			});
			resumeSelectedTask(ctx);
		});

		options.pi.on("before_agent_start", (event, ctx) => {
			if (
				event.messageType !== "custom" ||
				event.message.customType !== "pi-continue-watchdog:managed-ci-ready"
			)
				return;
			const wait = managedWait;
			if (
				wait?.dispatching &&
				owns(wait.claim) &&
				isDeepStrictEqual(event.message.details, {
					taskRecordId: wait.recordId,
					runId: wait.registration.run.runId,
					repository: wait.registration.run.repository,
				})
			) {
				try {
					const branch = readTaskBranch(ctx.sessionManager);
					if (
						branch.sessionId === wait.sessionId &&
						branch.recordId === wait.recordId
					) {
						wait.announced = true;
						return;
					}
				} catch {
					/* No launch authority after an unobservable branch change. */
				}
			}
			// The host honors abort during startup before the first provider request.
			ctx.abort();
		});

		options.pi.on("agent_start", async (_event, ctx) => {
			const claim = getMainClaim();
			const controller = currentController(claim);
			// A run that starts before the watchdog decision was actually submitted is
			// unrelated work (for example a compaction resume during fence confirm).
			// Defer the provisional decision so this run is never captured as the
			// decision answer and never marked internal in the process domain.
			const active = activeDecision;
			if (active?.privateRun !== undefined)
				deferDecisionOnBusy(active, "preempted");
			if (
				active !== null &&
				!active.invalidated &&
				!active.dispatchPending &&
				!active.submitted
			) {
				deferDecisionOnBusy(active);
			}
			const provisionalInternal =
				active !== null &&
				!active.invalidated &&
				owns(active.claim) &&
				((active.dispatchPending && !active.submitted) ||
					(active.submitted && selfRunFor(active)));
			if (provisionalInternal && active !== null) {
				selfDecisionRun = {
					kind: active.submitted ? "confirmed" : "provisional",
					exchangeId: active.exchangeId,
					cycleId: active.protocol.currentCycleId,
				};
			} else {
				selfDecisionRun = { kind: "none" };
			}
			observeLiveState(ctx, { preserveGeneration: provisionalInternal });
			if (
				claim !== null &&
				controller !== null &&
				!provisionalInternal &&
				(managedWait === undefined || managedWait.announced === true) &&
				controller.resumeFromCallback().applied
			) {
				if (managedWait !== undefined) managedWait.started = true;
				// Actual ordinary work ends callback suspension in the same cycle
				// (+0 units). An unpublished waiting signal is retired, never replayed.
				const callbackDecision =
					pendingTerminalPublication?.values.STOP_KIND === "WAIT_CALLBACK"
						? pendingTerminalPublication.active
						: undefined;
				if (pendingTerminalPublication?.values.STOP_KIND === "WAIT_CALLBACK")
					pendingTerminalPublication = null;
				if (pendingUnlock?.STOP_KIND === "WAIT_CALLBACK") pendingUnlock = null;
				if (callbackDecision !== undefined)
					finishPrivateProgress(callbackDecision);
			}
			if (claim !== null && controller !== null) {
				const transition = controller.ensureLocked();
				if (transition.applied) {
					// Fresh silent lock: controller first, then operational cleanup.
					clearOperationalPendingWork();
					applyTransition(transition, undefined, {
						suppressNotify: true,
						claim,
					});
				}
				// Already locked: preserve cycle/decision; do not clear active work.
			}
		});

		// Observe the local projection before tools run. Registration order does
		// not make this the host's final projection; that acceptance gap remains.
		options.pi.on("context", handleContextProjection);

		// Capture the complete public input payload before aborting the owned
		// inquiry; Pi 0.85.1 may drop steering queued into an aborted run.
		// Reissue it once after settlement, without reading private queues.
		options.pi.on("input", (event, ctx) => {
			const active = activeDecision;
			if (
				active?.privateRun !== undefined &&
				(event.source === "interactive" || event.source === "rpc")
			) {
				deferDecisionOnBusy(active, "preempted");
				observeLiveState(ctx);
				return { action: "continue" };
			}
			if (event.source !== "interactive" && event.source !== "rpc") {
				observeLiveState(ctx, {
					preserveGeneration:
						active?.privateRun !== undefined && probePiAgentState(ctx).idle,
				});
				return;
			}
			if (pendingContinuationPublication?.confirmed === null)
				clearOperationalPendingWork();
			deferredReconsideration = undefined;
			selfDecisionRun = { kind: "none" };
			observeLiveState(ctx);
			// A re-issued takeover must pass through untouched so it becomes the
			// fresh user turn instead of being captured again.
			if (pendingTakeover.isReissuedTakeover(event.text)) {
				return { action: "continue" };
			}
			if (
				active === null ||
				active.invalidated ||
				!active.submitted ||
				!owns(active.claim)
			) {
				return { action: "continue" };
			}
			// Idle pending-review phase: the original agent_settled already
			// returned and no watchdog-owned run remains. Capturing the input
			// would strand it until a settle that never arrives, so abort the
			// in-flight review, retire the pending unlock, and let this exact
			// input proceed normally as a fresh user turn. localIdle() was just
			// refreshed by observeLiveState above; a live submitted run keeps
			// the capture-and-reissue path below.
			if (localIdle() && !active.dispatchPending) {
				if (pendingUnlockReview?.active === active) {
					pendingUnlockReview.abort.abort();
					pendingUnlockReview = null;
				}
				deferDecisionOnBusy(active, "preempted");
				return { action: "continue" };
			}
			// Swallow the raw takeover so 0.85.1's async abort cannot strand it as
			// steering inside the hidden decision run; re-issue after settle. A
			// second takeover before the first settles supersedes it (the newest
			// user intent wins) rather than throwing on the shared single slot.
			if (pendingTakeover.hasPending) pendingTakeover.clear();
			pendingTakeover.capture(event.text);
			pendingTakeoverImages = event.images?.map((image) => ({ ...image }));
			suppressDecisionAbort = true;
			decisionAssistantToSplice = {
				kind: "decision",
				claim: active.claim,
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
			};
			deferDecisionOnBusy(active, "preempted", true);
			try {
				ctx.abort();
			} catch {
				// The handle is already terminal even when host abort fails.
			}
			retryInquiryCleanup();
			return { action: "handled" };
		});

		(options.pi as ExtensionAPI & Partial<UninterruptibleMessageEndAPI>).on(
			"message_end",
			handleDecisionMessageEnd,
			{
				uninterruptible: true,
			},
		);
		options.pi.on("agent_end", (event, ctx) => {
			observeLiveState(ctx, {
				preserveGeneration: selfDecisionRun.kind !== "none",
			});
			handleAgentEnd(event);
		});

		// Main tools belong to ordinary work; file-write enforcement is child-local.
		options.pi.on("tool_call", (_event, ctx) => {
			observeLiveState(ctx);
		});
		options.pi.on("tool_result", (_event, ctx) => {
			observeLiveState(ctx);
		});

		options.pi.on("agent_settled", async (event, ctx: ExtensionContext) => {
			settleManagedWake(ctx, event.aborted === true);
			if (event.aborted && isCurrentMain())
				requestTaskPause(ctx, "Automation stopped by the user.");
			flushTaskPause(ctx);
			retryInquiryCleanup();
			confirmContinuationPublication(true);
			watchdogOwnedRun = null;
			// manualCancellation belongs to the run whose abort produced this
			// authoritative settle. Foreign input may already have cleared active
			// ownership, so retirement cannot depend on watchdogOwnedRun still being
			// present. The independent splice target remains until presentation cleanup.
			if (manualCancellation !== null) {
				manualCancellation = null;
				suppressDecisionAbort = false;
			}
			const privateFinalization =
				pendingFinalization?.active.privateRun?.completed === true &&
				currentConsumedDecision() === pendingFinalization.active;
			const continuation = pendingContinuationPublication;
			const privateContinuation =
				continuation?.active.privateRun?.completed === true &&
				!continuation.active.invalidated &&
				owns(continuation.active.claim) &&
				continuation.controller === options.controllerHolder.controller &&
				continuation.publicationCycle === publicationCycle &&
				continuation.lifecycleGeneration === lifecycleGeneration;
			const preserveGeneration =
				selfDecisionRun.kind !== "none" ||
				privateFinalization ||
				privateContinuation;
			if (stopped || !observeLiveState(ctx, { preserveGeneration })) return;

			if (quarantinedDecision !== null) {
				quarantinedDecision = null;
				suppressDecisionAbort = false;
			}
			const spliceBeforeNextTurn = decisionAssistantToSplice;
			if (selfDecisionRun.kind === "provisional") {
				const pending = activeDecision;
				selfDecisionRun = { kind: "none" };
				if (pending !== null) deferDecisionOnBusy(pending);
			}
			if (!isCurrentMain() || options.controllerHolder.controller === null)
				return;

			if (
				spliceBeforeNextTurn !== null &&
				probePiAgentState(ctx).idle &&
				pendingFinalization === null &&
				decisionAssistantToSplice === spliceBeforeNextTurn
			) {
				spliceDecisionAssistant(ctx);
			}

			const active = activeDecision;
			if (active !== null && !active.contextConfirmed && !active.invalidated) {
				// A displayed/queued prompt is not a consumed decision response.
				// Release it without a correction charge; fresh idle can retry entry.
				deferDecisionOnBusy(active);
			} else {
				finalizeActiveDecision("missing");
			}
			const continued =
				(await sendPendingContinuation(ctx)) || (await deliverPending(ctx));
			if (!continued && probePiAgentState(ctx).idle)
				spliceDecisionAssistant(ctx);
			if (!continued) await maybePublishUserReady();

			// Re-issue a captured takeover as a fresh user turn now that the
			// preempted decision has settled. The shared guard lets this exact
			// text through when it re-enters the input hook.
			if (probePiAgentState(ctx).idle) {
				const takeover = pendingTakeover.takeForReissue();
				if (takeover !== null) {
					const images = pendingTakeoverImages;
					pendingTakeoverImages = undefined;
					await options.pi.sendUserMessage(
						images?.length
							? [{ type: "text", text: takeover }, ...images]
							: takeover,
					);
				}
			}
		});
	};

	const shutdown = async (ctx = sessionContext ?? undefined): Promise<void> => {
		if (stopped) return;
		const detachedIdle = ctx === undefined ? true : probePiAgentState(ctx).idle;
		stopped = true;
		unsubscribeTerminalInput?.();
		unsubscribeTerminalInput = undefined;
		lifecycleGeneration += 1;
		localActivityGeneration += 1;
		quarantinedDecision = null;
		watchdogOwnedRun = null;
		manualCancellation = null;
		decisionAssistantToSplice = null;
		suppressDecisionAbort = false;
		graceCoordinator.dispose();
		const detached = attachment;
		if (detached !== null) options.hub.detach(detached);
		// Hub ownership invalidation happens before local cleanup effects.
		dropControl();
		await privateRuntime?.dispose();
		privateRuntime = null;
		attachment = null;
		sessionContext = null;
		unsubscribe();
		unsubscribeDomain?.();
		if (domainAttached && options.processDomain !== undefined) {
			domainAttached = false;
			try {
				await options.processDomain.detach(
					options.attachmentInstance,
					detachedIdle,
				);
			} catch {
				// Runtime coordination is already disabled and local teardown is complete.
			}
		}
	};

	return {
		get controller(): LockDecisionController | null {
			return options.controllerHolder.controller;
		},
		get config(): ContinueWatchdogConfig {
			return { ...config };
		},
		getTriggerStatus,
		isCurrentMain,
		getMainClaim,
		isCurrentMainClaim: (claim) => options.hub.isCurrentMain(claim),
		clearOperationalPendingWork,
		handleManualUnlock,
		retainErrorUnlock(claim): void {
			if (!owns(claim) || currentController(claim)?.snapshot.locked !== false)
				return;
			pendingUnlock = { STOP_KIND: "ERROR_UNLOCK" };
			if (sessionContext !== null)
				requestTaskPause(
					sessionContext,
					"Ordinary work stopped after a terminal error.",
				);
		},
		consumeDecisionAbortSuppression,
		restartLockCycle,
		applyEffect,
		applyTransition,
		reconcileIdle,
		handleMessageStart,
		registerLifecycle,
		shutdown,
	};
}
