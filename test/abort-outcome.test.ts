import assert from "node:assert/strict";
import test from "node:test";
import type {
	ExtensionAPI,
	ExtensionContext,
	ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { createEventBus } from "@earendil-works/pi-coding-agent";

import {
	type BranchEntryView,
	captureBranchBoundary,
	inspectTerminalAssistantOutcome,
	registerMainAbortUnlock,
} from "../src/abort-outcome.js";
import {
	type ControllerEffect,
	createLockDecisionController,
	type LockDecisionController,
} from "../src/controller.js";
import { createContinueWatchdogExtension } from "../src/extension.js";
import {
	createHubAttachmentInstance,
	createObservableAgentHub,
	type HubAttachment,
	type HubMainClaim,
	type ObservableAgentHub,
} from "../src/hub.js";

import {
	SEMANTIC_HOOK_CHANNEL,
	type SemanticHookEnvelope,
} from "../src/semantic-hook.js";

type LifecycleHandler = (
	event: unknown,
	ctx: ExtensionContext,
) => void | Promise<void>;

async function fireHandlers(
	handlers: Map<string, LifecycleHandler[]>,
	name: string,
	event: unknown,
	ctx: ExtensionContext,
): Promise<void> {
	const list = handlers.get(name);
	assert.ok(list && list.length > 0, `expected ${name}`);
	for (const handler of list) await handler(event, ctx);
}

interface FakeSessionManager {
	leafId: string | null;
	branch: BranchEntryView[];
	getLeafId(): string | null;
	getBranch(): BranchEntryView[];
	append(entry: BranchEntryView): void;
}

function createSessionManager(
	initial: readonly BranchEntryView[] = [],
): FakeSessionManager {
	const branch: BranchEntryView[] = [...initial];
	return {
		leafId: branch.length > 0 ? branch[branch.length - 1].id : null,
		branch,
		getLeafId() {
			return this.leafId;
		},
		getBranch() {
			return [...this.branch];
		},
		append(entry) {
			this.branch.push(entry);
			this.leafId = entry.id;
		},
	};
}

function assistant(id: string, stopReason: string): BranchEntryView {
	return { type: "message", id, message: { role: "assistant", stopReason } };
}
function user(id: string): BranchEntryView {
	return { type: "message", id, message: { role: "user" } };
}
function custom(id: string): BranchEntryView {
	return { type: "custom", id };
}

function multiOn(handlers: Map<string, LifecycleHandler[]>): ExtensionAPI {
	return {
		on(name: string, handler: LifecycleHandler): void {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
		},
	} as unknown as ExtensionAPI;
}

function notifyCtx(
	sessionManager: FakeSessionManager,
	notifications: string[],
	timeline?: string[],
): ExtensionContext {
	return {
		hasUI: true,
		isIdle: () => true,
		sessionManager,
		ui: {
			notify(message: string): void {
				notifications.push(message);
				timeline?.push(`notify:${message}`);
			},
		} as ExtensionUIContext,
	} as unknown as ExtensionContext;
}

function makeController(): LockDecisionController {
	return createLockDecisionController({ maxContinue: 2 });
}

function decisionId(controller: LockDecisionController): number {
	const decision = controller
		.beginDecision(Number.MAX_SAFE_INTEGER)
		.effects.find((effect) => effect.kind === "openDecisionWindow");
	assert.ok(decision);
	return decision.decisionId;
}

interface AbortHarness {
	readonly hub: ObservableAgentHub;
	readonly controller: LockDecisionController;
	readonly handlers: Map<string, LifecycleHandler[]>;
	readonly notifications: string[];
	readonly effects: ControllerEffect[];
	readonly timeline: string[];
	readonly entries: Array<{ customType: string; data: unknown }>;
	readonly sessionManager: FakeSessionManager;
	readonly attachment: HubAttachment;
	readonly claim: HubMainClaim;
	readonly ctx: ExtensionContext;
	start(): Promise<void>;
	settle(): Promise<void>;
	append(entry: BranchEntryView): void;
}

function createAbortHarness(
	options: {
		readonly locked?: boolean;
		readonly initialBranch?: readonly BranchEntryView[];
	} = {},
): AbortHarness {
	const hub = createObservableAgentHub();
	const controller = makeController();
	if (options.locked !== false) controller.lock();

	const bound = hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "main",
		hasUI: true,
	});
	assert.ok(bound.attachment);
	assert.ok(bound.mainClaim);

	const handlers = new Map<string, LifecycleHandler[]>();
	const notifications: string[] = [];
	const effects: ControllerEffect[] = [];
	const timeline: string[] = [];
	const entries: Array<{ customType: string; data: unknown }> = [];
	const sessionManager = createSessionManager(options.initialBranch ?? []);

	const pi = Object.assign(multiOn(handlers), {
		appendEntry(customType: string, data: unknown): void {
			entries.push({ customType, data });
		},
	});
	registerMainAbortUnlock(pi, {
		isCurrentMain() {
			const claim = hub.mainClaimFor(bound.attachment);
			return claim !== null && hub.isCurrentMain(claim);
		},
		getMainClaim() {
			return hub.mainClaimFor(bound.attachment);
		},
		isCurrentMainClaim(claim) {
			return hub.isCurrentMain(claim);
		},
		controller,
		retainErrorUnlock() {},
		clearOperationalPendingWork() {
			timeline.push(
				`cleanup:locked=${controller.snapshot.locked ? "true" : "false"}`,
			);
		},
		applyEffect(effect) {
			effects.push(effect);
			timeline.push(effect.kind);
		},
	});

	const ctx = notifyCtx(sessionManager, notifications, timeline);
	return {
		hub,
		controller,
		handlers,
		notifications,
		effects,
		timeline,
		entries,
		sessionManager,
		attachment: bound.attachment,
		claim: bound.mainClaim,
		ctx,
		async start() {
			await fireHandlers(handlers, "agent_start", { type: "agent_start" }, ctx);
		},
		async settle() {
			await fireHandlers(
				handlers,
				"agent_settled",
				{ type: "agent_settled" },
				ctx,
			);
		},
		append(entry) {
			sessionManager.append(entry);
		},
	};
}

function createExtensionHarness(controller: LockDecisionController): {
	readonly hub: ObservableAgentHub;
	readonly received: SemanticHookEnvelope[];
	setIdle(idle: boolean): void;
	readonly handlers: Map<string, LifecycleHandler[]>;
	readonly notifications: string[];
	readonly entries: Array<{ customType: string; data: unknown }>;
	readonly sessionManager: FakeSessionManager;
	readonly ctx: ExtensionContext;
} {
	const hub = createObservableAgentHub();
	const handlers = new Map<string, LifecycleHandler[]>();
	const notifications: string[] = [];
	const entries: Array<{ customType: string; data: unknown }> = [];
	const sessionManager = createSessionManager([user("u0")]);
	const received: SemanticHookEnvelope[] = [];
	const events = createEventBus();
	events.on(SEMANTIC_HOOK_CHANNEL, (data) => {
		received.push(data as SemanticHookEnvelope);
	});
	let idle = true;
	let activeTools: string[] = ["bash", "read"];

	const pi = {
		...multiOn(handlers),
		events,
		registerTool(tool: { readonly name: string }) {
			activeTools.push(tool.name);
		},
		getActiveTools() {
			return [...activeTools];
		},
		setActiveTools(toolNames: string[]) {
			activeTools = [...toolNames];
		},
		registerEntryRenderer() {},
		registerMessageRenderer() {},
		registerCommand() {},
		registerShortcut() {},
		appendEntry(customType: string, data: unknown) {
			entries.push({ customType, data });
		},
	} as unknown as ExtensionAPI;

	createContinueWatchdogExtension({ hub, controller })(pi);

	const ctx = {
		hasUI: true,
		isIdle: () => idle,
		sessionManager: {
			getSessionId: () => "main",
			getLeafId: () => sessionManager.getLeafId(),
			getBranch: () => sessionManager.getBranch(),
		},
		ui: {
			notify(message: string) {
				notifications.push(message);
			},
		},
	} as unknown as ExtensionContext;

	return {
		hub,
		received,
		setIdle(value) {
			idle = value;
		},
		handlers,
		notifications,
		entries,
		sessionManager,
		ctx,
	};
}

test("pure: boundary capture and suffix terminal outcomes", () => {
	assert.equal(captureBranchBoundary({ getLeafId: () => null }), null);
	assert.equal(captureBranchBoundary({ getLeafId: () => "leaf-1" }), "leaf-1");

	const entries = [
		assistant("a0", "aborted"),
		user("u1"),
		assistant("a1", "stop"),
	];
	const sm = { getBranch: () => entries };
	assert.equal(inspectTerminalAssistantOutcome(sm, "u1"), "non-aborted");
	assert.equal(inspectTerminalAssistantOutcome(sm, "a0"), "non-aborted");
	assert.equal(inspectTerminalAssistantOutcome(sm, null), "non-aborted");
	assert.equal(
		inspectTerminalAssistantOutcome(sm, "missing"),
		"boundary-missing",
	);
	assert.equal(
		inspectTerminalAssistantOutcome(
			{ getBranch: () => [assistant("only", "aborted")] },
			null,
		),
		"aborted",
	);
	assert.equal(
		inspectTerminalAssistantOutcome(
			{ getBranch: () => [assistant("a", "error")] },
			null,
		),
		"error",
	);
	assert.equal(
		inspectTerminalAssistantOutcome(
			{ getBranch: () => [user("u0"), assistant("a", "error")] },
			"u0",
		),
		"error",
	);
	assert.equal(
		inspectTerminalAssistantOutcome({ getBranch: () => [] }, null),
		"none",
	);
	assert.equal(
		inspectTerminalAssistantOutcome(
			{ getBranch: () => [user("u0"), custom("c1")] },
			"u0",
		),
		"none",
	);
});

test("aborted terminal unlock restores tools then persists exactly one durable outcome", async () => {
	const harness = createAbortHarness({ locked: true });
	harness.append(user("u0"));
	await harness.start();
	const continued = decisionId(harness.controller);
	harness.controller.recordValidContinue(continued);
	assert.equal(harness.controller.snapshot.attempt, 1);
	decisionId(harness.controller);
	assert.equal(harness.controller.snapshot.decisionOpen, true);

	harness.append(assistant("a1", "aborted"));
	await harness.settle();

	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.attempt, 1);
	// One durable human-only entry with the host-authored reason and the true
	// lock state; no transient toast duplicates that single presentation.
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "run aborted (automatic unlock)" },
		},
	]);
	assert.deepEqual(
		harness.effects.map((effect) => effect.kind),
		["restoreDecisionTools"],
	);
	assert.deepEqual(harness.timeline, [
		"cleanup:locked=false",
		"restoreDecisionTools",
	]);
});

test("user-preempted decision abort does not unlock or notify", async () => {
	const hub = createObservableAgentHub();
	const controller = makeController();
	controller.lock();
	const bound = hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "main",
		hasUI: true,
	});
	assert.ok(bound.attachment);
	const handlers = new Map<string, LifecycleHandler[]>();
	const notifications: string[] = [];
	const entries: Array<{ customType: string; data: unknown }> = [];
	const sessionManager = createSessionManager();
	let remainingSuppressions = 1;
	const pi = Object.assign(multiOn(handlers), {
		appendEntry(customType: string, data: unknown): void {
			entries.push({ customType, data });
		},
	});
	registerMainAbortUnlock(pi, {
		isCurrentMain() {
			const claim = hub.mainClaimFor(bound.attachment);
			return claim !== null && hub.isCurrentMain(claim);
		},
		getMainClaim() {
			return hub.mainClaimFor(bound.attachment);
		},
		isCurrentMainClaim(claim) {
			return hub.isCurrentMain(claim);
		},
		controller,
		retainErrorUnlock() {},
		clearOperationalPendingWork() {
			if (remainingSuppressions > 0) {
				throw new Error("preempted abort must not unlock");
			}
		},
		applyEffect() {
			if (remainingSuppressions > 0) {
				throw new Error("preempted abort must not apply effects");
			}
		},
		consumeDecisionAbortSuppression() {
			if (remainingSuppressions === 0) return false;
			remainingSuppressions -= 1;
			return true;
		},
	});
	const ctx = notifyCtx(sessionManager, notifications);
	await fireHandlers(handlers, "agent_start", { type: "agent_start" }, ctx);
	sessionManager.append(assistant("a1", "aborted"));
	await fireHandlers(handlers, "agent_settled", { type: "agent_settled" }, ctx);
	assert.equal(controller.snapshot.locked, true);
	assert.deepEqual(notifications, []);

	await fireHandlers(handlers, "agent_start", { type: "agent_start" }, ctx);
	sessionManager.append(assistant("a2", "aborted"));
	await fireHandlers(handlers, "agent_settled", { type: "agent_settled" }, ctx);
	assert.equal(controller.snapshot.locked, false);
	assert.deepEqual(notifications, []);
	// The later unrelated abort retains normal semantics: exactly one durable
	// outcome entry and no transient duplicate.
	assert.deepEqual(entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "run aborted (automatic unlock)" },
		},
	]);
});

test("already-unlocked abort still persists the unconditional durable outcome", async () => {
	const harness = createAbortHarness({ locked: false });
	await harness.start();
	harness.append(assistant("a1", "aborted"));
	await harness.settle();
	assert.equal(harness.controller.snapshot.locked, false);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "run aborted (automatic unlock)" },
		},
	]);
});

test("terminal error settle auto-unlocks with a distinct record and no decision", async () => {
	const harness = createAbortHarness({ locked: true });
	harness.append(user("u0"));
	await harness.start();
	const continued = decisionId(harness.controller);
	harness.controller.recordValidContinue(continued);
	assert.equal(harness.controller.snapshot.attempt, 1);
	decisionId(harness.controller);
	assert.equal(harness.controller.snapshot.decisionOpen, true);

	harness.append(assistant("a1", "error"));
	await harness.settle();

	// Auto unlock: decision cleared, attempt accounting preserved, and exactly
	// one durable human-unlock-style entry marked automatic, with no duplicate
	// transient notification.
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "run ended in error (automatic unlock)" },
		},
	]);
	assert.deepEqual(harness.timeline, [
		"cleanup:locked=false",
		"restoreDecisionTools",
	]);
});

test("terminal error settle while unlocked stays unconditional", async () => {
	const harness = createAbortHarness({ locked: false });
	harness.append(user("u0"));
	await harness.start();
	harness.append(assistant("a1", "error"));
	await harness.settle();
	assert.equal(harness.controller.snapshot.locked, false);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "run ended in error (automatic unlock)" },
		},
	]);
});

test("terminal error without a final error assistant falls through to the normal path", async () => {
	const harness = createAbortHarness({ locked: true });
	harness.append(user("u0"));
	await harness.start();
	// Error text inside a successful assistant is not a terminal error.
	harness.append({
		id: "a1",
		type: "message",
		message: { role: "assistant", stopReason: "stop" },
	});
	await harness.settle();
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, []);
});

test("non-aborted matrix and no-assistant / missing-boundary stay locked", async () => {
	for (const stopReason of ["stop", "length", "toolUse"] as const) {
		const harness = createAbortHarness({ locked: true });
		await harness.start();
		harness.append(assistant(`a-${stopReason}`, stopReason));
		await harness.settle();
		assert.equal(harness.controller.snapshot.locked, true);
		assert.deepEqual(harness.notifications, []);
	}

	const stale = createAbortHarness({
		locked: true,
		initialBranch: [assistant("old-aborted", "aborted")],
	});
	await stale.start();
	await stale.settle();
	assert.equal(stale.controller.snapshot.locked, true);

	const noAssistant = createAbortHarness({
		locked: true,
		initialBranch: [assistant("old-aborted", "aborted")],
	});
	await noAssistant.start();
	noAssistant.append(user("u-new"));
	noAssistant.append(custom("c-new"));
	await noAssistant.settle();
	assert.equal(noAssistant.controller.snapshot.locked, true);

	const missing = createAbortHarness({
		locked: true,
		initialBranch: [user("u0")],
	});
	await missing.start();
	missing.sessionManager.branch = [assistant("rewritten", "aborted")];
	missing.sessionManager.leafId = "rewritten";
	await missing.settle();
	assert.equal(missing.controller.snapshot.locked, true);
});

test("duplicate settle does not present the outcome twice", async () => {
	const harness = createAbortHarness({ locked: true });
	await harness.start();
	harness.append(assistant("a1", "aborted"));
	await harness.settle();
	await harness.settle();
	assert.deepEqual(harness.notifications, []);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.customType === "pi-continue-watchdog:unlock",
		).length,
		1,
	);
});

test("demotion/detach/reclaim and child capture stay inert", async () => {
	const hub = createObservableAgentHub();
	const controller = makeController();
	controller.lock();
	const headless = hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "headless-main",
		hasUI: false,
	});
	assert.ok(headless.attachment && headless.mainClaim);

	const handlers = new Map<string, LifecycleHandler[]>();
	const notifications: string[] = [];
	const sessionManager = createSessionManager();
	registerMainAbortUnlock(multiOn(handlers), {
		isCurrentMain() {
			const claim = hub.mainClaimFor(headless.attachment);
			return claim !== null && hub.isCurrentMain(claim);
		},
		getMainClaim() {
			return hub.mainClaimFor(headless.attachment);
		},
		isCurrentMainClaim(claim) {
			return hub.isCurrentMain(claim);
		},
		controller,
		retainErrorUnlock() {},
		clearOperationalPendingWork() {
			throw new Error("demoted settle must not clear operational work");
		},
		applyEffect() {
			throw new Error("demoted settle must not apply effects");
		},
	});
	const ctx = notifyCtx(sessionManager, notifications);

	await fireHandlers(handlers, "agent_start", { type: "agent_start" }, ctx);
	sessionManager.append(assistant("a1", "aborted"));
	const usurper = hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "ui-usurper",
		hasUI: true,
	});
	assert.ok(usurper.attachment && usurper.mainClaim);
	assert.equal(hub.isCurrentMain(headless.mainClaim), false);
	await fireHandlers(handlers, "agent_settled", { type: "agent_settled" }, ctx);
	assert.equal(controller.snapshot.locked, true);

	hub.detach(usurper.attachment);
	assert.equal(hub.reclaimMain(headless.attachment).applied, true);
	await fireHandlers(handlers, "agent_settled", { type: "agent_settled" }, ctx);
	assert.equal(controller.snapshot.locked, true);
	assert.deepEqual(notifications, []);

	const childController = makeController();
	childController.lock();
	const childHandlers = new Map<string, LifecycleHandler[]>();
	const childNotifications: string[] = [];
	const childSession = createSessionManager();
	registerMainAbortUnlock(multiOn(childHandlers), {
		isCurrentMain: () => false,
		getMainClaim: () => null,
		isCurrentMainClaim: () => false,
		controller: childController,
		retainErrorUnlock() {},
		clearOperationalPendingWork() {
			throw new Error("child must not clear operational work");
		},
		applyEffect() {
			throw new Error("child must not apply effects");
		},
	});
	const childCtx = notifyCtx(childSession, childNotifications);
	await fireHandlers(
		childHandlers,
		"agent_start",
		{ type: "agent_start" },
		childCtx,
	);
	childSession.append(assistant("a1", "aborted"));
	await fireHandlers(
		childHandlers,
		"agent_settled",
		{ type: "agent_settled" },
		childCtx,
	);
	assert.equal(childController.snapshot.locked, true);
	assert.deepEqual(childNotifications, []);
});

test("supersede, terminal last assistant, and suffix-only inspection", async () => {
	const supersede = createAbortHarness({ locked: true });
	supersede.append(user("u0"));
	await supersede.start();
	supersede.append(assistant("a-old", "aborted"));
	supersede.append(user("u1"));
	await supersede.start();
	supersede.append(assistant("a-new", "stop"));
	await supersede.settle();
	assert.equal(supersede.controller.snapshot.locked, true);

	const earlier = createAbortHarness({ locked: true });
	await earlier.start();
	earlier.append(assistant("a-aborted", "aborted"));
	earlier.append(assistant("a-stop", "stop"));
	await earlier.settle();
	assert.equal(earlier.controller.snapshot.locked, true);

	const finalAborted = createAbortHarness({ locked: true });
	await finalAborted.start();
	finalAborted.append(assistant("a-stop", "stop"));
	finalAborted.append(custom("c1"));
	finalAborted.append(assistant("a-aborted", "aborted"));
	finalAborted.append(custom("c2"));
	await finalAborted.settle();
	assert.equal(finalAborted.controller.snapshot.locked, false);
	assert.deepEqual(finalAborted.notifications, []);
	assert.equal(
		finalAborted.entries.filter(
			(entry) => entry.customType === "pi-continue-watchdog:unlock",
		).length,
		1,
	);

	const noStart = createAbortHarness({ locked: true });
	noStart.append(assistant("a1", "aborted"));
	await noStart.settle();
	assert.equal(noStart.controller.snapshot.locked, true);

	const initial = [assistant("old", "aborted")];
	const harness = createAbortHarness({ locked: true, initialBranch: initial });
	const branchBefore = harness.sessionManager.branch;
	await harness.start();
	harness.append(assistant("new-stop", "stop"));
	const beforeSettle = [...harness.sessionManager.branch];
	await harness.settle();
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(harness.sessionManager.branch, beforeSettle);
	assert.equal(harness.sessionManager.branch, branchBefore);
});

test("extension registers hooks, clears on shutdown, and unlocks through settle", async () => {
	const shutdownController = makeController();
	shutdownController.lock();
	const shutdown = createExtensionHarness(shutdownController);
	assert.ok((shutdown.handlers.get("agent_start") ?? []).length > 0);
	assert.ok((shutdown.handlers.get("agent_settled") ?? []).length > 0);
	assert.ok((shutdown.handlers.get("session_start") ?? []).length > 0);
	assert.ok((shutdown.handlers.get("session_shutdown") ?? []).length > 0);

	await fireHandlers(
		shutdown.handlers,
		"session_start",
		{ type: "session_start", reason: "startup" },
		shutdown.ctx,
	);
	await fireHandlers(
		shutdown.handlers,
		"agent_start",
		{ type: "agent_start" },
		shutdown.ctx,
	);
	shutdown.sessionManager.append(assistant("a1", "aborted"));
	await fireHandlers(
		shutdown.handlers,
		"session_shutdown",
		{ type: "session_shutdown" },
		shutdown.ctx,
	);
	await fireHandlers(
		shutdown.handlers,
		"agent_settled",
		{ type: "agent_settled" },
		shutdown.ctx,
	);
	assert.equal(shutdownController.snapshot.locked, false);
	assert.deepEqual(shutdown.notifications, []);

	const unlockController = makeController();
	unlockController.lock();
	const unlock = createExtensionHarness(unlockController);
	await fireHandlers(
		unlock.handlers,
		"session_start",
		{ type: "session_start", reason: "startup" },
		unlock.ctx,
	);
	await fireHandlers(
		unlock.handlers,
		"agent_start",
		{ type: "agent_start" },
		unlock.ctx,
	);
	unlock.sessionManager.append(assistant("a1", "aborted"));
	await fireHandlers(
		unlock.handlers,
		"agent_settled",
		{ type: "agent_settled" },
		unlock.ctx,
	);
	assert.equal(unlockController.snapshot.locked, false);
	assert.deepEqual(unlock.notifications, []);
	assert.deepEqual(unlock.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "run aborted (automatic unlock)" },
		},
	]);
	assert.deepEqual(unlock.received, []);
});

test("extension unlocks terminal error then publishes ERROR_UNLOCK once at idle", async () => {
	const controller = makeController();
	controller.lock();
	const harness = createExtensionHarness(controller);
	await fireHandlers(
		harness.handlers,
		"session_start",
		{ type: "session_start", reason: "startup" },
		harness.ctx,
	);
	await fireHandlers(
		harness.handlers,
		"agent_start",
		{ type: "agent_start" },
		harness.ctx,
	);
	harness.sessionManager.append(assistant("a1", "error"));
	await fireHandlers(
		harness.handlers,
		"agent_settled",
		{ type: "agent_settled" },
		harness.ctx,
	);
	assert.equal(controller.snapshot.locked, false);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(harness.entries, [
		{
			customType: "pi-continue-watchdog:unlock",
			data: { reason: "run ended in error (automatic unlock)" },
		},
	]);
	assert.deepEqual(harness.received, [
		{ version: 1, name: "user-ready", values: { STOP_KIND: "ERROR_UNLOCK" } },
	]);
	assert.equal(Object.isFrozen(harness.received[0]), true);
	assert.equal(Object.isFrozen(harness.received[0].values), true);
	await fireHandlers(
		harness.handlers,
		"agent_settled",
		{ type: "agent_settled" },
		harness.ctx,
	);
	assert.equal(harness.received.length, 1);
});

test("terminal error publication waits for observable children, then stays consumed", async () => {
	const controller = makeController();
	const harness = createExtensionHarness(controller);
	await fireHandlers(harness.handlers, "session_start", {}, harness.ctx);
	harness.setIdle(false);
	await fireHandlers(harness.handlers, "agent_start", {}, harness.ctx);
	const child = harness.hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "busy-child",
		hasUI: false,
		initialBusy: true,
	}).attachment;
	harness.sessionManager.append(assistant("failed", "error"));
	harness.setIdle(true);
	await fireHandlers(harness.handlers, "agent_settled", {}, harness.ctx);
	assert.equal(controller.snapshot.locked, false);
	assert.deepEqual(harness.received, []);
	harness.hub.markIdle(child);
	assert.deepEqual(harness.received, [
		{ version: 1, name: "user-ready", values: { STOP_KIND: "ERROR_UNLOCK" } },
	]);
	harness.hub.markBusy(child);
	harness.hub.markIdle(child);
	assert.equal(harness.received.length, 1);
});

test("Pi retry errors before settle remain silent, successful retry does not unlock", async () => {
	const controller = makeController();
	const harness = createExtensionHarness(controller);
	await fireHandlers(harness.handlers, "session_start", {}, harness.ctx);
	harness.setIdle(false);
	await fireHandlers(harness.handlers, "agent_start", {}, harness.ctx);
	harness.sessionManager.append(assistant("retry-error", "error"));
	await fireHandlers(
		harness.handlers,
		"agent_end",
		{ messages: [] },
		harness.ctx,
	);
	assert.equal(controller.snapshot.locked, true);
	assert.deepEqual(harness.received, []);
	harness.sessionManager.append(assistant("retry-success", "stop"));
	harness.setIdle(true);
	await fireHandlers(harness.handlers, "agent_settled", {}, harness.ctx);
	assert.equal(controller.snapshot.locked, true);
	assert.deepEqual(harness.received, []);
	await fireHandlers(harness.handlers, "session_shutdown", {}, harness.ctx);
});

test("terminal error/abort of final-unit callback work overrides exhaustion", async () => {
	for (const [stopReason, stopKind] of [
		["error", "ERROR_UNLOCK"],
		["aborted", null],
	] as const) {
		const controller = makeController();
		controller.lock();
		controller.recordValidContinue(decisionId(controller));
		controller.recordValidCallbackSuspension(decisionId(controller));
		assert.equal(controller.snapshot.exhausted, true);
		assert.equal(controller.snapshot.callbackSuspended, true);
		const harness = createExtensionHarness(controller);
		await fireHandlers(
			harness.handlers,
			"session_start",
			{ type: "session_start", reason: "startup" },
			harness.ctx,
		);
		assert.equal(controller.snapshot.callbackSuspended, true);
		// Actual callback work resumes the same cycle, then ends terminally.
		await fireHandlers(
			harness.handlers,
			"agent_start",
			{ type: "agent_start" },
			harness.ctx,
		);
		assert.equal(controller.snapshot.callbackSuspended, false);
		harness.sessionManager.append(assistant("a1", stopReason));
		await fireHandlers(
			harness.handlers,
			"agent_settled",
			{ type: "agent_settled" },
			harness.ctx,
		);
		assert.equal(controller.snapshot.locked, false, stopReason);
		const kinds = harness.received.map(
			(envelope) => envelope.values?.STOP_KIND,
		);
		assert.equal(kinds.includes("EXHAUSTED"), false, stopReason);
		if (stopKind !== null) assert.deepEqual(kinds, [stopKind]);
	}
});
