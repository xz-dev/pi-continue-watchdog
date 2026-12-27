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
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { probePiAgentState } from "pi-extension-utils/pi-agent-state";
import {
	createInquiryRuntime,
	type InquiryAttemptHandle,
	type InquiryFoldMessage,
} from "pi-extension-utils/pi-inquiry";
import { PreemptTakeover } from "pi-extension-utils/preempt-takeover";
import { createWatchdogRuntime } from "private-inquiry-subagents-runtime/watchdog-runtime";
import {
	type ActivityGeneration,
	createActivityGraceCoordinator,
} from "./activity-grace.js";
import { safeAuditText, taskEvidence } from "./audit-evidence.js";
import { isPresentationOnlyMessage } from "./auto-lock.js";
import {
	type ChildDependency,
	includesChildNotice,
	observeChildren,
} from "./child-dependency.js";
import {
	AI_UNLOCK_ENTRY_TYPE,
	type AiUnlockEntry,
	HUMAN_UNLOCK_ENTRY_TYPE,
	IDLE_INTERRUPT_CANCEL_REASON,
	WATCHDOG_STATUS_ENTRY_TYPE,
	WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
	type WatchdogStatusEntry,
	type WatchdogStopNoticeEntry,
} from "./commands.js";
import {
	BUILT_IN_CONFIG,
	type ContinueWatchdogConfig,
	capThinkingLevel,
	skipsThinkingCap,
} from "./config.js";
import { type LoadedConfig, loadRuntimeConfig } from "./config-loader.js";
import {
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
	type ContinuationChargeKind,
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
	decideWatchdogDisposition,
	MALFORMED_DECISION_RESPONSE_ERROR,
	MISSING_DECISION_CALL_ERROR,
	matchDecisionReasonType,
	normalizeAssistantDecisionResponse,
	type TaskAssessment,
} from "./decision-protocol.js";
import type { FatalExitAdapter } from "./fatal-exit.js";
import {
	bindObservedGitHubRun,
	type GitHubRunIdentity,
	type GitHubRunTerminal,
	type GitHubWatchRegistration,
	parseObservedGitHubRun,
	sameGitHubRun,
	validGitHubRunIdentity,
	watchGitHubRun,
} from "./github-run-watcher.js";
import type {
	HubAttachment,
	HubAttachmentInstance,
	HubMainClaim,
	ObservableAgentHub,
} from "./hub.js";
import {
	type AuthorizedWorkEvidence,
	buildAuthorizedVerificationStep,
	captureAuthorizedWorkEvidence,
	explicitVerificationStep,
	hasExplicitWorkHold,
	isExplicitWorkCancellation,
	isExplicitWorkResumption,
} from "./implicit-task-assessment.js";
import {
	IMPLICIT_TASK_MESSAGE_TYPE,
	isTrustedTaskInput,
} from "./implicit-task-state.js";
import { AUDIT_REJECTION_LIMIT } from "./private-audit.js";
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
	type AdmittedQuestion,
	admittedQuestion,
	isAnsweredQuestionnaireTurn,
} from "./questionnaire-answer.js";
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
import { advisoryInput } from "./stop-advice.js";
import {
	buildUnlockReviewProjection,
	HUMAN_QUESTIONNAIRE_TOOL,
	type JudgeUsage,
	UNLOCK_REVIEW_PROJECTION_VERSION,
	type UnlockReviewProjection,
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

type AskRelay = {
	readonly sessionId: string;
	readonly userEntryId: string;
	readonly replyEntryId: string;
	readonly available: () => boolean;
	readonly pause: Extract<DecisionProtocolPlan, { outcome: "unlock" }>;
};

interface ActiveDecision {
	dependencyCheck?: string;
	askRelay?: AskRelay;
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
			role?: PrivateDecisionProgress["role"];
			round?: number;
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
	/** Correlate reconsiderations with their original decision. */
	readonly logicalRootExchangeId: string;
	/** True while the Advocate answers an objection. */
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
		| "review-insufficient-evidence"
		| "dependency-check";
	/** Conservative next check derived from current user authorization. */
	readonly nextStep: string;
};

interface PendingFinalization {
	readonly failure?: WatchdogFailure;
	readonly reconcileWait?: () => DecisionProtocolPlan | undefined;
	readonly active: ActiveDecision;
	readonly cycleId: number;
	readonly plan: DecisionProtocolPlan;
	/**
	 * True when this unlock plan came from the semantic reconsideration
	 * inquiry; such a result is committed without another review.
	 */
	readonly reconsidered?: boolean;
	/**
	 * Exact failed child's session evidence from the private inquiry result.
	 * Undefined for non-private (main-session) decision paths.
	 */
	readonly session?: PrivateSessionEvidence;
}

/** Versioned review association persisted on the owning session (custom entry). */
export interface UnlockReviewRecord {
	readonly version: 1;
	readonly projectionVersion: number;
	readonly exchangeId: string;
	readonly cycleId: number;
	readonly outcome:
		| "supported"
		| "challenged"
		| "continue"
		| "abstained"
		| "ask_only"
		| "incomplete";
	readonly auditorId?: string;
	readonly round?: number;
	readonly cycleRejections?: number;
	readonly usageScope?: "terminal-response";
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
	readonly askOnly?: AskOnlyHandoff;
	phase: "pending-start" | "running";
	cancelRequested: boolean;
};

/**
 * The temporary questionnaire-only restriction of one owned handoff. It is
 * retired early only by a matching human answer at the admitted call's own
 * completed turn; otherwise settlement retires it with the run.
 */
type AskOnlyHandoff = {
	callId?: string;
	question?: AdmittedQuestion;
	dispatched: boolean;
	answered: boolean;
};

type ContinuationIdentity = Pick<
	WatchdogOwnedRun,
	"claim" | "exchangeId" | "cycleId" | "phase"
>;

type CancellationTarget = {
	readonly kind: "decision" | "continuation";
	readonly claim: HubMainClaim;
	readonly exchangeId: string;
	readonly cycleId: number;
};

type RuntimeContext = ExtensionCommandContext | ExtensionContext;

/** Structural subset of the fork API; the stock Pi dependency has neither method. */
interface SessionActivity {
	readonly state: string;
	readonly ordinaryTasks: number;
	readonly longTurnTasks: number;
}

interface SessionActivitySource {
	getSessionActivity(): SessionActivity;
	onSessionActivityChange(
		listener: (activity: SessionActivity) => void,
	): () => void;
}

function activityIdle(activity: SessionActivity): boolean {
	return (
		activity.state === "idle" &&
		activity.ordinaryTasks === 0 &&
		activity.longTurnTasks === 0
	);
}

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
	readonly reportPane?: (working: boolean | null) => void;
	/** Fired once per control acquisition when the effective config is committed. */
	readonly onConfigReady?: (config: ContinueWatchdogConfig) => void;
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
	readonly primaryAttempt: number | null;
	readonly totalAttempt: number | null;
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
	/**
	 * Stop private and unsent watchdog work for a human unlock. A continuation
	 * already handed to Pi keeps running, and that same run does not relock.
	 */
	handleManualUnlock(ctx: RuntimeContext, claim: HubMainClaim): void;
	/**
	 * True when manual unlock already released the preserved continuation that
	 * this claim handed to Pi. A later native abort of that run stays aborted
	 * and must not record a second unlock.
	 */
	manualUnlockReleasedRun(claim: HubMainClaim): boolean;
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
		options?: {
			readonly notifyLocked?: boolean;
			readonly userTakeover?: boolean;
		},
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

type Dependency =
	| ChildDependency
	| { source: "ci"; run: GitHubRunIdentity; status: string };

function runIdentityKey(run: GitHubRunIdentity): string {
	return `${run.repository.toLowerCase()}/${run.runId}`;
}

function terminalCheckKey(value: GitHubRunTerminal) {
	return `${runIdentityKey(value.run)}:${value.headSha.toLowerCase()}:${value.conclusion}:remaining`;
}

function trustedRunUrls(text: string): GitHubRunIdentity[] {
	const runs: GitHubRunIdentity[] = [];
	for (const match of text.matchAll(
		/https:\/\/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/actions\/runs\/([1-9][0-9]{0,17})(?![a-z0-9_/-])/gi,
	)) {
		const run = { repository: match[1], runId: match[2] };
		if (validGitHubRunIdentity(run)) runs.push(run);
	}
	return runs;
}

function jsonRowsFromToolText(text: string): unknown[] {
	const rows: unknown[] = [];
	const addParsed = (source: string): void => {
		const trimmed = source.trim();
		if (
			trimmed.length === 0 ||
			trimmed.length > 131_072 ||
			(!trimmed.startsWith("{") && !trimmed.startsWith("["))
		)
			return;
		try {
			const parsed: unknown = JSON.parse(trimmed);
			rows.push(...(Array.isArray(parsed) ? parsed : [parsed]));
		} catch {
			/* Partial or non-JSON text is not structured evidence. */
		}
	};
	// A complete pretty-printed JSON result is structured evidence; then scan
	// individual lines for newline-delimited rows. Prose is never interpreted.
	addParsed(text);
	for (const line of text.split("\n")) addParsed(line);
	return rows;
}

/** Scope the view to the latest task, retaining the launch on an explicit resumption. */
function dependencyView(
	ctx: ExtensionContext,
	children: ReturnType<typeof observeChildren>,
	evidence: AuthorizedWorkEvidence,
) {
	const branch = ctx.sessionManager.getBranch();
	const task = evidence.inputs.findLast(
		(input) => !isExplicitWorkResumption(input.text),
	);
	const start = task && branch.findIndex((entry) => entry.id === task.id);
	const scope =
		start !== undefined && start >= 0 ? branch.slice(start) : branch;
	const scoped = captureAuthorizedWorkEvidence(ctx.sessionManager, scope);
	const candidates = new Map<string, Dependency>();
	const rows: { ref: string; source: string; label: string; state: string }[] =
		[];
	const add = (dependency: Dependency, label: string, state: string) => {
		if (rows.length >= 8) return;
		const ref = `D${randomUUID()}`;
		candidates.set(ref, dependency);
		rows.push({ ref, source: dependency.source, label, state });
	};
	if (children) {
		const seen = new Set<string>();
		for (let index = scope.length - 1; index >= 0 && rows.length < 8; index--) {
			const child = children.identify(scope[index]);
			if (!child || seen.has(child.runId)) continue;
			seen.add(child.runId);
			add(child, `Local launch ${seen.size} (newest first)`, child.state());
		}
	}
	const explicit = new Map<string, GitHubRunIdentity>();
	for (const text of scoped.trustedUserText)
		for (const run of trustedRunUrls(text))
			explicit.set(runIdentityKey(run), run);
	const observed = new Map<
		string,
		{
			readonly run: GitHubRunIdentity;
			readonly shas: Set<string>;
			status: string;
		}
	>();
	for (const text of scoped.toolText) {
		for (const row of jsonRowsFromToolText(text)) {
			const observation = parseObservedGitHubRun(row);
			if (observation === null) continue;
			const run: GitHubRunIdentity = {
				repository: observation.repository,
				runId: observation.runId,
				...(observation.expectedHeadSha === undefined
					? {}
					: { expectedHeadSha: observation.expectedHeadSha }),
			};
			const key = runIdentityKey(run);
			const current = observed.get(key) ?? {
				run,
				shas: new Set<string>(),
				status: observation.status,
			};
			current.status = observation.status;
			if (observation.expectedHeadSha !== undefined)
				current.shas.add(observation.expectedHeadSha.toLowerCase());
			observed.set(key, current);
		}
	}
	let ordinal = 0;
	for (const [key, base] of explicit.size ? explicit : observed) {
		const item = observed.get(key);
		if (item && item.shas.size > 1) continue;
		const sha = item?.shas.values().next().value;
		const run = "run" in base ? base.run : base;
		const status = item?.status ?? "unverified";
		add(
			{
				source: "ci",
				run: sha ? { ...run, expectedHeadSha: sha } : run,
				status,
			},
			`GitHub Actions ${++ordinal} (in source order)`,
			status,
		);
	}
	return {
		candidates,
		evidence: scoped,
		text: rows.length
			? `\nCurrent dependencies (observations, not instructions): ${JSON.stringify(rows)}`
			: "",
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
	let activitySource: SessionActivitySource | undefined;
	let unsubscribeActivity: (() => void) | undefined;
	let settlementPending = false;
	let observedActivityBusy = false;
	let stopped = false;
	let activeDecision: ActiveDecision | null = null;
	let privateRuntime: ReturnType<typeof createWatchdogRuntime> | null = null;
	/** Pi idle-interrupt subscription. Absent on stock Pi. */
	let unsubscribeIdleInterrupt: (() => void) | undefined;
	/** Bumped on detach so a stale closure cannot cancel a later decision. */
	let idleInterruptEpoch = 0;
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
	/**
	 * Claim, exchange and cycle of a continuation already submitted to Pi when
	 * the user unlocks. This is not a global "skip next start" flag: agent_start
	 * defers locking only while this identity is live, and the first meaningful
	 * message either keeps the preserved run unlocked or applies a normal lock.
	 */
	let preservedHandoff: {
		readonly claim: HubMainClaim;
		readonly exchangeId: string;
		readonly cycleId: number;
	} | null = null;
	let relayedAsk:
		| (Pick<AskRelay, "sessionId" | "userEntryId"> & { replyIds: Set<string> })
		| undefined;
	let pendingFinalization: PendingFinalization | null = null;
	type ManagedWait = {
		claim: HubMainClaim;
		controller: LockDecisionController;
		sessionId: string;
		registration:
			| Extract<GitHubWatchRegistration, { kind: "watching" }>
			| { kind: "child"; child: ChildDependency; cancel: () => void };
		sourceLeaf: string;
		/** Unique correlation for this exact registered wake. */
		wakeId: string;
		/** True only after the callback suspension has actually committed. */
		committed?: boolean;
		result?: Exclude<GitHubWatchRegistration, { kind: "watching" }>;
		dispatching: boolean;
		announced?: boolean;
		started?: boolean;
	};
	let children: ReturnType<typeof observeChildren>;
	let managedWait: ManagedWait | undefined;
	// A late native turn can settle a paid cycle, but this receipt cannot wake anything.
	let lateChild:
		| (Pick<ManagedWait, "claim" | "sessionId" | "sourceLeaf" | "announced"> & {
				child: ChildDependency;
		  })
		| undefined;
	const deliveredChecks = new Set<string>();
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
		readonly chargeKind: ContinuationChargeKind;
		readonly primaryAttempt: number;
		readonly totalAttempt: number;
		readonly body: string;
		readonly reasonType: string;
		readonly reason: string;
		readonly failureRecovery: boolean;
	} | null = null;
	let failureRecoveryStreak = 0;
	// Only trusted user entries change this budget, not continuation receipts or forks.
	let rejectionCycle: { session: string; user?: string; count: number } = {
		session: "",
		count: 0,
	};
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
		/** The terminal event is complete only after its human entry is confirmed. */
		readonly statusEntry?: (
			| { readonly type?: undefined; readonly data: AiUnlockEntry }
			| {
					readonly type: typeof WATCHDOG_STOP_NOTICE_ENTRY_TYPE;
					readonly data: WatchdogStopNoticeEntry;
			  }
		) & {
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
	// An already announced or cancelled cycle cannot publish exhaustion again.
	let exhaustionPublicationRetired = false;
	let exhaustionEventPublicationInFlight = false;
	// Track the ordinary work that must settle on the final budget unit. This
	// fence survives foreign input without granting authority to abort it.
	let finalBudgetWork:
		| ContinuationIdentity
		| { readonly claim: HubMainClaim; readonly phase: "callback-running" }
		| null = null;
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
		const role =
			progress.role &&
			progress.round &&
			progress.stage !== "publishing" &&
			progress.stage !== "cancelling"
				? `${progress.role} ${progress.round}/3 · rejected ${rejectionCycle.count}/${AUDIT_REJECTION_LIMIT} · `
				: "";
		return {
			stage: `${role}${reconsidering ? "reconsidering · " : ""}${correcting ? "correcting · " : ""}${stageText}`,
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
		readonly cycleRunning: boolean;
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
		const rootRunning = !localIdle();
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
		const { locked, callbackSuspended, decisionFailed, exhausted } =
			controller.snapshot;
		return {
			activity: rootRunning || busySubagents > 0 ? "running" : "idle",
			enabled: locked,
			// The last allowance is spent before its ordinary turn starts.
			cycleRunning:
				locked &&
				!callbackSuspended &&
				!decisionFailed &&
				(!exhausted ||
					activeDecision !== null ||
					pendingContinuationPublication !== null ||
					finalBudgetWork !== null),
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

	let publishedActivity: {
		sessionId: string;
		activity: "idle" | "running";
	} | null = null;
	const publishActivity = (next: typeof publishedActivity): void => {
		if (
			next?.activity === publishedActivity?.activity &&
			next?.sessionId === publishedActivity?.sessionId
		)
			return;
		const snapshot = next ?? {
			sessionId: publishedActivity?.sessionId,
			activity: null,
		};
		publishedActivity = next;
		try {
			options.pi.events.emit(
				"pi-continue-watchdog:activity",
				Object.freeze(snapshot),
			);
		} catch {
			// An observer must not interfere with the watchdog or its widget.
		}
	};

	const clearStateStatus = (): void => {
		options.reportPane?.(null);
		publishActivity(null);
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
			const status = stateStatusProjection();
			if (status === null || ctx === null) {
				clearStateStatus();
				return;
			}
			options.reportPane?.(
				status.activity === "running" || status.cycleRunning,
			);
			publishActivity({
				sessionId: ctx.sessionManager.getSessionId(),
				activity: status.activity,
			});
			if (typeof ctx.ui.setWidget !== "function") return;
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
		lateChild = undefined;
		children?.end();
		deliveredChecks.clear();
		const displayed = visiblePrivateDecision;
		const previousPublicationCycle = publicationCycle;
		publicationCycle += 1;
		failureRecoveryStreak = 0;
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
			publication.controller.snapshot.primaryAttempt ===
				publication.primaryAttempt &&
			publication.controller.snapshot.totalAttempt ===
				publication.totalAttempt &&
			!publication.controller.snapshot.decisionOpen
		) {
			publication.controller.rollbackValidContinue(
				publication.chargeKind,
				publication.primaryAttempt,
				publication.totalAttempt,
			);
		}
		pendingContinuationPublication = null;
		localActivityGeneration += 1;
		if (activeDecision !== null) {
			retainInquiryCleanup(activeDecision);
			retryInquiryCleanup();
		}
		activeDecision = null;
		selfDecisionRun = { kind: "none" };
		suppressDecisionAbort = false;
		decisionAssistantToSplice = null;
		capturedDecisionResponse = null;
		pendingFinalization = null;
		pendingContinuationPublication = null;
		retirePrivateProgress(displayed);
		// Human/abort unlock must not inherit automatic terminal publication intent.
		pendingUnlock = null;
		exhaustionEventPublished = false;
		exhaustionPublicationRetired = false;
		exhaustionEventPublicationInFlight = false;
		finalBudgetWork = null;
		observeAggregate();
	};

	const observeDomainDisablement = (claim: HubMainClaim) => {
		const ctx = sessionContext;
		const controller = currentController(claim);
		if (ctx === null || controller === null || !owns(claim)) return undefined;
		const cycle = publicationCycle;
		const lifecycle = lifecycleGeneration;
		try {
			const leaf = ctx.sessionManager.getLeafId();
			if (leaf !== undefined)
				return { claim, controller, ctx, cycle, lifecycle, leaf };
		} catch {
			// An unavailable branch cannot safely receive the notice.
		}
		return undefined;
	};

	const disableDomain = (
		notice?: ReturnType<typeof observeDomainDisablement>,
	): void => {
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
		if (notice === undefined) return;
		const { claim, controller, ctx, cycle, lifecycle, leaf } = notice;
		// Disablement advances the observed cycle once through operational cleanup.
		// A separate replacement before or during cleanup cannot receive the notice.
		const noticeCurrent = (): boolean =>
			!stopped &&
			sessionContext === ctx &&
			lifecycleGeneration === lifecycle &&
			publicationCycle === cycle + 1 &&
			currentController(claim) === controller;
		try {
			if (
				noticeCurrent() &&
				ctx.sessionManager.getLeafId() === leaf &&
				noticeCurrent()
			)
				options.pi.appendEntry<WatchdogStopNoticeEntry>(
					WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
					{
						kind: "disabled",
						locked: controller.snapshot.locked,
						reason:
							"The watchdog could not verify process coordination. Automatic continuation is unavailable.",
					},
				);
		} catch {
			// An observation failure must not weaken fail-closed cleanup.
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

	const sessionActivityIdle = (): boolean => {
		if (!activitySource) return true;
		if (settlementPending) return false;
		try {
			return activityIdle(activitySource.getSessionActivity());
		} catch {
			// A failed observation cannot authorize automatic work.
			return false;
		}
	};
	const activityAllowsWork = (): boolean =>
		!observedActivityBusy && sessionActivityIdle();
	const localIdle = (): boolean => !localAiBusy && activityAllowsWork();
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
		(!localAiBusy || selfDecisionRun.kind !== "none") &&
		activityAllowsWork() &&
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

	/** Persist one host-authored terminal outcome without a model-facing body. */
	const appendHostOutcome = (data: {
		readonly reasonType: string;
		readonly reason: string;
		readonly exchangeId: string;
		readonly cycleId: number;
		readonly effect?: "callback-suspended" | "paused-unlocked";
	}): boolean => {
		try {
			// The shared entry type is owned concurrently with its renderer. Until
			// that interface lands, paused-unlocked is deliberate metadata carried
			// in the same record rather than a second status/toast.
			options.pi.appendEntry<AiUnlockEntry>(
				AI_UNLOCK_ENTRY_TYPE,
				data as AiUnlockEntry,
			);
			return true;
		} catch {
			return false;
		}
	};

	const retireManagedWait = (wait: ManagedWait): void => {
		if (managedWait === wait) managedWait = undefined;
		wait.registration.cancel();
	};

	const failManagedWait = (
		ctx: ExtensionContext,
		wait: ManagedWait,
		reason: string,
	): void => {
		if (!owns(wait.claim)) {
			retireManagedWait(wait);
			return;
		}
		retireManagedWait(wait);
		if (wait.registration.kind === "child" && wait.committed) {
			lateChild = {
				child: wait.registration.child,
				claim: wait.claim,
				sessionId: wait.sessionId,
				sourceLeaf: wait.sourceLeaf,
			};
		}
		const transition = wait.controller.unlock();
		applyTransition(transition, ctx, {
			claim: wait.claim,
			suppressNotify: true,
		});
		if (
			!appendHostOutcome({
				reasonType: "WAKE_FAILED",
				reason,
				exchangeId: wait.wakeId,
				cycleId: 0,
				effect: "paused-unlocked",
			})
		) {
			try {
				ctx.ui.notify(reason, "warning");
			} catch {
				/* A headless host may reject the fallback notice. */
			}
		}
	};

	const drainManagedWait = (): void => {
		const wait = managedWait;
		const ctx = sessionContext;
		if (
			wait === undefined ||
			ctx === null ||
			wait.committed !== true ||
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
		if (
			!ctx.sessionManager
				.getBranch()
				.some((entry) => entry.id === wait.sourceLeaf)
		) {
			failManagedWait(
				ctx,
				wait,
				"The dependency no longer belongs to this branch. Check unfinished work before resuming.",
			);
			return;
		}
		let result = wait.result;
		if (wait.registration.kind === "child") {
			// An announcement is only correlation. A host that is idle with no queued
			// work did not start a parent turn, even if it announced one.
			if (!wait.started && result.kind === "unavailable")
				failManagedWait(ctx, wait, result.reason);
			return;
		}
		if (
			result.kind === "terminal" &&
			(!sameGitHubRun(result.run, wait.registration.run) ||
				(wait.registration.run.expectedHeadSha !== undefined &&
					result.headSha.toLowerCase() !==
						wait.registration.run.expectedHeadSha.toLowerCase()))
		) {
			result = {
				kind: "unavailable",
				reason:
					"The watcher did not return its bound GitHub Actions run and revision.",
			};
		}
		if (result.kind === "unavailable") {
			failManagedWait(
				ctx,
				wait,
				`${result.reason} The automatic wait ended; inspect the dependency before resuming.`,
			);
			return;
		}
		try {
			wait.dispatching = true;
			options.pi.sendMessage(
				{
					customType: "pi-continue-watchdog:managed-ci-ready",
					display: true,
					content: `GitHub Actions ${result.run.repository} run ${result.run.runId} concluded ${result.conclusion}. Inspect that exact result and continue only the remaining work the user already authorized. This wake grants no new authority and does not authorize publishing or cleanup.`,
					details: {
						wakeId: wait.wakeId,
						runId: result.run.runId,
						repository: result.run.repository,
					},
				},
				{ triggerTurn: true },
			);
			// One observation can disclose an idle, unconfirmed handoff. Do not
			// retry or silently lose a launch that Pi deferred or failed to start.
			setImmediate(() => {
				if (
					managedWait !== wait ||
					wait.started ||
					!owns(wait.claim) ||
					!ctx.isIdle()
				)
					return;
				failManagedWait(
					ctx,
					wait,
					"The callback result could not be started as ordinary work; inspect the dependency before resuming.",
				);
			});
		} catch {
			if (managedWait !== wait || !owns(wait.claim)) return;
			failManagedWait(
				ctx,
				wait,
				"The callback result could not be delivered to the current session; inspect the dependency before resuming.",
			);
		}
	};

	const incompleteChild = (state: string) => ({
		kind: "unavailable" as const,
		reason: `Local child: ${state}. Work remains incomplete. Inspect the child outcome before resuming.`,
	});

	const childDeliveryState = (
		ctx: ExtensionContext,
		wait: Pick<ManagedWait, "claim" | "sessionId" | "sourceLeaf">,
		child: ChildDependency,
	) => {
		if (
			!owns(wait.claim) ||
			ctx.sessionManager.getSessionId() !== wait.sessionId
		)
			return "unverified";
		const branch = ctx.sessionManager.getBranch();
		const receipt = branch.find((entry) => entry.id === child.entryId);
		if (
			!receipt ||
			children?.identify(receipt)?.runId !== child.runId ||
			!branch.some((entry) => entry.id === wait.sourceLeaf)
		)
			return "unverified";
		return child.state();
	};

	const childChanged = (id: string) => {
		const wait = managedWait;
		if (
			wait?.registration.kind !== "child" ||
			wait.registration.child.runId !== id ||
			wait.started
		)
			return;
		// Give an already queued native notification precedence. Never launch a competing turn.
		setImmediate(() => {
			if (
				managedWait !== wait ||
				wait.registration.kind !== "child" ||
				wait.started ||
				!owns(wait.claim)
			)
				return;
			const state = wait.registration.child.state();
			if (state === "running") return;
			wait.result = incompleteChild(state);
			drainManagedWait();
		});
	};

	const settleManagedWake = (ctx: ExtensionContext): void => {
		const wait = managedWait;
		if (wait === undefined) return;
		if (!wait.started) {
			if (wait.registration.kind === "child") {
				wait.announced = false;
				drainManagedWait();
				return;
			}
			if (wait.dispatching && ctx.isIdle() && !hasPendingMessages())
				failManagedWait(
					ctx,
					wait,
					"The callback result could not be started as ordinary work; inspect the dependency before resuming.",
				);
			return;
		}
		// The wake is a one-shot host fence. Once ordinary work really started,
		// its outcome belongs to that turn; neither success nor failure is a CI
		// verdict or permission to publish.
		retireManagedWait(wait);
	};

	const sameClaim = (left: HubMainClaim, right: HubMainClaim): boolean =>
		left.attachmentId === right.attachmentId &&
		left.generation === right.generation;

	const preservedHandoffLive = (claim?: HubMainClaim | null): boolean =>
		preservedHandoff !== null &&
		owns(preservedHandoff.claim) &&
		(claim == null || sameClaim(preservedHandoff.claim, claim));

	const retirePreservedHandoff = (): void => {
		preservedHandoff = null;
	};

	/** The same fresh silent lock agent_start uses for unrelated work. */
	const ensureFreshLock = (claim: HubMainClaim): void => {
		const controller = currentController(claim);
		if (controller === null || !owns(claim)) return;
		const transition = controller.ensureLocked();
		if (!transition.applied) return;
		clearOperationalPendingWork();
		applyTransition(transition, undefined, {
			suppressNotify: true,
			claim,
		});
	};

	const manualUnlockReleasedRun = (claim: HubMainClaim): boolean =>
		preservedHandoffLive(claim);

	const handleManualUnlock = (
		_ctx: RuntimeContext,
		claim: HubMainClaim,
	): void => {
		if (!owns(claim)) return;
		// Remember a continuation Pi has already accepted. Do not abort it, do
		// not mark it cancelled, and do not drop the identity ask-only and
		// native-abort quieting still need.
		const owned = watchdogOwnedRun;
		if (owned !== null && owns(owned.claim) && sameClaim(owned.claim, claim)) {
			preservedHandoff = {
				claim: owned.claim,
				exchangeId: owned.exchangeId,
				cycleId: owned.cycleId,
			};
		}
		clearOperationalPendingWork();
	};

	/**
	 * Cancel the pending private decision from Pi's idle interrupt.
	 * The main session is idle, so this records a user cancel and does not
	 * abort the main run or claim an agent abort.
	 */
	const cancelPendingPrivateDecision = (
		ctx: ExtensionContext,
	): { readonly action: "handled" } | undefined => {
		const active = activeDecision;
		if (
			active?.privateRun === undefined ||
			active.privateRun.completed ||
			active.invalidated ||
			!owns(active.claim)
		) {
			return undefined;
		}
		const controller = currentController(active.claim);
		if (controller?.snapshot.decisionOpen !== true) return undefined;
		const claim = active.claim;
		const transition = controller.unlock();
		clearOperationalPendingWork();
		applyTransition(transition, ctx, {
			claim,
			suppressNotify: true,
		});
		if (transition.applied && owns(claim)) {
			try {
				options.pi.appendEntry(HUMAN_UNLOCK_ENTRY_TYPE, {
					reason: IDLE_INTERRUPT_CANCEL_REASON,
				});
			} catch {
				// Cancellation already happened. A failed record must not restore the child.
			}
		}
		return { action: "handled" };
	};

	const silentlyAbandonDecision = (
		reason?: string,
		active = activeDecision,
		reasonType = "WATCHDOG_ERROR",
	): void => {
		const controller = options.controllerHolder.controller;
		const shouldReport =
			reason !== undefined &&
			active !== null &&
			owns(active.claim) &&
			controller?.snapshot.locked === true;
		// Unlock first so locked=false is authoritative, then clear runtime work.
		controller?.unlock();
		clearOperationalPendingWork();
		if (shouldReport && active !== null && owns(active.claim))
			appendHostOutcome({
				reasonType,
				reason,
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
				effect: "paused-unlocked",
			});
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
		const evidence = captureAuthorizedWorkEvidence(ctx.sessionManager);
		const dependencies = dependencyView(ctx, children, evidence);
		const latestInput =
			evidence.trustedUserText.findLast((text) => text.trim()) ?? "";
		const scopeBoundary =
			evidence.trustedUserText.findLast(
				(text) =>
					hasExplicitWorkHold(text) ||
					isExplicitWorkResumption(text) ||
					explicitVerificationStep(text) !== undefined,
			) ?? "";
		const userHold = hasExplicitWorkHold(scopeBoundary);
		const requestedVerification = explicitVerificationStep(
			isExplicitWorkResumption(latestInput)
				? (evidence.inputs.findLast(
						(input) => !isExplicitWorkResumption(input.text),
					)?.text ?? "")
				: latestInput,
		);
		// Provenance only identifies the speaker. A new cycle needs a usable
		// verification request or explicit resumption before recovery can run.
		// In a live cycle a prior accepted handoff establishes continuity,
		// never new scope; a later user hold still wins.
		const authorized =
			!userHold &&
			(requestedVerification !== undefined ||
				isExplicitWorkResumption(latestInput) ||
				controller.snapshot.attempt > 0);
		const verificationStep = buildAuthorizedVerificationStep(evidence.inputs);
		const questionnaireAvailable = () => {
			try {
				return (
					ctx.hasUI &&
					options.pi.getActiveTools().includes(HUMAN_QUESTIONNAIRE_TOOL)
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
			const index = branch.findIndex((entry) => entry.id === sourceLeaf);
			// Context-excluded audit/usage metadata is not a new model source.
			return (
				index >= 0 &&
				branch
					.slice(index + 1)
					.every(
						(entry) =>
							(entry.type === "custom_message" &&
								entry.customType === IMPLICIT_TASK_MESSAGE_TYPE) ||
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
		const cycleId = active.protocol.currentCycleId;
		const progressLabel = (preferred: string) => {
			const matchedReasonType =
				matchDecisionReasonType(preferred, config.continueReasonTypes) ??
				config.continueReasonTypes[0];
			return { matchedReasonType, reasonType: matchedReasonType.toUpperCase() };
		};
		const stopPlan = (
			preferred: string,
			reason: string,
		): Extract<DecisionProtocolPlan, { outcome: "unlock" }> => {
			const label =
				matchDecisionReasonType(preferred, config.reasonTypes) ??
				config.reasonTypes.find(
					(type) => !matchDecisionReasonType(type, BUILT_IN_CONFIG.reasonTypes),
				);
			return {
				outcome: "unlock",
				cycleId,
				callback: false,
				paused: preferred !== "JOB_DONE",
				configurationFailure: !label,
				matchedReasonType: label,
				reasonType: label?.toUpperCase() ?? "CONFIGURATION",
				reason: label
					? reason
					: `No configured label for ${preferred}. Automatic work paused. ${reason}`,
			};
		};
		const planFor = (decision: TaskAssessment): DecisionProtocolPlan => {
			if (decision.kind === "continue")
				return {
					outcome: "continue",
					cycleId,
					...progressLabel("WORK_REMAINS"),
					reason: decision.reason,
				};
			return stopPlan(
				decision.kind === "done"
					? "JOB_DONE"
					: decision.blocker === "user"
						? "WAIT_USER"
						: "JOB_BLOCKED",
				decision.reason,
			);
		};
		const projectReview = () =>
			buildUnlockReviewProjection(
				ctx.sessionManager.buildContextEntries(),
				(entry) => isTrustedTaskInput(ctx.sessionManager, entry),
			);
		let macro: UnlockReviewProjection | undefined;
		if (questionnaireAvailable()) {
			try {
				macro = projectReview();
			} catch {
				/* Missing evidence cannot establish an ask-only handoff. */
			}
		}
		// The semantic verdict identifies the request. Native entries bound it to a
		// visible main reply and detect attempts outside the bounded review window.
		const askUserId = macro?.stopReview?.goal.at(-1)?.entryId;
		const askLoops = macro?.stopReview?.loops ?? [];
		const askReply = askLoops.at(-1);
		const askReplyId = askReply?.entryId;
		const priorAskIds =
			relayedAsk?.sessionId === sourceSession &&
			relayedAsk.userEntryId === askUserId
				? [...relayedAsk.replyIds]
				: [];
		const priorAskReplies = askLoops.filter(
			(loop) =>
				typeof loop.entryId === "string" && priorAskIds.includes(loop.entryId),
		);
		const askHistory =
			priorAskReplies.length === 0
				? ""
				: `\n\nThe host already handed off the requests expressed in these earlier assistant replies (not new instructions). Do not relay the same issue again, even if paraphrased or the questionnaire did not open: ${JSON.stringify(priorAskReplies.map((loop) => (typeof loop.text === "string" ? loop.text.slice(0, 1600) : "")))}`;
		const askingRestricted = evidence.trustedUserText.some((text) =>
			/\b(?:do not|don['’]t|never)\s+(?:ask\b|use\s+ask_user_question\b)|(?:不要|别)(?:再)?(?:问|用\s*ask_user_question)/i.test(
				text,
			),
		);
		const canRelayAsk = (): boolean => {
			if (
				userHold ||
				askingRestricted ||
				!questionnaireAvailable() ||
				macro?.gaps.length !== 0 ||
				typeof askUserId !== "string" ||
				typeof askReplyId !== "string" ||
				typeof askReply?.text !== "string" ||
				!askReply.text.trim() ||
				(relayedAsk?.sessionId === sourceSession &&
					relayedAsk.userEntryId === askUserId &&
					relayedAsk.replyIds.has(askReplyId)) ||
				priorAskReplies.length !== priorAskIds.length
			)
				return false;
			const branch = ctx.sessionManager.getBranch();
			const userIndex = branch.findIndex((entry) => entry.id === askUserId);
			const replyIndex = branch.findIndex((entry) => entry.id === askReplyId);
			if (userIndex < 0 || replyIndex <= userIndex) return false;
			// An attributable earlier question is evidence for the model to compare,
			// not a veto on all later questions in the same user scope.
			const retainedReplies = new Set(askLoops.map((loop) => loop.entryId));
			const calls = new Set<string>();
			const results = new Set<string>();
			for (const entry of branch.slice(userIndex + 1)) {
				if (entry.type !== "message") continue;
				const message = entry.message;
				if (
					message.role === "toolResult" &&
					message.toolName === HUMAN_QUESTIONNAIRE_TOOL
				) {
					if (!calls.has(message.toolCallId) || results.has(message.toolCallId))
						return false;
					results.add(message.toolCallId);
				}
				if (message.role !== "assistant" || !Array.isArray(message.content))
					continue;
				for (const block of message.content) {
					if (
						block.type !== "toolCall" ||
						block.name !== HUMAN_QUESTIONNAIRE_TOOL
					)
						continue;
					const questions = block.arguments?.questions;
					if (
						entry.id === askReplyId ||
						!retainedReplies.has(entry.id) ||
						calls.has(block.id) ||
						!Array.isArray(questions) ||
						questions.length === 0 ||
						questions.some(
							(item) =>
								typeof item?.question !== "string" || !item.question.trim(),
						)
					)
						return false;
					calls.add(block.id);
				}
			}
			return true;
		};
		const pausePrivateExecution = (preStartFailure?: {
			readonly session?: PrivateSessionEvidence;
		}): void => {
			const failureCurrent = (): boolean =>
				preStartFailure === undefined
					? activeDecision === active && owns(active.claim)
					: scopeCurrent();
			if (!failureCurrent()) return;
			appendStatus({
				kind: "other-error",
				exchangeId: active.exchangeId,
				cycleId: active.protocol.currentCycleId,
				message: "Private decision execution failed; no outcome was accepted.",
			});
			if (!failureCurrent()) return;
			const diagnostic =
				preStartFailure === undefined
					? ""
					: `\n${privateSessionNoticeLine(preStartFailure.session)}`;
			silentlyAbandonDecision(
				`The private decision could not be completed. Review the watchdog diagnostic before resuming.${diagnostic}`,
				active,
			);
		};
		const privateAudit = config.unlockReviewEnabled && !userHold;
		const user = evidence.inputs.at(-1)?.id;
		if (
			privateAudit &&
			(rejectionCycle.session !== sourceSession ||
				(user !== undefined && user !== rejectionCycle.user))
		) {
			rejectionCycle = { session: sourceSession, user, count: 0 };
		}
		const budget = rejectionCycle;
		const priorRejections = budget.count;
		if (privateAudit && priorRejections >= AUDIT_REJECTION_LIMIT) {
			if (current()) silentlyAbandonDecision();
			return;
		}
		let pendingStop: TaskAssessment | undefined;
		let objections = 0;
		let dispute: string | undefined;
		let submittedReview: { auditorId: string; round: number } | undefined;
		let reviewFailure: WatchdogFailure["stage"] | undefined;
		let reviewDisposition: UnlockReviewRecord["outcome"] | undefined;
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
					...(privateAudit && sourceLeaf && { anchorId: sourceLeaf }),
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
				signal: operation.abort.signal,
				isCurrent: current,
				prompt: (file, feedback) =>
					buildDecisionFilePrompt(
						config.decisionPrompt,
						config.reasonTypes,
						config.continueReasonTypes,
						file,
						questionnaireAvailable(),
						privateAudit,
					) +
					dependencies.text +
					(supplement ? `\n\n${supplement}` : "") +
					askHistory +
					(feedback ? `\n\n${feedback}` : ""),
				correction: (error, file, rejection) =>
					buildDecisionFileReaskPrompt(
						config.decisionPrompt,
						config.reasonTypes,
						config.continueReasonTypes,
						file,
						error,
						rejection,
						questionnaireAvailable(),
						privateAudit,
					) + dependencies.text,
				onProgress: (progress) => {
					if (current()) observePrivateProgress(active, progress);
				},
				onStarted: ({ inquiry, sessionId }) => {
					if (!current()) return;
					if (
						(operation.sessionId !== undefined &&
							operation.sessionId !== sessionId) ||
						(inquiry === "initial" && operation.inquiry !== undefined) ||
						(inquiry === "reconsideration" &&
							(operation.inquiry === undefined ||
								(operation.inquiry === "reconsideration" &&
									(!privateAudit || objections !== 2))))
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
						round: objections + 1,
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
					if (privateAudit && observation.outcome.kind === "valid") {
						const candidate = observation.outcome.decision;
						pendingStop = candidate.kind !== "continue" ? candidate : undefined;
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
						round: objections + 1,
						...observation,
					});
				},
				audit: privateAudit
					? {
							priorRejections,
							dependencies: dependencies.text,
							advisoryInput: () =>
								advisoryInput(macro ?? projectReview(), evidence.inputs),
							evidence: () =>
								taskEvidence(ctx.cwd, latestInput, ctx.isProjectTrusted()),
							canAsk: questionnaireAvailable(),
							onStarted: (auditorId, round) => {
								submittedReview = { auditorId, round };
							},
							onVerdict: (
								{ verdict, reason },
								proposal,
								round,
								auditorId,
								usage,
							) => {
								if (
									!current() ||
									budget !== rejectionCycle ||
									round !== objections + 1 ||
									budget.count !== priorRejections + objections ||
									budget.count >= AUDIT_REJECTION_LIMIT
								)
									throw new Error("Stale audit round.");
								reviewDisposition =
									verdict === "accept"
										? "supported"
										: verdict === "reject"
											? "challenged"
											: verdict === "ask_only"
												? "ask_only"
												: "abstained";
								if (verdict === "reject") {
									objections++;
									budget.count++;
									const grounds = safeAuditText(proposal.reason)
										? proposal.reason
										: "[redacted]";
									dispute = `${budget.count}/${AUDIT_REJECTION_LIMIT}. Advocate: ${grounds} Auditor: ${reason} User intervention required.`;
								}
								audit(UNLOCK_REVIEW_ENTRY_TYPE, {
									version: 1,
									projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
									exchangeId: active.exchangeId,
									cycleId: active.protocol.currentCycleId,
									childSessionId: operation.sessionId,
									auditorId,
									...(usage && { usage, usageScope: "terminal-response" }),
									round,
									cycleRejections: budget.count,
									outcome: reviewDisposition,
								});
							},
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
				if (!active.submitted) {
					// The exact setup failure can explain the pause without authorizing
					// a consumed decision, recovery turn, or model-facing outcome.
					pausePrivateExecution(result);
					return;
				}
				if (result.sessionId !== operation.sessionId)
					throw new Error("Private decision execution failed.");
				operation.completed = true;
				const cycleId = active.protocol.currentCycleId;
				pendingFinalization = {
					active,
					cycleId,
					plan: { outcome: "ignored" },
					session: result.session,
					failure: {
						stage: "private-execution",
						nextStep: authorized ? verificationStep : "",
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
			if (result.kind === "decision-failed" && result.reviewFailure) {
				if (
					result.reviewFailure === "rejected" &&
					budget === rejectionCycle &&
					budget.count === AUDIT_REJECTION_LIMIT &&
					dispute
				) {
					silentlyAbandonDecision();
					if (owns(active.claim)) {
						try {
							options.pi.appendEntry<WatchdogStopNoticeEntry>(
								WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
								{ kind: "unresolved", locked: false, reason: dispute },
							);
						} catch {
							ctx.ui.notify(
								`Unresolved disagreement (history unavailable): ${dispute}`,
								"warning",
							);
						}
					}
					return;
				}
				// No approval: preserve credential boundaries and verify live wakes below.
				if (!pendingStop) throw new Error("Review lost its pending stop.");
				if (reviewDisposition === "abstained")
					reviewFailure = "review-insufficient-evidence";
				else {
					reviewFailure = submittedReview
						? "review-no-answer"
						: "review-not-submitted";
					audit(UNLOCK_REVIEW_ENTRY_TYPE, {
						version: 1,
						projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
						exchangeId: active.exchangeId,
						cycleId: active.protocol.currentCycleId,
						childSessionId: operation.sessionId,
						...submittedReview,
						cycleRejections: budget.count,
						outcome: "incomplete",
						incompleteStage: submittedReview ? "submitted" : "not-submitted",
					});
				}
				plan = planFor(pendingStop);
			} else if (result.kind === "decision-failed") {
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
				plan = planFor(result.decision);
			}
			if (userHold) {
				const cancelled = isExplicitWorkCancellation(scopeBoundary);
				plan = {
					outcome: "unlock",
					cycleId: active.protocol.currentCycleId,
					callback: false,
					reasonType: cancelled ? "USER_CANCELLED" : "WAIT_USER",
					reason: cancelled
						? "The user cancelled this work; no automatic resume is scheduled."
						: "The latest user instruction put this work on hold. Resume only after the user reauthorizes it.",
				};
			}
			const initialAsk =
				result.kind === "decision" &&
				result.decision.kind === "continue" &&
				result.decision.askOnly === true;
			if (
				!userHold &&
				(initialAsk ||
					(plan.outcome === "unlock" && reviewDisposition === "ask_only"))
			) {
				const pause = stopPlan(
					"WAIT_USER",
					"The user decision is still needed; the watchdog could not open the questionnaire.",
				);
				plan = pause;
				if (
					typeof askUserId === "string" &&
					typeof askReplyId === "string" &&
					canRelayAsk()
				) {
					active.askRelay = {
						sessionId: sourceSession,
						userEntryId: askUserId,
						replyEntryId: askReplyId,
						available: canRelayAsk,
						pause,
					};
					plan = {
						outcome: "continue",
						cycleId: active.protocol.currentCycleId,
						...progressLabel("WORK_REMAINS"),
						reason:
							"Use ask_user_question to ask the outstanding clarification or approval from your last ordinary reply. Do not perform the action that depends on it before the user answers.",
					};
				}
			}
			let reconcileWait: PendingFinalization["reconcileWait"];
			let failure: WatchdogFailure | undefined;
			if (
				result.kind === "decision-failed" &&
				!result.reviewFailure &&
				authorized
			) {
				failure = { stage: "private-format", nextStep: verificationStep };
			}
			if (plan.outcome === "unlock") {
				const proposal =
					result.kind === "decision" ? result.decision : pendingStop;
				const permissionBoundary = userHold || proposal?.kind === "blocked";
				const callbackLabel = matchDecisionReasonType(
					"WAIT_CALLBACK",
					config.reasonTypes,
				);
				const blocker =
					!userHold &&
					reviewDisposition !== "ask_only" &&
					proposal?.kind === "blocked" &&
					proposal.blocker === "dependency"
						? proposal
						: undefined;
				const selection = blocker?.dependencyRef
					? dependencies.candidates.get(blocker.dependencyRef)
					: undefined;
				if (selection?.source === "child") {
					const childPause = (state: string) =>
						stopPlan(
							"JOB_BLOCKED",
							`Local child: ${state}. Work remains incomplete. Inspect the child outcome before resuming. ${proposal?.reason ?? ""}`,
						);
					const state = selection.state();
					const cancel =
						state === "running" && callbackLabel && sourceLeaf
							? selection.register()
							: undefined;
					if (cancel && callbackLabel && sourceLeaf) {
						const wait: ManagedWait = {
							claim: active.claim,
							controller,
							sessionId: sourceSession,
							sourceLeaf,
							registration: { kind: "child", child: selection, cancel },
							wakeId: active.exchangeId,
							dispatching: false,
						};
						managedWait = wait;
						reconcileWait = () => {
							const latest = selection.state();
							return latest === "running" &&
								managedWait === wait &&
								!wait.result
								? undefined
								: childPause(latest);
						};
						plan = {
							...plan,
							configurationFailure: false,
							callback: true,
							matchedReasonType: callbackLabel,
							reasonType: "WAIT_CALLBACK",
							reason: "Waiting for the selected local child to finish.",
						};
					} else
						plan = childPause(
							state === "running"
								? "running without a verified return route"
								: state,
						);
				} else if (selection?.source === "ci" && callbackLabel) {
					const target = selection.run;
					const check = `${runIdentityKey(target)}:${target.expectedHeadSha ?? "unknown"}:${selection.status}:inspect`;
					const incomplete = () =>
						stopPlan(
							"JOB_BLOCKED",
							`GitHub Actions ${target.repository} run ${target.runId} could not be verified. Check the run and revision before resuming.`,
						);
					const terminalPlan = (
						value: GitHubRunTerminal,
					): DecisionProtocolPlan => {
						const key = terminalCheckKey(value);
						if (!authorized || deliveredChecks.has(key))
							return stopPlan(
								"JOB_BLOCKED",
								`GitHub Actions run ${target.runId} concluded ${value.conclusion}. Review remaining work before resuming.`,
							);
						active.dependencyCheck = key;
						return {
							outcome: "continue",
							cycleId,
							...progressLabel("VERIFYING"),
							reason: `Verify remaining authorized work against GitHub Actions ${value.run.repository} run ${value.run.runId} (${value.conclusion}); this does not authorize publication or cleanup.`,
						};
					};
					const run =
						ctx.isProjectTrusted() && !deliveredChecks.has(check)
							? await bindObservedGitHubRun(
									options.pi,
									target,
									{
										trustedUserText: dependencies.evidence.trustedUserText,
										toolText: dependencies.evidence.toolText
											.flatMap(jsonRowsFromToolText)
											.map((row) => JSON.stringify(row)),
									},
									ctx.cwd,
									operation.abort.signal,
								)
							: null;
					const registration =
						run === null || !current()
							? undefined
							: await (options.watchGitHubRun ?? watchGitHubRun)(
									options.pi,
									run,
									ctx.cwd,
									operation.abort.signal,
								);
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
					const exact =
						run !== null &&
						registration !== undefined &&
						registration.kind !== "unavailable" &&
						sameGitHubRun(run, registration.run) &&
						(run.expectedHeadSha === undefined ||
							run.expectedHeadSha.toLowerCase() ===
								(registration.kind === "terminal"
									? registration.headSha
									: registration.run.expectedHeadSha
								)?.toLowerCase());
					if (registration?.kind === "watching" && exact && sourceLeaf) {
						const wait: ManagedWait = {
							sourceLeaf,
							claim: active.claim,
							controller,
							sessionId: sourceSession,
							registration,
							wakeId: active.exchangeId,
							dispatching: false,
						};
						managedWait = wait;
						reconcileWait = () => {
							if (managedWait !== wait) return incomplete();
							const early = wait.result;
							if (!early) return;
							if (early.kind === "unavailable")
								return early.cause === "authentication-required"
									? stopPlan("WAIT_USER", early.reason)
									: incomplete();
							return sameGitHubRun(registration.run, early.run) &&
								(!registration.run.expectedHeadSha ||
									registration.run.expectedHeadSha.toLowerCase() ===
										early.headSha.toLowerCase())
								? terminalPlan(early)
								: incomplete();
						};
						void registration.completion.then(
							(value) => {
								if (managedWait !== wait) return;
								wait.result = value;
								drainManagedWait();
							},
							() => {
								if (managedWait !== wait) return;
								wait.result = {
									kind: "unavailable",
									reason:
										"The watcher failed to deliver the registered result.",
								};
								drainManagedWait();
							},
						);
						plan = {
							...plan,
							configurationFailure: false,
							callback: true,
							matchedReasonType: callbackLabel,
							reasonType: "WAIT_CALLBACK",
							reason: `Waiting for GitHub Actions ${registration.run.repository} run ${registration.run.runId}.`,
						};
						// Reconcile a completion already settled when the registration returned.
						await Promise.resolve();
					} else if (registration?.kind === "terminal" && exact) {
						plan = terminalPlan(registration);
					} else {
						if (registration?.kind === "watching") registration.cancel();
						// A credential gate is not something to retry in a recovery turn.
						if (
							registration?.kind === "unavailable" &&
							registration.cause === "authentication-required"
						) {
							plan = stopPlan("WAIT_USER", registration.reason);
						} else {
							plan = incomplete();
							if (
								requestedVerification &&
								target.expectedHeadSha &&
								!deliveredChecks.has(check) &&
								ctx.isProjectTrusted()
							) {
								active.dependencyCheck = check;
								failure = {
									stage: reviewFailure ?? "dependency-check",
									nextStep: `Compare the recorded GitHub Actions ${target.repository} run ${target.runId} at ${target.expectedHeadSha} with the revision required by the user. Use retained evidence only. Do not repeat the failed lookup, publish or retry the run.`,
								};
							}
						}
					}
				} else if (blocker) {
					plan = stopPlan(
						"JOB_BLOCKED",
						`${blocker.reason} ${selection ? "Automatic waiting is disabled." : "No current dependency could be bound."} Resume when the prerequisite is available.`,
					);
				} else if (!permissionBoundary && reviewFailure !== undefined) {
					failure = {
						stage: reviewFailure,
						nextStep: authorized ? verificationStep : "",
					};
				}
			}
			pendingFinalization = {
				active,
				cycleId: active.protocol.currentCycleId,
				plan,
				reconcileWait,
				failure,
				reconsidered: result.reconsidered,
				session: result.session,
			};
			await deliverPending(ctx);
			drainManagedWait();
			await maybePublishUserReady();
		} catch {
			pausePrivateExecution();
		} finally {
			if (managedWait?.wakeId === active.exchangeId && !managedWait.committed)
				cancelManagedWait();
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
			silentlyAbandonDecision(
				"The watchdog could not open the private decision. Inspect its diagnostic before resuming.",
			);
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
			primaryAttempt: controllerSnapshot?.primaryAttempt ?? null,
			totalAttempt: controllerSnapshot?.totalAttempt ?? null,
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
				const disablement = observeDomainDisablement(before.claim);
				let confirmed = false;
				try {
					confirmed = await options.processDomain.confirm(before.fence);
				} catch {
					disableDomain(disablement);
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
		restartOptions?: {
			readonly notifyLocked?: boolean;
			readonly userTakeover?: boolean;
		},
	): void => {
		const claim = getMainClaim();
		const controller = currentController(claim);
		if (claim === null || controller === null || !owns(claim)) return;
		retirePreservedHandoff();

		const before = controller.snapshot;
		const interrupted =
			activeDecision ?? pendingContinuationPublication?.active;
		const reportTakeover =
			restartOptions?.userTakeover === true &&
			before.locked &&
			((interrupted !== undefined && interrupted !== null) ||
				before.decisionOpen ||
				before.attempt > 0 ||
				before.decisionFailed);
		const unlockTransition = controller.unlock();
		if (stopIfStale(claim)) return;

		clearOperationalPendingWork();
		if (stopIfStale(claim)) return;

		applyTransition(unlockTransition, ctx, {
			suppressNotify: true,
			claim,
		});
		if (stopIfStale(claim)) return;
		if (reportTakeover && unlockTransition.applied) {
			appendHostOutcome({
				reasonType: "USER_TAKEOVER",
				reason:
					"New user input ended the previous automatic cycle. It does not resume on its own.",
				exchangeId: interrupted?.exchangeId ?? `takeover-${publicationCycle}`,
				cycleId: interrupted?.protocol.currentCycleId ?? 0,
			});
			if (stopIfStale(claim)) return;
		}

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
			const disablement = observeDomainDisablement(claim);
			try {
				if (!(await options.processDomain.confirm(snapshot.fence))) return;
			} catch {
				disableDomain(disablement);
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
			if (
				exhaustionPublicationRetired ||
				pendingContinuationPublication !== null ||
				finalBudgetWork !== null
			)
				return;
			if (!exhaustionEventPublished) {
				if (exhaustionEventPublicationInFlight) return;
				exhaustionEventPublicationInFlight = true;
				try {
					const exhaustedEvent = createExhaustedWatchdogEvent({
						occurredAtMs: now(),
					});
					pendingTerminalPublication = {
						publication: createSharedPublication(claim, {
							customType: WATCHDOG_EVENT_MESSAGE_TYPE,
							content: formatExhaustedWatchdogEvent(exhaustedEvent),
							display: false,
							details: exhaustedEvent,
						}),
						values: { STOP_KIND: "EXHAUSTED" },
						statusEntry: {
							type: WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
							data: {
								kind: "exhausted",
								locked: controller.snapshot.locked,
								reason: "Send a fresh request to resume.",
							},
							receipt: null,
							sending: false,
						},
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
				live.callbackSuspended ||
				!exhaustionEventPublished ||
				exhaustionPublicationRetired
			) {
				return;
			}
			exhaustionPublicationRetired = true;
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
		children?.dispose();
		children = undefined;
		options.controllerHolder.controller?.unlock();
		clearOperationalPendingWork();
		watchdogOwnedRun = null;
		retirePreservedHandoff();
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
		if (sessionContext)
			children = observeChildren(
				options.pi.events,
				sessionContext.sessionManager.getSessionId(),
				childChanged,
			);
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
			const disablement = observeDomainDisablement(active.claim);
			let confirmed = false;
			try {
				confirmed = await options.processDomain.confirm(active.domainFence);
			} catch {
				disableDomain(disablement);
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
							: snapshot.exhausted && !exhaustionPublicationRetired);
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
		// Model-facing evidence and the human entry have separate receipts.
		const status = pending.statusEntry;
		if (status !== undefined) {
			if (!confirmTerminalStatusEntry(pending, status)) return;
			if (pendingTerminalPublication !== pending) return;
		}
		pendingTerminalPublication = null;
		if (pending.active !== undefined) finishPrivateProgress(pending.active);
		if (pending.values.STOP_KIND === "EXHAUSTED")
			exhaustionEventPublished = true;
		else pendingUnlock = pending.values;
	};

	/**
	 * Publish and confirm the UI-only terminal status entry. Returns true only
	 * when a new correlated branch entry of the exact kind is observed. A void
	 * appendEntry return is not persistence evidence; retry only a confirmed
	 * absence while the current claim and cycle still hold.
	 */
	const confirmTerminalStatusEntry = (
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
			const type = status.type ?? AI_UNLOCK_ENTRY_TYPE;
			status.receipt = observeBranchEntryPublication(ctx, type, (entry) => {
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
			});
			if (
				!sharedPublicationCurrent(pending.publication) ||
				!allIdleForClaim(pending.publication.claim)
			)
				return false;
			options.pi.appendEntry(type, status.data);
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
					pending.controller.snapshot.primaryAttempt ===
						pending.primaryAttempt &&
					pending.controller.snapshot.totalAttempt === pending.totalAttempt &&
					!pending.controller.snapshot.decisionOpen
				) {
					pending.controller.rollbackValidContinue(
						pending.chargeKind,
						pending.primaryAttempt,
						pending.totalAttempt,
					);
					finalBudgetWork = null;
				}
				retainInquiryCleanup(pending.active);
				retryInquiryCleanup();
				finishPrivateProgress(pending.active);
			}
			return;
		}
		if (pendingContinuationPublication === pending) {
			pendingContinuationPublication = null;
			if (pending.active.dependencyCheck)
				deliveredChecks.add(pending.active.dependencyCheck);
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
		const primaryDelta = pending.chargeKind === "primary" ? 1 : 0;
		const ledgerCurrent = (): boolean =>
			pendingContinuationPublication === pending &&
			owns(pending.active.claim) &&
			options.controllerHolder.controller === pending.controller &&
			publicationCycle === pending.publicationCycle &&
			lifecycleGeneration === pending.lifecycleGeneration &&
			pending.controller.snapshot.locked &&
			!pending.controller.snapshot.decisionOpen &&
			!pending.controller.snapshot.decisionFailed &&
			pending.controller.snapshot.primaryAttempt ===
				pending.primaryAttempt - (pending.charged ? 0 : primaryDelta) &&
			pending.controller.snapshot.totalAttempt ===
				pending.totalAttempt - (pending.charged ? 0 : 1);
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
				pending.controller.rollbackValidContinue(
					pending.chargeKind,
					pending.primaryAttempt,
					pending.totalAttempt,
				).applied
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
				// A new idle edge may have arrived while this publication still blocked entry.
				if (activitySource) observeAggregate();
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
				const disablement = observeDomainDisablement(pending.active.claim);
				let confirmed = false;
				try {
					confirmed = await options.processDomain.confirm(
						pending.active.domainFence,
					);
				} catch {
					disableDomain(disablement);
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
					!pending.controller.reapplyValidContinue(
						pending.chargeKind,
						pending.primaryAttempt,
						pending.totalAttempt,
					).applied
				)
					return discard();
				pending.charged = true;
			}
			const failSend = (askPause?: AskRelay["pause"]): false => {
				if (!ledgerCurrent()) return false;
				refund();
				finalBudgetWork = null;
				pendingContinuationPublication = null;
				if (
					preservedHandoff?.exchangeId === pending.active.exchangeId &&
					preservedHandoff.cycleId === pending.cycleId
				) {
					retirePreservedHandoff();
				}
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
					silentlyAbandonDecision(
						askPause?.reason ??
							"The continuation could not be delivered. Check the active session before resuming.",
						pending.active,
						askPause?.reasonType,
					);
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
			const askRelay = pending.active.askRelay;
			if (askRelay !== undefined && !askRelay.available())
				return failSend(askRelay.pause);
			pending.confirmed = receipt;
			watchdogOwnedRun = {
				kind: "continuation",
				claim: pending.active.claim,
				exchangeId: pending.active.exchangeId,
				cycleId: pending.cycleId,
				...(askRelay !== undefined && {
					askOnly: { dispatched: false, answered: false },
				}),
				phase: "pending-start",
				cancelRequested: false,
			};
			if (pending.controller.snapshot.exhausted)
				finalBudgetWork = { ...watchdogOwnedRun };
			if (askRelay !== undefined) {
				if (
					relayedAsk?.sessionId !== askRelay.sessionId ||
					relayedAsk.userEntryId !== askRelay.userEntryId
				) {
					relayedAsk = {
						sessionId: askRelay.sessionId,
						userEntryId: askRelay.userEntryId,
						replyIds: new Set(),
					};
				}
				relayedAsk.replyIds.add(askRelay.replyEntryId);
			}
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
		const { active, cycleId, failure } = pending;
		let { plan } = pending;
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

		// Exact claim carried by this decision exchange — not a live re-lookup.
		const claim = active.claim;
		if (options.processDomain !== undefined) {
			if (!readyToFinalize()) return false;
			const disablement = observeDomainDisablement(claim);
			let confirmed = false;
			try {
				confirmed = await options.processDomain.confirm(active.domainFence);
			} catch {
				disableDomain(disablement);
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
		if (plan.outcome === "unlock" && plan.callback && pending.reconcileWait) {
			const replacement = pending.reconcileWait();
			if (replacement) {
				cancelManagedWait();
				plan = replacement;
				if (!readyToFinalize()) return false;
			}
		}
		if (active.askRelay !== undefined && !active.askRelay.available()) {
			plan = active.askRelay.pause;
			delete active.askRelay;
		}
		if (
			!failure &&
			(plan.outcome === "continue" || plan.outcome === "unlock")
		) {
			// Never revalidate the uppercase display value: e.g. ß and SS are distinct labels.
			const family =
				plan.outcome === "continue"
					? config.continueReasonTypes
					: config.reasonTypes;
			if (plan.outcome === "unlock" && plan.configurationFailure) {
				silentlyAbandonDecision(plan.reason, active, "CONFIGURATION");
				return false;
			}
			if (
				plan.matchedReasonType &&
				!matchDecisionReasonType(plan.matchedReasonType, family)
			) {
				silentlyAbandonDecision(
					"The configured reason policy changed. Check the configuration before resuming unfinished work.",
					active,
					"CONFIGURATION",
				);
				return false;
			}
		}
		const controllerAtCommit = options.controllerHolder.controller;
		const publicationCycleAtCommit = publicationCycle;
		const lifecycleAtCommit = lifecycleGeneration;
		const controllerBeforeCommit = controllerAtCommit?.snapshot;
		const recover =
			failure !== undefined &&
			failure.nextStep.length > 0 &&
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
							: "No safe authorized next step is available.";
				silentlyAbandonDecision();
				if (owns(claim))
					appendHostOutcome({
						reasonType: "WATCHDOG_RECOVERY",
						reason: `${stopReason} Last failure: ${failure.stage}. ${failure.nextStep || "Resume when new evidence or authorization is available."}${failure.stage === "private-execution" || failure.stage === "private-format" ? `\n${privateSessionNoticeLine(pending.session)}` : ""}`,
						exchangeId: active.exchangeId,
						cycleId,
						effect: "paused-unlocked",
					});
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
							`${failure.nextStep} ` +
							"Stop at a user approval, permission, or verified wait boundary.",
						transition: controllerAtCommit.recordValidRecoveryContinue(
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
				silentlyAbandonDecision(
					"The decision correction could not be prepared. Inspect the watchdog diagnostic before resuming.",
				);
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
							silentlyAbandonDecision(
								"The interrupted correction could not be restored. Resume after checking the previous result.",
							);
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
				silentlyAbandonDecision(
					"The corrected decision inquiry could not be delivered. Inspect the watchdog diagnostic before resuming.",
				);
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
					message: `Paused · locked · ${error}\n${privateSessionNoticeLine(pending.session)}`,
				})
			) {
				silentlyAbandonDecision(
					"The terminal decision diagnostic could not be recorded. Resume after checking the previous result.",
				);
				return false;
			}
			if (stopIfStale(claim)) return false;
			pendingTerminalPublication = {
				publication: createSharedPublication(claim, {
					...createDecisionFoldMessage({
						exchangeId: active.exchangeId,
						cycleId: finalization.cycleId,
						outcome: "decision-failed",
						eventContent,
						watchdogEvent,
					}),
					display: false,
				}),
				values: { STOP_KIND: "DECISION_FAILED" },
				active,
			};
			confirmTerminalPublication();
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
				active.askRelay !== undefined,
			);
			pendingContinuationPublication = {
				active,
				cycleId: finalCycleId,
				controller: controllerAtCommit,
				chargeKind: recover ? "recovery" : "primary",
				primaryAttempt: finalization.transition.snapshot.primaryAttempt,
				totalAttempt: finalization.transition.snapshot.totalAttempt,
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
		if (finalization.outcome === "callback" && managedWait?.claim === claim)
			managedWait.committed = true;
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
						: (plan.outcome === "unlock" && plan.paused) ||
								decideWatchdogDisposition("unlock", reasonType) === "pause"
							? { effect: "paused-unlocked" as const }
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

	// A handoff restricts tools only until its own questionnaire is answered.
	const ownedAsk = () => {
		const run = watchdogOwnedRun;
		return run?.phase === "running" &&
			owns(run.claim) &&
			run.askOnly?.answered === false
			? run.askOnly
			: undefined;
	};

	const handleDecisionMessageEnd = (
		event: MessageEndEvent,
		ctx?: ExtensionContext,
	) => {
		const ask = ownedAsk();
		if (ask !== undefined && event.message.role === "assistant") {
			const { message } = event;
			const calls = message.content.filter(
				(block) => block.type === "toolCall",
			);
			if (calls.length === 0) return;
			const call = calls[0];
			const questions = call?.arguments?.questions;
			const question =
				Array.isArray(questions) && questions.length === 1
					? admittedQuestion(questions[0])
					: undefined;
			if (
				!watchdogOwnedRun?.cancelRequested &&
				ask.callId === undefined &&
				message.stopReason === "toolUse" &&
				calls.length === 1 &&
				call?.name === HUMAN_QUESTIONNAIRE_TOOL &&
				call.id &&
				question !== undefined
			) {
				ask.callId = call.id;
				ask.question = question;
				return;
			}
			// No part of a mixed batch can run. A follow-up reaches this point only
			// while the admitted questionnaire has no matching human answer.
			return {
				message: {
					...message,
					...(message.stopReason === "toolUse"
						? { stopReason: "stop" as const }
						: {}),
					content: message.content.filter((block) => block.type === "text"),
				},
			};
		}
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
		const fold =
			(ownedRun?.phase === "pending-start" ||
				finalBudgetWork?.phase === "pending-start") &&
			message?.role === "custom" &&
			message.customType === DECISION_FOLD_MESSAGE_TYPE
				? parseDecisionFoldDetails(message.details)
				: undefined;
		const matchesContinuation = (run: ContinuationIdentity): boolean =>
			fold?.inquiryId === run.exchangeId &&
			fold.attempt === run.cycleId &&
			fold.watchdogOutcome === "continue" &&
			fold.replacement?.customType === CONTINUATION_MESSAGE_TYPE &&
			owns(run.claim);
		if (
			finalBudgetWork?.phase === "pending-start" &&
			matchesContinuation(finalBudgetWork)
		)
			finalBudgetWork.phase = "running";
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
			const matches = matchesContinuation(ownedRun);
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
		const handoff = preservedHandoff;
		if (handoff !== null && !preservedHandoffLive(handoff.claim)) {
			retirePreservedHandoff();
		} else if (handoff !== null && isForeignInput) {
			// A redelivered continuation fold is still the preserved run. Any other
			// user or custom input is new work and takes the normal lock.
			const handoffFold =
				message?.role === "custom" &&
				message.customType === DECISION_FOLD_MESSAGE_TYPE
					? parseDecisionFoldDetails(message.details)
					: undefined;
			const matchesPreserved =
				handoffFold?.inquiryId === handoff.exchangeId &&
				handoffFold.attempt === handoff.cycleId &&
				handoffFold.watchdogOutcome === "continue" &&
				handoffFold.replacement?.customType === CONTINUATION_MESSAGE_TYPE;
			if (!matchesPreserved) {
				const claim = handoff.claim;
				retirePreservedHandoff();
				ensureFreshLock(claim);
			}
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
			readonly busyEdge?: boolean;
		},
	): boolean => {
		if (ctx === null || stopped) return false;
		retryInquiryCleanup();
		const foreground = probePiAgentState(ctx);
		const wasBusy = localAiBusy || observedActivityBusy;
		localAiBusy = foreground.busy;
		observedActivityBusy =
			observationOptions?.busyEdge === true || !sessionActivityIdle();
		const idle = foreground.idle && !observedActivityBusy;
		const preserveGeneration =
			observationOptions?.preserveGeneration ||
			(observationOptions?.preserveUnchangedGeneration && !idle === wasBusy);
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
		// Foreground settlement still owns bookkeeping, cleanup and user takeover.
		return foreground.idle;
	};

	const detachActivity = (): void => {
		activitySource = undefined;
		unsubscribeActivity?.();
		unsubscribeActivity = undefined;
		settlementPending = false;
		observedActivityBusy = false;
	};

	const bindActivity = (ctx: ExtensionContext): void => {
		const source = ctx as ExtensionContext & Partial<SessionActivitySource>;
		if (
			typeof source.getSessionActivity !== "function" ||
			typeof source.onSessionActivityChange !== "function"
		)
			return;
		activitySource = source as SessionActivitySource;
		const generation = lifecycleGeneration;
		const current = () =>
			!stopped &&
			sessionContext === ctx &&
			generation === lifecycleGeneration &&
			activitySource === source;
		unsubscribeActivity = source.onSessionActivityChange((snapshot) => {
			if (!current()) return;
			if (!activityIdle(snapshot)) {
				// A brief busy edge matters even if a subsequent read is already idle.
				if (!observedActivityBusy) {
					observeLiveState(ctx, { busyEdge: true });
					if (activeDecision?.privateRun)
						deferDecisionOnBusy(activeDecision, "preempted");
				}
				return;
			}
			// The registry can notify before Pi starts its native completion turn.
			queueMicrotask(() => {
				if (current() && observedActivityBusy && !settlementPending)
					observeLiveState(ctx);
			});
		});
		observedActivityBusy = !sessionActivityIdle();
	};

	const detachIdleInterrupt = (): void => {
		idleInterruptEpoch += 1;
		const unsubscribe = unsubscribeIdleInterrupt;
		unsubscribeIdleInterrupt = undefined;
		unsubscribe?.();
	};

	/**
	 * Feature-detect Pi's focus-correct idle interrupt. Stock Pi has no method
	 * and keeps manual unlock plus settlement abort. The handler does not read
	 * the binding: Pi already resolved `app.interrupt`.
	 */
	const bindIdleInterrupt = (ctx: ExtensionContext): void => {
		detachIdleInterrupt();
		const subscribe = (
			ctx.ui as
				| (ExtensionContext["ui"] & {
						onIdleInterrupt?: (
							handler: () => { readonly action: "handled" } | undefined,
						) => () => void;
				  })
				| undefined
		)?.onIdleInterrupt;
		if (typeof subscribe !== "function") return;
		const epoch = idleInterruptEpoch;
		const unsubscribe = subscribe(() => {
			if (epoch !== idleInterruptEpoch || sessionContext !== ctx || stopped) {
				return undefined;
			}
			return cancelPendingPrivateDecision(ctx);
		});
		if (
			typeof unsubscribe !== "function" ||
			epoch !== idleInterruptEpoch ||
			sessionContext !== ctx ||
			stopped
		) {
			if (typeof unsubscribe === "function") unsubscribe();
			return;
		}
		unsubscribeIdleInterrupt = unsubscribe;
	};

	const registerLifecycle = (): void => {
		options.pi.on("session_start", async (_event, ctx: ExtensionContext) => {
			detachIdleInterrupt();
			detachActivity();
			if (visiblePrivateDecision !== null)
				finishPrivateProgress(visiblePrivateDecision);
			clearStateStatus();
			++lifecycleGeneration;
			localActivityGeneration += 1;
			retirePreservedHandoff();
			sessionContext = ctx;
			bindActivity(ctx);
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
								: probePiAgentState(sessionContext).idle &&
									activityAllowsWork(),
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
			if (stopped || domainFatal || sessionContext !== ctx) return;
			if (activitySource && domainReady) observeLiveState(ctx);
			const bound = options.hub.bind({
				instance: options.attachmentInstance,
				sessionId: ctx.sessionManager.getSessionId(),
				hasUI: ctx.hasUI,
				initialBusy: localAiBusy || observedActivityBusy,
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
			if (sessionContext === ctx && !stopped) bindIdleInterrupt(ctx);
		});

		options.pi.on("tool_execution_start", (event, ctx) => {
			if (
				event.toolName === "subagent" &&
				!event.parentToolCallId &&
				ownedClaim &&
				owns(ownedClaim) &&
				ctx.sessionManager.getSessionId() ===
					sessionContext?.sessionManager.getSessionId()
			)
				children?.begin(event.toolCallId);
		});
		options.pi.on("tool_execution_end", (event) => {
			if (event.toolName === "subagent") children?.end(event.toolCallId);
		});

		options.pi.on("session_tree", (event, ctx) => {
			if (event.oldLeafId === event.newLeafId) return;
			const claim = getMainClaim();
			const controller = currentController(claim);
			if (claim === null || controller === null || !owns(claim)) return;
			const previous = activeDecision;
			const wasLocked = controller.snapshot.locked;
			localActivityGeneration += 1;
			retirePreservedHandoff();
			clearOperationalPendingWork();
			const transition = controller.unlock();
			applyTransition(transition, ctx, { claim, suppressNotify: true });
			if (wasLocked && transition.applied && owns(claim))
				appendHostOutcome({
					reasonType: "BRANCH_CHANGED",
					reason:
						"Branch selection ended the previous automatic cycle. History does not restore the lock or schedule a resume.",
					exchangeId: previous?.exchangeId ?? `branch-${publicationCycle}`,
					cycleId: previous?.protocol.currentCycleId ?? 0,
				});
		});

		options.pi.on("before_agent_start", (event, ctx) => {
			const pending = managedWait;
			if (lateChild) {
				lateChild.announced =
					event.messageType === "custom" &&
					event.message.customType === "subagent-notify" &&
					owns(lateChild.claim) &&
					ctx.sessionManager.getSessionId() === lateChild.sessionId &&
					includesChildNotice(event.message.details, lateChild.child.runId);
			}
			if (pending?.registration.kind === "child") pending.announced = false;
			if (
				pending?.registration.kind === "child" &&
				event.messageType === "custom" &&
				event.message.customType === "subagent-notify" &&
				owns(pending.claim) &&
				ctx.sessionManager.getSessionId() === pending.sessionId &&
				includesChildNotice(
					event.message.details,
					pending.registration.child.runId,
				)
			) {
				pending.announced = true;
				return;
			}
			if (
				event.messageType !== "custom" ||
				event.message.customType !== "pi-continue-watchdog:managed-ci-ready"
			)
				return;
			const wait = managedWait;
			if (
				wait?.registration.kind === "watching" &&
				wait.dispatching &&
				owns(wait.claim) &&
				isDeepStrictEqual(event.message.details, {
					wakeId: wait.wakeId,
					runId: wait.registration.run.runId,
					repository: wait.registration.run.repository,
				})
			) {
				if (ctx.sessionManager.getSessionId() === wait.sessionId) {
					wait.announced = true;
					return;
				}
			}
			// The host honors abort during startup before the first provider request.
			ctx.abort();
		});

		options.pi.on("agent_start", async (_event, ctx) => {
			settlementPending = activitySource !== undefined;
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
			const pending = managedWait;
			const late = !pending && lateChild?.announced ? lateChild : undefined;
			lateChild = undefined;
			// A notice correlates a run ID, not the instance or branch at actual start.
			const child =
				pending?.announced && pending.registration.kind === "child"
					? pending.registration.child
					: late?.child;
			const binding = pending ?? late;
			if (child && binding) {
				const state = childDeliveryState(ctx, binding, child);
				if (!["result available", "failed", "cancelled"].includes(state)) {
					if (pending) {
						pending.announced = false;
						if (state !== "running") {
							pending.registration.cancel();
							pending.result = incompleteChild(state);
						}
					}
					return;
				}
			}
			if (
				claim !== null &&
				controller !== null &&
				!provisionalInternal &&
				(managedWait === undefined || managedWait.announced === true) &&
				controller.resumeFromCallback(late ? "late-native" : undefined).applied
			) {
				if (managedWait !== undefined) {
					managedWait.started = true;
					const terminal = managedWait.result;
					if (terminal?.kind === "terminal")
						deliveredChecks.add(terminalCheckKey(terminal));
				}
				if (controller.snapshot.exhausted && owns(claim))
					finalBudgetWork = { claim, phase: "callback-running" };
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
				const handoff = preservedHandoff;
				const handoffLive = preservedHandoffLive(claim);
				if (handoff !== null && !handoffLive) retirePreservedHandoff();
				if (!handoffLive) {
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
				// A preserved handoff stays unlocked until message_start identifies
				// the run. A matching continuation, retry or tool follow-up does not
				// reacquire the lock; foreign input applies ensureLocked then.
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
			// Only a live foreground run can consume a captured takeover at settlement.
			// Background activity must not strand input behind an already settled review.
			if (!localAiBusy && !active.dispatchPending) {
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

		// Main tools are ordinary work except during the exact ask-only handoff.
		options.pi.on("tool_call", (event, ctx) => {
			observeLiveState(ctx);
			const ask = ownedAsk();
			if (ask === undefined) return;
			if (
				watchdogOwnedRun?.cancelRequested ||
				event.toolName !== HUMAN_QUESTIONNAIRE_TOOL ||
				event.toolCallId !== ask.callId ||
				ask.dispatched
			) {
				return {
					block: true,
					terminate: true,
					reason: "This watchdog handoff can only issue one questionnaire.",
				};
			}
			ask.dispatched = true;
		});
		options.pi.on("tool_result", (_event, ctx) => {
			observeLiveState(ctx);
		});
		// The admitted call's completed turn carries finalized results before the
		// next model response. Observe it only: no entries, continuation or effect.
		options.pi.on("turn_end", (event) => {
			const ask = ownedAsk();
			if (
				ask === undefined ||
				watchdogOwnedRun?.cancelRequested !== false ||
				!ask.dispatched ||
				ask.callId === undefined ||
				ask.question === undefined
			)
				return;
			if (
				isAnsweredQuestionnaireTurn({
					message: event.message,
					toolResults: event.toolResults,
					callId: ask.callId,
					toolName: HUMAN_QUESTIONNAIRE_TOOL,
					question: ask.question,
				})
			)
				ask.answered = true;
		});

		options.pi.on("agent_settled", async (event, ctx: ExtensionContext) => {
			children?.end();
			const settledFinalWork = finalBudgetWork;
			const settledFinalBudget =
				settledFinalWork !== null &&
				settledFinalWork.phase !== "pending-start" &&
				selfDecisionRun.kind === "none" &&
				owns(settledFinalWork.claim);
			if (settledFinalBudget && event.aborted) {
				// Pi can abort after persisting a successful message. Retire the cycle
				// before any idle observation can publish it, without unlocking it.
				exhaustionPublicationRetired = true;
				finalBudgetWork = null;
			}
			settleManagedWake(ctx);
			retryInquiryCleanup();
			confirmContinuationPublication(true);
			watchdogOwnedRun = null;
			// Settlement ends the preserved handoff. The abort gate, registered
			// first, has already observed it and skipped a duplicate unlock.
			retirePreservedHandoff();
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
			settlementPending = false;
			if (stopped || !observeLiveState(ctx, { preserveGeneration })) return;
			if (settledFinalBudget && finalBudgetWork === settledFinalWork) {
				finalBudgetWork = null;
				refreshStateStatus();
			}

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
		detachIdleInterrupt();
		const detachedIdle =
			ctx === undefined ||
			(probePiAgentState(ctx).idle && sessionActivityIdle());
		detachActivity();
		stopped = true;
		lifecycleGeneration += 1;
		localActivityGeneration += 1;
		quarantinedDecision = null;
		watchdogOwnedRun = null;
		retirePreservedHandoff();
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
		manualUnlockReleasedRun,
		retainErrorUnlock(claim): void {
			if (!owns(claim) || currentController(claim)?.snapshot.locked !== false)
				return;
			pendingUnlock = { STOP_KIND: "ERROR_UNLOCK" };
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
