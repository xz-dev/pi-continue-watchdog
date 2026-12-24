import assert from "node:assert/strict";
import test from "node:test";

import {
	type CustomEntry,
	sessionEntryToContextMessages,
} from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

import {
	AI_UNLOCK_ENTRY_TYPE,
	type AiUnlockEntry,
	createAiUnlockEntryRenderer,
	createHumanUnlockEntryRenderer,
	createWatchdogEventMessageRenderer,
	createWatchdogStatusEntryRenderer,
	createWatchdogStopNoticeEntryRenderer,
	formatContinueTimeline,
	formatUnlockEntryText,
	HUMAN_UNLOCK_ENTRY_TYPE,
	MANUAL_UNLOCK_FALLBACK_REASON,
	WATCHDOG_STATUS_ENTRY_TYPE,
	WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
	type WatchdogStatusEntry,
	type WatchdogStopNoticeEntry,
} from "../src/commands.js";
import {
	createDecisionFoldMessage,
	DECISION_FOLD_MESSAGE_TYPE,
} from "../src/context-fold.js";
import {
	createContinueWatchdogEvent,
	formatContinueWatchdogEvent,
} from "../src/watchdog-event.js";

const theme = { fg: (_color: string, text: string) => text };
const renderOptions = { expanded: false, keyText: () => "", keyHint: () => "" };

/**
 * Simulate headless persistence followed by a later TUI reopen: only plain
 * JSON data survives, and the renderer must rebuild the identical outcome.
 */
function persisted<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function aiEntry(data: AiUnlockEntry): CustomEntry<AiUnlockEntry> {
	return persisted({
		type: "custom",
		id: `entry-${data.reasonType}-${data.effect ?? "final"}`,
		parentId: null,
		timestamp: new Date(0).toISOString(),
		customType: AI_UNLOCK_ENTRY_TYPE,
		data,
	}) as CustomEntry<AiUnlockEntry>;
}

function renderQuiet(
	entry: CustomEntry<AiUnlockEntry>,
	expanded: boolean,
	width: number,
): readonly string[] {
	const component = createAiUnlockEntryRenderer()(
		entry,
		{ ...renderOptions, expanded } as never,
		theme as never,
	);
	assert.ok(component, "committed outcome must render");
	return component.render(width);
}

test("persisted stop notices render their saved reason and lock state without model context", () => {
	const examples: WatchdogStopNoticeEntry[] = [
		{
			kind: "exhausted",
			locked: true,
			reason: "Send a fresh request to resume.",
		},
		{
			kind: "unresolved",
			locked: false,
			reason:
				"3/3. Advocate: wait. Auditor: verify. User intervention required.",
		},
		{
			kind: "disabled",
			locked: false,
			reason: "The process domain could not confirm ownership.",
		},
	];
	for (const data of examples) {
		const entry: CustomEntry<WatchdogStopNoticeEntry> = persisted({
			type: "custom",
			id: `entry-${data.kind}`,
			parentId: null,
			timestamp: new Date(0).toISOString(),
			customType: WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
			data,
		});
		const renderer = createWatchdogStopNoticeEntryRenderer();
		const component = renderer(
			entry,
			renderOptions as never,
			{ ...theme, bg: theme.fg } as never,
		);
		assert.ok(component);
		const rendered = component.render(100).join("\n");
		const expected =
			data.kind === "exhausted"
				? "Continuation limit reached"
				: data.kind === "unresolved"
					? "Unresolved disagreement"
					: "Disabled";
		const state = data.locked ? "paused · locked" : "unlocked";
		assert.equal(rendered.split(expected).length, 2);
		assert.ok(rendered.includes(`${state} · ${data.reason}`));
		assert.ok(
			formatContinueTimeline([entry]).endsWith(`${state} · ${data.reason}`),
		);
		assert.deepEqual(sessionEntryToContextMessages(entry), []);
	}
});

test("a reopened failed-decision entry renders its evidence without making it model input", () => {
	for (const evidence of [
		"Private session JSONL retained: /var/tmp/isolated-decision.jsonl",
		"Private session evidence unavailable (missing).",
	]) {
		const entry: CustomEntry<WatchdogStatusEntry> = persisted({
			type: "custom",
			id: "failure",
			parentId: null,
			timestamp: new Date(0).toISOString(),
			customType: WATCHDOG_STATUS_ENTRY_TYPE,
			data: {
				kind: "decision-failed",
				exchangeId: "decision",
				cycleId: 1,
				message: `Paused · locked · Expected a decision result.\n${evidence}`,
			},
		});
		const component = createWatchdogStatusEntryRenderer()(
			entry,
			renderOptions as never,
			{ ...theme, bg: theme.fg } as never,
		);
		assert.ok(component?.render(120).some((line) => line.includes(evidence)));
		assert.deepEqual(sessionEntryToContextMessages(entry), []);
	}
});

test("4.1: every committed halt shape renders exactly one truthful outcome line after reopen", () => {
	const outcomes: Array<{
		readonly name: string;
		readonly entry: CustomEntry<AiUnlockEntry>;
		readonly line: string;
		readonly mustSay: readonly string[];
		readonly neverSay: readonly string[];
	}> = [
		{
			name: "final stop",
			entry: aiEntry({
				reasonType: "JOB_DONE",
				reason: "Requested review delivered.",
				exchangeId: "ex-final",
				cycleId: 3,
			}),
			line: "Continue watchdog unlocked · JOB_DONE · Requested review delivered.",
			mustSay: [
				"Continue watchdog",
				"unlocked",
				"JOB_DONE",
				"Requested review delivered.",
			],
			neverSay: ["paused", "waiting for callback"],
		},
		{
			name: "user-input pause releasing the lock",
			entry: aiEntry({
				reasonType: "WAIT_USER",
				reason: "Approve signing to resume.",
				exchangeId: "ex-pause",
				cycleId: 2,
				effect: "paused-unlocked",
			}),
			line: "Continue watchdog paused · unlocked · WAIT_USER · Approve signing to resume.",
			mustSay: [
				"paused",
				"unlocked",
				"WAIT_USER",
				"Approve signing to resume.",
			],
			neverSay: ["lock retained", "waiting for callback"],
		},
		{
			name: "owned callback pause retaining the lock",
			entry: aiEntry({
				reasonType: "WAIT_CALLBACK",
				reason: "Waiting for run 42.",
				exchangeId: "ex-callback",
				cycleId: 1,
				effect: "callback-suspended",
			}),
			line: "Continue watchdog waiting for callback (lock retained) · WAIT_CALLBACK · Waiting for run 42.",
			mustSay: [
				"waiting for callback",
				"lock retained",
				"WAIT_CALLBACK",
				"Waiting for run 42.",
			],
			neverSay: ["unlocked"],
		},
	];

	for (const outcome of outcomes) {
		const lines = renderQuiet(outcome.entry, false, 10_000);
		// Exactly one collapsed line, never zero and never a duplicated pair.
		assert.deepEqual(lines, [outcome.line], outcome.name);
		for (const fragment of outcome.mustSay) {
			assert.ok(
				lines[0].includes(fragment),
				`${outcome.name} missing ${fragment}`,
			);
		}
		for (const fragment of outcome.neverSay) {
			assert.ok(
				!lines[0].includes(fragment),
				`${outcome.name} must not say ${fragment}`,
			);
		}
		// Narrow terminals collapse to one safe line; expansion keeps every
		// reason line without overflowing.
		for (const width of [1, 7, 40]) {
			const collapsed = renderQuiet(outcome.entry, false, width);
			assert.equal(collapsed.length, 1, outcome.name);
			assert.ok(visibleWidth(collapsed[0]) <= width, outcome.name);
			for (const line of renderQuiet(outcome.entry, true, width)) {
				assert.ok(visibleWidth(line) <= width, outcome.name);
			}
		}
	}
});

test("4.1: imperative halt entries render one durable host-authored outcome", () => {
	const renderer = createHumanUnlockEntryRenderer();
	for (const reason of [
		MANUAL_UNLOCK_FALLBACK_REASON,
		"run aborted (automatic unlock)",
		"run ended in error (automatic unlock)",
	]) {
		const entry = persisted({
			type: "custom",
			id: `imp-${reason}`,
			parentId: null,
			timestamp: new Date(0).toISOString(),
			customType: HUMAN_UNLOCK_ENTRY_TYPE,
			data: { reason },
		});
		const component = renderer(
			entry as never,
			renderOptions as never,
			theme as never,
		);
		assert.ok(component);
		assert.deepEqual(component.render(10_000), [formatUnlockEntryText(reason)]);
		assert.match(component.render(10_000)[0], /^Continue watchdog unlocked · /);
	}
	assert.equal(MANUAL_UNLOCK_FALLBACK_REASON, "manual unlock");
});

test("4.1: malformed or foreign outcome records render nothing rather than a false stop", () => {
	const renderer = createAiUnlockEntryRenderer();
	for (const data of [
		undefined,
		{},
		{ reasonType: "JOB_DONE" },
		{ reasonType: "JOB_DONE", reason: "x", effect: "paused-locked" },
	]) {
		const entry = persisted({
			type: "custom",
			id: "bad",
			parentId: null,
			timestamp: new Date(0).toISOString(),
			customType: AI_UNLOCK_ENTRY_TYPE,
			data,
		});
		assert.equal(
			renderer(entry as never, renderOptions as never, theme as never),
			undefined,
		);
	}
});

test("4.2: the committed continuation displays the exact agent-directed message once", () => {
	const event = createContinueWatchdogEvent({
		occurredAtMs: 0,
		offsetMinutes: 0,
		reasonType: "WORK_REMAINS",
		reason: "Run the focused verification step.",
	});
	const body = formatContinueWatchdogEvent(event, "Continue guidance.");
	// Build the continuation exactly as the committing runtime does.
	const message = createDecisionFoldMessage({
		exchangeId: "continue-exchange",
		cycleId: 1,
		outcome: "continue",
		continuePrompt: body,
		watchdogEvent: event,
	});
	assert.equal(message.customType, DECISION_FOLD_MESSAGE_TYPE);
	assert.equal(message.display, true);

	const renderer = createWatchdogEventMessageRenderer();
	const component = renderer(
		persisted({ content: message.content }) as never,
		{ outputPad: 0 } as never,
		{
			bg: (_color: string, text: string) => text,
			fg: (_c: string, t: string) => t,
		} as never,
	);
	const rendered = component.render(10_000).join("\n");

	// The sole continuation indication is the full agent-directed message:
	// every line survives once, with no extra continued/unlocked status copy.
	for (const line of body.split("\n")) {
		assert.ok(rendered.includes(line), `missing continuation line: ${line}`);
	}
	assert.equal(rendered.split(body.split("\n")[0]).length - 1, 1);
	assert.doesNotMatch(rendered, /Continue watchdog continued/);
	assert.doesNotMatch(rendered, /Continue watchdog unlocked/);
	assert.equal(
		message.content,
		body,
		"the TUI content is the delivered message",
	);
});

test("4.2: continuation display never gains a second indication from outcome entries", () => {
	// A committed continuation writes no AI-unlock or human-unlock outcome
	// entry; rendering the continuation must therefore be the only watchddog
	// indication. Guard the invariant at the renderer boundary: no renderer
	// synthesizes continuation text from outcome metadata.
	const entry = aiEntry({
		reasonType: "WORK_REMAINS",
		reason: "Run the focused verification step.",
		exchangeId: "ex-cont",
		cycleId: 1,
		effect: "paused-unlocked",
	});
	const lines = renderQuiet(entry, false, 10_000);
	assert.equal(lines.length, 1);
	assert.doesNotMatch(lines[0], /continued/);
});
