import assert from "node:assert/strict";
import test from "node:test";

import type {
	CustomEntry,
	ExtensionAPI,
	ExtensionCommandContext,
	ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { type TuiMouseEvent, visibleWidth } from "@earendil-works/pi-tui";

import {
	AI_UNLOCK_ENTRY_TYPE,
	type AiUnlockEntry,
	CONTINUE_ENTRY_TEXT,
	CONTINUE_ENTRY_TYPE,
	type CommandRuntimeEffect,
	createAiUnlockEntryRenderer,
	createContinueEntryRenderer,
	createHumanUnlockEntryRenderer,
	createMainCommands,
	createWaitEntryRenderer,
	createWatchdogEventMessageRenderer,
	createWatchdogStatusEntryRenderer,
	formatContinueTimeline,
	formatUnlockEntryText,
	formatWatchdogTriggerStatus,
	HUMAN_UNLOCK_ENTRY_TYPE,
	LOCK_COMMAND_DESCRIPTION,
	LOCK_CONTINUE_WATCHDOG_COMMAND,
	type MainCommandRuntime,
	STATUS_COMMAND_DESCRIPTION,
	STATUS_CONTINUE_WATCHDOG_COMMAND,
	UNLOCK_COMMAND_DESCRIPTION,
	UNLOCK_CONTINUE_WATCHDOG_COMMAND,
	WAIT_ENTRY_TYPE,
} from "../src/commands.js";
import { createDecisionFoldMessage } from "../src/context-fold.js";
import { createLockDecisionController } from "../src/controller.js";
import {
	createContinueWatchdogEvent,
	formatContinueWatchdogEvent,
} from "../src/watchdog-event.js";

type RegisteredCommand = {
	readonly description: string | undefined;
	readonly handler: (
		args: string,
		ctx: ExtensionCommandContext,
	) => Promise<void>;
};

type HumanUnlockEntry = {
	readonly reason: string;
	readonly reasonType?: string;
};

interface CommandHarness {
	readonly pi: ExtensionAPI;
	readonly runtime: MainCommandRuntime;
	readonly controller: ReturnType<typeof createLockDecisionController>;
	readonly commands: Map<string, RegisteredCommand>;
	readonly entryRenderers: Map<
		string,
		(entry: { data?: HumanUnlockEntry }) => { render(width: number): string[] }
	>;
	readonly notifications: string[];
	readonly entries: Array<{
		customType: string;
		data: HumanUnlockEntry | undefined;
	}>;
	readonly effects: CommandRuntimeEffect[];
	readonly timeline: string[];
	setCurrentMain(current: boolean): void;
	invoke(name: string, args?: string): Promise<void>;
}

function createHarness(): CommandHarness {
	const commands = new Map<string, RegisteredCommand>();
	const entryRenderers = new Map<
		string,
		(entry: { data?: HumanUnlockEntry }) => { render(width: number): string[] }
	>();
	const notifications: string[] = [];
	const entries: Array<{
		customType: string;
		data: HumanUnlockEntry | undefined;
	}> = [];
	const effects: CommandRuntimeEffect[] = [];
	const timeline: string[] = [];
	const controller = createLockDecisionController({ maxContinue: 2 });
	let currentMain = true;

	const pi = {
		registerCommand(name: string, definition: RegisteredCommand): void {
			commands.set(name, definition);
		},
		registerMessageRenderer(): void {},
		registerEntryRenderer(
			customType: string,
			renderer: (entry: { data?: HumanUnlockEntry }) => {
				render(width: number): string[];
			},
		): void {
			entryRenderers.set(customType, renderer);
		},
		appendEntry(customType: string, data?: HumanUnlockEntry): void {
			entries.push({ customType, data });
		},
		sendMessage(): never {
			throw new Error(
				"human unlock reason entries must not send model messages",
			);
		},
	} as unknown as ExtensionAPI;

	const runtime: MainCommandRuntime = {
		controller,
		isCurrentMain: () => currentMain,
		getTriggerStatus: () => ({
			main: currentMain,
			locked: controller.snapshot.locked,
			attempt: controller.snapshot.attempt,
			primaryAttempt: controller.snapshot.primaryAttempt,
			totalAttempt: controller.snapshot.totalAttempt,
			maxContinue: 2,
			blocker: currentMain ? "observable-agent-busy" : "not-main",
			gracePhase: "blocked",
			graceRemainingMs: null,
			observableBusyCount: 1,
			domainBusyParticipants: 2,
		}),
		restartLockCycle(ctx, options): void {
			if (!currentMain) return;
			timeline.push(`restartLockCycle:notifyLocked=${options.notifyLocked}`);
			// Runtime sequencing has its own focused tests; this command fake only
			// preserves the seam's externally observable fresh-state result.
			controller.lock();
			if (options.notifyLocked) ctx.ui.notify("Continue watchdog locked");
		},
		clearOperationalPendingWork(): void {
			timeline.push(
				`cleanup:locked=${controller.snapshot.locked ? "true" : "false"}`,
			);
		},
		applyEffect: async (effect) => {
			effects.push(effect);
			timeline.push(effect.kind);
		},
	};

	createMainCommands(pi, runtime);

	const ctx = {
		ui: {
			notify(message: string): void {
				notifications.push(message);
				timeline.push(`notify:${message}`);
			},
		} as ExtensionUIContext,
	} as ExtensionCommandContext;

	return {
		pi,
		runtime,
		controller,
		commands,
		entryRenderers,
		notifications,
		entries,
		effects,
		timeline,
		setCurrentMain(current: boolean): void {
			currentMain = current;
		},
		async invoke(name: string, args = ""): Promise<void> {
			const command = commands.get(name);
			assert.ok(command, `expected /${name} to be registered`);
			await command.handler(args, ctx);
		},
	};
}

function armDecision(
	controller: ReturnType<typeof createLockDecisionController>,
): number {
	const decision = controller
		.beginDecision(Number.MAX_SAFE_INTEGER)
		.effects.find((effect) => effect.kind === "openDecisionWindow");
	assert.ok(decision, "expected a decision window");
	return decision.decisionId;
}

const entryThemeColors: string[] = [];
const ENTRY_THEME = {
	fg(color: string, text: string): string {
		entryThemeColors.push(color);
		return text;
	},
};

function renderHumanUnlockEntry(
	data: unknown,
	width: number,
): readonly string[] {
	const component = createHumanUnlockEntryRenderer()(
		{ data } as never,
		{ expanded: false } as never,
		ENTRY_THEME as never,
	);
	assert.ok(component);
	return component.render(width);
}

test("Slice 4 RED: registers the exact human command names, descriptions, and TUI-only unlock entry renderer", () => {
	const harness = createHarness();

	assert.deepEqual(
		[...harness.commands.keys()],
		[
			LOCK_CONTINUE_WATCHDOG_COMMAND,
			"continue-timeline",
			UNLOCK_CONTINUE_WATCHDOG_COMMAND,
			STATUS_CONTINUE_WATCHDOG_COMMAND,
		],
	);
	assert.equal(
		harness.commands.get(LOCK_CONTINUE_WATCHDOG_COMMAND)?.description,
		"Lock the continue watchdog.",
	);
	assert.equal(
		harness.commands.get(UNLOCK_CONTINUE_WATCHDOG_COMMAND)?.description,
		"Stop watchdog automation and unlock without interrupting Pi (optional reason).",
	);
	assert.equal(
		harness.commands.get(STATUS_CONTINUE_WATCHDOG_COMMAND)?.description,
		"Show why the continue watchdog is waiting.",
	);
	assert.equal(LOCK_COMMAND_DESCRIPTION, "Lock the continue watchdog.");
	assert.equal(
		UNLOCK_COMMAND_DESCRIPTION,
		"Stop watchdog automation and unlock without interrupting Pi (optional reason).",
	);
	assert.equal(
		STATUS_COMMAND_DESCRIPTION,
		"Show why the continue watchdog is waiting.",
	);
	assert.equal(harness.entryRenderers.has(HUMAN_UNLOCK_ENTRY_TYPE), true);
});

test("status command reports the current trigger blocker without changing state", async () => {
	const harness = createHarness();
	const before = harness.controller.snapshot;

	await harness.invoke(STATUS_CONTINUE_WATCHDOG_COMMAND);

	assert.deepEqual(harness.controller.snapshot, before);
	assert.deepEqual(harness.entries, []);
	assert.deepEqual(harness.effects, []);
	assert.deepEqual(harness.notifications, [
		[
			"Continue watchdog status",
			"Main: yes",
			"Lock: unlocked",
			"Primary attempts: 0/2",
			"Hard total attempts: 0/6",
			"Trigger: blocked · observable agent busy",
			"Grace: blocked",
			"Busy: observable 1, domain 2",
		].join("\n"),
	]);
});

test("status formatter shows an eligible grace countdown", () => {
	assert.equal(
		formatWatchdogTriggerStatus({
			main: true,
			locked: true,
			attempt: 4,
			primaryAttempt: 1,
			totalAttempt: 4,
			maxContinue: 10,
			blocker: null,
			gracePhase: "grace",
			graceRemainingMs: 9_001,
			observableBusyCount: 0,
			domainBusyParticipants: 0,
		}),
		[
			"Continue watchdog status",
			"Main: yes",
			"Lock: locked",
			"Primary attempts: 1/10",
			"Hard total attempts: 4/30",
			"Trigger: eligible",
			"Grace: waiting · 10s remaining",
			"Busy: observable 0, domain 0",
		].join("\n"),
	);
});

test("watchdog status entries render standard colored Pi-TUI boxes", () => {
	const renderer = createWatchdogStatusEntryRenderer();
	const backgrounds: string[] = [];
	const foregrounds: string[] = [];
	const component = renderer(
		{
			type: "custom",
			customType: "pi-continue-watchdog:status",
			id: "status-entry",
			parentId: null,
			timestamp: new Date().toISOString(),
			data: {
				kind: "validation-error",
				exchangeId: "exchange-1",
				cycleId: 2,
				message: "Invalid watchdog XML.",
			},
		},
		{} as never,
		{
			bg(color: string, text: string) {
				backgrounds.push(color);
				return text;
			},
			fg(color: string, text: string) {
				foregrounds.push(color);
				return text;
			},
		} as never,
	);

	assert.ok(component);
	const rendered = component.render(80);
	assert.equal(rendered.length, 4);
	assert.equal(rendered[1]?.trim(), "Continue watchdog · Decision re-ask 2");
	assert.equal(rendered[2]?.trim(), "Invalid watchdog XML.");
	assert.equal(
		rendered.every((line) => visibleWidth(line) === 80),
		true,
	);
	assert.equal(
		backgrounds.every((color) => color === "toolErrorBg"),
		true,
	);
	assert.equal(foregrounds.includes("warning"), true);
});

test("shared watchdog renderer preserves the canonical multiline body", () => {
	const body =
		"Continue watchdog continued · WORK_REMAINS · 2026-09-19T17:45:00.000+08:00\n\nAutomated boundary.";
	const backgrounds: string[] = [];
	const component = createWatchdogEventMessageRenderer()(
		{ content: body },
		{ outputPad: 2 },
		{
			bg(color: string, text: string): string {
				backgrounds.push(color);
				return text;
			},
		} as never,
	);

	assert.deepEqual(
		component
			.render(200)
			.map((line) => line.trim())
			.filter((line) => line.length > 0),
		[body.split("\n")[0], "Automated boundary."],
	);
	assert.equal(
		backgrounds.every((color) => color === "customMessageBg"),
		true,
	);
});

test("accepted continue entry renders its typed reason", () => {
	assert.equal(CONTINUE_ENTRY_TEXT, "Continue watchdog continued");
	const renderer = createContinueEntryRenderer();
	const mutedCalls: Array<{ color: string; text: string }> = [];
	const component = renderer(
		{
			type: "custom",
			customType: CONTINUE_ENTRY_TYPE,
			id: "continue-entry",
			parentId: null,
			timestamp: new Date().toISOString(),
			data: {
				reasonType: "VERIFYING",
				reason: "Tests still need to run.",
			},
		},
		{} as never,
		{
			fg(color: string, text: string) {
				mutedCalls.push({ color, text });
				return text;
			},
		} as never,
	);

	assert.ok(component);
	const text =
		"Continue watchdog continued · VERIFYING · Tests still need to run.";
	assert.deepEqual(component.render(10_000), [text]);
	assert.deepEqual(mutedCalls, [{ color: "toolOutput", text }]);
	assert.equal(CONTINUE_ENTRY_TYPE, "pi-continue-watchdog:continue");
});

test("accepted wait entry renders its seconds and reason", () => {
	const component = createWaitEntryRenderer()(
		{
			type: "custom",
			customType: WAIT_ENTRY_TYPE,
			id: "wait-entry",
			parentId: null,
			timestamp: new Date().toISOString(),
			data: {
				reason: "Waiting for CI.",
				waitSeconds: 300,
				waitUntilMs: 310_000,
			},
		},
		{} as never,
		ENTRY_THEME as never,
	);
	assert.ok(component);
	assert.deepEqual(component.render(10_000), [
		"Continue watchdog waiting · 300s · Waiting for CI.",
	]);
});

test("Examples 2-3 RED: same-state human lock/unlock are unconditional, lock notifies and unlock persists exactly one durable entry", async () => {
	const harness = createHarness();

	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(harness.notifications, [
		"Continue watchdog locked",
		"Continue watchdog locked",
	]);

	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND);
	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND);
	// The durable entry is the sole unlock presentation: no transient toast
	// duplicates it, even for a same-state repeated unlock.
	assert.deepEqual(harness.notifications, [
		"Continue watchdog locked",
		"Continue watchdog locked",
	]);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.customType === "pi-continue-watchdog:manual-lock",
		).length,
		2,
	);
	assert.deepEqual(
		harness.entries.filter(
			(entry) => entry.customType === "pi-continue-watchdog:unlock",
		),
		[
			{
				customType: "pi-continue-watchdog:unlock",
				data: { reason: "manual unlock" },
			},
			{
				customType: "pi-continue-watchdog:unlock",
				data: { reason: "manual unlock" },
			},
		],
	);
});

test("Examples 2-3 RED: command transitions reset exhausted or decision-failed state and dispatch every pending effect before notification", async () => {
	const harness = createHarness();

	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	harness.controller.recordValidContinue(armDecision(harness.controller));
	harness.controller.recordValidContinue(armDecision(harness.controller));
	assert.equal(harness.controller.snapshot.exhausted, true);
	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.exhausted, false);

	const failedDecision = armDecision(harness.controller);
	harness.controller.recordInvalidDecision(failedDecision, "first");
	harness.controller.recordInvalidDecision(failedDecision, "second");
	harness.controller.recordInvalidDecision(failedDecision, "third");
	assert.equal(harness.controller.snapshot.decisionFailed, true);
	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	assert.equal(harness.controller.snapshot.decisionFailed, false);

	// Advance attempt so unlock must preserve cycle accounting.
	const continued = armDecision(harness.controller);
	harness.controller.recordValidContinue(continued);
	assert.equal(harness.controller.snapshot.attempt, 1);
	harness.timeline.splice(0);
	harness.effects.splice(0);
	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.deepEqual(harness.effects, []);
	assert.deepEqual(harness.timeline, ["cleanup:locked=false"]);

	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	assert.equal(harness.controller.snapshot.attempt, 0);
	const openDecisionId = armDecision(harness.controller);
	harness.timeline.splice(0);
	harness.effects.splice(0);
	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND);
	assert.deepEqual(harness.effects, [
		{ kind: "restoreDecisionTools", decisionId: openDecisionId },
	]);
	assert.deepEqual(harness.timeline, [
		"cleanup:locked=false",
		"restoreDecisionTools",
	]);

	// Manual lock delegates once to the runtime fresh-cycle seam and notifies once.
	harness.timeline.splice(0);
	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(harness.timeline, [
		"restartLockCycle:notifyLocked=true",
		"notify:Continue watchdog locked",
	]);
});

test("Example 3 RED: blank reason persists the host-authored fallback, while a trimmed reason only persists muted TUI-only data", async () => {
	const harness = createHarness();

	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND, " \n\t ");
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "manual unlock" },
		},
	]);

	await harness.invoke(
		UNLOCK_CONTINUE_WATCHDOG_COMMAND,
		"  Waiting for input  ",
	);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "manual unlock" },
		},
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "Waiting for input" },
		},
	]);

	const renderer = harness.entryRenderers.get(HUMAN_UNLOCK_ENTRY_TYPE);
	assert.ok(renderer);
	const rendered = renderer({ data: harness.entries[1].data }).render(10_000);
	assert.equal(
		rendered.join("\n"),
		"Continue watchdog unlocked · Waiting for input",
	);
	entryThemeColors.splice(0);
	createHumanUnlockEntryRenderer()(
		{ data: harness.entries[1].data } as never,
		{ expanded: false } as never,
		ENTRY_THEME as never,
	)?.render(10_000);
	assert.equal(entryThemeColors.length > 0, true);
	assert.equal(
		entryThemeColors.every((color) => color === "toolOutput"),
		true,
	);
});

test("Example 3 RED: human reason truncation is code-point safe at 500 Unicode characters", async () => {
	const harness = createHarness();
	const emoji = "🙂";
	const suppliedReason = `  ${emoji.repeat(501)}tail  `;

	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND, suppliedReason);

	const reason = emoji.repeat(500);
	assert.equal(Array.from(harness.entries[0].data?.reason ?? "").length, 500);
	assert.equal(harness.entries[0].data?.reason, reason);
	assert.deepEqual(harness.notifications, []);
});

test("Example 3 RED: human reason preserves internal multiline content", async () => {
	const harness = createHarness();
	const reason = "wait for a reply\nthen continue only with approval";

	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND, ` \n${reason}\n `);

	assert.equal(harness.entries[0].data?.reason, reason);
	assert.deepEqual(harness.notifications, []);
	const renderer = createHumanUnlockEntryRenderer();
	assert.equal(
		renderer(
			{ data: { reason } } as never,
			{ expanded: false, keyText: () => "", keyHint: () => "" },
			ENTRY_THEME as never,
		)
			?.render(10_000)
			.join("\n"),
		`Continue watchdog unlocked · ${reason}`,
	);
});

test("Slice 4 RED: unlock-reason entry wraps ASCII text to the current terminal width", () => {
	assert.deepEqual(renderHumanUnlockEntry({ reason: "alpha" }, 12), [
		"Continue wat",
		"chdog unlock",
		"ed · alpha",
	]);
});

test("Slice 4 RED: unlock-reason entry never overflows narrow widths for emoji or combining graphemes", () => {
	const reason = `${"🙂".repeat(500)}${"e\u0301".repeat(500)}`;

	for (const width of [1, 10]) {
		const lines = renderHumanUnlockEntry({ reason }, width);
		assert.ok(lines.length > 1);
		assert.ok(lines.every((line) => visibleWidth(line) <= Math.max(1, width)));
		assert.ok(lines.every((line) => !/^\p{Mark}/u.test(line)));
	}
});

test("I1 RED: unlock-reason entry uses Pi widths for multi-spacing-mark Thai, Lao, and halfwidth graphemes", () => {
	for (const reason of ["กำำ", "ກຳຳ", "ｶﾞﾞ"]) {
		assert.equal(visibleWidth(reason), 3);

		for (const width of [1, 2, 3]) {
			const lines = renderHumanUnlockEntry({ reason }, width);
			assert.ok(
				lines.every((line) => visibleWidth(line) <= width),
				`${JSON.stringify(reason)} overflowed width ${width}: ${JSON.stringify(lines)}`,
			);
			assert.equal(
				lines.some((line) => line.includes(reason)),
				width === 3,
				`${JSON.stringify(reason)} should only fit at width 3`,
			);
		}
	}
});

test("Slice 4 RED: unlock-reason entry preserves multiline empty lines while wrapping", () => {
	assert.deepEqual(renderHumanUnlockEntry({ reason: "first\n\nthird" }, 10), [
		"Continue w",
		"atchdog un",
		"locked · f",
		"irst",
		"",
		"third",
	]);
});

test("Slice 4 RED: unlock-reason entry safely falls back for malformed data and sanitizes terminal controls", () => {
	for (const data of [undefined, null, {}, { reason: null }, { reason: 42 }]) {
		assert.deepEqual(renderHumanUnlockEntry(data, 10_000), [
			"Continue watchdog unlocked",
		]);
	}

	assert.deepEqual(
		renderHumanUnlockEntry({ reason: "safe\u001b[31mred\u0007\t" }, 10_000),
		["Continue watchdog unlocked · safe?[31mred??"],
	);
});

test("Example 7: AI typed unlock entry renders TYPE · reason; human stays untyped", () => {
	assert.equal(
		formatUnlockEntryText(
			"All requested package bumps are merged.",
			"JOB_DONE",
		),
		"Continue watchdog unlocked · JOB_DONE · All requested package bumps are merged.",
	);
	assert.deepEqual(
		renderHumanUnlockEntry(
			{
				reasonType: "NEEDREVIEW",
				reason: "PR is open for human review.",
			},
			10_000,
		),
		["Continue watchdog unlocked · NEEDREVIEW · PR is open for human review."],
	);
	// Human path: reason only, no reasonType field or type separator pair.
	assert.equal(
		formatUnlockEntryText("Waiting for input"),
		"Continue watchdog unlocked · Waiting for input",
	);
	assert.deepEqual(
		renderHumanUnlockEntry({ reason: "Waiting for input" }, 10_000),
		["Continue watchdog unlocked · Waiting for input"],
	);
	assert.ok(!formatUnlockEntryText("Waiting for input").includes(" · · "));
});

function quietStopEntry(
	reason: string,
	callback: boolean,
): CustomEntry<AiUnlockEntry> {
	return {
		type: "custom",
		id: callback ? "callback" : "unlock",
		parentId: null,
		timestamp: new Date(0).toISOString(),
		customType: AI_UNLOCK_ENTRY_TYPE,
		data: {
			reason,
			reasonType: callback ? "WAIT_CALLBACK" : "JOB_DONE",
			exchangeId: "exchange",
			cycleId: 1,
			...(callback ? { effect: "callback-suspended" } : {}),
		},
	};
}

function quietStopRenderOptions(expanded: boolean) {
	return { expanded, keyText: () => "", keyHint: () => "" };
}

test("quiet AI unlock and callback wait fit one line until expanded", () => {
	const renderer = createAiUnlockEntryRenderer();
	const reason = "界e\u0301界\n\nnext\u001b[31m\u0007";
	for (const [callback, prefix] of [
		[false, "Continue watchdog unlocked · JOB_DONE · "],
		[
			true,
			"Continue watchdog waiting for callback (lock retained) · WAIT_CALLBACK · ",
		],
	] as const) {
		const theme = ENTRY_THEME as never;
		const short = renderer(
			quietStopEntry("Done.", callback),
			quietStopRenderOptions(false),
			theme,
		);
		assert.deepEqual(short?.render(100), [`${prefix}Done.`]);

		const entry = quietStopEntry(reason, callback);
		const collapsed = renderer(entry, quietStopRenderOptions(false), theme);
		assert.ok(collapsed);
		const width = visibleWidth(prefix) + 5;
		assert.deepEqual(collapsed.render(width), [`${prefix}界e\u0301…`]);
		assert.deepEqual(collapsed.render(120), [
			`${prefix}界e\u0301界 next?[31m?`,
		]);
		for (const tinyWidth of [1, 2, 8]) {
			const preview = collapsed.render(tinyWidth);
			assert.equal(preview.length, 1);
			assert.ok(visibleWidth(preview[0]) <= tinyWidth);
		}

		const expanded = renderer(entry, quietStopRenderOptions(true), theme);
		assert.ok(expanded);
		assert.deepEqual(expanded.render(width), [
			`${prefix}界e\u0301界`,
			"",
			"next?[31m?",
		]);
		for (const tinyWidth of [1, 2, 8]) {
			for (const line of expanded.render(tinyWidth)) {
				assert.ok(visibleWidth(line) <= tinyWidth);
				assert.ok(!/^\p{Mark}/u.test(line));
			}
		}
		assert.equal(entry.data?.reason, reason);
	}
});

test("paused-unlocked quiet status reports paused · unlocked with the true reason", () => {
	const renderer = createAiUnlockEntryRenderer();
	const entry: CustomEntry<AiUnlockEntry> = {
		type: "custom",
		id: "pause",
		parentId: null,
		timestamp: new Date(0).toISOString(),
		customType: AI_UNLOCK_ENTRY_TYPE,
		data: {
			reason: "Approve signing to resume.",
			reasonType: "WAIT_USER",
			exchangeId: "exchange",
			cycleId: 1,
			effect: "paused-unlocked",
		},
	};
	const component = renderer(
		entry,
		quietStopRenderOptions(false),
		ENTRY_THEME as never,
	);
	assert.ok(component);
	assert.deepEqual(component.render(200), [
		"Continue watchdog paused · unlocked · WAIT_USER · Approve signing to resume.",
	]);
	// The user-input pause never claims a retained lock or automatic resumption.
	const text = component.render(200).join("\n");
	assert.doesNotMatch(text, /lock retained/);
	assert.doesNotMatch(text, /waiting for callback/);
});

test("paused-unlocked quiet status keeps one-line collapse and expansion width safety", () => {
	const renderer = createAiUnlockEntryRenderer();
	const reason = "界e\u0301界\n\nnext\u001b[31m\u0007";
	const entry: CustomEntry<AiUnlockEntry> = {
		type: "custom",
		id: "pause-wide",
		parentId: null,
		timestamp: new Date(0).toISOString(),
		customType: AI_UNLOCK_ENTRY_TYPE,
		data: {
			reason,
			reasonType: "WAIT_USER",
			exchangeId: "exchange",
			cycleId: 1,
			effect: "paused-unlocked",
		},
	};
	const prefix = "Continue watchdog paused · unlocked · WAIT_USER · ";
	const collapsed = renderer(
		entry,
		quietStopRenderOptions(false),
		ENTRY_THEME as never,
	);
	assert.ok(collapsed);
	const width = visibleWidth(prefix) + 5;
	assert.deepEqual(collapsed.render(width), [`${prefix}界e\u0301…`]);
	assert.deepEqual(collapsed.render(120), [`${prefix}界e\u0301界 next?[31m?`]);
	for (const tinyWidth of [1, 2, 8]) {
		const preview = collapsed.render(tinyWidth);
		assert.equal(preview.length, 1);
		assert.ok(visibleWidth(preview[0]) <= tinyWidth);
	}

	const expanded = renderer(
		entry,
		quietStopRenderOptions(true),
		ENTRY_THEME as never,
	);
	assert.ok(expanded);
	assert.deepEqual(expanded.render(width), [
		`${prefix}界e\u0301界`,
		"",
		"next?[31m?",
	]);
	for (const tinyWidth of [1, 2, 8]) {
		for (const line of expanded.render(tinyWidth)) {
			assert.ok(visibleWidth(line) <= tinyWidth);
			assert.ok(!/^\p{Mark}/u.test(line));
		}
	}
	assert.equal(entry.data?.reason, reason);
});

test("unknown applied effects never render as a plain unlock", () => {
	const renderer = createAiUnlockEntryRenderer();
	const entry: CustomEntry<AiUnlockEntry> = {
		type: "custom",
		id: "unknown-effect",
		parentId: null,
		timestamp: new Date(0).toISOString(),
		customType: AI_UNLOCK_ENTRY_TYPE,
		data: {
			reason: "Mysterious future outcome.",
			reasonType: "WAIT_USER",
			exchangeId: "exchange",
			cycleId: 1,
			...({ effect: "paused-locked" } as object),
		},
	};
	assert.equal(
		renderer(entry, quietStopRenderOptions(false), ENTRY_THEME as never),
		undefined,
	);
});

test("quiet stop clicks override only their entry until the next global toggle", () => {
	const render = createAiUnlockEntryRenderer();
	const unlock = quietStopEntry("First line\nSecond line", false);
	const callback = quietStopEntry("Wait here\nUntil the callback", true);
	const mount = (entry: CustomEntry<AiUnlockEntry>, expanded: boolean) => {
		const component = render(
			entry,
			quietStopRenderOptions(expanded),
			ENTRY_THEME as never,
		);
		assert.ok(component);
		return component;
	};
	const click: TuiMouseEvent = {
		type: "click",
		button: "left",
		x: 0,
		y: 0,
		screenX: 0,
		screenY: 0,
		width: 100,
		height: 1,
		shift: false,
		alt: false,
		ctrl: false,
	};

	let first = mount(unlock, false);
	let second = mount(callback, false);
	assert.equal(first.render(100).length, 1);
	for (const type of ["press", "release", "drag", "wheel"] as const) {
		assert.equal(first.handleMouse?.({ ...click, type }), undefined);
	}
	assert.equal(first.handleMouse?.({ ...click, button: "right" }), undefined);
	assert.equal(first.render(100).length, 1);
	assert.equal(first.handleMouse?.(click)?.handled, true);
	assert.equal(first.render(100).length, 2);
	assert.equal(second.render(100).length, 1);

	first = mount(unlock, false);
	assert.equal(first.render(100).length, 2);
	assert.equal(first.handleMouse?.(click)?.handled, true);
	assert.equal(first.render(100).length, 1);

	first = mount(unlock, true);
	second = mount(callback, true);
	assert.equal(first.render(100).length, 2);
	assert.equal(second.render(100).length, 2);
	assert.equal(first.handleMouse?.(click)?.handled, true);
	first = mount(unlock, true);
	assert.equal(first.render(100).length, 1);
	assert.equal(second.render(100).length, 2);
	assert.equal(first.handleMouse?.(click)?.handled, true);
	assert.equal(first.render(100).length, 2);

	assert.equal(first.handleMouse?.(click)?.handled, true);
	assert.equal(mount(unlock, false).render(100).length, 1);
	assert.equal(mount(callback, false).render(100).length, 1);
	assert.equal(mount(unlock, true).render(100).length, 2);
});

test("continue timeline includes the six default key event kinds from the branch", () => {
	const entry = (
		customType: string,
		data: unknown,
		timestamp = "2026-01-01",
	) => ({
		type: "custom",
		customType,
		data,
		timestamp,
	});
	assert.equal(
		formatContinueTimeline([
			entry("pi-continue-watchdog:manual-lock", { timestamp: "manual-time" }),
			entry("pi-continue-watchdog:continue", {
				reasonType: "WORK_REMAINS",
				reason: "finish it",
			}),
			entry("pi-continue-watchdog:wait", {
				waitSeconds: 300,
				reason: "CI running",
			}),
			entry("pi-continue-watchdog:unlock", {
				reasonType: "DONE",
				reason: "complete",
			}),
			entry("pi-continue-watchdog:unlock", { reason: "human stop" }),
			entry("pi-continue-watchdog:ai-unlock", {
				reasonType: "WAIT_USER",
				reason: "approve signing",
				effect: "paused-unlocked",
			}),
			entry("pi-continue-watchdog:ai-unlock", {
				reasonType: "WAIT_CALLBACK",
				reason: "run 42",
				effect: "callback-suspended",
			}),
			entry("pi-continue-watchdog:status", {
				kind: "decision-failed",
				message: "invalid XML",
			}),
		]),
		[
			"manual lock · manual-time",
			"continue · WORK_REMAINS · finish it",
			"wait · 300s · CI running",
			"AI unlock · complete",
			"human unlock · human stop",
			"pause · WAIT_USER · approve signing",
			"callback wait · WAIT_CALLBACK · run 42",
			"decision-failed · invalid XML",
		].join("\n"),
	);
});

test("continue timeline includes shared bodies once and retains legacy readers", () => {
	const event = createContinueWatchdogEvent({
		occurredAtMs: 0,
		offsetMinutes: 0,
		reasonType: "WORK_REMAINS",
		reason: "Shared timeline reason.",
	});
	const body = formatContinueWatchdogEvent(event, "Continue guidance.");
	const fold = createDecisionFoldMessage({
		exchangeId: "timeline-exchange",
		cycleId: 1,
		outcome: "continue",
		continuePrompt: body,
		watchdogEvent: event,
	});
	const timeline = formatContinueTimeline([
		{
			type: "custom_message",
			customType: fold.customType,
			content: fold.content,
			details: fold.details,
		},
		{
			type: "custom",
			customType: "pi-continue-watchdog:wait",
			data: { waitSeconds: 30, reason: "Legacy wait." },
			timestamp: "2026-01-01",
		},
	]);

	assert.equal(timeline.startsWith(body), true);
	assert.equal(timeline.split(body).length - 1, 1);
	assert.equal(timeline.endsWith("wait · 30s · Legacy wait."), true);
});

test("continue timeline fallback is Unicode bounded", () => {
	const text = formatContinueTimeline(
		Array.from({ length: 100 }, (_, index) => ({
			type: "custom",
			customType: "pi-continue-watchdog:continue",
			data: {
				reasonType: "WORK_REMAINS",
				reason: `😀${index}${"x".repeat(500)}`,
			},
			timestamp: "2026-01-01",
		})),
	);
	assert.ok(Array.from(text).length <= 16_384);
});

test("Slice 4 RED: stale or demoted command handlers are inert", async () => {
	const harness = createHarness();
	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	const before = harness.controller.snapshot;
	harness.setCurrentMain(false);

	await harness.invoke(LOCK_CONTINUE_WATCHDOG_COMMAND);
	await harness.invoke(UNLOCK_CONTINUE_WATCHDOG_COMMAND, "do not persist");

	assert.deepEqual(harness.controller.snapshot, before);
	assert.deepEqual(harness.notifications, ["Continue watchdog locked"]);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.customType === "pi-continue-watchdog:manual-lock",
		).length,
		1,
	);
	assert.deepEqual(harness.effects, []);
});
