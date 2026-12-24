import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	type PrivateForkInput,
	type PrivateInquiryObservation,
	type PrivateInquiryResult,
	type PrivateRuntime,
	type PrivateSessionEvidence,
	runPrivateInquiry,
} from "pi-extension-utils/private-inquiry";
import type { InquiryRejection } from "pi-extension-utils/private-inquiry-feedback";
import {
	DECISION_INVALID_ATTEMPT_LIMIT,
	type ValidDecision,
	validateDecisionArguments,
} from "./decision-protocol.js";
import {
	type AuditOptions,
	createPrivateAudit,
	privateReviewRole,
} from "./private-audit.js";

/**
 * Continue's policy adapter over the shared private inquiry core
 * (`pi-extension-utils/private-inquiry`, design Decisions 4-7 of
 * isolate-watchdog-decisions-in-private-fork).
 *
 * The shared core owns the mechanism: one private /var/tmp directory with a
 * result file initialized to `{}`, one child created through the private
 * runtime's full fork, and bounded same-session inquiries, each limited to
 * DECISION_INVALID_ATTEMPT_LIMIT settled responses, with setup, file,
 * provider, cancelled and stale outcomes as typed failures.
 *
 * This adapter supplies only Continue policy: the continue/unlock decision
 * validator, the unlock-only semantic review gate, Continue's published
 * <watchdog_result_file> / decision.json naming, and the parent-selected child
 * retry policy. No cw/structured_output instructions are involved; the file is
 * the only result transport.
 */

/** Marker element appended to every prompt carrying the actual result path. */
export const WATCHDOG_RESULT_FILE_TAG = "watchdog_result_file";

/** /var/tmp on POSIX (disk-backed); Windows has none, so its temp dir. */
export const RESULT_DIR_PREFIX = join(
	process.platform === "win32" ? tmpdir() : "/var/tmp",
	"watchdog-decision-",
);

/** Safe per-response observation handed to the optional audit callback. */
export type PrivateDecisionObservation =
	PrivateInquiryObservation<ValidDecision>;

/** Latest streamed output kind of the current private response. */
export type PrivateDecisionStreamKind = "thinking" | "writing" | "tool call";

/** Content-free streaming activity of the current private response. */
export interface PrivateDecisionStream {
	readonly kind: PrivateDecisionStreamKind;
	/** Characters streamed so far in this response (delta lengths only). */
	readonly count: number;
}

/** Content-free display observation; result attempts are not transport retries. */
export interface PrivateDecisionProgress {
	readonly stage:
		| "waiting for model"
		| "validating"
		| "correcting"
		| "investigating · read";
	readonly role?: "Auditor" | "Advocate";
	readonly round?: number;
	readonly inquiry: "initial" | "reconsideration";
	readonly attempt: number;
	readonly limit: number;
	/** Present while the current response streams; absent before/after it. */
	readonly stream?: PrivateDecisionStream;
}

/** Terminal result of one logical private decision. */
export type PrivateDecisionCandidate = ValidDecision;
export type PrivateDecisionResult =
	PrivateInquiryResult<PrivateDecisionCandidate>;

/**
 * Truthful availability of the exact failed child's retained native JSONL,
 * forwarded unchanged from the shared inquiry result. Diagnostic evidence
 * only — never execution or result authority.
 */
export type { PrivateSessionEvidence };

export interface PrivateDecisionOptions {
	readonly audit?: AuditOptions;
	readonly runtime: PrivateRuntime;
	/** The caller supplies the retry policy; the core owns agentDir and resultFile. */
	readonly fork: Omit<PrivateForkInput, "agentDir" | "resultFile">;
	readonly reasonTypes: readonly string[];
	readonly continueReasonTypes: readonly string[];
	/** Cancellation signal for the whole logical decision. */
	readonly signal?: AbortSignal;
	/**
	 * Freshness guard evaluated before/after every awaited boundary and before
	 * the terminal result. False means stale: the child is cancelled and its
	 * outcome can never commit.
	 */
	readonly isCurrent: () => boolean;
	/**
	 * Inquiry prompt text. `definiteChallengeFeedback` is present only for the
	 * one reconsideration inquiry. The JSON-encoded result path in a
	 * <watchdog_result_file> marker is appended to the returned text.
	 */
	readonly prompt: (
		resultFile: string,
		definiteChallengeFeedback?: string,
	) => string;
	/**
	 * Correction text appended to the same child after a consumed invalid
	 * response; receives the safe validator diagnostic and result path. The
	 * result-file marker is appended to the returned text as for `prompt`.
	 */
	readonly correction: (
		error: string,
		resultFile: string,
		rejection?: InquiryRejection,
	) => string;
	/**
	 * Optional semantic review, invoked at most once and only for a valid
	 * initial `unlock` candidate — never continue or a replacement. Receives
	 * a copy of the flat candidate so observer mutation cannot alter the
	 * accepted result. Returning a string is a definite challenge whose
	 * feedback opens the one reconsideration inquiry; `undefined` releases
	 * the original candidate.
	 */
	readonly review?: (
		decision: PrivateDecisionCandidate,
	) => Promise<string | undefined>;
	/**
	 * Optional safe per-response audit; receives a copy of the candidate.
	 * A throwing callback is swallowed: it must never add model requests or
	 * change decision accounting.
	 */
	readonly onResponse?: (observation: PrivateDecisionObservation) => void;
	/** Optional human-only observation. Failure cannot affect execution. */
	readonly onProgress?: (progress: PrivateDecisionProgress) => void;
	/**
	 * Optional lifecycle notification invoked once immediately before the
	 * first authorized prompt of each inquiry, after the child exists. A
	 * throwing callback is an execution error: no model request is launched
	 * silently afterwards.
	 */
	readonly onStarted?: (event: {
		readonly inquiry: "initial" | "reconsideration";
		readonly sessionId: string;
	}) => void;
}

/**
 * Run one bounded logical private decision. See the module header and the
 * watchdog-private-fork-decisions spec for the full contract.
 */
export function runPrivateDecision(
	options: PrivateDecisionOptions,
): Promise<PrivateDecisionResult> {
	const {
		reasonTypes,
		continueReasonTypes,
		audit,
		review,
		onProgress,
		onResponse,
		...rest
	} = options;
	let round = 0;
	const negotiation = audit && createPrivateAudit(options, audit);
	return runPrivateInquiry<PrivateDecisionCandidate>({
		...rest,
		...(negotiation && {
			fork: {
				...options.fork,
				privateRole: `${privateReviewRole} Represent the main assistant's stated grounds faithfully.`,
			},
			reviewRounds: negotiation.reviewRounds,
			onStarted: (event) => {
				round++;
				options.onStarted?.(event);
			},
		}),
		...(onResponse === undefined ? {} : { onResponse }),
		...(onProgress === undefined
			? {}
			: {
					onProgress: ({ phase, inquiry, answer, answerLimit, stream }) => {
						if (
							inquiry === undefined ||
							answer === undefined ||
							answerLimit === undefined ||
							phase === "preparing" ||
							phase === "tools"
						)
							return;
						onProgress({
							...(negotiation && { role: "Advocate" as const, round }),
							stage: phase,
							inquiry,
							attempt: answer,
							limit: answerLimit,
							...(stream === undefined ? {} : { stream }),
						});
					},
				}),
		invalidAttemptLimit: DECISION_INVALID_ATTEMPT_LIMIT,
		naming: {
			tag: WATCHDOG_RESULT_FILE_TAG,
			fileName: "decision.json",
			dirPrefix: RESULT_DIR_PREFIX,
		},
		validate: (payload) => {
			const validation = validateDecisionArguments(
				payload,
				reasonTypes,
				continueReasonTypes,
				true,
			);
			return validation.valid
				? { valid: true, value: validation.decision }
				: validation;
		},
		// Review is unlock-only Continue policy; continue is never reviewed.
		...(review === undefined
			? {}
			: {
					review: (decision: PrivateDecisionCandidate) =>
						decision.kind === "unlock"
							? review(decision)
							: Promise.resolve(undefined),
				}),
	}).finally(negotiation?.close);
}
