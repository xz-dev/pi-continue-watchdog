import type {
	CustomEntry,
	EntryRenderer,
	ExtensionAPI,
	ExtensionCommandContext,
	Theme,
} from "@earendil-works/pi-coding-agent";
import {
	Box,
	MouseRegion,
	stripTerminalSequences,
	Text,
	type TUI,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";
import {
	DECISION_FOLD_MESSAGE_TYPE,
	parseDecisionFoldDetails,
} from "./context-fold.js";
import type { ControllerEffect, LockDecisionController } from "./controller.js";
import type { HubMainClaim } from "./hub.js";
import type {
	WatchdogTriggerBlocker,
	WatchdogTriggerStatus,
} from "./runtime.js";
import {
	parseWatchdogEvent,
	WATCHDOG_EVENT_MESSAGE_TYPE,
} from "./watchdog-event.js";

/** Pi command names omit the slash used for interactive invocation. */
export const LOCK_CONTINUE_WATCHDOG_COMMAND = "lock-continue-watchdog";
export const UNLOCK_CONTINUE_WATCHDOG_COMMAND = "unlock-continue-watchdog";
export const STATUS_CONTINUE_WATCHDOG_COMMAND = "status-continue-watchdog";
export const CONTINUE_TIMELINE_COMMAND = "continue-timeline";
export const MANUAL_LOCK_ENTRY_TYPE = "pi-continue-watchdog:manual-lock";

export const LOCK_COMMAND_DESCRIPTION = "Lock the continue watchdog.";
export const UNLOCK_COMMAND_DESCRIPTION =
	"Stop watchdog automation and unlock without interrupting Pi (optional reason).";
export const STATUS_COMMAND_DESCRIPTION =
	"Show why the continue watchdog is waiting.";

/** Persisted TUI-only entry for every accepted automatic continue. */
export const CONTINUE_ENTRY_TYPE = "pi-continue-watchdog:continue";
export const CONTINUE_ENTRY_TEXT = "Continue watchdog continued";
export const WAIT_ENTRY_TYPE = "pi-continue-watchdog:wait";

export interface ManualLockEntry {
	readonly timestamp: string;
}

export interface ContinueEntry {
	readonly reasonType: string;
	readonly reason: string;
}

export interface WaitEntry {
	readonly reason: string;
	readonly waitSeconds: number;
	readonly waitUntilMs: number;
}

/** Persistent lifecycle event rendered as a standard colored Pi-TUI box. */
export const WATCHDOG_STATUS_ENTRY_TYPE = "pi-continue-watchdog:status";

export type WatchdogStatusKind =
	| "checking"
	| "validation-error"
	| "other-error"
	| "decision-failed";

export interface WatchdogStatusEntry {
	readonly kind: WatchdogStatusKind;
	readonly exchangeId: string;
	readonly cycleId: number;
	readonly message: string;
}

export const WATCHDOG_STOP_NOTICE_ENTRY_TYPE =
	"pi-continue-watchdog:stop-notice";

export interface WatchdogStopNoticeEntry {
	readonly kind: "exhausted" | "disabled" | "unresolved";
	readonly locked: boolean;
	readonly reason: string;
}

/** Persisted custom-entry type for human-visible unlock reasons. */
export const HUMAN_UNLOCK_ENTRY_TYPE = "pi-continue-watchdog:unlock";

/**
 * Persisted TUI-only entry for each accepted AI decision unlock. A custom
 * entry is excluded from LLM context by the host, so this record is the
 * quiet human-only unlock status: extension name, `unlocked`, normalized
 * reason type, and trimmed reason. No timestamp box, inquiry protocol, or
 * model-facing disclaimer.
 */
export const AI_UNLOCK_ENTRY_TYPE = "pi-continue-watchdog:ai-unlock";

/** Typed AI-outcome metadata for the quiet unlock status record. */
export interface AiUnlockEntry {
	readonly reasonType: string;
	readonly reason: string;
	readonly exchangeId: string;
	readonly cycleId: number;
	/**
	 * Applied effect. Absent on legacy records, which always meant an actual
	 * unlock (including old WAIT_CALLBACK unlocks). New callback results record
	 * `callback-suspended`: the lock was retained. A committed user-input pause
	 * records `paused-unlocked`: the lock was released without ending the goal,
	 * and resumption waits on the user rather than a registered callback.
	 */
	readonly effect?: "callback-suspended" | "paused-unlocked";
}

/** Quiet status text for an accepted lock-retaining callback wait. */
export function formatCallbackSuspensionEntryText(
	reason: string,
	reasonType: string,
): string {
	return `Continue watchdog waiting for callback (lock retained) · ${reasonType} · ${reason}`;
}

/**
 * Quiet status text for a committed user-input pause that released the lock.
 * The true resulting lock state is `unlocked`; resumption requires the user,
 * so the text never promises automatic resumption.
 */
export function formatPausedUnlockedEntryText(
	reason: string,
	reasonType: string,
): string {
	return `Continue watchdog paused · unlocked · ${reasonType} · ${reason}`;
}

/**
 * Shared TUI-only unlock entry. Human unlocks set only `reason`.
 * AI unlocks set both `reasonType` (matched/uppercased type) and `reason`.
 */
export interface HumanUnlockEntry {
	readonly reason: string;
	readonly reasonType?: string;
}

/**
 * Notification effects are handled directly at the command's TUI boundary so an
 * unlock reason can be included in the exact user-visible notification. Every
 * other controller effect remains available to runtime wiring in source order.
 */
export type CommandRuntimeEffect = Exclude<
	ControllerEffect,
	{ readonly kind: "notify" }
>;

/**
 * Runtime seam owned by later lifecycle/timer wiring. Commands do not interpret
 * non-notification controller effects, so future timer and decision-tool effects
 * cannot be lost while this slice remains independently testable.
 */
export interface MainCommandRuntime {
	readonly controller: LockDecisionController | null;
	readonly isCurrentMain: () => boolean;
	readonly getTriggerStatus: () => WatchdogTriggerStatus;
	/** Capture and revalidate the exact current ownership generation. */
	readonly getMainClaim?: () => HubMainClaim | null;
	readonly isCurrentMainClaim?: (claim: HubMainClaim) => boolean;
	/** Own the exact-claim fenced unlock-cleanup-lock sequence for fresh cycles. */
	restartLockCycle(
		ctx: ExtensionCommandContext,
		options: { readonly notifyLocked: boolean },
	): Promise<void> | void;
	/** Invalidate pending runtime work after a direct human unlock. */
	clearOperationalPendingWork(): void;
	/** Abort and clean only an exact watchdog-owned current run. */
	handleManualUnlock?(
		ctx: ExtensionCommandContext,
		claim: HubMainClaim,
	): Promise<void> | void;
	applyEffect(
		effect: CommandRuntimeEffect,
		ctx: ExtensionCommandContext,
	): Promise<void> | void;
	/** Arm from the fresh lock state when the main attachment is already idle. */
	reconcileIdle?(): void;
}

interface StaticTextComponent {
	render(width: number): string[];
	invalidate(): void;
}

const graphemeSegmenter = new Intl.Segmenter(undefined, {
	granularity: "grapheme",
});

function sanitizeTuiText(text: string): string {
	return Array.from(text, (character) =>
		character !== "\n" && /[\p{Cc}\p{Cs}]/u.test(character) ? "?" : character,
	).join("");
}

/**
 * Wrap terminal-safe text on grapheme boundaries using Pi's public terminal
 * width measurement. A grapheme wider than the current terminal falls back to
 * `?`, because it cannot be split without corrupting the user-provided reason.
 */
export function wrapTuiText(text: string, width: number): string[] {
	const maxWidth = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1;
	const lines: string[] = [];

	for (const sourceLine of sanitizeTuiText(text).split("\n")) {
		let line = "";
		let lineWidth = 0;

		for (const { segment } of graphemeSegmenter.segment(sourceLine)) {
			const grapheme = visibleWidth(segment) <= maxWidth ? segment : "?";
			const graphemeWidth = visibleWidth(grapheme);
			if (lineWidth > 0 && lineWidth + graphemeWidth > maxWidth) {
				lines.push(line);
				line = "";
				lineWidth = 0;
			}
			line += grapheme;
			lineWidth += graphemeWidth;
		}

		lines.push(line);
	}

	return lines;
}

function createStaticTextComponent(
	text: string,
	theme?: Theme,
): StaticTextComponent {
	return {
		render(width: number): string[] {
			const lines = wrapTuiText(text, width);
			return theme === undefined
				? lines
				: lines.map((line) => theme.fg("toolOutput", line));
		},
		invalidate(): void {
			// This immutable component has no cached render state.
		},
	};
}

function getHumanUnlockFields(entry: unknown): {
	readonly reason: string;
	readonly reasonType: string;
} {
	if (typeof entry !== "object" || entry === null) {
		return { reason: "", reasonType: "" };
	}

	try {
		const data = (entry as { readonly data?: unknown }).data;
		if (typeof data !== "object" || data === null) {
			return { reason: "", reasonType: "" };
		}

		const fields = data as {
			readonly reason?: unknown;
			readonly reasonType?: unknown;
		};
		const reason =
			typeof fields.reason === "string" && fields.reason.length > 0
				? fields.reason
				: "";
		const reasonType =
			typeof fields.reasonType === "string" && fields.reasonType.length > 0
				? fields.reasonType
				: "";
		return { reason, reasonType };
	} catch {
		return { reason: "", reasonType: "" };
	}
}

/** Format the muted TUI-only unlock history line. */
export function formatUnlockEntryText(
	reason: string,
	reasonType?: string,
): string {
	if (reasonType !== undefined && reasonType.length > 0 && reason.length > 0) {
		return `Continue watchdog unlocked · ${reasonType} · ${reason}`;
	}
	if (reason.length > 0) {
		return `Continue watchdog unlocked · ${reason}`;
	}
	return "Continue watchdog unlocked";
}

/**
 * Render a persisted custom entry. Pi custom entries are TUI-only and are not
 * added to LLM context; this renderer intentionally has no model-facing path.
 */
function getWatchdogStatusEntry(entry: unknown): WatchdogStatusEntry | null {
	if (typeof entry !== "object" || entry === null) return null;
	const data = (entry as { readonly data?: unknown }).data;
	if (typeof data !== "object" || data === null) return null;
	const value = data as Partial<WatchdogStatusEntry>;
	if (
		(value.kind !== "checking" &&
			value.kind !== "validation-error" &&
			value.kind !== "other-error" &&
			value.kind !== "decision-failed") ||
		typeof value.exchangeId !== "string" ||
		value.exchangeId.length === 0 ||
		typeof value.cycleId !== "number" ||
		!Number.isSafeInteger(value.cycleId) ||
		value.cycleId < 1 ||
		typeof value.message !== "string" ||
		value.message.length === 0
	) {
		return null;
	}
	return value as WatchdogStatusEntry;
}

export function createWatchdogStatusEntryRenderer(): EntryRenderer<WatchdogStatusEntry> {
	return (entry, _options, theme) => {
		const status = getWatchdogStatusEntry(entry);
		if (status === null) return undefined;
		const error = status.kind !== "checking";
		const title =
			status.kind === "checking"
				? `Continue watchdog · Checking ${status.cycleId}`
				: status.kind === "validation-error"
					? `Continue watchdog · Decision re-ask ${status.cycleId}`
					: status.kind === "decision-failed"
						? "Continue watchdog · Decision failed"
						: "Continue watchdog · Other error";
		const box = new Box(1, 1, (text) =>
			theme.bg(error ? "toolErrorBg" : "toolPendingBg", text),
		);
		box.addChild(
			new Text(
				`${theme.fg(error ? "warning" : "accent", title)}\n${theme.fg("toolOutput", status.message)}`,
				0,
				0,
			),
		);
		return box;
	};
}

function stopNoticeText(
	data: unknown,
): { title: string; detail: string } | null {
	if (typeof data !== "object" || data === null) return null;
	const notice = data as Partial<WatchdogStopNoticeEntry>;
	if (
		(notice.kind !== "exhausted" &&
			notice.kind !== "disabled" &&
			notice.kind !== "unresolved") ||
		typeof notice.locked !== "boolean" ||
		typeof notice.reason !== "string" ||
		notice.reason.trim().length === 0
	)
		return null;
	const title =
		notice.kind === "exhausted"
			? "Continue watchdog · Continuation limit reached"
			: notice.kind === "unresolved"
				? "Continue watchdog · Unresolved disagreement"
				: "Continue watchdog · Disabled";
	const lock = notice.locked ? "locked" : "unlocked";
	return {
		title,
		detail: `${notice.kind === "exhausted" ? "paused · " : ""}${lock} · ${sanitizeTuiText(notice.reason)}`,
	};
}

export function createWatchdogStopNoticeEntryRenderer(): EntryRenderer<WatchdogStopNoticeEntry> {
	return (entry, _options, theme) => {
		const text = stopNoticeText(entry.data);
		if (text === null) return undefined;
		const box = new Box(1, 1, (line) => theme.bg("toolErrorBg", line));
		box.addChild(
			new Text(
				`${theme.fg("warning", text.title)}\n${theme.fg("toolOutput", text.detail)}`,
				0,
				0,
			),
		);
		return box;
	};
}

export function createContinueEntryRenderer(): EntryRenderer<ContinueEntry> {
	return (entry, _options, theme) => {
		const reasonType = sanitizeTuiText(String(entry.data?.reasonType ?? ""));
		const reason = sanitizeTuiText(String(entry.data?.reason ?? ""));
		return createStaticTextComponent(
			`${CONTINUE_ENTRY_TEXT} · ${reasonType} · ${reason}`,
			theme,
		);
	};
}

/** Upper bound accepted by the legacy wait-entry reader below. */
const LEGACY_MAX_WAIT_SECONDS = 30 * 60;

/**
 * Legacy record reader: renders persisted wait entries from versions that
 * still produced them. No new wait entries are written, and reading one never
 * rearms a timer or restores wait behavior.
 */
export function createWaitEntryRenderer(): EntryRenderer<WaitEntry> {
	return (entry, _options, theme) => {
		const reason = sanitizeTuiText(String(entry.data?.reason ?? ""));
		const waitSeconds = Number(entry.data?.waitSeconds);
		if (
			reason.length === 0 ||
			!Number.isSafeInteger(waitSeconds) ||
			waitSeconds < 1 ||
			waitSeconds > LEGACY_MAX_WAIT_SECONDS
		) {
			return undefined;
		}
		return createStaticTextComponent(
			`Continue watchdog waiting · ${waitSeconds}s · ${reason}`,
			theme,
		);
	};
}

export function createHumanUnlockEntryRenderer(): EntryRenderer<HumanUnlockEntry> {
	return (entry, _options, theme) => {
		const { reason, reasonType } = getHumanUnlockFields(entry);
		const text = formatUnlockEntryText(
			reason,
			reasonType.length > 0 ? reasonType : undefined,
		);
		return createStaticTextComponent(text, theme);
	};
}

/** Render the quiet AI-unlock status from trusted typed metadata only. */
export function createAiUnlockEntryRenderer(): EntryRenderer<AiUnlockEntry> {
	const views = new WeakMap<
		CustomEntry<AiUnlockEntry>,
		{ globalExpanded: boolean; expanded: boolean }
	>();
	return (entry, { expanded }, theme) => {
		const fields = getAiUnlockFields(entry);
		if (fields === null) return undefined;
		const text =
			fields.effect === "callback-suspended"
				? formatCallbackSuspensionEntryText(fields.reason, fields.reasonType)
				: fields.effect === "paused-unlocked"
					? formatPausedUnlockedEntryText(fields.reason, fields.reasonType)
					: formatUnlockEntryText(fields.reason, fields.reasonType);
		const preview = sanitizeTuiText(text).replace(/\n+/g, " ");
		const previous = views.get(entry);
		// Pi also rebuilds entries without changing the global setting.
		const view =
			previous?.globalExpanded === expanded
				? previous
				: { globalExpanded: expanded, expanded };
		views.set(entry, view);
		return new MouseRegion(
			{
				render(width): string[] {
					const lines = view.expanded
						? wrapTuiText(text, width)
						: [stripTerminalSequences(truncateToWidth(preview, width, "…"))];
					return lines.map((line) => theme.fg("toolOutput", line));
				},
				invalidate(): void {},
			},
			(event) => {
				if (event.type !== "click" || event.button !== "left") return undefined;
				view.expanded = !view.expanded;
				return { handled: true, render: true };
			},
		);
	};
}

/** Validate persisted AI-unlock metadata; malformed records render nothing. */
function getAiUnlockFields(entry: unknown): {
	readonly reasonType: string;
	readonly reason: string;
	readonly effect: "callback-suspended" | "paused-unlocked" | undefined;
} | null {
	if (typeof entry !== "object" || entry === null) return null;
	const data = (entry as { readonly data?: unknown }).data;
	if (typeof data !== "object" || data === null) return null;
	const fields = data as Partial<AiUnlockEntry>;
	if (
		typeof fields.reasonType !== "string" ||
		fields.reasonType.length === 0 ||
		typeof fields.reason !== "string" ||
		fields.reason.length === 0
	) {
		return null;
	}
	// An unrecognized applied effect can come only from a newer writer; never
	// render it as a plain unlock, because the true lock state is unknown here.
	if (
		fields.effect !== undefined &&
		fields.effect !== "callback-suspended" &&
		fields.effect !== "paused-unlocked"
	) {
		return null;
	}
	return {
		reasonType: fields.reasonType,
		reason: fields.reason,
		effect: fields.effect,
	};
}

/**
 * Normalize the optional human command reason without applying AI decision-tool
 * validation. Human input may be multiline and is deliberately truncated rather
 * than rejected at 500 Unicode code points.
 */
export function normaliseHumanUnlockReason(args: string): string | undefined {
	const trimmed = args.trim();
	if (trimmed.length === 0) return undefined;

	const characters = Array.from(trimmed);
	return characters.slice(0, 500).join("");
}

/**
 * Safe host-authored reason for a manual command or shortcut unlock invoked
 * without a user reason. Every committed imperative halt persists exactly one
 * durable human-only outcome; a blank argument never omits the record.
 */
export const MANUAL_UNLOCK_FALLBACK_REASON = "manual unlock";

/**
 * Durable human-unlock reason when Pi's idle interrupt cancels a pending
 * private decision. The main session is idle, so this is a user cancel and
 * not an agent-abort outcome.
 */
export const IDLE_INTERRUPT_CANCEL_REASON = "user cancel";

const TIMELINE_TYPES = new Set([
	MANUAL_LOCK_ENTRY_TYPE,
	CONTINUE_ENTRY_TYPE,
	WAIT_ENTRY_TYPE,
	HUMAN_UNLOCK_ENTRY_TYPE,
	AI_UNLOCK_ENTRY_TYPE,
	WATCHDOG_STATUS_ENTRY_TYPE,
	WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
]);

type TimelineBranchEntry = {
	readonly type: string;
	readonly customType?: string;
	readonly display?: boolean;
	readonly content?: unknown;
	readonly data?: unknown;
	readonly details?: unknown;
	readonly timestamp?: string;
};

function timelineMessageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block) =>
			typeof block === "object" &&
			block !== null &&
			typeof (block as { readonly text?: unknown }).text === "string"
				? (block as { readonly text: string }).text
				: "",
		)
		.join("");
}

function timelineLine(entry: TimelineBranchEntry): string | null {
	if (entry.type === "custom_message") {
		const event =
			entry.customType === DECISION_FOLD_MESSAGE_TYPE
				? parseDecisionFoldDetails(entry.details)?.watchdogEvent
				: entry.customType === WATCHDOG_EVENT_MESSAGE_TYPE
					? parseWatchdogEvent(entry.details)
					: undefined;
		if (
			event === undefined ||
			(entry.display === false &&
				(event.kind === "exhausted" || event.kind === "decision-failed"))
		)
			return null;
		const content = timelineMessageText(entry.content);
		return content.length === 0 ? null : content;
	}
	if (entry.type !== "custom" || entry.customType === undefined) return null;
	if (!TIMELINE_TYPES.has(entry.customType)) return null;
	const data = entry.data as Record<string, unknown> | undefined;
	if (entry.customType === MANUAL_LOCK_ENTRY_TYPE)
		return `manual lock · ${String(data?.timestamp ?? entry.timestamp)}`;
	if (entry.customType === WATCHDOG_STATUS_ENTRY_TYPE)
		return `${String(data?.kind ?? "status")} · ${String(data?.message ?? "")}`;
	if (entry.customType === WATCHDOG_STOP_NOTICE_ENTRY_TYPE) {
		const notice = stopNoticeText(entry.data);
		return notice === null ? null : `${notice.title} · ${notice.detail}`;
	}
	if (entry.customType === CONTINUE_ENTRY_TYPE)
		return `continue · ${String(data?.reasonType ?? "")}${data?.reason ? ` · ${String(data.reason)}` : ""}`;
	if (entry.customType === WAIT_ENTRY_TYPE)
		return `wait · ${String(data?.waitSeconds ?? "")}s${data?.reason ? ` · ${String(data.reason)}` : ""}`;
	if (entry.customType === HUMAN_UNLOCK_ENTRY_TYPE)
		return `${data?.reasonType ? "AI unlock" : "human unlock"} · ${String(data?.reason ?? "")}`;
	if (entry.customType === AI_UNLOCK_ENTRY_TYPE)
		return `${data?.effect === "callback-suspended" ? "callback wait" : data?.effect === "paused-unlocked" ? "pause" : "AI unlock"} · ${String(data?.reasonType ?? "")} · ${String(data?.reason ?? "")}`;
	if (data?.kind === "decision-failed")
		return `decision-failed · ${String(data.message ?? "")}`;
	return null;
}

export function formatContinueTimeline(
	branch: readonly TimelineBranchEntry[],
): string {
	const entries = branch
		.map(timelineLine)
		.filter((line): line is string => line !== null)
		.slice(-100);
	const text =
		entries.length === 0
			? "No key continue-watchdog events on the current branch."
			: entries.join("\n");
	return Array.from(text).length <= 16_384
		? text
		: `${Array.from(text).slice(0, 16_381).join("")}...`;
}

class TimelineComponent {
	private offset = 0;
	private readonly lines: string[];
	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly done: () => void,
		text: string,
	) {
		this.lines = text.split("\n");
	}
	handleInput(data: string): void {
		if (data === "q" || data === "\u001b" || data === "\u0003") {
			this.done();
			return;
		}
		if (data === "\u001b[A" || data === "k")
			this.offset = Math.max(0, this.offset - 1);
		else if (data === "\u001b[B" || data === "j")
			this.offset = Math.min(
				Math.max(0, this.lines.length - 20),
				this.offset + 1,
			);
		else if (data === "\u001b[5~") this.offset = Math.max(0, this.offset - 20);
		else if (data === "\u001b[6~")
			this.offset = Math.min(
				Math.max(0, this.lines.length - 20),
				this.offset + 20,
			);
		else return;
		this.tui.requestRender();
	}
	render(width: number): string[] {
		const inner = Math.max(1, width - 2);
		return [
			this.theme.fg("border", "─".repeat(inner)),
			this.theme.fg(
				"accent",
				truncateToWidth(
					"Continue timeline · ↑↓/jk scroll · q/Esc close",
					inner,
				),
			),
			...this.lines
				.slice(this.offset, this.offset + 20)
				.map((line) => truncateToWidth(line, inner)),
			this.theme.fg("border", "─".repeat(inner)),
		];
	}
	invalidate(): void {}
}

export async function showContinueTimeline(
	ctx: ExtensionCommandContext,
): Promise<void> {
	const text = formatContinueTimeline(ctx.sessionManager.getBranch());
	if (ctx.mode !== "tui") {
		ctx.ui.notify(text);
		return;
	}
	await ctx.ui.custom<void>(
		(tui, theme, _keys, done) => new TimelineComponent(tui, theme, done, text),
	);
}

function notificationFor(
	effect: Extract<ControllerEffect, { kind: "notify" }>,
): string {
	return effect.notification === "locked"
		? "Continue watchdog locked"
		: "Continue watchdog unlocked";
}

async function applyControllerEffects(
	effects: readonly ControllerEffect[],
	runtime: MainCommandRuntime,
	ctx: ExtensionCommandContext,
	claim: HubMainClaim | null,
): Promise<void> {
	for (const effect of effects) {
		if (
			claim !== null &&
			runtime.isCurrentMainClaim !== undefined &&
			!runtime.isCurrentMainClaim(claim)
		) {
			return;
		}
		if (effect.kind === "notify") {
			// The persisted unlock entry is the sole visible unlock output; the
			// transient notification would duplicate that one durable presentation.
			if (effect.notification === "unlocked") {
				continue;
			}
			ctx.ui.notify(notificationFor(effect));
			continue;
		}

		await runtime.applyEffect(effect, ctx);
	}
}

function appendManualLockEntry(pi: ExtensionAPI): void {
	pi.appendEntry<ManualLockEntry>(MANUAL_LOCK_ENTRY_TYPE, {
		timestamp: new Date().toISOString(),
	});
}

function currentControllerClaim(runtime: MainCommandRuntime): {
	readonly controller: LockDecisionController;
	readonly claim: HubMainClaim | null;
} | null {
	if (!runtime.isCurrentMain()) return null;
	const controller = runtime.controller;
	if (controller === null) return null;
	const claim = runtime.getMainClaim?.() ?? null;
	if (
		claim !== null &&
		runtime.isCurrentMainClaim !== undefined &&
		!runtime.isCurrentMainClaim(claim)
	) {
		return null;
	}
	return { controller, claim };
}

const BLOCKER_TEXT: Readonly<Record<WatchdogTriggerBlocker, string>> = {
	"not-main": "not main",
	"config-loading": "config loading",
	unlocked: "unlocked",
	exhausted: "continue limit exhausted",
	"callback-suspended": "waiting for callback",
	"decision-failed": "decision failed",
	"observable-agent-busy": "observable agent busy",
	"local-agent-busy": "local agent busy",
	"pending-messages": "pending messages",
	"decision-open": "decision open",
	"decision-finalizing": "decision finalizing",
};

export function formatWatchdogTriggerStatus(
	status: WatchdogTriggerStatus,
): string {
	const lines = [
		"Continue watchdog status",
		`Main: ${status.main ? "yes" : "no"}`,
		`Lock: ${
			status.locked === null
				? "unavailable"
				: status.locked
					? "locked"
					: "unlocked"
		}`,
		`Primary attempts: ${status.primaryAttempt ?? "unavailable"}/${status.maxContinue}`,
		`Hard total attempts: ${status.totalAttempt ?? "unavailable"}/${status.maxContinue * 3}`,
		`Trigger: ${
			status.blocker === null
				? "eligible"
				: `blocked · ${BLOCKER_TEXT[status.blocker]}`
		}`,
		`Grace: ${
			status.gracePhase === "grace" && status.graceRemainingMs !== null
				? `waiting · ${Math.ceil(status.graceRemainingMs / 1000)}s remaining`
				: status.gracePhase
		}`,
		`Busy: observable ${status.observableBusyCount}, domain ${
			status.domainBusyParticipants ?? "unavailable"
		}`,
	];
	return lines.join("\n");
}

async function handleLock(
	pi: ExtensionAPI,
	runtime: MainCommandRuntime,
	ctx: ExtensionCommandContext,
): Promise<void> {
	await runtime.restartLockCycle(ctx, { notifyLocked: true });
	if (runtime.isCurrentMain()) appendManualLockEntry(pi);
}

function handleStatus(
	runtime: MainCommandRuntime,
	ctx: ExtensionCommandContext,
): void {
	ctx.ui.notify(formatWatchdogTriggerStatus(runtime.getTriggerStatus()));
}

export async function handleUnlock(
	pi: ExtensionAPI,
	runtime: MainCommandRuntime,
	args: string,
	ctx: ExtensionCommandContext,
): Promise<void> {
	const control = currentControllerClaim(runtime);
	if (control === null) return;
	// Unlock first (locked=false authoritative), then cleanup, effects, and
	// the single durable outcome entry last.
	const transition = control.controller.unlock();
	if (
		control.claim !== null &&
		runtime.isCurrentMainClaim !== undefined &&
		!runtime.isCurrentMainClaim(control.claim)
	) {
		return;
	}
	if (control.claim !== null && runtime.handleManualUnlock !== undefined) {
		await runtime.handleManualUnlock(ctx, control.claim);
	} else {
		runtime.clearOperationalPendingWork();
	}

	// One durable muted entry is the sole unlock presentation: the persisted
	// record survives headless operation and later reopen, so the transient
	// unlock notification is always skipped as a duplicate.
	const reason =
		normaliseHumanUnlockReason(args) ?? MANUAL_UNLOCK_FALLBACK_REASON;
	await applyControllerEffects(transition.effects, runtime, ctx, control.claim);
	if (
		control.claim === null ||
		runtime.isCurrentMainClaim === undefined ||
		runtime.isCurrentMainClaim(control.claim)
	) {
		// appendEntry writes a CustomEntry, which Pi excludes from LLM context.
		pi.appendEntry<HumanUnlockEntry>(HUMAN_UNLOCK_ENTRY_TYPE, { reason });
	}
}

export function createWatchdogEventMessageRenderer() {
	return (
		message: { readonly content: unknown },
		{ outputPad }: { readonly outputPad: number },
		theme: Theme,
	) => {
		const box = new Box(outputPad, 1, (text) =>
			theme.bg("customMessageBg", text),
		);
		box.addChild(new Text(String(message.content), 0, 0));
		return box;
	};
}

/** Register human main-session commands and shared watchdog rendering. */
export function createMainCommands(
	pi: ExtensionAPI,
	runtime: MainCommandRuntime,
): void {
	pi.registerMessageRenderer(
		DECISION_FOLD_MESSAGE_TYPE,
		createWatchdogEventMessageRenderer(),
	);
	pi.registerMessageRenderer(
		WATCHDOG_EVENT_MESSAGE_TYPE,
		createWatchdogEventMessageRenderer(),
	);
	pi.registerEntryRenderer<WatchdogStatusEntry>(
		WATCHDOG_STATUS_ENTRY_TYPE,
		createWatchdogStatusEntryRenderer(),
	);
	pi.registerEntryRenderer<WatchdogStopNoticeEntry>(
		WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
		createWatchdogStopNoticeEntryRenderer(),
	);
	pi.registerEntryRenderer<ContinueEntry>(
		CONTINUE_ENTRY_TYPE,
		createContinueEntryRenderer(),
	);
	pi.registerEntryRenderer<WaitEntry>(
		WAIT_ENTRY_TYPE,
		createWaitEntryRenderer(),
	);
	pi.registerEntryRenderer<HumanUnlockEntry>(
		HUMAN_UNLOCK_ENTRY_TYPE,
		createHumanUnlockEntryRenderer(),
	);
	pi.registerEntryRenderer<AiUnlockEntry>(
		AI_UNLOCK_ENTRY_TYPE,
		createAiUnlockEntryRenderer(),
	);
	pi.registerEntryRenderer<ManualLockEntry>(
		MANUAL_LOCK_ENTRY_TYPE,
		(entry, _options, theme) =>
			createStaticTextComponent(
				`Continue watchdog manual lock · ${entry.data?.timestamp ?? ""}`,
				theme,
			),
	);
	pi.registerCommand(LOCK_CONTINUE_WATCHDOG_COMMAND, {
		description: LOCK_COMMAND_DESCRIPTION,
		handler: async (_args, ctx) => handleLock(pi, runtime, ctx),
	});
	pi.registerCommand(CONTINUE_TIMELINE_COMMAND, {
		description:
			"Show key continue-watchdog events on the current session branch",
		handler: async (_args, ctx) => showContinueTimeline(ctx),
	});
	pi.registerCommand(UNLOCK_CONTINUE_WATCHDOG_COMMAND, {
		description: UNLOCK_COMMAND_DESCRIPTION,
		handler: async (args, ctx) => handleUnlock(pi, runtime, args, ctx),
	});
	pi.registerCommand(STATUS_CONTINUE_WATCHDOG_COMMAND, {
		description: STATUS_COMMAND_DESCRIPTION,
		handler: async (_args, ctx) => handleStatus(runtime, ctx),
	});
}
