import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
	buildSessionProjection,
	type ExtensionAPI,
	type ExtensionContext,
	type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { handleUnlock, type MainCommandRuntime } from "../src/commands.js";
import type { ContinueWatchdogConfig } from "../src/config.js";
import {
	DECISION_FOLD_MESSAGE_TYPE,
	DECISION_MESSAGE_TYPE,
} from "../src/context-fold.js";
import { createLockDecisionController } from "../src/controller.js";
import { buildDecisionFilePrompt } from "../src/decision-protocol.js";
import {
	createHubAttachmentInstance,
	createObservableAgentHub,
} from "../src/hub.js";
import type { AuditVerdict } from "../src/private-audit.js";
import type { ProcessDomainCoordinator } from "../src/process-domain.js";
import {
	createDecisionRuntime,
	type RuntimeClock,
	type RuntimeTimerHandle,
	UNLOCK_REVIEW_ENTRY_TYPE,
} from "../src/runtime.js";
import {
	createPrivateDriver,
	type DriverReply,
	dependencyRef,
	type PrivateDriver,
	settlePrivateDecision,
	stopClaim,
} from "./fixtures/private-decision-driver.js";
import { classified, spyOnAdvice } from "./fixtures/stop-advice.js";

interface TimerRecord {
	callback: () => void;
	delayMs: number;
	cleared: boolean;
	unrefCount: number;
}

class FakeClock implements RuntimeClock {
	readonly records: TimerRecord[] = [];
	private currentTimeMs = 0;

	setTimeout(callback: () => void, delayMs: number) {
		const record: TimerRecord & { unref(): void } = {
			callback,
			delayMs,
			cleared: false,
			unrefCount: 0,
			unref() {
				record.unrefCount += 1;
			},
		};
		this.records.push(record);
		return record;
	}
	clearTimeout(handle: RuntimeTimerHandle): void {
		(handle as TimerRecord).cleared = true;
	}
	now(): number {
		return this.currentTimeMs;
	}
	fire(index: number): void {
		const record = this.records[index];
		assert.ok(record, `expected timer ${index}`);
		if (!record.cleared) {
			this.currentTimeMs += record.delayMs;
			record.callback();
		}
	}
}

type Handler = (event: never, ctx: ExtensionContext) => unknown;

const FIXTURE_USAGE = {
	input: 10,
	output: 5,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 15,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 },
};

interface HarnessHooks {
	readonly onAppend?: (type: string, data: unknown, harness: Harness) => void;
	readonly onContext?: (harness: Harness) => void;
	readonly onRender?: (harness: Harness) => void;
	readonly onBranch?: (harness: Harness) => void;
}

interface Harness {
	readonly sent: Array<{
		message: {
			customType: string;
			content: string;
			display: boolean;
			details: unknown;
		};
		options?: { triggerTurn?: boolean; deliverAs?: string };
		streaming?: boolean;
	}>;
	readonly entries: Array<{ type: string; data: unknown }>;
	readonly branch: Array<{
		id: string;
		type: string;
		customType?: string;
		data?: unknown;
		details?: unknown;
		message?: { role: string; content?: unknown[]; timestamp?: number };
	}>;
	readonly clock: FakeClock;
	readonly controller: ReturnType<typeof createLockDecisionController>;
	readonly notifications: Array<{ message: string; level?: string }>;
	readonly hooks: string[];
	streaming: boolean;
	pendingMessages: boolean;
	triggeredTurns: number;
	parentAborts: number;
	readonly driver: PrivateDriver;
	readonly userMessages: unknown[];
	readonly runtime: ReturnType<typeof createDecisionRuntime>;
	loseOwnership(): void;
	fire(name: string, event: unknown): Promise<void>;
	openDecision(): Promise<void>;
	settle(message: DriverReply): Promise<void>;
	answer(
		reason?: string,
		reasonType?: string,
		action?: "unlock" | "continue",
	): DriverReply;
	answerInvalid(): DriverReply;
	unlock(): Promise<void>;
}

const harnesses: Harness[] = [];
afterEach(async () => {
	for (const harness of harnesses.splice(0)) {
		await harness.runtime.shutdown();
	}
});

function createHarness(options?: {
	readonly config?: Partial<ContinueWatchdogConfig>;
	readonly questionnaireAvailable?: boolean;
	readonly goal?: string;
	readonly processDomain?: ProcessDomainCoordinator;
	readonly hooks?: HarnessHooks;
}): Harness {
	const config: ContinueWatchdogConfig = {
		idleDelaySeconds: 3,
		maxContinue: options?.config?.maxContinue ?? 3,
		decisionPrompt: "Decide now.",
		continuePrompt: "Continue compactly.",
		reasonTypes: options?.config?.reasonTypes ?? [
			"JOB_DONE",
			"WAIT_USER",
			"JOB_BLOCKED",
		],
		continueReasonTypes: options?.config?.continueReasonTypes ?? [
			"WORK_REMAINS",
			"VERIFYING",
		],
		unlockShortcut: "alt+u",
		unlockReviewEnabled: options?.config?.unlockReviewEnabled ?? true,
		decisionThinkingCap: options?.config?.decisionThinkingCap ?? "medium",
		decisionThinkingCapExclude:
			options?.config?.decisionThinkingCapExclude ?? [],
	};
	const hub = createObservableAgentHub();
	const attachmentInstance = createHubAttachmentInstance();
	const controller = createLockDecisionController(config);
	const holder = { controller };
	const handlers = new Map<string, Handler[]>();
	const clock = new FakeClock();
	const sent: Harness["sent"] = [];
	const entries: Harness["entries"] = [];
	const verifiedCallback = config.reasonTypes.includes("WAIT_CALLBACK");
	const branch: Harness["branch"] = [
		{
			id: "source-root",
			type: "message",
			message: {
				role: "user",
				content: verifiedCallback
					? [
							{
								type: "text",
								text: "Verify https://github.com/example/owned/actions/runs/141 after it completes.",
							},
						]
					: options?.goal
						? [{ type: "text", text: options.goal }]
						: [],
				timestamp: 0,
			},
		},
	];
	const driver = createPrivateDriver();
	const notifications: Harness["notifications"] = [];
	const pi = {
		getActiveTools: () =>
			options?.questionnaireAvailable ? ["ask_user_question"] : [],
		events: {
			emit(topic: string, envelope: { readonly name: string }): void {
				if (topic !== "pi:semantic-hook:v1") return;
				harness.hooks.push(envelope.name);
			},
		},
		on(name: string, handler: Handler): void {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
		},
		async sendUserMessage(message: unknown): Promise<void> {
			harness.userMessages.push(message);
		},
		sendMessage(
			message: Harness["sent"][number]["message"],
			sendOptions?: Harness["sent"][number]["options"],
		): void {
			sent.push({
				message,
				options: sendOptions,
				streaming: harness.streaming,
			});
			if (
				message.customType === DECISION_FOLD_MESSAGE_TYPE ||
				message.customType === "pi-continue-watchdog:event"
			) {
				branch.push({
					id: `fold-${branch.length + 1}`,
					type: "custom_message",
					customType: message.customType,
					details: message.details,
				});
			}
			if (sendOptions?.triggerTurn && !harness.streaming)
				harness.triggeredTurns += 1;
		},
		getThinkingLevel: () => "off",
		registerTool(): never {
			assert.fail("private decisions must not register public tools");
		},
		appendEntry(type: string, data: unknown): void {
			options?.hooks?.onAppend?.(type, data, harness);
			entries.push({ type, data });
			branch.push({
				id: `custom-${branch.length + 1}`,
				type: "custom",
				customType: type,
				data,
			});
		},
	} as unknown as ExtensionAPI;

	const ctx = {
		mode: "tui",
		hasUI: true,
		cwd: "/project",
		model: { provider: "fake", id: "local" },
		modelRegistry: {},
		isIdle: () => !harness.streaming,
		hasPendingMessages: () => harness.pendingMessages,
		isProjectTrusted: () => true,
		sessionManager: {
			getSessionId: () => "main",
			getSessionFile: () => undefined,
			getEntries: () => [...branch],
			getEntry: (id: string) => branch.find((entry) => entry.id === id),
			buildSessionProjection: () =>
				buildSessionProjection(branch as SessionEntry[]),
			getLeafId: () => branch.at(-1)?.id ?? null,
			getBranch: () => {
				options?.hooks?.onBranch?.(harness);
				return branch;
			},
			buildContextEntries: () => {
				options?.hooks?.onContext?.(harness);
				return branch;
			},
		},
		ui: {
			onTerminalInput() {
				return () => {};
			},
			notify(message: string, level?: string): void {
				notifications.push({ message, level });
			},
			setWidget(_key: string, value: unknown): void {
				if (
					typeof value !== "function" ||
					options?.hooks?.onRender === undefined
				)
					return;
				const factory = value as (
					tui: { requestRender(): void },
					theme: {
						fg(color: string, text: string): string;
						bg(color: string, text: string): string;
					},
				) => unknown;
				factory(
					{ requestRender: () => options.hooks?.onRender?.(harness) },
					{
						fg: (_color, text) => text,
						bg: (_color, text) => text,
					},
				);
			},
		},
		abort(): void {
			harness.parentAborts += 1;
		},
	} as unknown as ExtensionContext;

	const runtime = createDecisionRuntime({
		pi,
		hub,
		attachmentInstance,
		controllerHolder: holder,
		injectedController: true,
		initialConfig: config,
		clock,
		executePrivateDecision: driver.execute,
		...(verifiedCallback
			? {
					watchGitHubRun: async (_pi, run) => ({
						kind: "watching" as const,
						run,
						completion: new Promise<never>(() => {}),
						cancel() {},
					}),
				}
			: {}),
		createExchangeId: (() => {
			let n = 0;
			return () => `exchange-${++n}`;
		})(),
		processDomain: options?.processDomain,
	});
	runtime.registerLifecycle();

	const harness: Harness = {
		sent,
		entries,
		branch,
		clock,
		controller,
		notifications,
		hooks: [],
		streaming: false,
		pendingMessages: false,
		triggeredTurns: 0,
		parentAborts: 0,
		driver,
		userMessages: [],
		runtime,
		loseOwnership: () => {
			const bound = hub.bind({
				instance: attachmentInstance,
				sessionId: "main",
				hasUI: true,
			});
			hub.detach(bound.attachment);
		},
		fire: async (name, event) => {
			if (name === "message_start") {
				await runtime.handleMessageStart(event as { message: unknown }, ctx);
			}
			for (const handler of handlers.get(name) ?? [])
				await handler(event as never, ctx);
		},
		openDecision: async () => {
			await harness.fire("session_start", { type: "session_start" });
			runtime.applyTransition(controller.lock(), undefined, {
				suppressNotify: true,
			});
			runtime.reconcileIdle();
			clock.fire(
				clock.records.findLastIndex(
					(record) => !record.cleared && record.delayMs === 10_000,
				),
			);
			for (let turn = 0; turn < 2000; turn += 1) {
				if (
					driver.awaitingResponse ||
					driver.current?.settled ||
					!controller.snapshot.decisionOpen
				)
					break;
				await new Promise<void>((resolve) => setTimeout(resolve, 1));
			}
			assert.ok(
				driver.awaitingResponse ||
					driver.current?.settled ||
					!controller.snapshot.decisionOpen,
			);
			assert.equal(
				harness.streaming,
				false,
				"private generation leaves parent idle",
			);
			assert.equal(
				sent.some((e) => e.message.customType === DECISION_MESSAGE_TYPE),
				false,
			);
		},
		settle: async (reply) => {
			driver.respond(reply);
			await drain(harness);
		},
		answer: (reason = "Done.", reasonType = "JOB_DONE", action = "unlock") => ({
			write: JSON.stringify(
				action === "continue"
					? { action, reason_content: reason }
					: stopClaim(
							reasonType,
							reason,
							reasonType === "WAIT_CALLBACK"
								? dependencyRef(driver, "ci")
								: undefined,
						),
			),
		}),
		answerInvalid: () => ({ write: "{}" }),
		unlock: async () => {
			const commandRuntime: MainCommandRuntime = {
				get controller() {
					return runtime.controller;
				},
				isCurrentMain: runtime.isCurrentMain,
				getTriggerStatus: runtime.getTriggerStatus,
				getMainClaim: runtime.getMainClaim,
				isCurrentMainClaim: runtime.isCurrentMainClaim,
				restartLockCycle: runtime.restartLockCycle,
				clearOperationalPendingWork: runtime.clearOperationalPendingWork,
				handleManualUnlock: runtime.handleManualUnlock,
				applyEffect: runtime.applyEffect,
				reconcileIdle: runtime.reconcileIdle,
			};
			await handleUnlock(pi, commandRuntime, "", ctx as never);
		},
	};
	harnesses.push(harness);
	return harness;
}

// Filesystem-backed child work needs event-loop turns, not synthetic parent lifecycle.
async function drain(harness: Harness): Promise<void> {
	for (let turn = 0; turn < 2000; turn += 1) {
		if (harness.driver.current?.settled || harness.driver.awaitingResponse) {
			if (harness.driver.current?.settled)
				await settlePrivateDecision(harness.driver);
			assert.equal(
				harness.sent.some(
					(row) => row.message.customType === DECISION_MESSAGE_TYPE,
				),
				false,
				"private prompts never enter parent messages",
			);
			const parentHistory = JSON.stringify([harness.sent, harness.entries]);
			assert.equal(parentHistory.includes("watchdog_result_file"), false);
			for (const fork of harness.driver.forkInputs)
				assert.equal(parentHistory.includes(fork.resultFile), false);
			return;
		}
		await new Promise<void>((resolve) => setTimeout(resolve, 1));
	}
	assert.fail(
		"private decision did not reach next response/review/terminal boundary",
	);
}

function latestPrivatePrompt(harness: Harness) {
	const pending = harness.driver.waiting.at(-1);
	assert.ok(pending);
	return pending.context.promptText;
}

function expectAdvocatePending(harness: Harness): void {
	assert.equal(harness.streaming, false);
	assert.equal(
		harness.driver.waiting.at(-1)?.child,
		harness.driver.children[0],
	);
}

async function openReconsideration(harness: Harness, reasonType = "JOB_DONE") {
	await harness.openDecision();
	await harness.settle(harness.answer("Original unlock claim.", reasonType));
	await harness.settle(auditorReply("reject"));
	expectAdvocatePending(harness);
	const inquiry = latestPrivatePrompt(harness);
	assert.match(inquiry, /proposed task is independent of signing/);
	assert.equal(harness.driver.children.length, 2);
	assert.equal(harness.driver.children[0]?.fileStates.at(-1), "{}");
	return inquiry;
}

for (const questionnaireAvailable of [false, true]) {
	test(`advisory input excludes private and unsafe data (questionnaire: ${questionnaireAvailable})`, async (t) => {
		let state: unknown;
		const counts = spyOnAdvice(t, (request) => {
			state = request.state;
			return classified("YES");
		});
		const h = createHarness({
			questionnaireAvailable,
			goal: "Check CI. Do not publish.",
		});
		h.branch.push(
			{
				id: "hidden-id",
				type: "message",
				message: {
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "hidden deliberation" },
						{
							type: "toolCall",
							name: "bash",
							arguments: { command: "private command" },
						},
						{ type: "text", text: "The build passed." },
					],
				},
			},
			{
				id: "secret",
				type: "message",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "token=forbidden" }],
				},
			},
		);
		await h.openDecision();
		await h.settle(h.answer("CI is pending.", "WAIT_USER"));
		assert.deepEqual(counts, { lookups: 1, calls: 1 });
		assert.deepEqual(state, {
			goal: ["Check CI. Do not publish."],
			replies: ["The build passed.", "[redacted]"],
		});
		const [marker, advisory, proposal] = latestPrivatePrompt(h)
			.trimEnd()
			.split("\n")
			.filter(Boolean)
			.reverse();
		assert.equal(JSON.parse(proposal).reason, "CI is pending.");
		assert.match(
			advisory,
			/^IMPORTANT: .*significant weight.*YES.*own verdict/,
		);
		assert.equal(
			marker,
			`<private_inquiry_result_file>${JSON.stringify(h.driver.forkInputs[1].resultFile)}</private_inquiry_result_file>`,
		);
		await h.unlock();
	});
}

test("absent, failed, unsafe and timed out advice leave the ordinary Auditor prompt intact", async (t) => {
	let original: string | undefined;
	for (const mode of [
		"absent",
		"failure",
		"unsafe",
		"timeout",
		"UNKNOWN",
		"TASK_COMPLETE",
		"malformed",
	]) {
		await t.test(mode, async (sub) => {
			const h = createHarness({
				goal: mode === "unsafe" ? "token=secret" : "Check the build.",
			});
			await h.openDecision();
			const deadline = new AbortController();
			if (mode === "timeout")
				sub.mock.method(AbortSignal, "timeout", () => deadline.signal);
			const counts = spyOnAdvice(
				sub,
				mode === "absent"
					? undefined
					: () => {
							if (mode === "timeout") {
								queueMicrotask(() => deadline.abort());
								return new Promise(() => {});
							}
							if (mode === "UNKNOWN" || mode === "TASK_COMPLETE")
								return classified(mode);
							if (mode === "malformed") return { answers: {} };
							throw new Error("private provider failure");
						},
			);
			await h.settle(h.answer());
			assert.equal(
				counts.calls,
				mode === "absent" || mode === "unsafe" ? 0 : 1,
			);
			const prompt = latestPrivatePrompt(h).replace(
				JSON.stringify(h.driver.forkInputs[1].resultFile),
				'"same-path"',
			);
			assert.doesNotMatch(prompt, /IMPORTANT|classifier|provider failure/);
			original ??= prompt;
			assert.equal(prompt, original);
			await h.settle(auditorReply("accept"));
			assert.equal(h.controller.snapshot.attempt, 0);
		});
	}
});

test("takeover while awaiting advice prevents late review and leaves the next audit independent", {
	timeout: 3000,
}, async (t) => {
	let resolve!: (result: unknown) => void;
	const delayed = new Promise<unknown>((done) => {
		resolve = done;
	});
	let start!: (signal: AbortSignal) => void;
	const started = new Promise<AbortSignal>((done) => {
		start = done;
	});
	const counts = spyOnAdvice(t, (_, { signal }) => {
		start(signal);
		return counts.calls === 1 ? delayed : classified("NO");
	});
	const h = createHarness({ goal: "Check CI." });
	await h.openDecision();
	h.driver.respond(h.answer());
	const signal = await started;
	await h.unlock();
	await settlePrivateDecision(h.driver);
	assert.equal(signal.aborted, true);
	const next = createHarness({ goal: "Wait for approval." });
	await next.openDecision();
	resolve(classified("YES"));
	await next.settle(next.answer());
	assert.equal(h.driver.children.length, 1);
	assert.equal(h.controller.snapshot.attempt, 0);
	assert.match(
		latestPrivatePrompt(next),
		/IMPORTANT: .*NO.*does not establish completion/,
	);
	assert.doesNotMatch(latestPrivatePrompt(next), /IMPORTANT: .*YES/);
	await next.unlock();
});

const ENABLED = { unlockReviewEnabled: true };
const DISABLED = { unlockReviewEnabled: false };

test("three disputed stops leave one human notice and no main continuation", async () => {
	const h = createHarness();
	await h.openDecision();
	for (const round of [1, 2, 3]) {
		await h.settle(h.answer(`GPG blocks signing ${round}`, "WAIT_USER"));
		assert.equal(h.driver.awaitingResponse, true);
		await h.settle(
			auditorReply("reject", `Shell 3.1 remains independent ${round}`),
		);
	}
	assert.equal(h.driver.forkInputs.length, 2);
	assert.equal(h.driver.awaitingResponse, false);
	assert.equal(h.controller.snapshot.locked, false);
	assert.equal(h.controller.snapshot.attempt, 0);

	assert.equal(h.sent.length, 0);
	const notices = h.entries.filter(
		(e) => e.type === "pi-continue-watchdog:stop-notice",
	);
	assert.equal(notices.length, 1);
	assert.match(JSON.stringify(notices), /unresolved/);
	assert.ok(
		!h.entries.some((e) => e.type === "pi-continue-watchdog:ai-unlock"),
	);
	assert.match(
		JSON.stringify(notices),
		/3\/3.*GPG blocks signing 3.*independent 3/,
	);
});

const auditorReply = (
	verdict: AuditVerdict["verdict"],
	reason = {
		accept: "The stated prerequisite covers all remaining steps.",
		reject: "The proposed task is independent of signing.",
		ask_only: "The reply requests a shipping decision in prose.",
		insufficient_evidence: "The latest verification result is not visible.",
	}[verdict],
) => ({
	write: JSON.stringify({ verdict, reason }),
});

for (const mode of [
	"concede",
	"defend",
	"callback",
	"disabled",
	"incomplete",
] as const) {
	test(`private audit handoff: ${mode}`, async (t) => {
		const counts = spyOnAdvice(t);
		t.after(() => {
			assert.deepEqual(counts, {
				lookups: mode === "disabled" ? 0 : 1,
				calls: 0,
			});
		});
		const h = createHarness({
			config:
				mode === "callback"
					? CALLBACK_ENABLED
					: mode === "disabled"
						? DISABLED
						: ENABLED,
		});
		await h.openDecision();
		await h.settle(h.answer("Waiting for GPG.", "WAIT_USER"));
		if (mode === "disabled") {
			assert.equal(h.driver.children.length, 1);
			assert.equal(h.controller.snapshot.locked, false);
			return;
		}
		if (mode === "incomplete") {
			await h.settle(auditorReply("insufficient_evidence"));
			assert.doesNotMatch(JSON.stringify(h.entries), /"kind":"unresolved"/);
			const result = await h.driver.current?.result;
			assert.equal(
				result?.kind === "decision-failed" && result.reviewFailure,
				"incomplete",
			);
			return;
		}
		await h.settle(auditorReply("reject"));
		if (mode === "concede") {
			await h.settle(
				h.answer("Update Shell lockfile only.", "WORK_REMAINS", "continue"),
			);
			assert.equal(h.sent.length, 1);
			assert.match(JSON.stringify(h.sent), /Update Shell lockfile only/);
			assert.doesNotMatch(
				JSON.stringify(h.sent),
				/proposed task is independent/,
			);
		} else {
			await h.settle(
				h.answer(
					"Rechecked the prerequisite.",
					mode === "callback" ? "WAIT_CALLBACK" : "WAIT_USER",
				),
			);
			await h.settle(auditorReply("accept"));
			assert.equal(h.triggeredTurns, 0, JSON.stringify(h.sent));
			assert.equal(
				h.controller.snapshot.callbackSuspended,
				mode === "callback",
			);
		}
		assert.equal(h.controller.snapshot.attempt, mode === "defend" ? 0 : 1);
		assert.equal(h.driver.children.length, 2);
		assert.ok(h.driver.children.every((child) => child.disposed));
	});
}

for (const phase of ["review", "reply"] as const) {
	test(`late private ${phase} submission cannot affect a replacement branch`, async () => {
		const h = createHarness();
		await h.openDecision();
		await h.settle(h.answer());
		if (phase === "reply") await h.settle(auditorReply("reject"));
		h.branch.push({
			id: "replacement",
			type: "message",
			message: {
				role: "user",
				content: [{ type: "text", text: "Changed scope." }],
				timestamp: 1,
			},
		});
		h.driver.respond(
			phase === "review"
				? auditorReply("accept")
				: h.answer("Stale action", "WORK_REMAINS", "continue"),
		);
		const result = await settlePrivateDecision(h.driver);
		assert.equal(result?.kind, "cancelled");
		assert.ok(h.driver.children.every((child) => child.disposed));
		assert.equal(h.sent.length, 0);
		assert.equal(h.controller.snapshot.attempt, 0);
		assert.equal(h.parentAborts, 0);
	});
	for (const cancel of ["manual", "takeover", "branch", "shutdown"] as const) {
		test(`cancel both private roles: ${phase} ${cancel}`, async () => {
			const h = createHarness();
			await h.openDecision();
			await h.settle(h.answer());
			if (phase === "reply") await h.settle(auditorReply("reject"));
			assert.equal(h.driver.children.length, 2);
			if (cancel === "manual") await h.unlock();
			else if (cancel === "takeover")
				await h.fire("input", {
					type: "input",
					source: "interactive",
					text: "Replacement",
				});
			else if (cancel === "shutdown") await h.runtime.shutdown();
			else {
				h.runtime.clearOperationalPendingWork();
				h.branch.splice(0);
			}
			await settlePrivateDecision(h.driver);
			assert.ok(
				h.driver.children.every((child) => child.disposed && child.aborted),
			);
			assert.equal(h.parentAborts, 0);
			assert.equal(h.sent.length, 0);
			assert.doesNotMatch(JSON.stringify(h.entries), /"kind":"unresolved"/);
		});
	}
}

test("an explicit user hold bypasses audit and overrides a proposed stop", async (t) => {
	const counts = spyOnAdvice(t);
	const h = createHarness();
	h.branch.push({
		id: "hold",
		type: "message",
		message: {
			role: "user",
			content: [{ type: "text", text: "Pause this work." }],
			timestamp: 1,
		},
	});
	await h.openDecision();
	await h.settle(h.answer());
	assert.equal(h.driver.children.length, 1);
	assert.equal(h.controller.snapshot.locked, false);
	assert.equal(counts.lookups, 0);
	assert.equal(h.triggeredTurns, 0);
	assert.match(
		JSON.stringify(
			h.entries.filter((e) => e.type === "pi-continue-watchdog:ai-unlock"),
		),
		/WAIT_USER/,
	);
});

test("continue candidates never start an Auditor", async (t) => {
	const counts = spyOnAdvice(t);
	const harness = createHarness({ config: ENABLED });
	await harness.openDecision();
	await harness.settle(harness.answer("work", "WORK_REMAINS", "continue"));
	assert.equal(counts.lookups, 0);
	assert.equal(harness.driver.children.length, 1);
	assert.equal(harness.controller.snapshot.attempt, 1);
});

test("manual unlock cancels only the Advocate before audit", async (t) => {
	const counts = spyOnAdvice(t);
	const harness = createHarness({ config: ENABLED });
	await harness.openDecision();
	const child = harness.driver.children[0];
	assert.ok(child);
	await harness.unlock();
	await settlePrivateDecision(harness.driver);
	assert.equal(counts.lookups, 0);
	assert.equal(child.aborted, true);
	assert.equal(child.disposed, true);
	assert.equal(harness.parentAborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.driver.children.length, 1);
	assert.equal(harness.triggeredTurns, 0);
});

test("invalid, aborted and terminal-error Advocate responses never start an Auditor", async (t) => {
	const counts = spyOnAdvice(t);
	const cases: Array<[string, DriverReply | undefined]> = [
		["invalid", undefined],
		[
			"aborted",
			{
				stopReason: "aborted",
			},
		],
		[
			"terminal error",
			{
				stopReason: "error",
			},
		],
	];
	for (const [label, message] of cases) {
		const harness = createHarness();
		await harness.openDecision();
		await harness.settle(message ?? harness.answerInvalid());
		assert.equal(counts.lookups, 0, label);
		assert.equal(harness.driver.children.length, 1, label);
		assert.equal(
			harness.entries.filter((e) => e.type === UNLOCK_REVIEW_ENTRY_TYPE).length,
			0,
			label,
		);
	}
});

test("detached audit settlement publishes user-ready only for accepted completion without new input", async () => {
	for (const verdict of ["accept", "insufficient_evidence"] as const) {
		const harness = createHarness();
		await harness.openDecision();
		await harness.settle(harness.answer());
		assert.equal(harness.hooks.includes("user-ready"), false);
		await harness.settle(auditorReply(verdict));
		assert.equal(harness.controller.snapshot.locked, false, verdict);
		assert.equal(
			harness.hooks.filter((name) => name === "user-ready").length,
			verdict === "accept" ? 1 : 0,
			verdict,
		);
	}
});

test("a supported review releases the original unlock through the existing path", async () => {
	const harness = createHarness({ config: ENABLED });
	await harness.openDecision();
	await harness.settle(harness.answer("All done.", "JOB_DONE"));
	await harness.settle(auditorReply("accept"));
	// Extra idle notifications cannot duplicate committed candidate.
	harness.streaming = false;
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(harness.driver.children[1]?.prompts.length, 1);
	assert.equal(
		harness.entries.filter((e) => e.type === "pi-continue-watchdog:ai-unlock")
			.length,
		1,
	);
	assert.equal(harness.controller.snapshot.locked, false);
	const reviewRecord = harness.entries.find(
		(e) => e.type === UNLOCK_REVIEW_ENTRY_TYPE,
	);
	assert.ok(reviewRecord);
	assert.equal(
		(reviewRecord.data as { outcome?: string }).outcome,
		"supported",
	);
});

test("an Auditor provider error or abort never approves a stop or reopens the Advocate", async () => {
	for (const stopReason of ["error", "aborted"] as const) {
		const h = createHarness();
		await h.openDecision();
		await h.settle(h.answer());
		await h.settle({ ...auditorReply("accept"), stopReason });
		await h.fire("agent_settled", { type: "agent_settled" });
		const result = await h.driver.current?.result;
		assert.equal(
			result?.kind === "decision-failed" && result.reviewFailure,
			"incomplete",
		);
		assert.equal(h.driver.children[0]?.prompts.length, 1);
		assert.equal(h.controller.snapshot.attempt, 0);
		const pauses = h.entries.filter(
			(e) => e.type === "pi-continue-watchdog:ai-unlock",
		);
		assert.equal(pauses.length, 1);
		assert.match(JSON.stringify(pauses), /WATCHDOG_RECOVERY.*review-no-answer/);
		const record = h.entries.find(
			(e) => e.type === UNLOCK_REVIEW_ENTRY_TYPE,
		)?.data;
		assert.partialDeepStrictEqual(record, {
			outcome: "incomplete",
			incompleteStage: "submitted",
			cycleRejections: 0,
			round: 1,
		});
		assert.equal(h.hooks.includes("user-ready"), false);
	}
});

test("a challenged unlock keeps the same Advocate and never republishes the old candidate", async () => {
	const harness = createHarness({
		config: ENABLED,
		questionnaireAvailable: true,
	});
	await harness.openDecision();
	assert.match(
		latestPrivatePrompt(harness),
		/statement without a question mark/,
	);
	await harness.settle(harness.answer("Done.", "JOB_DONE"));
	await harness.settle(auditorReply("reject"));
	// Outer operation remains pending across same-child reconsideration.
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.decisionOpen, true);
	// The challenged candidate never published a quiet unlock status entry.
	assert.equal(
		harness.entries.filter((e) => e.type === "pi-continue-watchdog:ai-unlock")
			.length,
		0,
	);
	const reviewRecord = harness.entries.find(
		(e) => e.type === UNLOCK_REVIEW_ENTRY_TYPE,
	);
	assert.ok(reviewRecord);
	assert.equal(
		(reviewRecord.data as { outcome?: string }).outcome,
		"challenged",
	);
	const reconsiderPrompt = latestPrivatePrompt(harness);
	assert.match(reconsiderPrompt, /rejected/i);
	assert.match(reconsiderPrompt, /"ask_only": true/);
	assert.doesNotMatch(reconsiderPrompt, /submit exactly one cw call/i);
	assert.match(reconsiderPrompt, /DONE[\s\S]*CONTINUE[\s\S]*BLOCKED/);
	assert.doesNotMatch(reconsiderPrompt, /JOB_DONE|WAIT_CALLBACK|reason_type/);
	assert.equal(harness.driver.children.length, 2);
	assert.equal(harness.driver.children[0]?.prompts.length, 2);
	assert.equal(harness.driver.children[0]?.fileStates.at(-1), "{}");
});

test("whole-retirement gate: non-task challenge rescues a read-only verification", async (t) => {
	for (const enabled of [true, false]) {
		const harness = createHarness({
			config: { unlockReviewEnabled: enabled },
		});
		await harness.openDecision();
		await harness.settle(
			harness.answer("The hosted release check is blocked.", "JOB_BLOCKED"),
		);

		if (enabled) {
			await harness.settle(
				auditorReply("reject", "The known run status is still readable."),
			);
			expectAdvocatePending(harness);
			await harness.settle(
				harness.answer(
					"Read the already known GitHub run status.",
					"VERIFYING",
					"continue",
				),
			);
		}
		const calls = harness.driver.children[1]?.prompts.length ?? 0;
		assert.equal(calls, enabled ? 1 : 0);
		assert.equal(harness.triggeredTurns, enabled ? 1 : 0);
		assert.equal(harness.controller.snapshot.attempt, enabled ? 1 : 0);
		assert.equal(harness.controller.snapshot.locked, enabled);
		assert.equal(
			harness.entries.some(
				({ type }) => type === "pi-continue-watchdog:ai-unlock",
			),
			!enabled,
		);
		t.diagnostic(
			JSON.stringify({
				enabled,
				calls,
				turns: harness.triggeredTurns,
				locked: harness.controller.snapshot.locked,
			}),
		);
	}
});

test("a revised stop waits for the same Auditor and commits only after acceptance", async () => {
	const h = createHarness();
	await openReconsideration(h);
	await h.settle(h.answer("Rechecked all deliverables.", "JOB_DONE"));
	assert.equal(h.controller.snapshot.locked, true);
	assert.equal(h.driver.children.length, 2);
	assert.equal(h.driver.waiting.at(-1)?.child, h.driver.children[1]);
	assert.deepEqual(h.driver.children[1]?.fileStates, ["{}", "{}"]);
	assert.match(latestPrivatePrompt(h), /Rechecked all deliverables/);
	assert.equal(
		h.entries.some((e) => e.type === "pi-continue-watchdog:ai-unlock"),
		false,
	);
	await h.settle(auditorReply("accept"));
	await h.fire("agent_settled", { type: "agent_settled" });
	assert.equal(h.controller.snapshot.locked, false);
	const unlocks = h.entries.filter(
		(e) => e.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(unlocks.length, 1);
	assert.match(JSON.stringify(unlocks), /Rechecked all deliverables/);
	assert.doesNotMatch(JSON.stringify(unlocks), /Original unlock claim/);
});

const CALLBACK_ENABLED = {
	...ENABLED,
	reasonTypes: ["JOB_DONE", "WAIT_USER", "JOB_BLOCKED", "WAIT_CALLBACK"],
} as const;

for (const cause of ["abstain", "invalid"] as const) {
	test(`incomplete audit preserves host boundaries: ${cause}`, async () => {
		for (const reason of [
			"WAIT_USER",
			"JOB_BLOCKED",
			"WAIT_CALLBACK",
			"JOB_DONE",
		]) {
			const h = createHarness({ config: CALLBACK_ENABLED });
			await h.openDecision();
			await h.settle(
				h.answer(
					reason === "WAIT_USER" ? "Waiting for GPG unlock." : "Check CI.",
					reason,
				),
			);
			if (cause === "abstain")
				await h.settle(auditorReply("insufficient_evidence"));
			else for (let i = 0; i < 3; i++) await h.settle(h.answerInvalid());
			assert.equal(
				h.controller.snapshot.callbackSuspended,
				reason === "WAIT_CALLBACK",
				reason,
			);
			assert.equal(h.triggeredTurns, reason === "JOB_DONE" ? 1 : 0, reason);
			assert.equal(
				h.controller.snapshot.totalAttempt,
				reason === "JOB_DONE" || reason === "WAIT_CALLBACK" ? 1 : 0,
				reason,
			);
			assert.equal(
				h.controller.snapshot.primaryAttempt,
				reason === "WAIT_CALLBACK" ? 1 : 0,
				reason,
			);
			assert.doesNotMatch(
				JSON.stringify(h.sent),
				/retry signing|private-format/i,
			);
		}
	});
}

test("an Auditor cannot order a continuation or approve with a missing reason", async () => {
	const h = createHarness();
	await openReconsideration(h);
	await h.settle(h.answer("Still waiting for signing.", "WAIT_USER"));
	await h.settle({
		write: JSON.stringify({
			verdict: "continue",
			reason: "Publish immediately.",
		}),
	});
	await h.settle(auditorReply("accept", " "));
	assert.equal(h.driver.waiting.at(-1)?.child, h.driver.children[1]);
	assert.equal(h.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(h.controller.snapshot.locked, true);
	await h.settle(
		auditorReply("insufficient_evidence", "Signing status is not visible."),
	);
	assert.deepEqual(
		h.driver.children.map((child) => child.prompts.length),
		[2, 4],
	);
	assert.equal(h.triggeredTurns, 0);
	const unlocks = h.entries.filter(
		(e) => e.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(unlocks.length, 1);
	assert.match(JSON.stringify(unlocks), /WAIT_USER.*Still waiting for signing/);
	assert.doesNotMatch(
		JSON.stringify([h.sent, h.entries]),
		/Publish immediately/,
	);
	const reviews = h.entries.filter((e) => e.type === UNLOCK_REVIEW_ENTRY_TYPE);
	assert.equal(reviews.length, 2);
	assert.match(JSON.stringify(reviews[1].data), /"outcome":"abstained"/);
});

test("private audit preserves configured stop reasons", async () => {
	const h = createHarness({
		config: { reasonTypes: ["CUSTOM_STOP"] },
	});
	await h.openDecision();
	await h.settle(h.answer("Approved scope delivered.", "CUSTOM_STOP"));
	await h.settle(auditorReply("accept"));
	assert.equal(h.controller.snapshot.locked, false);
	assert.match(JSON.stringify(h.entries), /CUSTOM_STOP/);
	assert.equal(h.triggeredTurns, 0);
});

test("reviewed callback candidates commit one suspension, never an unlock", async () => {
	for (const result of [
		auditorReply("accept"),
		{ throw: new Error("Auditor unavailable") },
	]) {
		const harness = createHarness({ config: CALLBACK_ENABLED });
		await harness.openDecision();
		await harness.settle(
			harness.answer("Waiting for the child.", "WAIT_CALLBACK"),
		);
		await harness.settle(result);
		await harness.fire("agent_settled", { type: "agent_settled" });

		assert.equal(harness.driver.children[1]?.prompts.length, 1);
		assert.equal(harness.controller.snapshot.locked, true);
		assert.equal(harness.controller.snapshot.callbackSuspended, true);
		assert.equal(harness.controller.snapshot.attempt, 1);
	}
});

test("rejected callback: only the final replacement decides the charge", async () => {
	for (const [replacement, locked, attempt, action] of [
		["JOB_DONE", false, 0, "unlock"],
		["WAIT_CALLBACK", true, 1, "unlock"],
		["WORK_REMAINS", true, 1, "continue"],
	] as const) {
		const harness = createHarness({ config: CALLBACK_ENABLED });
		await harness.openDecision();
		await harness.settle(
			harness.answer("Waiting for the child.", "WAIT_CALLBACK"),
		);
		await harness.settle(auditorReply("reject"));
		// Proposing/reviewing spent nothing and did not suspend.
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.controller.snapshot.callbackSuspended, false);
		expectAdvocatePending(harness);
		await harness.settle(harness.answer("Reconsidered.", replacement, action));
		if (action === "unlock") await harness.settle(auditorReply("accept"));
		await harness.fire("agent_settled", { type: "agent_settled" });

		assert.equal(
			harness.driver.children[1]?.prompts.length,
			action === "unlock" ? 2 : 1,
			replacement,
		);
		assert.equal(harness.controller.snapshot.locked, locked, replacement);
		assert.equal(harness.controller.snapshot.attempt, attempt, replacement);
		assert.equal(
			harness.controller.snapshot.callbackSuspended,
			replacement === "WAIT_CALLBACK",
			replacement,
		);
	}
});

test("disabled review and corrected responses commit callback without extra charges", async () => {
	const disabled = createHarness({
		config: { ...CALLBACK_ENABLED, unlockReviewEnabled: false },
	});
	await disabled.openDecision();
	await disabled.settle(disabled.answer("Waiting.", "WAIT_CALLBACK"));

	assert.equal(disabled.driver.children.length, 1);
	assert.equal(disabled.controller.snapshot.callbackSuspended, true);
	assert.equal(disabled.controller.snapshot.attempt, 1);

	// An invalid first response is corrected; only the final callback charges.
	const corrected = createHarness({
		config: CALLBACK_ENABLED,
	});
	await corrected.openDecision();
	await corrected.settle(corrected.answerInvalid());

	assert.equal(corrected.controller.snapshot.attempt, 0);
	assert.equal(corrected.controller.snapshot.callbackSuspended, false);
	expectAdvocatePending(corrected);
	await corrected.settle(corrected.answer("Waiting.", "WAIT_CALLBACK"));
	await corrected.settle(auditorReply("accept"));
	await corrected.fire("agent_settled", { type: "agent_settled" });

	assert.equal(corrected.controller.snapshot.callbackSuspended, true);
	assert.equal(corrected.controller.snapshot.attempt, 1);
	assert.equal(corrected.controller.snapshot.invalidDecisionAttempts, 0);
});

test("callback work during an in-flight callback review retires the candidate", async () => {
	const harness = createHarness({
		config: CALLBACK_ENABLED,
	});
	await harness.openDecision();
	await harness.settle(harness.answer("Waiting.", "WAIT_CALLBACK"));
	assert.equal(harness.driver.children[1]?.prompts.length, 1);
	// Actual callback work starts while the review is still pending.
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "user",
			content: [{ type: "text", text: "New intercom message above." }],
			timestamp: Date.now(),
		},
	});
	await settlePrivateDecision(harness.driver);
	harness.streaming = false;
	await harness.fire("agent_settled", { type: "agent_settled" });

	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(
		harness.entries.filter((e) => e.type === "pi-continue-watchdog:ai-unlock")
			.length,
		0,
	);
});

for (const cancel of ["manual", "restart"] as const) {
	test(`late Auditor result after ${cancel} cannot publish or relock`, async () => {
		const h = createHarness();
		await h.openDecision();
		await h.settle(h.answer());
		const signal = h.driver.current?.options.signal;
		assert.ok(signal);
		assert.equal(signal.aborted, false);
		let release!: () => void;
		const hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		h.driver.respond({ ...auditorReply("accept"), hold });
		await Promise.resolve();
		try {
			if (cancel === "manual") await h.unlock();
			else h.runtime.restartLockCycle();
			assert.equal(signal.aborted, true);
		} finally {
			release();
		}
		await settlePrivateDecision(h.driver);
		await h.fire("agent_settled", { type: "agent_settled" });
		assert.equal(h.controller.snapshot.locked, cancel === "restart");
		assert.ok(
			h.driver.children.every((child) => child.aborted && child.disposed),
		);
		assert.equal(
			h.entries.some(
				(e) =>
					e.type === UNLOCK_REVIEW_ENTRY_TYPE ||
					e.type === "pi-continue-watchdog:ai-unlock",
			),
			false,
		);
		assert.equal(h.controller.snapshot.attempt, 0);
		assert.equal(h.parentAborts, 0);
	});
}

test("interactive input during idle pending-review retires the decision and proceeds normally (F1)", async () => {
	const harness = createHarness({ config: ENABLED });
	await harness.openDecision();
	await harness.settle(harness.answer());
	await Promise.resolve();
	assert.equal(harness.driver.children[1]?.prompts.length, 1);
	// Private work never made parent busy.
	assert.equal(harness.streaming, false);
	// A genuine interactive input must not be captured-and-stranded: the
	// pending review is aborted, the stale unlock candidate retires, and
	// the input proceeds as a normal fresh user turn (no `handled`).
	const signal = harness.driver.current?.options.signal;
	assert.ok(signal);
	await harness.fire("input", {
		type: "input",
		source: "interactive",
		text: "New user task; resume now",
	});
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(signal.aborted, true, "review must be aborted by takeover");
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	// The input itself was allowed to proceed: no capture-and-hold means the
	// runtime did not claim ownership of the user turn. We assert the same
	// observable signal: no synthetic reissue is needed because the input was
	// never swallowed.
	assert.equal(
		harness.userMessages.length,
		0,
		"input should not be captured for reissue",
	);
	// Late review resolution is inert: no unlock, no relock, no second inquiry.
	await settlePrivateDecision(harness.driver);
	await harness.fire("agent_settled", { type: "agent_settled" });

	assert.equal(
		harness.entries.filter((e) => e.type === "pi-continue-watchdog:ai-unlock")
			.length,
		0,
	);
});

test("reentrant buildContextEntries cancellation prevents stale review start (F2)", async () => {
	// Snapshot-boundary manual unlock retires private source before review starts.
	let armed = false;
	let canceled = false;
	const harness = createHarness({
		config: ENABLED,
		questionnaireAvailable: true,
		hooks: {
			onContext: (h) => {
				if (armed && !canceled) {
					canceled = true;
					void h.unlock();
				}
			},
		},
	});
	armed = true;
	await harness.openDecision();
	assert.equal(canceled, true);
	assert.equal(
		harness.driver.children.length,
		0,
		"no review request may start after the snapshot-boundary cancellation",
	);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(
		harness.entries.filter((e) => e.type === "pi-continue-watchdog:ai-unlock")
			.length,
		0,
	);
});

for (const verdict of ["reject", "insufficient_evidence", "accept"] as const) {
	test(`stale ${verdict} cannot open work on a reentrantly replaced lock cycle (F2)`, async () => {
		let fired = false;
		const harness = createHarness({
			hooks: {
				onAppend(type, _data, h) {
					if (!fired && type === UNLOCK_REVIEW_ENTRY_TYPE) {
						fired = true;
						h.runtime.restartLockCycle();
					}
				},
			},
		});
		await harness.openDecision();
		await harness.settle(harness.answer());
		await harness.settle(auditorReply(verdict));
		assert.equal(fired, true);
		assert.equal(harness.controller.snapshot.decisionOpen, false);
		assert.equal(harness.controller.snapshot.locked, true);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.driver.children.length, 2);
		assert.equal(harness.driver.children[0]?.prompts.length, 1);
		assert.equal(harness.driver.children[0]?.aborted, true);
		assert.equal(harness.triggeredTurns, 0);
		assert.equal(
			harness.entries.some(
				(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
			),
			false,
		);
	});
}

test("reconsideration keeps the task contract without exposing configured reasons (F9)", async () => {
	const reasonTypes = ["CUSTOM_JOB_DONE_X7"];
	const continueReasonTypes = ["CUSTOM_WORK_REMAINS_X7"];
	const harness = createHarness({
		config: { unlockReviewEnabled: true, reasonTypes, continueReasonTypes },
	});
	const reconsideration = await openReconsideration(
		harness,
		"CUSTOM_JOB_DONE_X7",
	);
	const child = harness.driver.children[0];
	assert.ok(child);
	const input = harness.driver.forkInputs[0];
	assert.ok(input);
	assert.equal(child.prompts.length, 2);
	assert.ok(
		reconsideration.startsWith(
			buildDecisionFilePrompt(
				"Decide now.",
				reasonTypes,
				continueReasonTypes,
				input.resultFile,
				false,
				true,
			),
		),
	);
	for (const pattern of [
		/rejected/i,
		/BLOCKED/,
		/CONTINUE/,
		/assessment/i,
		/reason_content/i,
		/opinion, not authorization/,
		/write/i,
	])
		assert.match(reconsideration, pattern);
	assert.doesNotMatch(reconsideration, /cw function|structured_output/);
	await harness.settle(harness.answerInvalid());
	const correction = latestPrivatePrompt(harness);
	assert.match(correction, /failed validation/i);
	for (const prompt of [child.prompts[0], reconsideration, correction]) {
		assert.doesNotMatch(
			prompt,
			/CUSTOM_JOB_DONE_X7|CUSTOM_WORK_REMAINS_X7|WAIT_CALLBACK|reason_type/,
		);
		assert.match(prompt, /DONE: Which requested results/);
		assert.match(prompt, /CONTINUE: Identify actionable unfinished work/);
		assert.match(prompt, /concrete authorized starting point/);
		assert.match(prompt, /For ordinary work, do not limit the main agent/);
		assert.match(prompt, /BLOCKED: What prerequisite prevents progress/);
		assert.match(
			prompt,
			/Only a dependency blocker can include dependency_ref/,
		);
		assert.match(prompt, /Only CONTINUE accepts a boolean ask_only/);
	}
	assert.ok(correction.includes(JSON.stringify(input.resultFile)));
	assert.match(child.prompts[1] ?? "", /rejected/i);
	assert.equal(harness.driver.children.length, 2);
	await harness.settle(harness.answer("Still complete.", "CUSTOM_JOB_DONE_X7"));
	await harness.settle(auditorReply("accept"));
	assert.equal(harness.driver.children[1]?.prompts.length, 2);
	assert.equal(harness.controller.snapshot.locked, false);
});

for (const consumed of [0, 1, 2]) {
	for (const external of ["pending-messages", "parent-work"] as const) {
		test(`F3-B1: ${external} after ${consumed} invalid replacements cancels exact child`, async () => {
			const harness = createHarness();
			await openReconsideration(harness);
			for (let count = 0; count < consumed; count += 1)
				await harness.settle(harness.answerInvalid());
			assert.equal(
				harness.controller.snapshot.invalidDecisionAttempts,
				consumed,
			);
			const child = harness.driver.children[0];
			assert.ok(child);
			if (external === "pending-messages") harness.pendingMessages = true;
			else {
				harness.streaming = true;
				await harness.fire("agent_start", { type: "agent_start" });
			}
			// A late valid file must lose authority when real work appears.
			await harness.settle(harness.answer("Late result."));

			assert.equal(child.aborted, true);
			assert.equal(child.disposed, true);
			assert.equal((await harness.driver.current?.result)?.kind, "cancelled");
			assert.equal(harness.controller.snapshot.attempt, 0);
			assert.equal(harness.controller.snapshot.locked, true);
			assert.equal(harness.driver.children[1]?.prompts.length, 1);
			assert.equal(harness.driver.children.length, 2);
			assert.equal(
				harness.entries.some(
					(e) => e.type === "pi-continue-watchdog:ai-unlock",
				),
				false,
			);
		});
	}
}

test("F3-B1: reconsideration consumes three invalid files, never a fourth or superseded unlock", async () => {
	const harness = createHarness();
	await openReconsideration(harness);
	for (let count = 1; count <= 3; count += 1) {
		await harness.settle(harness.answerInvalid());
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, count);
		assert.equal(harness.controller.snapshot.decisionFailed, count === 3);
	}
	const child = harness.driver.children[0];
	assert.ok(child);
	assert.equal(
		child.prompts.length,
		4,
		"one initial plus three reconsideration responses",
	);
	assert.deepEqual(child.fileStates, ["{}", "{}", "{}", "{}"]);
	assert.match(child.prompts[2] ?? "", /failed validation/i);
	assert.doesNotMatch(child.prompts[2] ?? "", /cw function/);
	assert.equal(harness.driver.children.length, 2);
	assert.equal(harness.driver.children[1]?.prompts.length, 1);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal((await harness.driver.current?.result)?.kind, "decision-failed");
	assert.equal(harness.driver.current?.options.isCurrent(), false);
	assert.equal(child.disposed, true);
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(child.prompts.length, 4);
	assert.equal(
		harness.entries.some((e) => e.type === "pi-continue-watchdog:ai-unlock"),
		false,
	);
});

for (const action of ["unlock", "continue"] as const) {
	for (const consumed of [0, 2]) {
		test(`F3-B2: publication-only BUSY preserves valid ${action} after ${consumed} invalid responses once on genuine idle`, async () => {
			let armed = false;
			const harness = createHarness({
				config: ENABLED,

				hooks: {
					onBranch: (h) => {
						if (
							!armed &&
							h.driver.current?.settled &&
							h.controller.snapshot.decisionOpen
						) {
							armed = true;
							h.pendingMessages = true;
						}
					},
				},
			});
			await openReconsideration(harness);
			for (let count = 0; count < consumed; count += 1) {
				expectAdvocatePending(harness);
				await harness.settle(harness.answerInvalid());
			}
			expectAdvocatePending(harness);
			await harness.settle(
				harness.answer(
					"Already validated replacement.",
					action === "unlock" ? "JOB_DONE" : "WORK_REMAINS",
					action,
				),
			);

			if (action === "unlock") await harness.settle(auditorReply("accept"));
			assert.equal(armed, true);
			const terminal = await harness.driver.current?.result;
			assert.equal(
				terminal?.kind,
				"decision",
				"BUSY occurred after private result settled",
			);
			assert.equal(harness.driver.children.length, 2);
			const inquiriesBefore = harness.driver.children.flatMap(
				(child) => child.prompts,
			).length;
			const triggeredBefore = harness.triggeredTurns;
			assert.equal(
				inquiriesBefore,
				3 + consumed + (action === "unlock" ? 1 : 0),
			);
			assert.equal(
				harness.controller.snapshot.invalidDecisionAttempts,
				consumed,
			);
			assert.equal(harness.controller.snapshot.locked, true);
			assert.equal(
				harness.controller.snapshot.attempt,
				0,
				"no charge while waiting for publication",
			);
			assert.equal(
				harness.entries.some(
					(e) => e.type === "pi-continue-watchdog:ai-unlock",
				),
				false,
			);
			// Repeated BUSY settle is inert; clearing queue alone cannot publish.
			await harness.fire("agent_settled", { type: "agent_settled" });
			harness.pendingMessages = false;
			harness.runtime.reconcileIdle();

			assert.equal(harness.controller.snapshot.attempt, 0);
			assert.equal(harness.controller.snapshot.locked, true);
			await harness.fire("agent_settled", { type: "agent_settled" });

			assert.equal(harness.controller.snapshot.locked, action === "continue");
			assert.equal(
				harness.controller.snapshot.attempt,
				action === "continue" ? 1 : 0,
			);
			assert.equal(
				harness.triggeredTurns,
				triggeredBefore + (action === "continue" ? 1 : 0),
			);
			assert.equal(
				harness.driver.children.flatMap((child) => child.prompts).length,
				inquiriesBefore,
			);
			assert.equal(
				harness.entries.filter(
					(e) => e.type === "pi-continue-watchdog:ai-unlock",
				).length,
				action === "unlock" ? 1 : 0,
			);
			assert.equal(
				harness.sent.filter(
					(e) =>
						e.message.customType === DECISION_FOLD_MESSAGE_TYPE &&
						(e.message.details as { watchdogOutcome?: string })
							.watchdogOutcome === action,
				).length,
				1,
			);
			assert.equal(
				harness.driver.children[1]?.prompts.length,
				action === "unlock" ? 2 : 1,
			);
			const sentAfterPublication = harness.sent.length;
			await harness.fire("agent_settled", { type: "agent_settled" });
			await harness.fire("agent_settled", { type: "agent_settled" });
			assert.equal(
				harness.sent.length,
				sentAfterPublication,
				"no duplicate publication",
			);
			assert.equal(
				harness.controller.snapshot.attempt,
				action === "continue" ? 1 : 0,
			);
		});
	}
}

for (const cancel of [
	"manual",
	"restart",
	"takeover",
	"abort",
	"branch-retirement",
	"session-shutdown",
	"ownership",
] as const) {
	test(`F3-B2: ${cancel} in BUSY gap discards accepted pending plan`, async () => {
		let armed = false;
		let busy = false;
		const harness = createHarness({
			hooks: {
				onBranch: (h) => {
					if (
						armed &&
						h.driver.current?.settled &&
						h.controller.snapshot.decisionOpen
					) {
						busy = true;
						h.pendingMessages = true;
					}
				},
			},
		});
		await openReconsideration(harness);
		expectAdvocatePending(harness);
		armed = true;
		await harness.settle(
			harness.answer("Original pending work.", "WORK_REMAINS", "continue"),
		);
		assert.equal(busy, true, "accepted result crossed BUSY boundary");
		assert.equal((await harness.driver.current?.result)?.kind, "decision");
		assert.equal(harness.controller.snapshot.attempt, 0);
		if (cancel === "manual") await harness.unlock();
		else if (cancel === "restart") harness.runtime.restartLockCycle();
		else if (cancel === "abort") {
			harness.controller.unlock();
			harness.runtime.clearOperationalPendingWork();
		} else if (cancel === "branch-retirement") {
			// Same retirement seam used by lifecycle replacement, not native branch integration.
			harness.runtime.clearOperationalPendingWork();
			harness.branch.splice(0);
		} else if (cancel === "session-shutdown") await harness.runtime.shutdown();
		else if (cancel === "ownership") harness.loseOwnership();
		else
			await harness.fire("input", {
				type: "input",
				source: "interactive",
				text: "New task",
			});
		harness.pendingMessages = false;
		await harness.fire("agent_settled", { type: "agent_settled" });

		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(
			harness.sent.some(
				(e) =>
					e.message.customType === DECISION_FOLD_MESSAGE_TYPE &&
					(e.message.details as { watchdogOutcome?: string })
						.watchdogOutcome === "continue",
			),
			false,
		);
		assert.equal(
			harness.entries.some((e) => e.type === "pi-continue-watchdog:ai-unlock"),
			false,
		);
		assert.equal(harness.driver.children[1]?.prompts.length, 1);
	});
}

test("F3-B2 postcommit: UI BUSY retains accepted continuation until real idle", async () => {
	let fired = false;
	const harness = createHarness({
		hooks: {
			onRender: (h) => {
				if (!fired && h.controller.snapshot.attempt === 1) {
					fired = true;
					h.pendingMessages = true;
				}
			},
		},
	});
	await openReconsideration(harness);
	expectAdvocatePending(harness);
	const original = harness.entries.find(
		(entry) => entry.type === "pi-continue-watchdog:private-decision",
	);
	assert.ok(original);
	await harness.settle(
		harness.answer(
			"Preserve accepted continuation.",
			"WORK_REMAINS",
			"continue",
		),
	);
	assert.equal(
		fired,
		true,
		"BUSY introduced only after valid private result commit",
	);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(
		harness.driver.children.map((child) => child.prompts.length),
		[2, 1],
	);
	assert.equal(
		harness.sent.some(
			(e) =>
				(e.message.details as { watchdogOutcome?: string }).watchdogOutcome ===
				"continue",
		),
		false,
	);
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(harness.controller.snapshot.attempt, 0);
	harness.pendingMessages = false;
	await harness.fire("agent_settled", { type: "agent_settled" });

	const continuations = harness.sent.filter(
		(e) =>
			(e.message.details as { watchdogOutcome?: string }).watchdogOutcome ===
			"continue",
	);
	assert.equal(continuations.length, 1);
	assert.ok(continuations[0]);
	assert.equal(
		(continuations[0].message.details as { inquiryId?: string }).inquiryId,
		(original.data as { exchangeId: string }).exchangeId,
	);
	assert.equal(harness.controller.snapshot.attempt, 1);
	const sent = harness.sent.length;
	await harness.fire("agent_settled", { type: "agent_settled" });
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(harness.sent.length, sent);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.deepEqual(
		harness.driver.children.map((child) => child.prompts.length),
		[2, 1],
	);
});

test("F3-B2 postcommit: a second readiness race refunds reapply without replacing intent", async () => {
	let uiBusy = false;
	let branchBusy = false;
	let armed = false;
	const harness = createHarness({
		hooks: {
			onRender: (h) => {
				if (!uiBusy && h.controller.snapshot.attempt === 1) {
					uiBusy = true;
					h.pendingMessages = true;
				}
			},
			onBranch: (h) => {
				if (armed && !branchBusy && h.controller.snapshot.attempt === 1) {
					branchBusy = true;
					h.pendingMessages = true;
				}
			},
		},
	});
	await openReconsideration(harness);
	expectAdvocatePending(harness);
	await harness.settle(
		harness.answer("Same intent.", "WORK_REMAINS", "continue"),
	);
	armed = true;
	harness.pendingMessages = false;
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(branchBusy, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	harness.pendingMessages = false;
	await harness.fire("agent_settled", { type: "agent_settled" });
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(
		harness.sent.filter(
			(e) =>
				(e.message.details as { watchdogOutcome?: string }).watchdogOutcome ===
				"continue",
		).length,
		1,
	);
	assert.deepEqual(
		harness.driver.children.map((child) => child.prompts.length),
		[2, 1],
	);
});

test("F3-B2 postcommit: unchanged process fence false-confirm retains accepted continuation", async () => {
	let harness: Harness;
	let held = false;
	let confirmedAfterCommit = 0;
	const fence = { domainEpoch: "fixture", activityGeneration: 0n };
	const domain: ProcessDomainCoordinator = {
		isRootProcess: true,
		snapshot: {
			domainId: "fixture",
			...fence,
			fence,
			busyParticipants: 0,
			allIdle: true,
		},
		attach: async () => {},
		reportIdle: async () => {},
		detach: async () => {},
		subscribe: () => () => {},
		confirm: async () => {
			if (harness?.controller.snapshot.attempt === 1 && !held) {
				held = true;
				confirmedAfterCommit += 1;
				return false;
			}
			return true;
		},
	};
	harness = createHarness({
		processDomain: domain,
	});
	await openReconsideration(harness);
	expectAdvocatePending(harness);
	await harness.settle(
		harness.answer("Await confirmation.", "WORK_REMAINS", "continue"),
	);
	assert.equal(confirmedAfterCommit, 1);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(
		harness.sent.some(
			(e) =>
				(e.message.details as { watchdogOutcome?: string }).watchdogOutcome ===
				"continue",
		),
		false,
	);
	await harness.fire("agent_settled", { type: "agent_settled" });
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(
		harness.sent.filter(
			(e) =>
				(e.message.details as { watchdogOutcome?: string }).watchdogOutcome ===
				"continue",
		).length,
		1,
	);
	assert.deepEqual(
		harness.driver.children.map((child) => child.prompts.length),
		[2, 1],
	);
});

for (const cancel of [
	"manual",
	"restart-ABA",
	"takeover",
	"branch-retirement",
	"session-shutdown",
	"ownership",
] as const) {
	test(`F3-B2 postcommit: ${cancel} discards unsent accepted intent`, async () => {
		let fired = false;
		const harness = createHarness({
			hooks: {
				onRender: (h) => {
					if (!fired && h.controller.snapshot.attempt === 1) {
						fired = true;
						h.pendingMessages = true;
					}
				},
			},
		});
		await openReconsideration(harness);
		expectAdvocatePending(harness);
		await harness.settle(
			harness.answer(
				"Must not survive replacement.",
				"WORK_REMAINS",
				"continue",
			),
		);
		assert.equal(fired, true);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.controller.snapshot.primaryAttempt, 0);
		assert.equal(harness.controller.snapshot.totalAttempt, 0);
		if (cancel === "manual") await harness.unlock();
		else if (cancel === "restart-ABA") {
			harness.runtime.restartLockCycle();
			// Same numeric accepted count, but different lock cycle/provenance.
			const opened = harness.controller
				.beginDecision(0)
				.effects.find((effect) => effect.kind === "openDecisionWindow");
			assert.ok(opened?.kind === "openDecisionWindow");
			harness.controller.recordValidContinue(opened.decisionId);
			harness.controller.rollbackValidContinue("primary", 1, 1);
		} else if (cancel === "takeover")
			await harness.fire("input", { source: "rpc", text: "New task" });
		else if (cancel === "branch-retirement") {
			harness.runtime.clearOperationalPendingWork();
			harness.branch.splice(0);
		} else if (cancel === "session-shutdown") await harness.runtime.shutdown();
		else harness.loseOwnership();
		harness.pendingMessages = false;
		await harness.fire("agent_settled", { type: "agent_settled" });

		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.controller.snapshot.primaryAttempt, 0);
		assert.equal(harness.controller.snapshot.totalAttempt, 0);
		assert.equal(
			harness.sent.some(
				(e) =>
					(e.message.details as { watchdogOutcome?: string })
						.watchdogOutcome === "continue",
			),
			false,
		);
		assert.equal(harness.driver.children[1]?.prompts.length, 1);
	});
}

test("ask-only verdict requires visible trusted scope without missing user media", async (t) => {
	const counts = spyOnAdvice(t, () => classified("NO"));
	for (const hasImage of [false, true]) {
		const h = createHarness({ questionnaireAvailable: true });
		h.branch.length = 0;
		h.branch.push(
			{
				id: "scope",
				type: "message",
				message: {
					role: "user",
					content: [
						{ type: "text", text: "Ask me before shipping." },
						...(hasImage
							? [
									{
										type: "image",
										mimeType: "image/png",
										data: "IMAGE_SENTINEL",
									},
								]
							: []),
					],
					timestamp: 1,
				},
			},
			{
				id: "reply",
				type: "message",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "I need approval before shipping." }],
					timestamp: 2,
				},
			},
		);
		await h.openDecision();
		await h.settle(h.answer("Waiting for shipping approval.", "WAIT_USER"));
		assert.equal(latestPrivatePrompt(h).includes("IMPORTANT:"), !hasImage);
		assert.equal(counts.calls, 1);
		await h.settle(auditorReply("ask_only"));
		assert.equal(h.triggeredTurns, hasImage ? 0 : 1);
		assert.equal(h.controller.snapshot.attempt, hasImage ? 0 : 1);
		if (!hasImage) assert.match(JSON.stringify(h.sent), /ask_user_question/);
	}
});

test("review history associates both roles and scopes usage to the terminal Auditor response", async (t) => {
	const counts = spyOnAdvice(t, () => classified("NO"));
	const h = createHarness({
		goal: "Verify the build locally. Do not publish.",
	});
	await h.openDecision();
	await h.settle(h.answer());
	assert.match(latestPrivatePrompt(h), /IMPORTANT: .*NO.*no authorized action/);
	await h.settle(h.answerInvalid());
	assert.match(latestPrivatePrompt(h), /Correct the audit submission/);
	const [advocate, auditor] = h.driver.children;
	assert.ok(advocate && auditor);
	auditor.emit({
		type: "message_end",
		message: { role: "assistant", usage: FIXTURE_USAGE },
	});
	await h.settle(auditorReply("reject"));
	await h.settle(h.answer("Rechecked the independent step."));
	await h.settle(auditorReply("accept"));
	assert.deepEqual(counts, { lookups: 1, calls: 1 });
	assert.equal(auditor.prompts.length, 3);
	assert.doesNotMatch(
		JSON.stringify([
			auditor.prompts.slice(1),
			advocate.prompts,
			h.sent,
			h.entries,
		]),
		/IMPORTANT: Give significant weight|classifier's NO/,
	);
	const records = h.entries
		.filter((e) => e.type === UNLOCK_REVIEW_ENTRY_TYPE)
		.map((e) => e.data as Record<string, unknown>);
	const association = h.entries.find(
		(e) => e.type === "pi-continue-watchdog:private-decision",
	);
	assert.ok(association);
	assert.equal(records.length, 2);
	for (const record of records) {
		assert.equal(
			record.exchangeId,
			(association.data as { exchangeId: string }).exchangeId,
		);
		assert.equal(record.childSessionId, advocate.sessionId);
		assert.equal(record.auditorId, auditor.sessionId);
		assert.equal(record.cycleRejections, 1);
	}
	assert.deepEqual(
		records.map((r) => [r.round, r.outcome]),
		[
			[1, "challenged"],
			[2, "supported"],
		],
	);
	assert.deepEqual(records[0].usage, {
		input: 10,
		output: 5,
		totalTokens: 15,
		costTotal: 0.001,
	});
	assert.equal(records[0].usageScope, "terminal-response");
	assert.equal(records[1].usage, undefined);
	assert.equal(records[1].usageScope, undefined);
});

test("the Auditor forks from the original main anchor without private correction traffic", async () => {
	const h = createHarness();
	h.branch.push({
		id: "scope-limit",
		type: "message",
		message: {
			role: "user",
			content: [{ type: "text", text: "Verify only the package checks." }],
			timestamp: 1,
		},
	});
	await h.openDecision();
	await h.settle({
		write: JSON.stringify({
			action: "UNKNOWN",
			reason_content: "PRIVATE_INVALID_BODY",
		}),
	});
	assert.equal(h.driver.children.length, 1);
	assert.equal(h.controller.snapshot.invalidDecisionAttempts, 1);
	await h.settle(h.answer("CANDIDATE_CLAIM_ONLY"));
	const [advocate, auditor] = h.driver.forkInputs;
	const anchor = h.branch.findIndex((entry) => entry.id === advocate.anchorId);
	assert.ok(
		anchor >= h.branch.findIndex((entry) => entry.id === "scope-limit"),
	);
	assert.ok(
		anchor <
			h.branch.findIndex(
				(entry) => entry.customType === "pi-continue-watchdog:private-decision",
			),
	);
	assert.equal(auditor.anchorId, advocate.anchorId);
	assert.notEqual(auditor.resultFile, advocate.resultFile);
	const prompt = latestPrivatePrompt(h);
	assert.match(prompt, /CANDIDATE_CLAIM_ONLY/);
	assert.doesNotMatch(prompt, /PRIVATE_INVALID_BODY/);
	assert.ok(!prompt.includes(advocate.resultFile));
	await h.settle(auditorReply("reject"));
	await h.settle(h.answer("Actual work remains.", "WORK_REMAINS", "continue"));
	assert.deepEqual(
		h.driver.children.map((child) => child.prompts.length),
		[3, 1],
	);
	assert.equal(h.controller.snapshot.attempt, 1);
	assert.equal(h.triggeredTurns, 1);
});

for (const action of ["continue", "callback"] as const) {
	test(`reviewed replacement ${action} spends last primary and hard-total units exactly once`, async () => {
		const harness = createHarness({
			config: { ...CALLBACK_ENABLED, maxContinue: 1 },
		});
		await openReconsideration(harness);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.controller.snapshot.callbackSuspended, false);
		await harness.settle(
			harness.answer(
				"Final accepted work boundary.",
				action === "callback" ? "WAIT_CALLBACK" : "WORK_REMAINS",
				action === "callback" ? "unlock" : "continue",
			),
		);
		if (action === "callback") await harness.settle(auditorReply("accept"));
		assert.equal(harness.controller.snapshot.attempt, 1);
		assert.equal(harness.controller.snapshot.primaryAttempt, 1);
		assert.equal(harness.controller.snapshot.totalAttempt, 1);
		assert.equal(harness.controller.snapshot.exhausted, true);
		assert.equal(harness.controller.snapshot.locked, true);
		assert.equal(
			harness.controller.snapshot.callbackSuspended,
			action === "callback",
		);
		assert.equal(harness.triggeredTurns, action === "continue" ? 1 : 0);
		assert.equal(
			harness.driver.children[1]?.prompts.length,
			action === "callback" ? 2 : 1,
		);
		assert.equal(harness.driver.children.length, 2);
		const publications = harness.sent.length;
		await harness.fire("agent_settled", { type: "agent_settled" });
		await harness.fire("agent_settled", { type: "agent_settled" });
		assert.equal(harness.controller.snapshot.attempt, 1);
		assert.equal(harness.sent.length, publications);
	});
}

test("manual unlock preserves the main continuation after private review completes", async () => {
	const harness = createHarness();
	await openReconsideration(harness);
	await harness.settle(
		harness.answer("Continue ordinary work.", "WORK_REMAINS", "continue"),
	);
	assert.equal(harness.triggeredTurns, 1);
	const child = harness.driver.children[0];
	assert.ok(child);
	assert.equal(child.disposed, true);
	// This parent start represents published ordinary continuation, not child work.
	const continuation = harness.sent.find(
		(row) =>
			(row.message.details as { watchdogOutcome?: string }).watchdogOutcome ===
			"continue",
	);
	assert.ok(continuation);
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "custom",
			customType: continuation.message.customType,
			content: [{ type: "text", text: continuation.message.content }],
			details: continuation.message.details,
			timestamp: 1,
		},
	});
	await harness.unlock();
	assert.equal(harness.parentAborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.driver.children[1]?.prompts.length, 1);
});

test("optional private/review history failures never add responses, gate unlock or charge budget", async () => {
	for (const failedType of [
		"pi-continue-watchdog:private-decision",
		"pi-continue-watchdog:private-response",
		UNLOCK_REVIEW_ENTRY_TYPE,
	]) {
		const harness = createHarness({
			hooks: {
				onAppend(type) {
					if (type === failedType)
						throw new Error("optional history unavailable");
				},
			},
		});
		await harness.openDecision();
		await harness.settle(harness.answer());
		await harness.settle(auditorReply("accept"));
		assert.equal(harness.driver.children[1]?.prompts.length, 1, failedType);
		assert.equal(harness.driver.children.length, 2, failedType);
		assert.equal(harness.driver.children[0]?.prompts.length, 1, failedType);
		assert.equal(harness.controller.snapshot.locked, false, failedType);
		assert.equal(harness.controller.snapshot.attempt, 0, failedType);
		assert.equal(
			harness.entries.filter(
				(row) => row.type === "pi-continue-watchdog:ai-unlock",
			).length,
			1,
			failedType,
		);
		assert.ok(
			harness.notifications.some((row) =>
				/history incomplete/i.test(row.message),
			),
			failedType,
		);
	}
});
