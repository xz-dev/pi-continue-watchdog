export const WATCHDOG_EVENT_VERSION = 1 as const;
export const WATCHDOG_EVENT_MESSAGE_TYPE = "pi-continue-watchdog:event";

interface WatchdogEventBase {
	readonly version: typeof WATCHDOG_EVENT_VERSION;
	readonly occurredAtMs: number;
	readonly occurredAt: string;
}

/** Legacy record type: persisted by versions that still accepted waits. */
export interface CompletedWaitWatchdogEvent extends WatchdogEventBase {
	readonly kind: "wait-completed";
	readonly waitIdentity: string;
	readonly acceptedAtMs: number;
	readonly acceptedAt: string;
	readonly waitSeconds: number;
	readonly elapsedSeconds: number;
}

export interface ContinueWatchdogEvent extends WatchdogEventBase {
	readonly kind: "continue";
	readonly reasonType: string;
	readonly reason: string;
}

/** Legacy record type: persisted by versions that still accepted waits. */
export interface WaitWatchdogEvent extends WatchdogEventBase {
	readonly kind: "wait";
	readonly reason: string;
	readonly waitSeconds: number;
	readonly deadlineMs: number;
	readonly deadline: string;
}

export interface DecisionFailedWatchdogEvent extends WatchdogEventBase {
	readonly kind: "decision-failed";
	readonly error: string;
}

export interface ExhaustedWatchdogEvent extends WatchdogEventBase {
	readonly kind: "exhausted";
}

export interface UnlockWatchdogEvent extends WatchdogEventBase {
	readonly kind: "unlock";
	readonly reasonType: string;
	readonly reason: string;
}

export type WatchdogEvent =
	| CompletedWaitWatchdogEvent
	| ContinueWatchdogEvent
	| WaitWatchdogEvent
	| UnlockWatchdogEvent
	| DecisionFailedWatchdogEvent
	| ExhaustedWatchdogEvent;

export interface ContinueWatchdogEventInput {
	readonly occurredAtMs: number;
	readonly offsetMinutes?: number;
	readonly reasonType: string;
	readonly reason: string;
}

export interface DecisionFailedWatchdogEventInput {
	readonly occurredAtMs: number;
	readonly offsetMinutes?: number;
	readonly error: string;
}

export interface ExhaustedWatchdogEventInput {
	readonly occurredAtMs: number;
	readonly offsetMinutes?: number;
}

export interface UnlockWatchdogEventInput {
	readonly occurredAtMs: number;
	readonly offsetMinutes?: number;
	readonly reasonType: string;
	readonly reason: string;
}

export function formatRfc3339WithOffset(
	timestampMs: number,
	offsetMinutes = new Date(timestampMs).getTimezoneOffset(),
): string {
	if (
		!Number.isFinite(timestampMs) ||
		!Number.isFinite(offsetMinutes) ||
		!Number.isInteger(offsetMinutes)
	) {
		throw new TypeError("invalid watchdog event timestamp");
	}
	const localTimestamp = new Date(timestampMs - offsetMinutes * 60_000)
		.toISOString()
		.slice(0, -1);
	const sign = offsetMinutes <= 0 ? "+" : "-";
	const absoluteOffset = Math.abs(offsetMinutes);
	const hours = String(Math.floor(absoluteOffset / 60)).padStart(2, "0");
	const minutes = String(absoluteOffset % 60).padStart(2, "0");
	return `${localTimestamp}${sign}${hours}:${minutes}`;
}

export function createContinueWatchdogEvent(
	input: ContinueWatchdogEventInput,
): ContinueWatchdogEvent {
	return {
		version: WATCHDOG_EVENT_VERSION,
		kind: "continue",
		occurredAtMs: input.occurredAtMs,
		occurredAt: formatRfc3339WithOffset(
			input.occurredAtMs,
			input.offsetMinutes,
		),
		reasonType: input.reasonType,
		reason: input.reason,
	};
}

export function createExhaustedWatchdogEvent(
	input: ExhaustedWatchdogEventInput,
): ExhaustedWatchdogEvent {
	return {
		version: WATCHDOG_EVENT_VERSION,
		kind: "exhausted",
		occurredAtMs: input.occurredAtMs,
		occurredAt: formatRfc3339WithOffset(
			input.occurredAtMs,
			input.offsetMinutes,
		),
	};
}

export function createUnlockWatchdogEvent(
	input: UnlockWatchdogEventInput,
): UnlockWatchdogEvent {
	return {
		version: WATCHDOG_EVENT_VERSION,
		kind: "unlock",
		occurredAtMs: input.occurredAtMs,
		occurredAt: formatRfc3339WithOffset(
			input.occurredAtMs,
			input.offsetMinutes,
		),
		reasonType: input.reasonType,
		reason: input.reason,
	};
}

export function createDecisionFailedWatchdogEvent(
	input: DecisionFailedWatchdogEventInput,
): DecisionFailedWatchdogEvent {
	return {
		version: WATCHDOG_EVENT_VERSION,
		kind: "decision-failed",
		occurredAtMs: input.occurredAtMs,
		occurredAt: formatRfc3339WithOffset(
			input.occurredAtMs,
			input.offsetMinutes,
		),
		error: input.error,
	};
}

function eventRecord(input: unknown): Record<string, unknown> | undefined {
	return typeof input === "object" && input !== null && !Array.isArray(input)
		? (input as Record<string, unknown>)
		: undefined;
}

function hasValidBase(event: Record<string, unknown>): boolean {
	return (
		event.version === WATCHDOG_EVENT_VERSION &&
		typeof event.occurredAtMs === "number" &&
		Number.isFinite(event.occurredAtMs) &&
		typeof event.occurredAt === "string" &&
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/.test(
			event.occurredAt,
		)
	);
}

export function parseWatchdogEvent(input: unknown): WatchdogEvent | undefined {
	const event = eventRecord(input);
	if (event === undefined || !hasValidBase(event)) return undefined;
	if (
		event.kind === "wait-completed" &&
		typeof event.waitIdentity === "string" &&
		event.waitIdentity.length > 0 &&
		typeof event.acceptedAtMs === "number" &&
		Number.isFinite(event.acceptedAtMs) &&
		typeof event.acceptedAt === "string" &&
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/.test(
			event.acceptedAt,
		) &&
		typeof event.waitSeconds === "number" &&
		Number.isSafeInteger(event.waitSeconds) &&
		event.waitSeconds > 0 &&
		typeof event.elapsedSeconds === "number" &&
		Number.isSafeInteger(event.elapsedSeconds) &&
		event.elapsedSeconds >= event.waitSeconds
	) {
		return event as unknown as CompletedWaitWatchdogEvent;
	}
	if (
		event.kind === "continue" &&
		typeof event.reasonType === "string" &&
		event.reasonType.length > 0 &&
		typeof event.reason === "string" &&
		event.reason.length > 0
	) {
		return event as unknown as ContinueWatchdogEvent;
	}
	if (
		event.kind === "unlock" &&
		typeof event.reasonType === "string" &&
		event.reasonType.length > 0 &&
		typeof event.reason === "string" &&
		event.reason.length > 0
	) {
		return event as unknown as UnlockWatchdogEvent;
	}
	if (event.kind === "exhausted") {
		return event as unknown as ExhaustedWatchdogEvent;
	}
	if (
		event.kind === "decision-failed" &&
		typeof event.error === "string" &&
		event.error.length > 0
	) {
		return event as unknown as DecisionFailedWatchdogEvent;
	}
	if (
		event.kind === "wait" &&
		typeof event.reason === "string" &&
		event.reason.length > 0 &&
		typeof event.waitSeconds === "number" &&
		Number.isSafeInteger(event.waitSeconds) &&
		event.waitSeconds > 0 &&
		typeof event.deadlineMs === "number" &&
		Number.isSafeInteger(event.deadlineMs) &&
		typeof event.deadline === "string" &&
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/.test(
			event.deadline,
		)
	) {
		return event as unknown as WaitWatchdogEvent;
	}
	return undefined;
}

export function formatContinueWatchdogEvent(
	event: ContinueWatchdogEvent,
	continuePrompt: string,
	askOnly = false,
): string {
	const header = `Continue watchdog · continue · ${event.reasonType} · ${event.occurredAt}`;
	const notice = `Automated guidance from the pi-continue-watchdog extension, not a user message or request.
This is not user approval, confirmation, consent, or authorization.
This notice does not revoke or reset permission the user already granted. Reevaluate permission only against actual scope changes, revocations, and applicable unsatisfied requirements.`;
	const suggestion = `Suggested next step: ${event.reason}`;
	if (askOnly) {
		return `${header}

${notice}

${suggestion}

This handoff is only for the outstanding question: ask it once with ask_user_question and do not act on it before the user answers. Do not re-ask an answered question. When the user's actual answer arrives, evaluate it in this same run under the user's current scope and existing permission and workflow rules. An answer, including a refusal, is not blanket authorization: respect a refusal or narrower scope, and it does not satisfy a separate approval or workflow invocation that is still required.`;
	}

	return `${header}

Resume all unfinished work the user requested and still authorizes.
${notice}

${suggestion}

Treat this suggestion as a starting point, not a limit. Check it against the user's current instructions and the latest actually delivered results before acting. Exclude work already delivered, cancelled, or superseded. Do not repeat an already-delivered answer. Do not reopen a permission question the user already answered.

Continuation guidance:
${continuePrompt}

After each step or callback, continue with the remaining authorized work. Do not stop just to report progress or wait for another watchdog reminder.
If a task is blocked, continue independent work. Run independent tasks in parallel when appropriate. Respect existing workflow and callback rules. If an action requires user input, approval, or assistance, stop that action and ask the user normally.`;
}

export function formatExhaustedWatchdogEvent(
	event: ExhaustedWatchdogEvent,
): string {
	return `Continue watchdog exhausted · paused · locked · ${event.occurredAt}\n\nThis is an automated event from the pi-continue-watchdog extension, not a message or request from the user. It is not user approval, confirmation, consent, or authorization.\n\nThe configured automatic retry budget is exhausted. Resume with a fresh request. No additional inquiry or ordinary work turn was started by this event.`;
}

export function formatUnlockWatchdogEvent(event: UnlockWatchdogEvent): string {
	return `Continue watchdog unlocked · ${event.reasonType} · ${event.occurredAt}\n\nThis is an automated event from the pi-continue-watchdog extension, not a message or request from the user. It is not user approval, confirmation, consent, or authorization.\n\nModel-generated reason (not a runtime-verified task fact):\n${JSON.stringify(event.reason)}\n\nThe watchdog is unlocked. This event does not grant permission for any further action.`;
}

export function formatDecisionFailedWatchdogEvent(
	event: DecisionFailedWatchdogEvent,
): string {
	return `Continue watchdog decision failed · paused · locked · ${event.occurredAt}\n\nThis is an automated event from the pi-continue-watchdog extension, not a message or request from the user. It is not user approval, confirmation, consent, or authorization.\n\nSafe validator diagnostic:\n${JSON.stringify(event.error)}\n\nThe raw invalid model response is intentionally excluded. No ordinary work turn was started. Resume with a fresh request.`;
}
