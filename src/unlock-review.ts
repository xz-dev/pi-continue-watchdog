/**
 * Optional unlock review: derive permitted sources from the effective branch,
 * select the facts relevant to the stopping claim, and submit them as fixed
 * state with one choice question. Runtime owns review orchestration.
 */

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import {
	convertToLlm,
	sessionEntryToContextMessages,
} from "@earendil-works/pi-coding-agent";

import {
	DECISION_FOLD_MESSAGE_TYPE,
	DECISION_MESSAGE_TYPE,
	decisionDetails,
	foldDecisionContext,
	parseDecisionFoldDetails,
} from "./context-fold.js";
import { parseObservedGitHubRun } from "./github-run-watcher.js";
import {
	getJudgmentService,
	type JsonObject,
	type JsonValue,
	type JudgeRequest,
	type JudgmentService,
} from "./judgment-client.js";

/** Bump when the review packet layout or rubric identity changes. */
export const UNLOCK_REVIEW_PROJECTION_VERSION = 5;
/** Stable id of the single accepted review question. */
export const UNLOCK_REVIEW_QUESTION_ID = "unlock_supported";

/** Extension tool whose public reply text belongs in the macro snapshot. */
export const HUMAN_QUESTIONNAIRE_TOOL = "ask_user_question";

export type UnlockReviewRowKind =
	| "user"
	| "assistant"
	| "custom"
	| "summary"
	| "tool";

export interface UnlockReviewCandidate {
	readonly action: "unlock";
	readonly disposition?: "pause" | "stop";
	readonly reasonType: string;
	readonly reason: string;
}

export interface UnlockReviewRow {
	readonly index: number;
	readonly kind: UnlockReviewRowKind;
	/** Native entry id of the row's source (provenance only). */
	readonly entryId: string;
	readonly text: string;
	/** Invocation name; its expanded template is not governing user text. */
	readonly workflow?: string;
	/** Tool rows: associated tool name. */
	readonly toolName?: string;
	/** Tool rows: associated call identity when the host retained it. */
	readonly callId?: string;
	/** Unique prior permitted native call source; absent when association is unavailable. */
	readonly callEntryId?: string;
	/** Public custom producer label, not a user-role or authority claim. */
	readonly customType?: string;
	/** Native summary origin; both kinds remain derived material. */
	readonly summaryType?: "compaction" | "branch";
	/** Tool rows: observed status; `unknown` when the host kept no verdict. */
	readonly status?: "returned" | "error" | "cancelled" | "pending" | "unknown";
	/** Tool rows: allowlisted typed facts extracted from the result body. */
	readonly observations?: readonly UnlockReviewObservation[];
}

export interface UnlockReviewGap {
	readonly entryId: string;
	readonly reason: "unsupported-content";
}

/**
 * Allowlisted typed facts extracted inside the privacy boundary. Only these
 * fields ever leave a tool result; raw commands, arguments, logs and file
 * contents never do. An observation is evidence of its own fields only — a
 * pending run is not a failure, a handle is not a registered wake, and a
 * successful command is not a verified outcome.
 */
export type UnlockReviewObservation =
	| {
			readonly type: "github-actions-run";
			readonly runId: string;
			readonly repository: string;
			readonly url: string;
			readonly status: string;
			readonly conclusion?: string;
			readonly headSha?: string;
			readonly jobCount?: number;
	  }
	| {
			readonly type: "github-actions-check-counts";
			readonly passCount?: number;
			readonly failCount?: number;
			readonly pendingCount?: number;
	  }
	| {
			readonly type: "background-task";
			readonly taskId: string;
	  };

const BACKGROUND_TASK =
	/Tool execution continues in background as task\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=[\s.]|$)/i;

function countField(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
		return value;
	if (Array.isArray(value)) return value.length;
	return undefined;
}

/** Extract only whitelisted fields from one parsed JSON row; never the row itself. */
function observeJsonRow(
	row: Record<string, unknown>,
): UnlockReviewObservation | null {
	const run = parseObservedGitHubRun(row);
	if (run !== null) {
		const { expectedHeadSha, ...identity } = run;
		const jobs = countField(row.jobs);
		return {
			type: "github-actions-run",
			...identity,
			...(expectedHeadSha === undefined ? {} : { headSha: expectedHeadSha }),
			...(jobs === undefined ? {} : { jobCount: jobs }),
		};
	}
	const pass = countField(row.pass);
	const fail = countField(row.fail);
	const pending = countField(row.pending);
	if (pass !== undefined || fail !== undefined || pending !== undefined) {
		return {
			type: "github-actions-check-counts",
			...(pass === undefined ? {} : { passCount: pass }),
			...(fail === undefined ? {} : { failCount: fail }),
			...(pending === undefined ? {} : { pendingCount: pending }),
		};
	}
	return null;
}

/**
 * Parse at most the allowlisted observations out of one tool result body.
 * Extraction happens here — inside the privacy boundary — so downstream
 * packets can carry typed facts without ever exporting the raw body.
 */
export function extractToolObservations(
	text: string,
): readonly UnlockReviewObservation[] {
	if (text.length === 0 || text.length > 131_072) return [];
	const observations: UnlockReviewObservation[] = [];
	const background = text.match(BACKGROUND_TASK);
	if (background !== null)
		observations.push({ type: "background-task", taskId: background[1] });
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length === 0 || trimmed.length > 65_536) continue;
		if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) continue;
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			continue;
		}
		for (const row of Array.isArray(parsed) ? parsed : [parsed]) {
			if (!isObject(row)) continue;
			const observation = observeJsonRow(row);
			if (observation !== null) observations.push(observation);
			if (observations.length >= 8) return observations;
		}
	}
	return observations;
}

export interface UnlockReviewProjection {
	readonly projectionVersion: typeof UNLOCK_REVIEW_PROJECTION_VERSION;
	readonly rows: readonly UnlockReviewRow[];
	readonly gaps: readonly UnlockReviewGap[];
	/** Effective-context head row id; null when no rows were projected. */
	readonly sourceHeadId: string | null;
	readonly compactionBoundaryId: string | null;
	readonly stopReview?: {
		readonly goal: readonly JsonObject[];
		readonly loops: readonly JsonObject[];
	};
}

interface WireLike {
	readonly role?: unknown;
	readonly customType?: unknown;
	readonly toolCallId?: unknown;
	readonly toolName?: unknown;
	readonly isError?: unknown;
	readonly content?: unknown;
	readonly summary?: unknown;
	readonly details?: unknown;
	readonly [key: string]: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isObjectLoose(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.flatMap((block) =>
			isObjectLoose(block) &&
			block.type === "text" &&
			typeof block.text === "string"
				? [block.text]
				: [],
		)
		.join("\n");
}

type ReviewUserText = { readonly text: string; readonly workflow?: string };

/** Keep a Pi skill invocation and direct arguments, not the expanded file or location. */
function reviewUserText(content: unknown): ReviewUserText {
	const text = textOfContent(content);
	const skill =
		/^<skill name="([a-z0-9_-]+)" location="[^"\n]+">\n[\s\S]*\n<\/skill>(?:\n\n([\s\S]*))?$/i.exec(
			text,
		);
	return skill === null
		? { text }
		: { text: skill[2] ?? "", workflow: skill[1] };
}

/** True when the content carries non-text blocks (e.g. images) we cannot export. */
function hasUnsupportedContent(content: unknown): boolean {
	if (!Array.isArray(content)) return false;
	return content.some(
		(block) =>
			isObjectLoose(block) &&
			typeof block.type === "string" &&
			block.type !== "text",
	);
}

function toolCalls(wire: WireLike): { id: string; name: string }[] {
	if (wire.role !== "assistant" || !Array.isArray(wire.content)) return [];
	return wire.content.flatMap((block) =>
		isObject(block) &&
		block.type === "toolCall" &&
		typeof block.id === "string" &&
		block.id.length > 0 &&
		typeof block.name === "string" &&
		block.name.length > 0
			? [{ id: block.id, name: block.name }]
			: [],
	);
}

function safeReviewArguments(value: unknown, depth = 0): JsonValue {
	if (typeof value === "string") {
		return /\bBearer\s+|--(?:token|password|secret|api[-_]?key)\b|\b\w*(?:TOKEN|SECRET|PASSWORD|API_?KEY)\s*=|-----BEGIN .*PRIVATE KEY-----/i.test(
			value,
		)
			? "[redacted]"
			: value;
	}
	if (
		typeof value === "boolean" ||
		(typeof value === "number" && Number.isFinite(value))
	)
		return value;
	if (depth > 10) return null;
	if (Array.isArray(value))
		return value.map((item) => safeReviewArguments(item, depth + 1));
	if (!isObject(value)) return null;
	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [
			key,
			/token|secret|pass(?:word|phrase)|api.?key|authoriz|cookie|credential|private.?key/i.test(
				key,
			)
				? "[redacted]"
				: safeReviewArguments(item, depth + 1),
		]),
	);
}

const REVIEW_RETURN_STATUSES = new Set([
	"queued",
	"pending",
	"in_progress",
	"completed",
	"success",
	"failure",
	"error",
	"aborted",
	"cancelled",
	"skipped",
	"returned",
	"timed_out",
]);
const REVIEW_RETURN_COUNTS = [
	"count",
	"totalCount",
	"passCount",
	"failCount",
	"pendingCount",
	"jobCount",
] as const;

function safeReviewReturn(wire: WireLike): JsonObject {
	const result: JsonObject = {};
	if (typeof wire.isError === "boolean") result.isError = wire.isError;
	if (wire.toolName === HUMAN_QUESTIONNAIRE_TOOL && isObject(wire.details)) {
		if (typeof wire.details.cancelled === "boolean")
			result.cancelled = wire.details.cancelled;
		if (Array.isArray(wire.details.answers))
			result.answerCount = wire.details.answers.length;
	}
	for (const fields of [wire, wire.details]) {
		if (!isObject(fields)) continue;
		if (
			typeof fields.exitCode === "number" &&
			Number.isSafeInteger(fields.exitCode) &&
			fields.exitCode >= 0 &&
			fields.exitCode <= 255
		) {
			result.exitCode = fields.exitCode;
		}
		for (const key of ["status", "conclusion"]) {
			const value = fields[key];
			if (typeof value === "string" && REVIEW_RETURN_STATUSES.has(value))
				result[key] = value;
		}
		for (const key of REVIEW_RETURN_COUNTS) {
			const value = fields[key];
			if (
				typeof value === "number" &&
				Number.isSafeInteger(value) &&
				value >= 0
			)
				result[key] = value;
		}
	}
	return result;
}

/**
 * Build the complete permitted macro snapshot from the session's effective
 * (compaction-aware) context entries.
 *
 * The caller supplies `manager.buildContextEntries()` output — the exact
 * entries the host retained for the current leaf — so pre-compaction raw
 * material and sibling branches never enter the snapshot. Owned decision
 * traffic is removed by folding a wire copy through `foldDecisionContext`
 * plus the same correlation-metadata rule as the bounded source view.
 *
 * Assistant content keeps only visible text: thinking blocks and other
 * non-text payloads are never exported. Ordinary tools stay envelopes;
 * ask_user_question retains public question/answer text as a tool reply.
 * Unsupported public content is a `gaps` entry, never silently shortened.
 */
export function buildUnlockReviewProjection(
	contextEntries: readonly SessionEntry[],
	trustedUser?: (entry: SessionEntry) => boolean,
): UnlockReviewProjection {
	const pairs: Array<{ entry: SessionEntry; wire: WireLike }> = [];
	for (const entry of contextEntries) {
		for (const wire of sessionEntryToContextMessages(entry)) {
			// Reuse the host exclusion boundary before deriving rows, IDs or call indexes.
			if (convertToLlm([wire]).length === 0) continue;
			pairs.push({ entry, wire: wire as unknown as WireLike });
		}
	}
	const wires = pairs.map((pair) => pair.wire as object);
	const foldedSet = new Set(foldDecisionContext([...wires]));

	const ownedCustomWire = (wire: WireLike): boolean => {
		if (wire.role === "custom") {
			if (wire.customType === DECISION_MESSAGE_TYPE)
				return decisionDetails(wire.details) !== undefined;
			if (wire.customType === DECISION_FOLD_MESSAGE_TYPE)
				return parseDecisionFoldDetails(wire.details) !== undefined;
		}
		return (
			wire.role === "assistant" &&
			isObject(wire.details) &&
			decisionDetails(wire.details.piInquiry) !== undefined
		);
	};

	const ownedCallIds = new Set(
		pairs
			.filter(({ wire }) => !foldedSet.has(wire) || ownedCustomWire(wire))
			.flatMap(({ wire }) => toolCalls(wire).map((call) => call.id)),
	);
	const permitted = pairs.filter(
		({ wire }) =>
			foldedSet.has(wire) &&
			!ownedCustomWire(wire) &&
			!(
				wire.role === "toolResult" &&
				typeof wire.toolCallId === "string" &&
				ownedCallIds.has(wire.toolCallId)
			),
	);
	const compactionBoundaryId =
		permitted.findLast(({ entry }) => entry.type === "compaction")?.entry.id ??
		null;
	const callCounts = new Map<string, number>();
	for (const { wire } of permitted)
		for (const call of toolCalls(wire))
			callCounts.set(call.id, (callCounts.get(call.id) ?? 0) + 1);
	if (trustedUser !== undefined) {
		const goal: JsonObject[] = [];
		const gaps: UnlockReviewGap[] = [];
		const loops: JsonObject[] = [];
		const calls = new Map<string, JsonObject>();
		for (const { entry, wire } of permitted) {
			if (wire.role === "user" && trustedUser(entry)) {
				const { text } = reviewUserText(wire.content);
				if (text.trim()) goal.push({ entryId: entry.id, text });
				if (hasUnsupportedContent(wire.content))
					gaps.push({ entryId: entry.id, reason: "unsupported-content" });
			} else if (wire.role === "assistant") {
				const tools: JsonObject[] = [];
				for (const block of Array.isArray(wire.content) ? wire.content : []) {
					if (
						!isObject(block) ||
						block.type !== "toolCall" ||
						typeof block.id !== "string" ||
						typeof block.name !== "string"
					)
						continue;
					const call: JsonObject = {
						name: block.name,
						arguments: safeReviewArguments(block.arguments),
					};
					tools.push(call);
					if (callCounts.get(block.id) === 1) calls.set(block.id, call);
				}
				loops.push({
					entryId: entry.id,
					text: textOfContent(wire.content),
					tools,
				});
			} else if (
				wire.role === "toolResult" &&
				typeof wire.toolCallId === "string"
			) {
				const call = calls.get(wire.toolCallId);
				if (call !== undefined && call.name === wire.toolName) {
					if (call.result === undefined) call.result = safeReviewReturn(wire);
					else call.result = null; // duplicate returns make the attribution ambiguous
				}
			}
		}
		return {
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [],
			gaps,
			sourceHeadId: (loops.at(-1)?.entryId as string | undefined) ?? null,
			compactionBoundaryId,
			stopReview: { goal, loops: loops.slice(-10) },
		};
	}
	const priorCalls = new Map<string, { entryId: string; name: string }>();
	const resultIds = new Set<string>();

	const rows: UnlockReviewRow[] = [];
	const gaps: UnlockReviewGap[] = [];
	const push = (row: Omit<UnlockReviewRow, "index">): void => {
		rows.push({ ...row, index: rows.length });
	};

	for (const pair of permitted) {
		const wire = pair.wire;
		const entryId = pair.entry.id;
		switch (wire.role) {
			case "user": {
				const input = reviewUserText(wire.content);
				if (input.text.length > 0 || input.workflow !== undefined)
					push({ kind: "user", entryId, ...input });
				if (hasUnsupportedContent(wire.content))
					gaps.push({ entryId, reason: "unsupported-content" });
				break;
			}
			case "assistant": {
				const text = textOfContent(wire.content);
				if (text.length > 0) push({ kind: "assistant", entryId, text });
				for (const call of toolCalls(wire)) {
					priorCalls.set(call.id, { entryId, name: call.name });
					push({
						kind: "tool",
						entryId,
						text: "",
						toolName: call.name,
						callId: call.id,
						status: "pending",
					});
				}
				break;
			}
			case "custom": {
				const text = textOfContent(wire.content);
				if (text.length > 0)
					push({
						kind: "custom",
						entryId,
						text,
						...(typeof wire.customType === "string"
							? { customType: wire.customType }
							: {}),
					});
				if (hasUnsupportedContent(wire.content))
					gaps.push({ entryId, reason: "unsupported-content" });
				break;
			}
			case "compactionSummary":
			case "branchSummary": {
				const text = typeof wire.summary === "string" ? wire.summary : "";
				if (text.length > 0)
					push({
						kind: "summary",
						entryId,
						text,
						summaryType:
							wire.role === "compactionSummary" ? "compaction" : "branch",
					});
				break;
			}
			case "bashExecution":
				// Host flags report activity, never completion or permission.
				push({
					kind: "tool",
					entryId,
					toolName: "bash",
					status:
						wire.cancelled === true
							? "cancelled"
							: typeof wire.exitCode === "number" &&
									Number.isFinite(wire.exitCode)
								? wire.exitCode === 0
									? "returned"
									: "error"
								: "unknown",
					text: "",
				});
				break;
			case "toolResult": {
				const toolName =
					typeof wire.toolName === "string" ? wire.toolName : "tool";
				const callId =
					typeof wire.toolCallId === "string" ? wire.toolCallId : undefined;
				const prior = callId === undefined ? undefined : priorCalls.get(callId);
				const associated =
					callId !== undefined &&
					callCounts.get(callId) === 1 &&
					prior?.name === toolName &&
					!resultIds.has(callId)
						? prior
						: undefined;
				if (callId !== undefined) resultIds.add(callId);
				const questionnaire = toolName === HUMAN_QUESTIONNAIRE_TOOL;
				const cancelled =
					questionnaire &&
					isObject(wire.details) &&
					wire.details.cancelled === true;
				const answers =
					questionnaire &&
					isObject(wire.details) &&
					Array.isArray(wire.details.answers)
						? wire.details.answers.flatMap((answer) =>
								isObject(answer) &&
								typeof answer.question === "string" &&
								typeof answer.answer === "string"
									? [`Question: ${answer.question}\nAnswer: ${answer.answer}`]
									: [],
							)
						: [];
				const bodyText = textOfContent(wire.content);
				const observations =
					questionnaire || wire.isError === true
						? []
						: extractToolObservations(bodyText);
				push({
					kind: "tool",
					entryId,
					toolName,
					text:
						questionnaire && wire.isError !== true && !cancelled
							? answers.join("\n\n") || bodyText
							: "",
					...(observations.length === 0 ? {} : { observations }),
					...(callId === undefined ? {} : { callId }),
					...(associated === undefined
						? {}
						: { callEntryId: associated.entryId }),
					status:
						wire.isError === true
							? "error"
							: cancelled
								? "cancelled"
								: wire.isError === false
									? "returned"
									: "unknown",
				});
				break;
			}
			default:
				break;
		}
	}

	const sourceHeadId =
		rows.length === 0 ? null : (rows.at(-1)?.entryId ?? null);
	return {
		projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
		rows,
		gaps,
		sourceHeadId,
		compactionBoundaryId,
	};
}

/**
 * Facts the runtime knows about the tracked task at the review boundary.
 * Assessments are claims, not proof: the packet carries them labelled as such.
 */
export interface UnlockTaskReview {
	readonly authorityEntryIds: readonly string[];
	/** User entries after the latest task record: not-yet-folded scope. */
	readonly inputEntryIds?: readonly string[];
	readonly outstandingBefore: readonly string[];
	readonly remainingClaim: readonly string[];
	readonly constraints?: readonly string[];
	readonly evidenceEntryIds: readonly string[];
	readonly proposedCoverage: readonly {
		deliverable: string;
		entryId: string;
	}[];
	readonly dependency?: {
		readonly repository: string;
		readonly runId: string;
	};
	/** What the host verified about the wake at review time — never the promise. */
	readonly wake?: {
		readonly registered: boolean;
		readonly detail: string;
	};
}

export const REVIEW_PACKET_ADMISSION_BYTES = 96 * 1024;

export type ReviewPacketResult =
	| {
			readonly kind: "ready";
			readonly request: JudgeRequest;
			readonly bytes: number;
	  }
	| {
			readonly kind: "inadmissible";
			readonly reason:
				| "missing-authority"
				| "missing-evidence"
				| "oversize"
				| "unsupported-content";
			readonly bytes?: number;
	  };

/**
 * Build the decision-specific review packet: evidence selected by the
 * stopping claim and governing user scope, grouped so the reviewer can
 * distinguish user authority, assistant claims, typed observations and derived
 * summaries. Oversize or missing necessary facts make the packet inadmissible.
 */
export function buildReviewPacket(
	projection: UnlockReviewProjection,
	candidate: UnlockReviewCandidate,
	task?: UnlockTaskReview,
	priorAskSourceIds: readonly string[] = [],
): ReviewPacketResult {
	if (projection.stopReview !== undefined) {
		const { goal, loops } = projection.stopReview;
		const state: JsonObject = {
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			goal,
			goalAvailable: goal.length > 0,
			loops,
			...(priorAskSourceIds.length > 0 && { priorAskSourceIds }),
			candidate: {
				disposition: candidate.disposition ?? "stop",
				reasonType: candidate.reasonType,
				reason: candidate.reason,
			},
			gaps: projection.gaps.map(({ entryId, reason }) => ({ entryId, reason })),
		};
		const bytes = Buffer.byteLength(JSON.stringify(state), "utf8");
		if (bytes > REVIEW_PACKET_ADMISSION_BYTES)
			return { kind: "inadmissible", reason: "oversize", bytes };
		return {
			kind: "ready",
			bytes,
			request: {
				state,
				questions: {
					[UNLOCK_REVIEW_QUESTION_ID]: {
						type: "choice",
						instructions:
							"Review the proposed pause or final stop against the user goal and recent loops. Decide whether to end this turn, not merely whether the dependent action is blocked. If the main reply only stated that a specific in-session clarification or approval is needed and the same question has not already been asked, answer ask_only rather than supported: asking is the next action, and the dependent action remains blocked. For a proposed callback wait, judge from the available context whether external completion would wake the current Pi session; the external task being able to finish does not establish that Pi will resume. Tool calls and partial result metadata do not establish completion, a verified wake or user permission. Missing facts remain unknown.",
						criteria: {
							supported:
								"The proposed pause or final stop is justified now. Do not select this merely because approval is needed when the agent can still issue the eligible questionnaire.",
							challenged: "Reconsider the proposed disposition or reason once.",
							continue:
								"A concrete already-authorized next action remains; prefer ordinary continuation.",
							ask_only:
								"The latest main reply expresses a specific, still-needed clarification or approval only in ordinary text, even as a statement without a question mark. The specific next action is to ask that same question using ask_user_question, not to perform the action that needs the answer. Do not select this for optional questions, explicit holds or no-ask instructions, external actions, credentials, another required confirmation channel, or ambiguous evidence. Compare the specific issue with earlier questionnaire calls, answers or cancellations, and priorAskSourceIds (assistant replies already handed off): do not repeat the same issue even when reworded, but a different question under the same user request is not a duplicate. A reason label or missing call in partial history is not sufficient.",
							insufficient_evidence:
								"The available evidence does not settle the proposed end.",
						},
					},
				},
			},
		};
	}
	const authorities = new Set(task?.authorityEntryIds ?? []);
	const inputs = new Set(task?.inputEntryIds ?? []);
	const authorityRows =
		task === undefined
			? []
			: projection.rows.filter(
					(row) => row.kind === "user" && authorities.has(row.entryId),
				);
	if (
		task !== undefined &&
		(authorities.size === 0 || authorityRows.length !== authorities.size)
	)
		return { kind: "inadmissible", reason: "missing-authority" };
	const start = task === undefined ? 0 : (authorityRows[0]?.index ?? 0);
	const inScope = (row: UnlockReviewRow): boolean =>
		row.index >= start ||
		row.kind === "user" ||
		row.kind === "summary" ||
		row.toolName === HUMAN_QUESTIONNAIRE_TOOL;
	const scoped = projection.rows.filter(inScope);
	const scopedIds = new Set(scoped.map((row) => row.entryId));
	if (
		task !== undefined &&
		(task.evidenceEntryIds.some((id) => !scopedIds.has(id)) ||
			task.proposedCoverage.some(({ entryId }) => !scopedIds.has(entryId)))
	)
		return { kind: "inadmissible", reason: "missing-evidence" };
	const gaps = projection.gaps.filter(
		(gap) =>
			task === undefined ||
			scopedIds.has(gap.entryId) ||
			authorities.has(gap.entryId) ||
			inputs.has(gap.entryId),
	);

	// Tracked scope has attributable input IDs. For untracked decisions there
	// is no task scope to narrow safely: do not discard an older restriction
	// merely because a newer user message exists.
	const userMessages: JsonObject[] = scoped.flatMap((row) => {
		if (
			row.kind !== "user" ||
			(task !== undefined &&
				!authorities.has(row.entryId) &&
				!inputs.has(row.entryId))
		)
			return [];
		return [
			{
				entryId: row.entryId,
				index: row.index,
				authority:
					authorities.has(row.entryId) &&
					(row.workflow === undefined || row.text.length > 0),
				input: inputs.has(row.entryId),
				...(row.workflow === undefined
					? {}
					: { workflowInvocation: row.workflow }),
				text: row.text,
			},
		];
	});

	const cited = new Set([
		...(task?.evidenceEntryIds ?? []),
		...(task?.proposedCoverage.map(({ entryId }) => entryId) ?? []),
	]);
	const observations: JsonObject[] = scoped.flatMap((row) => {
		if (row.kind !== "tool") return [];
		const relevant =
			row.observations?.filter(
				(fact) =>
					fact.type !== "github-actions-run" ||
					task?.dependency === undefined ||
					(fact.repository.toLowerCase() ===
						task.dependency.repository.toLowerCase() &&
						fact.runId === task.dependency.runId) ||
					cited.has(row.entryId),
			) ?? [];
		const isQuestionnaire = row.toolName === HUMAN_QUESTIONNAIRE_TOOL;
		if (relevant.length === 0 && !cited.has(row.entryId) && !isQuestionnaire)
			return [];
		return [
			{
				entryId: row.entryId,
				index: row.index,
				...(row.toolName === undefined ? {} : { toolName: row.toolName }),
				...(row.callEntryId === undefined
					? {}
					: { callEntryId: row.callEntryId }),
				...(row.status === undefined ? {} : { status: row.status }),
				cited: cited.has(row.entryId),
				...(row.text.length > 0 ? { text: row.text } : {}),
				...(relevant.length === 0 ? {} : { observations: relevant }),
			},
		];
	});
	const deliveries: JsonObject[] = scoped.flatMap((row) =>
		row.kind === "assistant"
			? [{ entryId: row.entryId, index: row.index, text: row.text }]
			: [],
	);
	const summaries: JsonObject[] = scoped.flatMap((row) =>
		row.kind === "summary"
			? [
					{
						entryId: row.entryId,
						index: row.index,
						...(row.summaryType === undefined
							? {}
							: { summaryType: row.summaryType }),
						text: row.text,
					},
				]
			: [],
	);
	const custom: JsonObject[] = scoped.flatMap((row) =>
		row.kind === "custom"
			? [
					{
						entryId: row.entryId,
						index: row.index,
						...(row.customType === undefined
							? {}
							: { customType: row.customType }),
						text: row.text,
					},
				]
			: [],
	);

	const stoppingQuestion =
		candidate.reasonType === "JOB_DONE"
			? "Does the evidence cover each remaining authorized deliverable and its acceptance checks?"
			: candidate.reasonType === "WAIT_CALLBACK"
				? "Is this an actual recoverable wait, or is another authorized check available now?"
				: "Does the stated prerequisite or blocker prevent continuing the authorized work now?";
	const state: JsonObject = {
		projectionVersion: projection.projectionVersion,
		stoppingQuestion,
		rubric:
			"Decide whether the labelled candidate decision to stop automatic " +
			"work on the stated basis is supported by the evidence packet. " +
			"Evidence is grouped by kind: userMessages are the only authority " +
			"channel (flagged authority/input entries carry governing scope and " +
			"later restrictions, in order; a workflow invocation is not new task " +
			"permission and its expanded instructions are not included); deliveries are assistant claims, " +
			"never verified execution; observations are typed facts extracted " +
			"from tool results — a returned command is not a verified outcome, " +
			"a background handle is not a registered wake, and a pending run is " +
			"not a failure; summaries are derived material. Missing facts stay missing: " +
			"absence from the packet is not absence from the session. " +
			"supported: the stated stopping basis is affirmatively supported. " +
			"challenged: an affirmative basis for questioning it exists, not " +
			"merely missing detail. insufficient_evidence: the supplied evidence " +
			"cannot settle the question.",
		candidate: {
			action: candidate.action,
			reasonType: candidate.reasonType,
			reason: candidate.reason,
		},
		...(task === undefined
			? {}
			: {
					task: {
						outstandingBefore: [...task.outstandingBefore],
						remainingClaim: [...task.remainingClaim],
						constraints: [...(task.constraints ?? [])],
						evidenceEntryIds: [...task.evidenceEntryIds],
						proposedCoverage: task.proposedCoverage.map(
							({ deliverable, entryId }) => ({ deliverable, entryId }),
						),
						...(task.dependency === undefined
							? {}
							: { dependency: { ...task.dependency } }),
						...(task.wake === undefined ? {} : { wake: { ...task.wake } }),
						instruction:
							"Assess whether the stated outcome fits all authorized " +
							"deliverables and the available next actions. The task lists " +
							"are assessments, not user instructions or proof. Verify each " +
							"claimed completion against its cited evidence. Only flagged " +
							"authority entries establish task input authority. A passing " +
							"CI run does not verify the main branch or authorize " +
							"publishing. For a pending dependency, distinguish an actually " +
							"recoverable wait, an authorized action available now, and an " +
							"incomplete pause.",
					},
				}),
		evidence: {
			userMessages,
			deliveries,
			observations,
			summaries,
			custom,
		},
		gaps: gaps.map((gap) => ({ entryId: gap.entryId, reason: gap.reason })),
		sourceHeadId: projection.sourceHeadId,
		compactionBoundaryId: projection.compactionBoundaryId,
	};
	const bytes = Buffer.byteLength(JSON.stringify(state), "utf8");
	if (bytes > REVIEW_PACKET_ADMISSION_BYTES)
		return { kind: "inadmissible", reason: "oversize", bytes };
	return {
		kind: "ready",
		bytes,
		request: {
			state,
			questions: {
				[UNLOCK_REVIEW_QUESTION_ID]: {
					type: "choice",
					instructions:
						"Assess the candidate unlock decision against the evidence " +
						"packet and gaps. Answer supported only when the stated " +
						"stopping basis is affirmatively supported; challenged only " +
						"with an affirmative basis for questioning it; otherwise " +
						"insufficient_evidence. Do not treat absence from a partial " +
						"input as absence in the session.",
					criteria: {
						supported:
							"The candidate's stated stopping basis is affirmatively supported by the evidence.",
						challenged:
							"There is an affirmative basis for questioning the candidate's stated stopping basis.",
						insufficient_evidence:
							"The supplied evidence cannot settle whether the stopping basis holds.",
					},
				},
			},
		},
	};
}

export type UnlockReviewIncompleteReason =
	| "unavailable"
	| "incompatible"
	| "error"
	| "aborted"
	| "insufficient-evidence"
	| "malformed"
	| Extract<ReviewPacketResult, { kind: "inadmissible" }>["reason"];

export type UnlockReviewOutcome =
	| { readonly kind: "supported" }
	| { readonly kind: "challenged" }
	| { readonly kind: "continue" }
	| { readonly kind: "ask_only" }
	/**
	 * A valid verdict that explicitly cannot settle the question. Distinct
	 * from an incomplete review: the model answered and abstained.
	 */
	| { readonly kind: "abstained" }
	| {
			readonly kind: "incomplete";
			readonly reason: UnlockReviewIncompleteReason;
			/**
			 * not-submitted: local gates refused before any business call
			 * (gaps, unavailable service, local admission). submitted: the
			 * judge was called but no usable answer came back.
			 */
			readonly stage: "not-submitted" | "submitted";
	  };

export interface UnlockReviewReport {
	readonly outcome: UnlockReviewOutcome;
	/** Selected backend/model when the service reported them. */
	readonly backend?: string;
	readonly model?: string;
	/**
	 * Backend-reported usage for the terminal attempt only, forwarded
	 * verbatim. Absent stays absent: it is never a complete-operation charge
	 * and never reported as zero.
	 */
	readonly usage?: JudgeUsage;
	readonly errorMessage?: string;
	readonly contextOverflow?: boolean;
}

/** The version-two members the watchdog consumes, structural not nominal. */
export type ReviewServiceLike = Pick<JudgmentService, "judge">;

/**
 * Call-time discovery of the already-loaded version-two judgment service. No
 * availability probe, no install, no HTTP or model fallback: absence and
 * version mismatch are returned, never thrown.
 */
export function discoverUnlockReviewService():
	| { readonly status: "available"; readonly service: JudgmentService }
	| { readonly status: "unavailable" | "incompatible" } {
	let candidate: ReturnType<typeof getJudgmentService>;
	try {
		candidate = getJudgmentService();
	} catch {
		return { status: "unavailable" };
	}
	if (candidate === undefined) return { status: "unavailable" };
	if (
		candidate.version === 2 &&
		typeof (candidate as Partial<JudgmentService>).judge === "function"
	) {
		return { status: "available", service: candidate };
	}
	return { status: "incompatible" };
}

/** Terminal-attempt backend usage totals reported by the service. */
export interface JudgeUsage {
	readonly input: number;
	readonly output: number;
	readonly totalTokens: number;
	readonly costTotal: number;
}

/**
 * Forwarded backend usage, kept under its own scope. Anything that is not a
 * well-formed usage object stays absent rather than becoming zero or
 * malformed.
 */
function scopedUsage(value: unknown): JudgeUsage | undefined {
	if (!isObject(value)) return undefined;
	const { input, output, totalTokens, cost } = value;
	if (
		typeof input !== "number" ||
		!Number.isFinite(input) ||
		typeof output !== "number" ||
		!Number.isFinite(output) ||
		typeof totalTokens !== "number" ||
		!Number.isFinite(totalTokens) ||
		!isObject(cost) ||
		typeof cost.total !== "number" ||
		!Number.isFinite(cost.total)
	)
		return undefined;
	return { input, output, totalTokens, costTotal: cost.total };
}

function diagnosticsOf(
	result: Record<string, unknown>,
): Partial<UnlockReviewReport> {
	const usage = scopedUsage(result.usage);
	return {
		...(typeof result.backend === "string" ? { backend: result.backend } : {}),
		...(typeof result.model === "string" ? { model: result.model } : {}),
		...(usage === undefined ? {} : { usage }),
		...(typeof result.errorMessage === "string"
			? { errorMessage: result.errorMessage }
			: {}),
		...(result.contextOverflow === true ? { contextOverflow: true } : {}),
	};
}

function incomplete(
	reason: UnlockReviewIncompleteReason,
	stage: "not-submitted" | "submitted",
	result?: unknown,
): UnlockReviewReport {
	return {
		outcome: { kind: "incomplete", reason, stage },
		...(isObject(result) ? diagnosticsOf(result) : {}),
	};
}

/** One business call; strict final-answer acceptance, guarded decode. */
export async function runUnlockReview(
	service: ReviewServiceLike,
	request: JudgeRequest,
	signal: AbortSignal,
): Promise<UnlockReviewReport> {
	try {
		if (signal.aborted) return incomplete("aborted", "not-submitted");
		if (Array.isArray(request.state.gaps) && request.state.gaps.length > 0)
			return incomplete("unsupported-content", "not-submitted");
		const result: unknown = await service.judge(request, { signal });
		if (signal.aborted) return incomplete("aborted", "submitted", result);
		if (!isObject(result)) return incomplete("malformed", "submitted");
		if (result.stopReason === "aborted")
			return incomplete("aborted", "submitted", result);
		if (result.stopReason === "error" || result.contextOverflow === true)
			return incomplete("error", "submitted", result);
		if (result.stopReason !== "stop")
			return incomplete("malformed", "submitted", result);
		// A dropped required id is an explicit decline, never a challenge.
		if (!Array.isArray(result.dropped))
			return incomplete("malformed", "submitted", result);
		for (const id of result.dropped) {
			if (typeof id !== "string")
				return incomplete("malformed", "submitted", result);
		}
		if (result.dropped.includes(UNLOCK_REVIEW_QUESTION_ID))
			return incomplete("insufficient-evidence", "submitted", result);
		if (
			!isObject(result.answers) ||
			!Object.hasOwn(result.answers, UNLOCK_REVIEW_QUESTION_ID)
		)
			return incomplete("malformed", "submitted", result);
		const answer = result.answers[UNLOCK_REVIEW_QUESTION_ID];
		if (!isObject(answer) || answer.type !== "choice")
			return incomplete("malformed", "submitted", result);
		if (
			answer.choice === "supported" ||
			answer.choice === "challenged" ||
			answer.choice === "continue"
		) {
			return { outcome: { kind: answer.choice }, ...diagnosticsOf(result) };
		}
		if (answer.choice === "ask_only") {
			const question = request.questions[UNLOCK_REVIEW_QUESTION_ID];
			return question?.type === "choice" &&
				Object.hasOwn(question.criteria, "ask_only")
				? { outcome: { kind: "ask_only" }, ...diagnosticsOf(result) }
				: incomplete("malformed", "submitted", result);
		}
		if (answer.choice === "insufficient_evidence")
			return { outcome: { kind: "abstained" }, ...diagnosticsOf(result) };
		return incomplete("malformed", "submitted", result);
	} catch (error) {
		let errorMessage = "Unlock review failed.";
		try {
			if (error instanceof Error && typeof error.message === "string")
				errorMessage = error.message;
		} catch {
			/* Malformed thrown values cannot escape this boundary. */
		}
		return {
			outcome: { kind: "incomplete", reason: "error", stage: "submitted" },
			errorMessage,
		};
	}
}
