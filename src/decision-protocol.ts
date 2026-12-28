import {
	buildInquiryCorrection,
	type InquiryRejection,
} from "pi-extension-utils/private-inquiry-feedback";
import { hasAtMostUnicodeCodePoints } from "./config.js";
import type {
	ControllerTransition,
	LockDecisionController,
} from "./controller.js";

/** Public model-visible function name for watchdog decision results. */
export const DECISION_TOOL_NAME = "cw";

/** The fixed re-ask budget is owned by the controller, not configuration. */
export const DECISION_INVALID_ATTEMPT_LIMIT = 3;

/**
 * Hard limit for model-provided reason_content, in Unicode code points.
 * The prompt-stated guidance is derived as half of this value so the two
 * can never drift apart when the constant is edited.
 */
export const MAX_REASON_CHARACTERS = 1000;

/** Guidance limit stated in the decision prompt: always half the hard limit. */
export const REASON_GUIDANCE_CHARACTERS = MAX_REASON_CHARACTERS / 2;

export const INVALID_DECISION_ACTION_ERROR =
	"action must be one of continue or unlock (case-insensitive after trimming).";
export const MISSING_DECISION_FIELDS_ERROR =
	"The decision result requires a JSON object with action and reason_content.";
export const INVALID_CONTINUE_REASON_TYPE_ERROR = `continue requires reason_type matching one of the allowed continuation reason types for this project (case-insensitive after trimming).`;
export const INVALID_CONTINUE_REASON_ERROR = `continue requires a non-empty reason_content of at most ${MAX_REASON_CHARACTERS} Unicode characters.`;
export const MISSING_CONTINUE_FIELDS_ERROR =
	"continue requires reason_type and reason_content.";
export const RETIRED_WAIT_ACTION_ERROR =
	"wait is no longer an accepted action. Use continue for an immediately executable authorized action, or unlock with the appropriate reason_type (for example WAIT_CALLBACK when another agent or program is expected to call back and wake this session).";
export const INVALID_UNLOCK_REASON_TYPE_ERROR =
	"unlock requires reason_type matching one of the allowed unlock reason types for this project (case-insensitive after trimming).";
export const INVALID_UNLOCK_REASON_ERROR = `unlock requires a non-empty reason_content of at most ${MAX_REASON_CHARACTERS} Unicode characters.`;
export const MISSING_UNLOCK_FIELDS_ERROR =
	"unlock requires reason_type and reason_content.";
export const UNSUPPORTED_DECISION_CONTENT_ERROR =
	"The decision response contains unsupported content. Your entire response must be exactly one cw function call with nothing else.";
export const MALFORMED_DECISION_RESPONSE_ERROR =
	"The decision response was malformed. Your entire response must be exactly one cw function call.";
export const MISSING_DECISION_CALL_ERROR = `The decision response must submit exactly one ${DECISION_TOOL_NAME} function call.`;
export const MIXED_DECISION_CALLS_ERROR = `The decision response must contain exactly one ${DECISION_TOOL_NAME} call and no other tool calls.`;

/** Block reason returned for unrelated tool calls while a decision is open. */
export const DECISION_TOOL_BLOCK_REASON = `Do not call any other tool during the pi-continue-watchdog decision check. Submit your answer with exactly one ${DECISION_TOOL_NAME} function call and no other tool call.`;

/** Fixed guidance on the reserved function's delivery boundary. */
export const DECISION_DELIVERY_BOUNDARY = `The ${DECISION_TOOL_NAME} function submits a watchdog control result, not user-facing delivery. Answers, results, reports, and questions belong in the ordinary replies already delivered; reason_content never substitutes for a missing deliverable. reason_content is a control record for watchdog records and notifications, may be visible to the user, and must not be relied on as the user's answer.`;

export interface DecisionTextContent {
	readonly type: "text";
	readonly text: string;
}

export interface DecisionThinkingContent {
	readonly type: "thinking";
}

export interface DecisionToolCallContent {
	readonly type: "toolCall";
	readonly toolCallId: string;
	readonly name: string;
	readonly arguments: unknown;
}

export interface DecisionOtherContent {
	readonly type: "other" | "malformed";
}

export type DecisionResponseContent =
	| DecisionTextContent
	| DecisionThinkingContent
	| DecisionToolCallContent
	| DecisionOtherContent;

/**
 * Completed decision response abstraction. Runtime adapters convert Pi's
 * AssistantMessage content into this small shape before protocol validation.
 */
export interface DecisionResponse {
	readonly content: readonly DecisionResponseContent[];
}

export type ValidDecision =
	| {
			readonly kind: "continue";
			readonly askOnly?: true;
			/** Uppercase outcome representation of the matched configured type. */
			readonly reasonType: string;
			/** Matched configured spelling accepted for this submission. */
			readonly matchedReasonType: string;
			readonly reason: string;
	  }
	| {
			readonly kind: "unlock";
			/** Uppercase outcome representation of the matched configured type. */
			readonly reasonType: string;
			/** Matched configured spelling accepted for this submission. */
			readonly matchedReasonType: string;
			readonly reason: string;
	  };

export type DecisionValidation =
	| { readonly valid: true; readonly decision: ValidDecision }
	| {
			readonly valid: false;
			readonly error: string;
			readonly rejection?: Extract<InquiryRejection, { kind: "schema" }>;
	  };

export type DecisionProtocolOutcome =
	| "continue"
	| "unlock"
	/** Final `unlock` + built-in WAIT_CALLBACK: lock-retaining suspension. */
	| "callback"
	| "reask"
	| "decision-failed"
	| "ignored";

export interface DecisionProtocolFinalization {
	readonly outcome: DecisionProtocolOutcome;
	readonly transition: ControllerTransition;
	readonly error?: string;
	/** Present only for a re-ask, before the runtime dispatches its automated prompt. */
	readonly reaskPrompt?: string;
	readonly reasonType?: string;
	readonly reason?: string;
	readonly notification?: string;
	/** Response cycle that produced this finalization (valid and invalid outcomes). */
	readonly cycleId?: number;
}

/** A parsed response whose controller transition has not yet been committed. */
export type DecisionProtocolPlan =
	| {
			readonly outcome: "continue";
			readonly cycleId: number;
			readonly matchedReasonType?: string;
			readonly reasonType: string;
			readonly reason: string;
	  }
	| {
			readonly outcome: "unlock";
			readonly cycleId: number;
			readonly reasonType: string;
			readonly reason: string;
			readonly matchedReasonType?: string;
			/** The host, not a model-selected label, determines a pause. */
			readonly paused?: boolean;
			readonly configurationFailure?: boolean;
			readonly callback: boolean;
	  }
	| {
			readonly outcome: "invalid";
			readonly cycleId: number;
			readonly error: string;
	  }
	| { readonly outcome: "ignored" };

/**
 * True only when the matched configured spelling is the built-in WAIT_CALLBACK
 * identity (case-insensitive, as validation matches). Custom labels never
 * acquire callback meaning.
 */
export function isWaitCallbackReasonType(matchedReasonType: string): boolean {
	return matchedReasonType.toUpperCase() === "WAIT_CALLBACK";
}

/** Classify a validated proposal, not a committed transition or permission to wait. */
export function decideWatchdogDisposition(
	action: "continue" | "unlock",
	reasonType: string,
): "continue" | "pause" | "stop" {
	if (action === "continue") return "continue";
	switch (reasonType.toUpperCase()) {
		case "WAIT_CALLBACK":
		case "WAIT_USER":
		case "JOB_BLOCKED":
			return "pause";
		default:
			return "stop";
	}
}

export interface DecisionProtocolSessionOptions {
	readonly controller: LockDecisionController;
	readonly decisionId: number;
	/** The configured base automated decision prompt, used only for invalid re-asks. */
	readonly decisionPrompt: string;
	/** Effective allowed AI unlock reason types for this decision window. */
	readonly reasonTypes: readonly string[];
	/** Effective allowed automatic-continue reason types for this decision window. */
	readonly continueReasonTypes: readonly string[];
	/**
	 * Cycle the reopened window resumes at: a preserved logical phase
	 * re-enters its deferred attempt (retry of a dispatched-but-unconsumed
	 * response), so this is the attempt identity to continue, not the next
	 * unconsumed cycle. Initial opens never set it.
	 */
	readonly initialCycleId?: number;
	/**
	 * Already-charged invalid responses for the reopened window. Restored
	 * onto the controller after beginDecision reset so the resume keeps the
	 * same remaining allowance instead of a fresh three.
	 */
	readonly invalidAttempts?: number;
	/** Last safe validator diagnostic preserved for the resumed correction. */
	readonly lastInvalidError?: string | null;
}

/**
 * Complete-response collector for one controller-owned decision window.
 * Validates the final assistant function-call answer; it neither sends
 * messages nor folds context nor owns timers.
 */
export interface DecisionProtocolSession {
	/** Monotonically increasing response-cycle token captured by runtime callbacks. */
	readonly currentCycleId: number;
	/** Parse and validate a response without changing controller state. */
	readonly planResponse: (
		cycleId: number,
		response: DecisionResponse,
	) => DecisionProtocolPlan;
	/** Commit a previously planned response exactly once. */
	readonly commitResponse: (
		cycleId: number,
		plan: DecisionProtocolPlan,
	) => DecisionProtocolFinalization;
	/** Convenience seam for callers that do not need pre-commit fencing. */
	readonly finalizeResponse: (
		cycleId: number,
		response: DecisionResponse,
	) => DecisionProtocolFinalization;
	/**
	 * Acknowledge a cached re-ask. Runtime code must call this immediately before
	 * it dispatches that re-ask's automated prompt, so a synchronous next response
	 * is collected in the new cycle rather than rejected as stale.
	 */
	readonly advanceAfterReask: (cycleId: number) => boolean;
	/** Undo a just-advanced re-ask when final prompt submission deferred busy. */
	readonly rollbackAfterReask: (previousCycleId: number) => boolean;
}

function isOrdinaryObject(input: unknown): input is Record<string, unknown> {
	return typeof input === "object" && input !== null && !Array.isArray(input);
}

/**
 * Trim AI reason-type input and match case-insensitively against configured
 * types, returning the configured spelling of the matched entry. Configured
 * spelling is the accepted input identity; the uppercase outcome form is
 * derived only when the caller asks for the result representation.
 */
export function matchDecisionReasonType(
	reasonType: unknown,
	reasonTypes: readonly string[],
): string | null {
	if (typeof reasonType !== "string") return null;
	const trimmed = reasonType.trim();
	if (trimmed.length === 0) return null;
	const needle = trimmed.toLowerCase();
	for (const entry of reasonTypes) {
		if (entry.toLowerCase() === needle) {
			return entry;
		}
	}
	return null;
}

/**
 * Trim AI reason-type input, match case-insensitively against configured types,
 * and return the uppercase form of the matched configured entry.
 */
export function normalizeDecisionReasonType(
	reasonType: unknown,
	reasonTypes: readonly string[],
): string | null {
	return (
		matchDecisionReasonType(reasonType, reasonTypes)?.toUpperCase() ?? null
	);
}

/**
 * Pre-schema compatibility preparation for the reserved decision function,
 * wired through the host's native `prepareArguments` hook. It preserves the
 * established trim and case-insensitive acceptance of `action` and the
 * action-specific configured reason types, rewrites `reason_type` to the
 * matched configured spelling, and trims `reason_content`. It never supplies
 * absent fields, coerces non-strings, changes an invalid action into a valid
 * one, or truncates an oversized reason: a returned value can still fail both
 * native schema validation and runtime validation. Extra properties and the
 * original argument object are left untouched.
 */
export function prepareDecisionArguments(
	args: unknown,
	reasonTypes: readonly string[],
	continueReasonTypes: readonly string[],
): unknown {
	if (!isOrdinaryObject(args)) return args;
	const prepared: Record<string, unknown> = { ...args };
	if (typeof args.action === "string") {
		const action = args.action.trim().toLowerCase();
		if (action === "continue" || action === "unlock") {
			prepared.action = action;
			const matched = matchDecisionReasonType(
				args.reason_type,
				action === "continue" ? continueReasonTypes : reasonTypes,
			);
			if (matched !== null) prepared.reason_type = matched;
		}
	}
	if (typeof args.reason_content === "string") {
		prepared.reason_content = args.reason_content.trim();
	}
	return prepared;
}

/**
 * Trim and validate a model-provided decision reason. Unlike human command
 * input, this never truncates: invalid model output must be re-asked.
 */
export function normalizeDecisionReason(reason: unknown): string | null {
	if (typeof reason !== "string") return null;
	const trimmed = reason.trim();
	if (
		trimmed.length === 0 ||
		!hasAtMostUnicodeCodePoints(trimmed, MAX_REASON_CHARACTERS)
	)
		return null;
	return trimmed;
}

/** Private file input describes the task. Only the host assigns an effect. */
export type TaskAssessment =
	| {
			readonly kind: "continue";
			readonly reason: string;
			readonly askOnly?: true;
	  }
	| { readonly kind: "done"; readonly reason: string }
	| {
			readonly kind: "blocked";
			readonly reason: string;
			readonly blocker: "user";
	  }
	| {
			readonly kind: "blocked";
			readonly reason: string;
			readonly blocker: "dependency";
			readonly dependencyRef?: string;
	  };

export function validateTaskAssessment(
	args: unknown,
):
	| { valid: true; value: TaskAssessment }
	| Extract<DecisionValidation, { valid: false }> {
	const reject = (field: string, error: string, missing = false) => ({
		valid: false as const,
		error,
		rejection: {
			kind: "schema" as const,
			field,
			issue: missing ? ("missing" as const) : ("invalid" as const),
		},
	});
	if (!isOrdinaryObject(args))
		return reject("action", MISSING_DECISION_FIELDS_ERROR, true);
	const action =
		typeof args.action === "string" ? args.action.trim().toLowerCase() : "";
	if (action !== "continue" && action !== "done" && action !== "blocked")
		return reject(
			"action",
			action === "wait"
				? "wait is no longer an accepted action."
				: "action must be CONTINUE, BLOCKED or DONE.",
			args.action === undefined,
		);
	if (Object.hasOwn(args, "reason_type"))
		return reject(
			"reason_type",
			"Omit reason_type. The host selects the output label.",
		);
	const reason = normalizeDecisionReason(args.reason_content);
	if (!reason)
		return reject(
			"reason_content",
			`Supply a nonblank reason_content of at most ${MAX_REASON_CHARACTERS} Unicode characters.`,
			args.reason_content === undefined,
		);
	if (
		Object.hasOwn(args, "ask_only") &&
		(action !== "continue" || typeof args.ask_only !== "boolean")
	)
		return reject("ask_only", "Only CONTINUE accepts a boolean ask_only.");
	if (action !== "blocked" && Object.hasOwn(args, "blocker"))
		return reject("blocker", "Only BLOCKED accepts a blocker.");
	if (
		Object.hasOwn(args, "dependency_ref") &&
		(args.blocker !== "dependency" ||
			typeof args.dependency_ref !== "string" ||
			!args.dependency_ref.trim())
	)
		return reject(
			"dependency_ref",
			"Only a dependency blocker accepts a nonblank reference.",
		);
	if (action === "continue")
		return {
			valid: true,
			value: {
				kind: action,
				reason,
				...(args.ask_only === true && { askOnly: true }),
			},
		};
	if (action === "done")
		return { valid: true, value: { kind: action, reason } };
	if (args.blocker === "user")
		return { valid: true, value: { kind: action, reason, blocker: "user" } };
	if (args.blocker !== "dependency")
		return reject(
			"blocker",
			"BLOCKED requires blocker user or dependency.",
			args.blocker === undefined,
		);
	return {
		valid: true,
		value: {
			kind: action,
			reason,
			blocker: "dependency",
			...(typeof args.dependency_ref === "string" && {
				dependencyRef: args.dependency_ref,
			}),
		},
	};
}

/** Validate the legacy function-call transport, never a new private file. */
export function validateDecisionArguments(
	args: unknown,
	reasonTypes: readonly string[],
	continueReasonTypes: readonly string[],
	withRejection = false,
): DecisionValidation {
	const reject = (
		error: string,
		field: string,
		issue: "missing" | "invalid" = "invalid",
	): DecisionValidation => ({
		valid: false,
		error,
		...(withRejection && { rejection: { kind: "schema", issue, field } }),
	});
	if (!isOrdinaryObject(args)) {
		return reject(MISSING_DECISION_FIELDS_ERROR, "action", "missing");
	}
	const action = args.action;
	if (typeof action !== "string") {
		return reject(
			INVALID_DECISION_ACTION_ERROR,
			"action",
			action === undefined ? "missing" : "invalid",
		);
	}
	const normalizedAction = action.trim().toLowerCase();
	if (normalizedAction === "continue") {
		if (args.reason_type === undefined || args.reason_content === undefined) {
			return reject(
				MISSING_CONTINUE_FIELDS_ERROR,
				args.reason_type === undefined ? "reason_type" : "reason_content",
				"missing",
			);
		}
		const matchedReasonType = matchDecisionReasonType(
			args.reason_type,
			continueReasonTypes,
		);
		if (matchedReasonType === null) {
			return reject(INVALID_CONTINUE_REASON_TYPE_ERROR, "reason_type");
		}
		const reason = normalizeDecisionReason(args.reason_content);
		if (reason === null) {
			return reject(INVALID_CONTINUE_REASON_ERROR, "reason_content");
		}
		return {
			valid: true,
			decision: {
				kind: "continue",
				...(args.ask_only === true && { askOnly: true as const }),
				reasonType: matchedReasonType.toUpperCase(),
				matchedReasonType,
				reason,
			},
		};
	}
	if (normalizedAction === "wait") {
		// The timed-wait outcome is retired: any wait submission is one invalid
		// response under the existing correction bound, never a timing effect.
		return reject(RETIRED_WAIT_ACTION_ERROR, "action");
	}
	if (normalizedAction === "unlock") {
		if (args.reason_type === undefined || args.reason_content === undefined) {
			return reject(
				MISSING_UNLOCK_FIELDS_ERROR,
				args.reason_type === undefined ? "reason_type" : "reason_content",
				"missing",
			);
		}
		const matchedReasonType = matchDecisionReasonType(
			args.reason_type,
			reasonTypes,
		);
		if (matchedReasonType === null) {
			return reject(INVALID_UNLOCK_REASON_TYPE_ERROR, "reason_type");
		}
		const reason = normalizeDecisionReason(args.reason_content);
		if (reason === null) {
			return reject(INVALID_UNLOCK_REASON_ERROR, "reason_content");
		}
		return {
			valid: true,
			decision: {
				kind: "unlock",
				reasonType: matchedReasonType.toUpperCase(),
				matchedReasonType,
				reason,
			},
		};
	}
	return reject(INVALID_DECISION_ACTION_ERROR, "action");
}

/**
 * Append the parser-critical function-call contract to the configurable
 * decision intent. Keeping this suffix fixed prevents a custom decisionPrompt
 * from accidentally making every decision unparsable, and custom prompt text
 * cannot restore acceptance of the retired wait action.
 */
export function buildDecisionPrompt(
	decisionPrompt: string,
	reasonTypes: readonly string[],
	continueReasonTypes: readonly string[],
): string {
	return buildDecisionPromptContent(
		decisionPrompt,
		reasonTypes,
		continueReasonTypes,
	);
}

function questionnaireGuidance(available: boolean | undefined): string {
	if (available === undefined) return "";
	if (!available)
		return " The host cannot open ask_user_question in main; omit ask_only.";
	return ' The host reports ask_user_question active in the interactive main session. If the latest ordinary main reply already expresses a specific, still-needed clarification or approval in prose (including a statement without a question mark), asking it can be the authorized next action even though the action that depends on the answer is blocked. Choose continue with "ask_only": true only if that same question can be asked now, the user permits the questionnaire as the response channel, and the current evidence shows that specific issue has not already been asked, answered, declined, or cancelled. An earlier questionnaire about a different issue does not prevent asking this one. Do not repeat an issue by rephrasing it. Exclude optional questions, an explicit stop or no-ask instruction, credentials and external actions, a different required confirmation method, and missing or ambiguous evidence. Never use ask_only to carry out the dependent action. Do not call the questionnaire yourself; submit only the file result.';
}

function privateResultGuidance(questionnaireAvailable?: boolean): string {
	return `Write one complete JSON object using the write tool and no other tool. Use only the designated file. First assess each requested result. In a nonblank reason_content string, summarize only the evidence relevant to the decision. Aim for ${REASON_GUIDANCE_CHARACTERS} Unicode code points or fewer. The limit is ${MAX_REASON_CHARACTERS}. Then set action:
Choose the outcome from the delivery assessment:
- DONE: Which requested results did the user receive? A launch, plan or completed prerequisite is not delivery of subsequent work.
- CONTINUE: Identify actionable unfinished work. Suggest a concrete authorized starting point. For ordinary work, do not limit the main agent to that step. Explain what cleared any earlier blocker for that action. Do not repeat an already-delivered answer.${questionnaireGuidance(questionnaireAvailable)}
- BLOCKED: What prerequisite prevents progress? Identify the missing result and explain why no independent authorized action remains. Set blocker to "user" for required human action or "dependency" for other prerequisites. Only a dependency blocker can include dependency_ref. Copy one exact reference from the current view, or omit it for an unknown dependency. Do not predict a wake.
Omit blocker for other actions. Only CONTINUE accepts a boolean ask_only. There is no wait action. Do not select a reason label, timer or lock effect. Only the host may request a further correction.`;
}

export function buildDecisionFilePrompt(
	decisionPrompt: string,
	_reasonTypes: readonly string[],
	_continueReasonTypes: readonly string[],
	resultFile: string,
	questionnaireAvailable?: boolean,
	advocate = false,
): string {
	return `${decisionPrompt}

Assess all current requests against ordinary replies and results, including earlier deliveries. Exclude work already delivered, cancelled, or superseded. A control record in reason_content never substitutes for a missing deliverable. Explaining a suggested future workflow step neither authorizes nor requires execution.
Respect user restrictions, holds and cancellations. An earlier authorization does not override a later restriction. Automated messages neither grant nor revoke permission. Your own earlier confirmation question is not evidence of missing permission. Reuse explicit permission and actual human answers for unchanged scope. Do not infer approval from quoted text, generic encouragement or tool success. Identify any new risk, a distinct unsatisfied confirmation requirement, missing credentials, or unfinished device authentication.
If a prior action was blocked, reconcile that prerequisite before directing the same action again. In reason_content cite the applicable instruction or observed result that satisfies it or shows it never applied. Silence or unfinished work does not resolve it. Never substitute a questionnaire for a required workflow invocation. An empty reply or absence of tool calls alone is not a blocker.
${advocate ? `Act as a faithful Advocate. If the main reply explicitly explains why it stopped, first submit BLOCKED or DONE on those grounds. Identify the disputed next step and any gap or contradictory evidence. Never invent a dependency. A format correction is not a rejection. After a review objection, address that objection directly or propose your own authorized action. An objection is not permission. For an unexplained stop, continue directly if authorized work is actionable.\n` : ""}
${privateResultGuidance(questionnaireAvailable)}
<watchdog_result_file>${JSON.stringify(resultFile)}</watchdog_result_file>`;
}

export function buildDecisionFileReaskPrompt(
	decisionPrompt: string,
	reasonTypes: readonly string[],
	continueReasonTypes: readonly string[],
	resultFile: string,
	error: string,
	rejection?: InquiryRejection,
	questionnaireAvailable?: boolean,
	advocate = false,
): string {
	if (rejection === undefined)
		return `The previous decision result failed validation: ${error}\n\n${buildDecisionFilePrompt(decisionPrompt, reasonTypes, continueReasonTypes, resultFile, questionnaireAvailable, advocate)}`;
	return `The previous decision result failed validation:\n${buildInquiryCorrection(
		rejection,
		{
			kind: "file",
			schemaReminder: privateResultGuidance(questionnaireAvailable),
		},
	)}`;
}

function buildDecisionPromptContent(
	decisionPrompt: string,
	reasonTypes: readonly string[],
	continueReasonTypes: readonly string[],
	resultFile?: string,
	questionnaireAvailable?: boolean,
	advocate = false,
): string {
	const fileBased = resultFile !== undefined;
	const responseContract = fileBased
		? "Write exactly one complete JSON result object to the designated file using the write tool and no other tool. Do not call a watchdog result function or deliver ordinary work; express your reasoning inside the object fields, above all reason_content."
		: `Your entire response must be exactly one ${DECISION_TOOL_NAME} function call and no other tool call; express your reasoning inside its fields, above all reason_content.`;
	const deliveryBoundary = fileBased
		? "The result file submits a watchdog control result, not user-facing delivery. Answers, results, reports, and questions belong in ordinary replies already delivered; reason_content never substitutes for a missing deliverable. It is a control record for watchdog records and notifications, may be visible to the user, and must not be relied on as the user's answer."
		: DECISION_DELIVERY_BOUNDARY;
	const transport = fileBased ? "The result object" : DECISION_TOOL_NAME;
	const submit = fileBased
		? "Write exactly one JSON object to the result file. The tagged path below is a JSON-encoded absolute path."
		: `Call the reserved function ${DECISION_TOOL_NAME} with exactly one JSON object.`;
	const closing = fileBased
		? `Write only this attempt's result. Only the host may request a further correction after validation.\n<watchdog_result_file>${JSON.stringify(resultFile)}</watchdog_result_file>`
		: `Submit exactly one ${DECISION_TOOL_NAME} call for this decision; do not call ${DECISION_TOOL_NAME} again later during ordinary work.`;
	const allowedReasonTypes = JSON.stringify(reasonTypes);
	const allowedContinueReasonTypes = JSON.stringify(continueReasonTypes);
	const configuredReasonType = (builtIn: string): string | null => {
		const match = reasonTypes.find(
			(reasonType) => reasonType.toLowerCase() === builtIn.toLowerCase(),
		);
		return match === undefined ? null : match.toUpperCase();
	};
	const waitUserType = configuredReasonType("WAIT_USER");
	const jobDoneType = configuredReasonType("JOB_DONE");
	const jobBlockedType = configuredReasonType("JOB_BLOCKED");
	const waitCallbackType = configuredReasonType("WAIT_CALLBACK");
	const waitUserGuidance =
		waitUserType === null
			? "choose the allowed reason_type value that represents required user action"
			: `the default reason_type is ${waitUserType}`;
	const jobDoneGuidance =
		jobDoneType === null
			? "choose the allowed reason_type value that represents completed work"
			: `the default reason_type is ${jobDoneType}`;
	const jobBlockedGuidance =
		jobBlockedType === null
			? "choose the allowed reason_type value that represents a non-user blocker"
			: `the default reason_type is ${jobBlockedType}`;
	const callbackGuidance =
		waitCallbackType === null
			? "the allowed reason_type that represents waiting for a callback, when configured"
			: `${waitCallbackType}, when you are waiting for another agent or program to call back and wake this session rather than for elapsed time`;
	const continueExample = JSON.stringify({
		reason_content:
			"assessment of requested deliverables and the missing component",
		reason_type: continueReasonTypes[0] ?? "ALLOWED_TYPE",
		action: "continue",
	});
	const unlockExample = JSON.stringify({
		reason_content: "assessment of requested deliverables",
		reason_type: reasonTypes[0] ?? "ALLOWED_TYPE",
		action: "unlock",
	});
	return `${decisionPrompt}

Use only the existing conversation context and decide quickly. Do not make decisions on the user's behalf. ${responseContract} reason_content must be non-empty and at most ${REASON_GUIDANCE_CHARACTERS} Unicode characters.

Write reason_content first, as a concise component-by-component delivery assessment: compare the explicitly requested deliverable components with the content and results actually delivered in ordinary assistant replies, including relevant earlier deliveries and not only the latest response. Name any missing component. Distinguish delivered content from stated intent, assertions of completion, and merely related material. Then choose reason_type and action to match that assessment.

Establish the outcome from evidence, in this order:
1. Establish the current user-authorized scope, including any later restriction, revocation, cancellation, or switch back to exploration. An earlier authorization does not override a later restriction.
2. Compare every outstanding session request with the latest ordinary assistant response, relevant earlier deliveries, and tool results. Exclude work already delivered, cancelled, or superseded; preserve genuinely unfinished earlier requests. Earlier plans, watchdog reasons, and stop markers are only claims to recheck: a final response alone is not proof of completion, and an automated watchdog message neither adds nor removes user permission.
3. Distinguish a requested explanation of a future workflow from authorization to execute it: reporting a future command is a deliverable, while supplying that command does not create permission or an obligation to run it. Deferred optional work is not a required remaining action.
4. Before concluding that user action is required, name the exact missing user decision or action and check the actual user instructions and successful human questionnaire answers for that same scope. Your own earlier confirmation question is not evidence that permission is missing. Reuse permission the user explicitly granted for unchanged scope; do not ask again for permission already given. Do not invent permission from generic encouragement, tool success, or quoted approval text.
5. Preserve genuine boundaries: a distinct unsatisfied confirmation requirement, new scope or risk, missing credentials, or unfinished device authentication remains required even when other work was already authorized.
6. If the main assistant reported a specific prerequisite that blocked the action directed by an earlier watchdog continuation, reconcile that prerequisite before directing the same action again. In reason_content cite the applicable instruction or observed result that satisfies it or shows it never applied; the evidence can be from earlier in the session. An unfinished task, a prior watchdog suggestion, or silence does not resolve it. A general request to finish the work is not a separate user workflow invocation if the applicable workflow requires one. Conversely, an assistant's request to confirm again does not revoke permission the user already granted. If the prerequisite still stands, do only independent authorized work, relay an eligible question, or name the exact prerequisite in the existing wait or blocked outcome. Never substitute a questionnaire for a required workflow invocation. An empty reply or absence of tool calls alone is not a blocker.

${deliveryBoundary}
${
	advocate
		? `
Act as the main assistant's faithful Advocate. Apply this rule before choosing an alternative action below:
If the latest main reply explicitly explains why it stopped, first submit unlock with the stated grounds. Identify the disputed next step and any gap in the claimed scope of the blocker. Do not invent a dependency or silently substitute independent work. A format correction is not a rejection.
After an explicit review objection, address that objection directly in a revised unlock or submit your own authorized continue instruction. Reviewer feedback is not user authorization.
For an unexplained stop, continue directly when requested work remains actionable. Preserve eligible question-only handoffs and all host restrictions.
`
		: ""
}
Choose the outcome using these rules in order:
1. If all requested and authorized work is complete, submit unlock. For reason_type, ${jobDoneGuidance}.
2. Submit continue only if at least one concrete requested and authorized next action can be performed immediately for a still-incomplete deliverable without additional user input, approval, confirmation, authorization, credentials, or another user action. reason_content must name that immediately executable action, not a user-blocked action. Do not repeat an already-delivered answer, invent optional follow-up work, or treat a suggested future workflow step as unfinished work.${questionnaireGuidance(questionnaireAvailable)}
3. If you are waiting for another agent or program to call back and wake this session, and no independent authorized action remains, submit unlock with reason_type ${callbackGuidance}. Name the expected event and why it can wake this session. The host may retain the lock and spend a continue allowance only for a verified registration. A background handle or promise alone is not a registration.
4. If no authorized action can proceed now because a specific user decision, approval, confirmation, authorization, credentials, or other user action is required, submit unlock. For reason_type, ${waitUserGuidance}. Name the exact outstanding requirement in reason_content.
5. Otherwise, if work cannot proceed for a blocker that is neither user action nor an expected callback, submit unlock. For reason_type, ${jobBlockedGuidance}. State the missing prerequisite and what must change for the user to resume; do not claim success.

There is no wait action and no watchdog timer: ${transport} accepts only continue and unlock. Elapsed time alone never establishes task progress or completion.

${submit} Write its fields in this order: reason_content (the delivery assessment), reason_type, action. Field order is guidance only, never an acceptance rule:
- To continue: {"reason_content":"...","reason_type":"...","action":"continue"} where reason_type must exactly match one of this JSON list (case-insensitive after trimming): ${allowedContinueReasonTypes}. Example: ${continueExample}
- To unlock: {"reason_content":"...","reason_type":"...","action":"unlock"} where reason_type must exactly match one of this JSON list (case-insensitive after trimming): ${allowedReasonTypes}. Example: ${unlockExample}

${closing}`;
}

/**
 * Apply the function-call decision protocol to a completed normalized
 * assistant response. Thinking blocks are ignored. The response must contain
 * exactly one reserved-function call and no other tool call; text and any
 * other content make the whole response invalid.
 */
export function validateDecisionResponse(
	response: DecisionResponse,
	reasonTypes: readonly string[],
	continueReasonTypes: readonly string[],
): DecisionValidation {
	const content = response.content;
	if (!Array.isArray(content)) {
		return { valid: false, error: MALFORMED_DECISION_RESPONSE_ERROR };
	}

	let reservedCall: DecisionToolCallContent | null = null;
	for (const block of content) {
		if (block === undefined || block.type === "thinking") continue;
		if (block.type === "toolCall") {
			if (block.name === DECISION_TOOL_NAME) {
				if (reservedCall !== null) {
					return { valid: false, error: MIXED_DECISION_CALLS_ERROR };
				}
				reservedCall = block;
				continue;
			}
			return { valid: false, error: MIXED_DECISION_CALLS_ERROR };
		}
		if (block.type === "text") {
			if (block.text.trim().length === 0) continue;
			// Text (including any old XML decision document) is never a result
			// transport; the response lacks its reserved function call.
			return { valid: false, error: MISSING_DECISION_CALL_ERROR };
		}
		if (block.type === "malformed") {
			return { valid: false, error: MALFORMED_DECISION_RESPONSE_ERROR };
		}
		return { valid: false, error: UNSUPPORTED_DECISION_CONTENT_ERROR };
	}

	if (reservedCall === null) {
		return { valid: false, error: MISSING_DECISION_CALL_ERROR };
	}
	return validateDecisionArguments(
		reservedCall.arguments,
		reasonTypes,
		continueReasonTypes,
	);
}

function malformedResponse(): DecisionResponse {
	return { content: [{ type: "malformed" }] };
}

function normalizeAssistantContentBlock(
	input: unknown,
): DecisionResponseContent {
	if (!isOrdinaryObject(input) || typeof input.type !== "string") {
		return { type: "malformed" };
	}

	switch (input.type) {
		case "thinking":
			return { type: "thinking" };
		case "text":
			return typeof input.text === "string"
				? { type: "text", text: input.text }
				: { type: "malformed" };
		case "toolCall": {
			if (typeof input.id !== "string" || typeof input.name !== "string") {
				return { type: "malformed" };
			}
			if (!Object.hasOwn(input, "arguments")) {
				return { type: "malformed" };
			}
			return {
				type: "toolCall",
				toolCallId: input.id,
				name: input.name,
				arguments: input.arguments,
			};
		}
		default:
			return { type: "other" };
	}
}

/**
 * Convert Pi's completed AssistantMessage structural shape without importing Pi
 * internals. Non-assistant or malformed values become a fixed validation failure.
 */
export function normalizeAssistantDecisionResponse(
	message: unknown,
): DecisionResponse {
	if (!isOrdinaryObject(message)) return malformedResponse();
	if (message.role !== "assistant" || !Array.isArray(message.content)) {
		return malformedResponse();
	}

	const normalized: DecisionResponseContent[] = [];
	for (const block of message.content) {
		normalized.push(normalizeAssistantContentBlock(block));
	}
	return { content: normalized };
}

/** Build the immediate re-ask body from a safe fixed validator error. */
export function buildDecisionReaskPrompt(
	decisionPrompt: string,
	error: string,
): string {
	return `${decisionPrompt}

Your previous decision response was invalid: ${error}
Correct it now. Your entire response must be exactly one ${DECISION_TOOL_NAME} function call with the corrected JSON arguments and no other tool call.`;
}

/** Exact user-only warning text emitted by future runtime wiring on failure. */
export function formatDecisionFailedNotification(error: string): string {
	return `Continue watchdog decision failed after ${DECISION_INVALID_ATTEMPT_LIMIT} attempts: ${error}`;
}

/**
 * Create one stateful collector for a controller-owned decision window. The
 * collector validates whole-assistant-message function-call answers; it neither
 * sends messages nor folds context nor owns timers.
 */
export function createDecisionProtocolSession(
	options: DecisionProtocolSessionOptions,
): DecisionProtocolSession {
	let cycleId = options.initialCycleId ?? 1;
	let finalized: DecisionProtocolFinalization | null = null;

	// A reopened preserved window restores the already-charged invalid
	// accounting onto the fresh controller window before any response can
	// charge it again; beginDecision reset it to zero for a NEW decision.
	if (options.invalidAttempts !== undefined && options.invalidAttempts > 0) {
		options.controller.restoreInvalidDecisionAttempts(
			options.decisionId,
			options.invalidAttempts,
			options.lastInvalidError ?? null,
		);
	}

	const ignoredFinalization = (): DecisionProtocolFinalization => ({
		outcome: "ignored",
		transition: {
			applied: false,
			snapshot: options.controller.snapshot,
			effects: [],
		},
	});

	const finalizeInvalid = (error: string): DecisionProtocolFinalization => {
		const transition = options.controller.recordInvalidDecision(
			options.decisionId,
			error,
		);
		if (!transition.applied) {
			return { outcome: "ignored", transition };
		}
		if (transition.snapshot.decisionFailed) {
			return {
				outcome: "decision-failed",
				transition,
				error,
				notification: formatDecisionFailedNotification(error),
				cycleId,
			};
		}
		return {
			outcome: "reask",
			transition,
			error,
			reaskPrompt: buildDecisionReaskPrompt(options.decisionPrompt, error),
			cycleId,
		};
	};

	const planResponse = (
		expectedCycleId: number,
		response: DecisionResponse,
	): DecisionProtocolPlan => {
		if (expectedCycleId !== cycleId || finalized !== null) {
			return { outcome: "ignored" };
		}
		const validation = validateDecisionResponse(
			response,
			options.reasonTypes,
			options.continueReasonTypes,
		);
		if (!validation.valid) {
			return { outcome: "invalid", cycleId, error: validation.error };
		}
		if (validation.decision.kind === "continue") {
			return {
				outcome: "continue",
				cycleId,
				reasonType: validation.decision.reasonType,
				reason: validation.decision.reason,
			};
		}
		return {
			outcome: "unlock",
			cycleId,
			reasonType: validation.decision.reasonType,
			reason: validation.decision.reason,
			callback: isWaitCallbackReasonType(validation.decision.matchedReasonType),
		};
	};

	const commitResponse = (
		expectedCycleId: number,
		plan: DecisionProtocolPlan,
	): DecisionProtocolFinalization => {
		if (expectedCycleId !== cycleId) return ignoredFinalization();
		if (finalized !== null) return finalized;
		if (plan.outcome === "ignored" || plan.cycleId !== cycleId) {
			return ignoredFinalization();
		}
		if (plan.outcome === "invalid") {
			finalized = finalizeInvalid(plan.error);
			return finalized;
		}

		if (plan.outcome === "continue") {
			const transition = options.controller.recordValidContinue(
				options.decisionId,
			);
			if (!transition.applied) {
				finalized = { outcome: "ignored", transition };
				return finalized;
			}
			finalized = {
				outcome: "continue",
				transition,
				reasonType: plan.reasonType,
				reason: plan.reason,
				cycleId,
			};
			return finalized;
		}
		const transition = plan.callback
			? options.controller.recordValidCallbackSuspension(options.decisionId)
			: options.controller.recordValidUnlock(options.decisionId);
		if (!transition.applied) {
			finalized = { outcome: "ignored", transition };
			return finalized;
		}
		finalized = {
			outcome: plan.callback ? "callback" : "unlock",
			transition,
			reasonType: plan.reasonType,
			reason: plan.reason,
			cycleId,
		};
		return finalized;
	};

	const finalizeResponse = (
		expectedCycleId: number,
		response: DecisionResponse,
	): DecisionProtocolFinalization =>
		commitResponse(expectedCycleId, planResponse(expectedCycleId, response));

	const advanceAfterReask = (expectedCycleId: number): boolean => {
		if (
			expectedCycleId !== cycleId ||
			finalized?.outcome !== "reask" ||
			!options.controller.snapshot.decisionOpen
		) {
			return false;
		}
		finalized = null;
		cycleId += 1;
		return true;
	};

	const rollbackAfterReask = (previousCycleId: number): boolean => {
		if (cycleId !== previousCycleId + 1 || finalized !== null) return false;
		cycleId = previousCycleId;
		return true;
	};

	return {
		get currentCycleId(): number {
			return cycleId;
		},
		planResponse,
		commitResponse,
		finalizeResponse,
		advanceAfterReask,
		rollbackAfterReask,
	};
}
