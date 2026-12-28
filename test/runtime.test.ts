import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

import {
	AgentSession,
	AssistantMessageComponent,
	createEventBus,
	type ExtensionAPI,
	type ExtensionContext,
	initTheme,
	type MessageEndEvent,
} from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

import { registerMainAbortUnlock } from "../src/abort-outcome.js";
import { registerMainUserAutoLock } from "../src/auto-lock.js";
import {
	AI_UNLOCK_ENTRY_TYPE,
	HUMAN_UNLOCK_ENTRY_TYPE,
	type HumanUnlockEntry,
	handleUnlock,
	type MainCommandRuntime,
	WATCHDOG_STATUS_ENTRY_TYPE,
	WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
} from "../src/commands.js";
import {
	type ContinueWatchdogConfig,
	MAX_PROMPT_CHARACTERS,
} from "../src/config.js";
import {
	createDecisionFoldMessage,
	createDecisionPromptMessage,
	DECISION_FOLD_MESSAGE_TYPE,
	DECISION_MESSAGE_TYPE,
	findDecisionAssistantEntryId,
	foldDecisionContext,
	INQUIRY_MARKER_ENTRY_TYPE,
	neutralizeDecisionAssistant,
	parseDecisionFoldDetails,
} from "../src/context-fold.js";
import { createLockDecisionController } from "../src/controller.js";
import {
	buildDecisionFilePrompt,
	prepareDecisionArguments,
} from "../src/decision-protocol.js";
import {
	type GitHubRunIdentity,
	type GitHubRunTerminal,
	watchGitHubRun,
} from "../src/github-run-watcher.js";
import { registerHerdr } from "../src/herdr.js";
import {
	createHubAttachmentInstance,
	createObservableAgentHub,
	type HubAttachment,
} from "../src/hub.js";
import {
	IMPLICIT_TASK_MESSAGE_TYPE,
	parseImplicitTaskState,
} from "../src/implicit-task-state.js";
import type { AuditVerdict } from "../src/private-audit.js";
import {
	type PrivateDecisionOptions,
	runPrivateDecision,
} from "../src/private-decision.js";
import {
	type DomainFence,
	type DomainSnapshot,
	type ProcessDomainCoordinator,
	ProcessDomainFatalError,
} from "../src/process-domain.js";
import {
	createDecisionRuntime,
	type RuntimeClock,
	type RuntimeTimerHandle,
} from "../src/runtime.js";
import { formatContinueWatchdogEvent } from "../src/watchdog-event.js";
import { auditBaselines } from "./fixtures/private-audit.js";
import {
	awaitPrivatePrompt,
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

	setTimeout(
		callback: () => void,
		delayMs: number,
	): TimerRecord & { unref(): void } {
		const record: TimerRecord & { unref(): void } = {
			callback,
			delayMs,
			cleared: false,
			unrefCount: 0,
			unref(): void {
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

	monotonicNow(): number {
		return this.currentTimeMs;
	}

	advance(delayMs: number): void {
		this.currentTimeMs += delayMs;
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

interface DecisionMessageReplacement {
	readonly message: {
		readonly role: "assistant";
		readonly content: readonly unknown[];
		readonly stopReason?: string;
		readonly errorMessage?: string;
	};
}

interface SentMessage {
	message: {
		customType: string;
		content: string;
		display: boolean;
		details: unknown;
	};
	options?: {
		triggerTurn?: boolean;
		deliverAs?: string;
		presentation?: "visible" | "hidden";
	};
	streaming: boolean;
}

interface BranchEntry {
	readonly id: string;
	readonly parentId?: string | null;
	readonly type: "custom" | "custom_message" | "message";
	readonly customType?: string;
	readonly content?: unknown;
	readonly display?: boolean;
	readonly origin?: { readonly type: "sdk" };
	readonly data?: unknown;
	readonly details?: unknown;
	readonly message?: Readonly<Record<string, unknown>> & {
		readonly role: string;
	};
}

interface Harness {
	readonly privateDriver: PrivateDriver;
	readonly activeTools: string[];
	thinkingLevel: string;
	readonly handlers: Map<string, Handler[]>;
	readonly handlerOptions: Map<string, unknown[]>;
	readonly clock: FakeClock;
	readonly widgets: Array<{ key: string; value: unknown }>;
	readonly widgetPlacements: Map<string, string | undefined>;
	readonly config: ContinueWatchdogConfig;
	readonly controller: ReturnType<typeof createLockDecisionController>;
	readonly hub: ReturnType<typeof createObservableAgentHub>;
	readonly sent: SentMessage[];
	readonly sentUserMessages: Array<
		Parameters<ExtensionAPI["sendUserMessage"]>[0]
	>;
	readonly notifications: Array<{ message: string; level?: string }>;
	readonly entries: Array<{ type: string; data: unknown }>;
	readonly branch: BranchEntry[];
	readonly spliceAttempts: string[];
	aborts: number;
	registeredTools: string[];
	decisionToolDefinitions: unknown[];
	pendingMessages: boolean;
	ctx: ExtensionContext;
	runtime: ReturnType<typeof createDecisionRuntime>;
	streaming: boolean;
	triggeredTurns: number;
	fire(name: string, event: unknown): Promise<void>;
	fireInput(
		source: string,
		text?: string,
		images?: Array<{ type: "image"; data: string; mimeType: string }>,
	): Promise<unknown>;
	openDecision(options?: { readonly start?: boolean }): Promise<void>;
	startDecision(): Promise<void>;
	startUnrelatedRun(message?: unknown): Promise<void>;
	answerContinue(): DriverReply;
	answerWait(waitSeconds?: number, reason?: string): DriverReply;
	answerUnlock(reason?: string, reasonType?: string): DriverReply;
	answerInvalid(text?: string): DriverReply;
	answerRaw(args: unknown): DriverReply;
	respondPrivate(reply: DriverReply): Promise<void>;
	endMainMessage(message: unknown): Promise<unknown>;
	blockToolCall(toolName?: string, toolCallId?: string): Promise<unknown>;
	unlock(): Promise<void>;
}

function assistant(content: unknown[], stopReason = "stop"): unknown {
	return { role: "assistant", content, stopReason };
}

function text(value: string): unknown {
	return { type: "text", text: value };
}

function continueArgs(
	_reasonType = "WORK_REMAINS",
	reason = "Implementation work remains.",
): Record<string, unknown> {
	return { action: "CONTINUE", reason_content: reason };
}

function auditReply(
	verdict: AuditVerdict["verdict"],
	reason: string,
): DriverReply {
	return { write: JSON.stringify({ verdict, reason }) };
}

function waitArgs(
	waitSeconds = 300,
	reason = "Waiting for automation.",
): Record<string, unknown> {
	return { action: "wait", reason_content: reason, wait_seconds: waitSeconds };
}

function unlockArgs(
	reasonType = "JOB_DONE",
	reason = "All requested work is complete.",
	ref?: string,
): Record<string, unknown> {
	return stopClaim(
		reasonType,
		reason,
		reasonType === "WAIT_CALLBACK" ? ref : undefined,
	);
}

function idleDomainSnapshot(generation = 1n): DomainSnapshot {
	return {
		domainId: "domain",
		domainEpoch: "epoch",
		activityGeneration: generation,
		busyParticipants: 0,
		allIdle: true,
		fence: { domainEpoch: "epoch", activityGeneration: generation },
	};
}

interface PendingConfirm {
	readonly fence: DomainFence;
	resolve(value: boolean): void;
}

function createFenceHarness(options?: { readonly rejectReport?: boolean }) {
	let snapshot = idleDomainSnapshot();
	let rejectReport = options?.rejectReport === true;
	let confirmResult = true;
	let deferred = false;
	const pendingConfirms: PendingConfirm[] = [];
	const reportedIdle: boolean[] = [];
	const listeners = new Set<
		(value: DomainSnapshot, source: "local" | "domain") => void
	>();
	const domain: ProcessDomainCoordinator = {
		get snapshot() {
			return snapshot;
		},
		isRootProcess: true,
		async attach() {},
		async reportIdle(_instance, idle) {
			reportedIdle.push(idle);
			if (!rejectReport) return;
			rejectReport = false;
			throw new Error("reportIdle failed");
		},
		confirm(fence: DomainFence) {
			if (deferred) {
				return new Promise<boolean>((resolve) => {
					pendingConfirms.push({ fence, resolve });
				});
			}
			return confirmResult;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		async detach() {},
	};
	return {
		domain,
		reportedIdle,
		failConfirm(): void {
			confirmResult = false;
		},
		deferConfirm(): void {
			deferred = true;
		},
		setDeferred(value: boolean): void {
			deferred = value;
		},
		pendingConfirmCount(): number {
			return pendingConfirms.length;
		},
		resolvePendingConfirm(value: boolean): void {
			const pending = pendingConfirms.shift();
			assert.ok(pending, "expected a pending fence confirm");
			pending.resolve(value);
		},
		advanceFence(notify = true): void {
			snapshot = idleDomainSnapshot(snapshot.activityGeneration + 1n);
			if (notify) {
				for (const listener of listeners) listener(snapshot, "domain");
			}
		},
		setBusyParticipants(count: number, notify = true): void {
			const generation = snapshot.activityGeneration + 1n;
			snapshot = {
				...idleDomainSnapshot(generation),
				busyParticipants: count,
				allIdle: count === 0,
			};
			if (notify) {
				for (const listener of listeners) listener(snapshot, "domain");
			}
		},
		recover(): void {
			snapshot = idleDomainSnapshot(snapshot.activityGeneration + 1n);
			for (const listener of listeners) listener(snapshot, "domain");
		},
	};
}

const activeHarnesses: Harness[] = [];
test.afterEach(async () => {
	for (const harness of activeHarnesses.splice(0)) {
		await harness.runtime.shutdown();
		// Always release scripted prompts, even when a failed cancellation assertion
		// exposed an orphaned child; assertions run before this fixture cleanup.
		for (const child of harness.privateDriver.children) {
			await child.abort();
			harness.privateDriver.respond({});
		}
		await Promise.all(
			harness.privateDriver.operations.map((operation) => operation.result),
		);
	}
});

function createHarness(options?: {
	readonly events?: ExtensionAPI["events"];
	readonly cwd?: string;
	readonly agentDir?: string;
	readonly projectTrusted?: boolean;
	readonly hub?: ReturnType<typeof createObservableAgentHub>;
	readonly clock?: FakeClock;
	readonly sessionId?: string;
	readonly attachmentInstance?: import("../src/hub.js").HubAttachmentInstance;
	readonly nativeAbortGate?: boolean;
	readonly nativeAutoLock?: boolean;
	readonly config?: Partial<ContinueWatchdogConfig>;
	readonly sendThrows?: boolean;
	readonly omitPersistedEvent?: (kind: string) => boolean;
	readonly fatalExit?: import("../src/fatal-exit.js").FatalExitAdapter;
	readonly onSend?: (message: SentMessage["message"]) => Error | undefined;
	readonly appendThrows?: boolean | string;
	readonly contextEntriesThrows?: boolean;
	readonly omitPersistedEntryTypes?: readonly string[];
	readonly onAppend?: (type: string) => void;
	readonly spliceBehavior?: "success" | "false" | "throw" | "absent";
	readonly branchThrows?: boolean;
	readonly onReadBranch?: () => void;
	readonly onActivity?: (snapshot: unknown) => void;
	readonly reportPane?: (working: boolean | null) => void;
	readonly herdrEnv?: NodeJS.ProcessEnv;
	readonly onHook?: (name: string) => void;
	readonly appendUnrelatedAssistantBeforeFold?: boolean;
	readonly hasUI?: boolean;
	readonly mode?: "tui" | "rpc" | "json" | "print";
	readonly onNotify?: (message: string) => void;
	readonly onWidget?: (key: string, value: unknown) => void;
	readonly executePrivateDecision?: typeof import("../src/private-decision.js").runPrivateDecision;
	readonly watchGitHubRun?: typeof watchGitHubRun;
	readonly exec?: ExtensionAPI["exec"];
	readonly dispatchManagedWake?: (
		message: Parameters<ExtensionAPI["sendMessage"]>[0],
	) => void;
	/** Fake child's reported native session file; must exist for `available`. */
	readonly privateSessionFile?: string;
	readonly processDomain?: ProcessDomainCoordinator;
	readonly isIdle?: () => boolean;
	readonly contextEntries?: (entries: BranchEntry[]) => BranchEntry[];
	readonly wouldTriggerAutoCompaction?: (content: string) => boolean;
	readonly onCompact?: (options: {
		readonly onComplete?: () => void;
		readonly onError?: (error: Error) => void;
	}) => void;
}): Harness {
	const config: ContinueWatchdogConfig = {
		idleDelaySeconds: options?.config?.idleDelaySeconds ?? 3,
		maxContinue: options?.config?.maxContinue ?? 3,
		decisionPrompt: options?.config?.decisionPrompt ?? "Decide now.",
		continuePrompt: options?.config?.continuePrompt ?? "Continue compactly.",
		reasonTypes: options?.config?.reasonTypes ?? [
			"JOB_DONE",
			"WAIT_USER",
			"JOB_BLOCKED",
		],
		continueReasonTypes: options?.config?.continueReasonTypes ?? [
			"WORK_REMAINS",
			"VERIFYING",
		],
		unlockShortcut: options?.config?.unlockShortcut ?? "alt+u",
		unlockReviewEnabled: options?.config?.unlockReviewEnabled ?? false,
		decisionThinkingCap: options?.config?.decisionThinkingCap ?? "medium",
		decisionThinkingCapExclude:
			options?.config?.decisionThinkingCapExclude ?? [],
	};
	const hub = options?.hub ?? createObservableAgentHub();
	const controller = createLockDecisionController(config);
	const holder = { controller };
	const handlers = new Map<string, Handler[]>();
	const handlerOptions = new Map<string, unknown[]>();
	const clock = options?.clock ?? new FakeClock();
	const sent: SentMessage[] = [];
	const sentUserMessages: Array<
		Parameters<ExtensionAPI["sendUserMessage"]>[0]
	> = [];
	const notifications: Array<{ message: string; level?: string }> = [];
	const entries: Array<{ type: string; data: unknown }> = [];
	const branch: BranchEntry[] = [];
	const spliceAttempts: string[] = [];
	const widgets: Array<{ key: string; value: unknown }> = [];
	const widgetPlacements = new Map<string, string | undefined>();
	const aborts = 0;
	const privateDriver = createPrivateDriver({
		sessionFile: options?.privateSessionFile,
	});
	let runtime: ReturnType<typeof createDecisionRuntime>;

	const harness = {
		privateDriver,
		activeTools: ["read"],
		thinkingLevel: "off",
		handlers,
		handlerOptions,
		clock,
		config,
		controller,
		hub,
		sent,
		sentUserMessages,
		notifications,
		entries,
		branch,
		spliceAttempts,
		widgets,
		widgetPlacements,
		aborts,
		pendingMessages: false,
		streaming: false,
		triggeredTurns: 0,
		registeredTools: [] as string[],
		decisionToolDefinitions: [] as unknown[],
	} as Harness;

	const pi = {
		getThinkingLevel: () => harness.thinkingLevel,
		getActiveTools: () => [...harness.activeTools],
		setActiveTools(names: string[]): void {
			harness.activeTools.splice(0, harness.activeTools.length, ...names);
		},
		events: options?.events ?? {
			emit(topic: string, envelope: { readonly name: string }): void {
				if (topic === "pi-continue-watchdog:activity") {
					options?.onActivity?.(envelope);
					return;
				}
				options?.onHook?.(envelope.name);
			},
		},
		on(name: string, handler: Handler, registrationOptions?: unknown): void {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
			const registrations = handlerOptions.get(name) ?? [];
			registrations.push(registrationOptions);
			handlerOptions.set(name, registrations);
		},
		async sendUserMessage(
			content: Parameters<ExtensionAPI["sendUserMessage"]>[0],
		): Promise<void> {
			sentUserMessages.push(content);
		},
		sendMessage(
			message: SentMessage["message"],
			sendOptions?: SentMessage["options"],
		): void {
			if (options?.onSend) {
				const result = options.onSend(message);
				if (result instanceof Error) throw result;
			}
			if (options?.sendThrows) throw new Error("send failed");
			sent.push({
				message,
				options: sendOptions,
				streaming: harness.streaming,
			});
			const foldDetails = parseDecisionFoldDetails(message.details);
			const eventKind =
				foldDetails?.watchdogEvent?.kind ??
				foldDetails?.watchdogOutcome ??
				(message.details as { readonly kind?: string } | undefined)?.kind;
			if (
				(message.customType === DECISION_FOLD_MESSAGE_TYPE ||
					message.customType === IMPLICIT_TASK_MESSAGE_TYPE ||
					message.customType === "pi-continue-watchdog:event") &&
				!options?.omitPersistedEvent?.(eventKind ?? "")
				// This unit transport persists immediately. Async ordering has real-host probes.
			) {
				if (options?.appendUnrelatedAssistantBeforeFold) {
					branch.push({
						id: `unrelated-${branch.length + 1}`,
						type: "message",
						message: { role: "assistant" },
					});
				}
				branch.push({
					id: `fold-${branch.length + 1}`,
					parentId: branch.at(-1)?.id ?? null,
					type: "custom_message",
					customType: message.customType,
					details: message.details,
				});
			}
			if (message.customType === "pi-continue-watchdog:managed-ci-ready")
				options?.dispatchManagedWake?.(message);
			if (sendOptions?.triggerTurn && !harness.streaming) {
				harness.triggeredTurns += 1;
			}
		},
		exec: options?.exec,
		registerTool(definition: { readonly name: string }): void {
			harness.registeredTools.push(definition.name);
			if (!harness.activeTools.includes(definition.name))
				harness.activeTools.push(definition.name);
			harness.decisionToolDefinitions.push(definition);
		},
		appendEntry(type: string, data: HumanUnlockEntry): void {
			options?.onAppend?.(type);
			if (options?.appendThrows === true || options?.appendThrows === type) {
				throw new Error("append failed");
			}
			if (options?.omitPersistedEntryTypes?.includes(type)) return;
			entries.push({ type, data });
			branch.push({
				id: `custom-${branch.length + 1}`,
				type: "custom",
				customType: type,
				data,
			});
		},
		...(options?.spliceBehavior === "absent"
			? {}
			: {
					spliceEntry(entryId: string): boolean | undefined {
						spliceAttempts.push(entryId);
						if (options?.spliceBehavior === "throw") {
							throw new Error("splice failed");
						}
						if (options?.spliceBehavior === "success") {
							const index = branch.findIndex((entry) => entry.id === entryId);
							if (index !== -1) branch.splice(index, 1);
						}
						return options?.spliceBehavior === "false" ? false : undefined;
					},
				}),
	} as unknown as ExtensionAPI;

	const ctx = {
		mode: options?.mode ?? "tui",
		hasUI: options?.hasUI ?? true,
		cwd: options?.cwd ?? process.cwd(),
		model: { provider: "fake", id: "local" },
		modelRegistry: {},
		isIdle: () => options?.isIdle?.() ?? !harness.streaming,
		hasPendingMessages: () => harness.pendingMessages,
		wouldTriggerAutoCompaction: (content: string) =>
			options?.wouldTriggerAutoCompaction?.(content) ?? false,
		compact: (compactOptions: {
			onComplete?: () => void;
			onError?: (error: Error) => void;
		}) => options?.onCompact?.(compactOptions),
		isProjectTrusted: () => options?.projectTrusted ?? true,
		sessionManager: {
			getSessionId: () => options?.sessionId ?? "main",
			getSessionFile: () => undefined,
			getSessionDir: () => process.cwd(),
			getCwd: () => process.cwd(),
			getLeafId: () => branch.at(-1)?.id ?? null,
			getBranch: () => {
				options?.onReadBranch?.();
				if (options?.branchThrows) throw new Error("branch failed");
				return branch;
			},
			buildContextEntries: () => {
				if (options?.contextEntriesThrows)
					throw new Error("effective context failed");
				return options?.contextEntries?.(branch) ?? branch;
			},
		},
		ui: {
			onTerminalInput() {
				return () => {};
			},
			notify(message: string, level?: string): void {
				notifications.push({ message, level });
				options?.onNotify?.(message);
			},
			setWidget(
				key: string,
				value: unknown,
				widgetOptions?: { readonly placement?: string },
			): void {
				widgets.push({ key, value });
				options?.onWidget?.(key, value);
				if (value === undefined) widgetPlacements.delete(key);
				else widgetPlacements.set(key, widgetOptions?.placement);
			},
		},
		abort(): void {
			harness.aborts += 1;
		},
	} as unknown as ExtensionContext;

	runtime = createDecisionRuntime({
		pi,
		hub,
		processDomain: options?.processDomain,
		fatalExit: options?.fatalExit,
		attachmentInstance:
			options?.attachmentInstance ?? createHubAttachmentInstance(),
		controllerHolder: holder,
		injectedController: true,
		initialConfig: config,
		reportPane: options?.herdrEnv
			? registerHerdr(pi, options.herdrEnv)
			: options?.reportPane,
		agentDir: options?.agentDir,
		clock,
		createExchangeId: () => "exchange-1",
		watchGitHubRun: options?.watchGitHubRun,
		executePrivateDecision:
			options?.executePrivateDecision ?? privateDriver.execute,
	});
	if (options?.nativeAbortGate) {
		registerMainAbortUnlock(pi, {
			isCurrentMain: runtime.isCurrentMain,
			getMainClaim: runtime.getMainClaim,
			isCurrentMainClaim: runtime.isCurrentMainClaim,
			controller,
			clearOperationalPendingWork: runtime.clearOperationalPendingWork,
			retainErrorUnlock: runtime.retainErrorUnlock,
			consumeDecisionAbortSuppression: runtime.consumeDecisionAbortSuppression,
			manualUnlockReleasedRun: runtime.manualUnlockReleasedRun,
			applyEffect: runtime.applyEffect,
		});
	}
	runtime.registerLifecycle();
	if (options?.nativeAutoLock) {
		registerMainUserAutoLock(pi, {
			isCurrentMain: runtime.isCurrentMain,
			onMainUserMessageStart() {
				runtime.restartLockCycle(undefined, { notifyLocked: false });
			},
		});
	}

	harness.ctx = ctx;
	harness.runtime = runtime;
	activeHarnesses.push(harness);
	harness.fire = async (name, event) => {
		if (name === "message_start") {
			await runtime.handleMessageStart(
				event as { readonly message: unknown },
				ctx,
			);
		}
		for (const handler of handlers.get(name) ?? []) {
			await handler(event as never, ctx);
		}
	};
	harness.fireInput = async (source, text = "user message", images) => {
		let result: unknown;
		for (const handler of handlers.get("input") ?? []) {
			result = await handler(
				{ type: "input", text, source, images } as never,
				ctx,
			);
		}
		return result;
	};
	harness.openDecision = async (openOptions) => {
		runtime.applyTransition(controller.lock(), undefined, {
			suppressNotify: true,
		});
		runtime.reconcileIdle();
		clock.fire(clock.records.length - 1);
		await Promise.resolve();
		await Promise.resolve();
		if (openOptions?.start !== false && privateDriver.current !== undefined) {
			await harness.startDecision();
		}
	};
	// Child prompts never emit parent lifecycle/context events.
	harness.startDecision = async () => {
		await awaitPrivatePrompt(privateDriver);
		for (
			let turn = 0;
			turn < 2000 && !privateDriver.awaitingResponse;
			turn += 1
		) {
			await new Promise<void>((resolve) => setTimeout(resolve, 1));
		}
		assert.equal(privateDriver.awaitingResponse, true);
		assert.equal(harness.streaming, false);
	};
	harness.startUnrelatedRun = async (
		message = {
			role: "user",
			content: [text("unrelated user work")],
			timestamp: Date.now(),
		},
	) => {
		harness.streaming = true;
		await harness.fire("agent_start", { type: "agent_start" });
		await harness.fire("message_start", { type: "message_start", message });
	};
	harness.answerContinue = () => ({ write: JSON.stringify(continueArgs()) });
	harness.answerWait = (
		waitSeconds = 300,
		reason = "Waiting for automation.",
	) => ({
		write: JSON.stringify(waitArgs(waitSeconds, reason)),
	});
	harness.answerUnlock = (
		reason = "All requested work is complete.",
		reasonType = "JOB_DONE",
	) => ({
		write: JSON.stringify(
			unlockArgs(reasonType, reason, dependencyRef(privateDriver)),
		),
	});
	harness.answerInvalid = (value = "I will wait.") => ({ write: value });
	harness.answerRaw = (args) => ({ write: JSON.stringify(args) });
	harness.respondPrivate = async (reply) => {
		const operation = privateDriver.current;
		assert.ok(operation, "expected private operation");
		const promptsBefore = privateDriver.children.reduce(
			(sum, child) => sum + child.prompts.length,
			0,
		);
		privateDriver.respond(reply);
		for (let turn = 0; turn < 2000; turn += 1) {
			if (operation.settled) {
				await settlePrivateDecision(privateDriver);
				return;
			}
			const prompts = privateDriver.children.reduce(
				(sum, child) => sum + child.prompts.length,
				0,
			);
			if (privateDriver.awaitingResponse && prompts > promptsBefore) return;
			await new Promise<void>((resolve) => setTimeout(resolve, 1));
		}
		assert.fail(
			"private response did not settle or reach its correction prompt",
		);
	};
	harness.endMainMessage = async (message: unknown) => {
		let result: unknown;
		for (const handler of handlers.get("message_end") ?? []) {
			result = await handler({ type: "message_end", message } as never, ctx);
		}
		if (
			message !== null &&
			typeof message === "object" &&
			"role" in message &&
			message.role === "assistant"
		) {
			branch.push({
				id: `assistant-${branch.length + 1}`,
				type: "message",
				message: { role: "assistant" },
			});
		}
		return result;
	};
	harness.blockToolCall = async (toolName = "bash", toolCallId = "bash-1") => {
		let result: unknown;
		for (const handler of handlers.get("tool_call") ?? []) {
			result = await handler(
				{
					type: "tool_call",
					toolCallId,
					toolName,
					input: { command: "true" },
				} as never,
				ctx,
			);
		}
		return result;
	};
	harness.unlock = async () => {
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
	};

	return harness;
}

async function waitFor(check: () => boolean, message: string): Promise<void> {
	for (let turn = 0; turn < 2000; turn += 1) {
		if (check()) return;
		await new Promise<void>((resolve) => setTimeout(resolve, 1));
	}
	assert.fail(message);
}

async function startIdle(harness: Harness): Promise<void> {
	await harness.fire("session_start", { type: "session_start" });
}

test("resume and tree selection never restore locks from historical task records", async () => {
	const harness = createHarness();
	const selected = {
		id: "active-task",
		type: "custom_message" as const,
		customType: IMPLICIT_TASK_MESSAGE_TYPE,
		details: {
			version: 1,
			taskId: "request-a",
			revision: 1,
			sourceEntryIds: ["request-a"],
			remaining: ["Verify CI"],
			constraints: [],
			evidenceEntryIds: [],
			disposition: "active",
		},
	};
	harness.branch.push(selected);
	await startIdle(harness);
	assert.equal(harness.controller.snapshot.locked, false);
	const sibling = {
		...selected,
		id: "completed-sibling",
		details: {
			...selected.details,
			taskId: "request-b",
			remaining: [],
			disposition: "completed",
		},
	};
	harness.branch.splice(0, 1, sibling);
	await harness.fire("session_tree", {
		type: "session_tree",
		oldLeafId: selected.id,
		newLeafId: sibling.id,
	});
	assert.equal(harness.controller.snapshot.locked, false);
	harness.branch.splice(0, 1, selected);
	await harness.fire("session_tree", {
		type: "session_tree",
		oldLeafId: sibling.id,
		newLeafId: selected.id,
	});
	assert.equal(harness.controller.snapshot.locked, false);
});

test("a historical task record cannot veto a valid continuation without a goal", async () => {
	const harness = createHarness();
	const state = {
		version: 1,
		taskId: "request-a",
		revision: 1,
		sourceEntryIds: ["request-a"],
		remaining: ["Verify CI"],
		constraints: [],
		evidenceEntryIds: [],
		disposition: "active",
	};
	harness.branch.push({
		id: "task-before",
		type: "custom_message",
		customType: IMPLICIT_TASK_MESSAGE_TYPE,
		details: state,
	});
	await startIdle(harness);
	await harness.openDecision();
	await harness.startDecision();
	harness.branch.push({
		id: "task-after",
		type: "custom_message",
		customType: IMPLICIT_TASK_MESSAGE_TYPE,
		details: { ...state, revision: 2, disposition: "paused" },
	});
	await harness.respondPrivate(harness.answerContinue());
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.controller.snapshot.attempt, 1);
});

function humanUnlockReasons(harness: Harness): unknown[] {
	return harness.entries
		.filter(({ type }) => type === HUMAN_UNLOCK_ENTRY_TYPE)
		.map(({ data }) => (data as { reason?: string }).reason);
}

function taskSnapshots(harness: Harness) {
	return harness.branch.filter(
		(entry) => entry.customType === IMPLICIT_TASK_MESSAGE_TYPE,
	);
}

function userEntry(id: string, content: string): BranchEntry {
	return {
		id,
		type: "message",
		message: { role: "user", content, timestamp: 1 },
	};
}

const taskAssessment = {
	scope: "track",
	remaining: ["Verify CI", "Verify main"],
	constraints: ["Publish only together with the user."],
	evidence: [],
};

for (const host of [
	"stock",
	"interactive",
	"rpc",
	"extension",
	"missing",
] as const) {
	test(`inconclusive review recovery respects ${host} input provenance`, async () => {
		const harness = createHarness({
			config: { unlockReviewEnabled: true },
		});
		harness.branch.push(
			userEntry("request", "Verify CI and main; publish only together."),
		);
		if (host !== "stock")
			Object.assign(harness.ctx.sessionManager, {
				getUserInputSource: () => (host === "missing" ? undefined : host),
			});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw(unlockArgs("JOB_DONE", "Verified.")),
		);
		await harness.respondPrivate(
			auditReply("insufficient_evidence", "Verification is unconfirmed."),
		);
		const trusted =
			host === "stock" || host === "interactive" || host === "rpc";
		assert.equal(harness.triggeredTurns, trusted ? 1 : 0);
		if (trusted)
			assert.match(
				harness.sent.at(-1)?.message.content ?? "",
				/Verify CI and main; publish only together/,
			);
		assert.equal(taskSnapshots(harness).length, 0);
	});
}

test("ordinary questions and known callback inputs do not enroll an implicit task", async () => {
	for (const [message, scope] of [
		["What is CI?", "unchanged"],
		["New intercom message above.", "track"],
	]) {
		const harness = createHarness();
		harness.branch.push(userEntry("input", message));
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw({
				...unlockArgs("JOB_DONE", "Answered."),
				task_assessment: { ...taskAssessment, scope },
			}),
		);
		assert.equal(taskSnapshots(harness).length, 0);
	}
});

for (const scope of ["pause", "cancel"] as const) {
	test(`a trusted scope ${scope} disarms an automatic continuation plan`, async () => {
		const harness = createHarness();
		harness.branch.push(userEntry("request", "Verify CI."));
		harness.branch.push({
			id: "old-task",
			type: "custom_message",
			customType: IMPLICIT_TASK_MESSAGE_TYPE,
			details: {
				version: 1,
				taskId: "request",
				revision: 1,
				sourceEntryIds: ["request"],
				remaining: ["Verify CI"],
				constraints: taskAssessment.constraints,
				evidenceEntryIds: [],
				disposition: "active",
			},
		});
		harness.branch.push(
			userEntry(
				"restriction",
				scope === "pause"
					? "Stop execution. Explore only."
					: "Cancel that task.",
			),
		);
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw({
				...continueArgs(),
				task_assessment: { ...taskAssessment, scope },
			}),
		);
		assert.equal(taskSnapshots(harness).length, 1, "legacy state stays inert");
		const status = harness.entries.find(
			({ type }) => type === "pi-continue-watchdog:ai-unlock",
		);
		assert.ok(status);
		const data = status.data as { reasonType: string; effect?: string };
		assert.equal(
			data.reasonType,
			scope === "pause" ? "WAIT_USER" : "USER_CANCELLED",
		);
		assert.equal(
			data.effect,
			scope === "pause" ? "paused-unlocked" : undefined,
		);
		assert.equal(harness.triggeredTurns, 0);
		assert.equal(harness.controller.snapshot.locked, false);
	});
}

test("a synthetic wake or a historical assessment cannot change the recovery scope", async () => {
	const harness = createHarness({
		config: { unlockReviewEnabled: true },
	});
	harness.branch.push(
		userEntry("request", "Verify CI. Do not publish."),
		seededActiveTask(),
		userEntry("wake", "New intercom message above."),
	);
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw({
			...unlockArgs("JOB_DONE", "Verified."),
			task_assessment: {
				...taskAssessment,
				remaining: ["Publish the release"],
			},
		}),
	);
	await harness.respondPrivate(
		auditReply("insufficient_evidence", "CI verification is unconfirmed."),
	);
	assert.equal(harness.triggeredTurns, 1);
	const recovery = harness.sent.at(-1)?.message.content ?? "";
	assert.match(recovery, /Verify CI\. Do not publish\./);
	assert.doesNotMatch(
		recovery,
		/New intercom message|Publish the release|Verify main/,
	);
	assert.equal(taskSnapshots(harness).length, 1);
});

function toolEvidence(id: string, result: string): BranchEntry {
	return {
		id,
		type: "message",
		message: {
			role: "toolResult",
			toolName: "exec",
			content: [text(result)],
			isError: false,
		},
	};
}

function seededActiveTask(): BranchEntry {
	return {
		id: "active-task",
		type: "custom_message",
		customType: IMPLICIT_TASK_MESSAGE_TYPE,
		details: {
			version: 1,
			taskId: "request",
			revision: 1,
			sourceEntryIds: ["request"],
			remaining: ["Verify main"],
			constraints: [],
			evidenceEntryIds: [],
			disposition: "active",
		},
	};
}

for (const previouslyPaused of [false, true]) {
	test(`Procward stop replay: ${previouslyPaused ? "managed completion after a pause" : "review and wake binding fail"}`, async () => {
		const dependency = { repository: "example/owned", runId: "27182" };
		const headSha = "a".repeat(40);
		let registrations = 0;
		let completeWake!: (result: GitHubRunTerminal) => void;
		const completion = new Promise<GitHubRunTerminal>((resolve) => {
			completeWake = resolve;
		});
		const harness = createHarness({
			config: {
				unlockReviewEnabled: true,
				maxContinue: 6,
				reasonTypes: ["JOB_DONE", "WAIT_CALLBACK"],
			},
			contextEntries: (entries) =>
				entries.filter((entry) => entry.id !== "request"),
			exec: async () => ({
				stdout: previouslyPaused ? "git@github.com:example/owned.git" : "",
				stderr: "",
				code: previouslyPaused ? 0 : 1,
				killed: false,
				truncated: false,
			}),
			watchGitHubRun: async (_pi, run) => {
				++registrations;
				return {
					kind: "watching",
					run,
					completion,
					cancel() {},
				};
			},
		});
		const task = seededActiveTask();
		const remaining = ["Verify release provenance"];
		harness.branch.push(
			userEntry("request", "Verify release provenance without publishing."),
			{
				...task,
				details: {
					...(task.details as object),
					remaining,
					disposition: "paused",
					dependency: { ...dependency, runId: "27181" },
				},
			},
		);
		if (!previouslyPaused)
			harness.branch.push(userEntry("manual-continue", "Continue."));
		if (previouslyPaused) {
			harness.branch.push({
				id: "managed-completion",
				type: "custom_message",
				customType: "managed-tool-execution-completed",
				content: "The earlier CI check completed.",
				display: false,
				origin: { type: "sdk" },
				details: {
					id: "job-1",
					toolName: "bash",
					toolCallId: "call-1",
					status: "completed",
				},
			});
		}
		const runRow = {
			id: Number(dependency.runId),
			head_sha: headSha,
			status: "in_progress",
		};
		harness.branch.push(
			toolEvidence(
				"run-multiline",
				JSON.stringify(
					{
						...runRow,
						html_url: `https://github.com/${dependency.repository}/actions/runs/${dependency.runId}`,
					},
					null,
					2,
				),
			),
			toolEvidence("run-url-less", JSON.stringify(runRow)),
		);
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw({
				...unlockArgs(
					"WAIT_CALLBACK",
					"The new Release run will wake the session.",
					dependencyRef(harness.privateDriver, "ci"),
				),
				task_assessment: {
					...taskAssessment,
					remaining,
					evidence: ["run-multiline", "run-url-less"],
					dependency,
				},
			}),
		);
		const abstention = auditReply(
			"insufficient_evidence",
			"No exact wake registration is established.",
		);
		await harness.respondPrivate(
			previouslyPaused
				? auditReply("accept", "The exact release run is pending.")
				: abstention,
		);
		const review = harness.entries.findLast(
			({ type }) => type === "pi-continue-watchdog:unlock-review",
		);
		assert.ok(review, "the watchdog must have reached review");
		assert.equal(registrations, previouslyPaused ? 1 : 0);
		assert.equal(
			taskSnapshots(harness).length,
			1,
			"legacy task history is not rewritten",
		);
		assert.deepEqual(auditCounts(harness), [[1, 0]]);
		if (previouslyPaused) {
			assert.equal(harness.triggeredTurns, 0);
			assert.equal(harness.controller.snapshot.locked, true);
			assert.equal(harness.controller.snapshot.callbackSuspended, true);
			assert.match(JSON.stringify(review.data), /"outcome":"supported"/);
			const status = harness.entries.filter(
				({ type }) => type === "pi-continue-watchdog:ai-unlock",
			);
			assert.equal(status.length, 1);
			const [received] = status;
			assert.match(
				JSON.stringify(received?.data),
				/"effect":"callback-suspended"/,
			);
			assert.match(
				JSON.stringify(received?.data),
				/Waiting for GitHub Actions example\/owned run 27182/,
			);
			completeWake({
				kind: "terminal",
				run: dependency,
				headSha,
				conclusion: "success",
			});
			await waitFor(
				() => managedWakes(harness).length === 1,
				"verified callback did not hand off",
			);
			harness.runtime.reconcileIdle();
			harness.runtime.reconcileIdle();
			assert.equal(managedWakes(harness).length, 1);
			assert.equal(harness.triggeredTurns, 1);
			assert.match(
				JSON.stringify(managedWakes(harness)[0]),
				/does not authorize publishing or cleanup/,
			);
		} else {
			assert.match(JSON.stringify(review.data), /"outcome":"abstained"/);
			assert.equal(harness.triggeredTurns, 1);
			assert.equal(harness.controller.snapshot.attempt, 1);
			assert.match(
				JSON.stringify(harness.sent.at(-1)?.message),
				/WATCHDOG_RECOVERY.*review-insufficient-evidence.*Compare the recorded GitHub Actions/,
			);
			const previousRef = dependencyRef(harness.privateDriver, "ci");
			await observeContinuationStart(harness);
			harness.streaming = false;
			await settleOnly(harness);
			harness.runtime.reconcileIdle();
			harness.clock.fire(harness.clock.records.length - 1);
			await harness.startDecision();
			assert.notEqual(dependencyRef(harness.privateDriver, "ci"), previousRef);
			await harness.respondPrivate(
				harness.answerUnlock(
					"Still verifying exact Release run.",
					"WAIT_CALLBACK",
				),
			);
			await harness.respondPrivate(abstention);
			assert.equal(harness.triggeredTurns, 1);
			assert.equal(harness.controller.snapshot.primaryAttempt, 0);
			assert.equal(harness.controller.snapshot.totalAttempt, 1);
			assert.equal(harness.controller.snapshot.locked, false);
			const status = harness.entries.filter(
				({ type }) => type === "pi-continue-watchdog:ai-unlock",
			);
			assert.equal(
				status.length,
				1,
				"one pause after the one durable verification",
			);
			assert.match(JSON.stringify(status[0]?.data), /could not be verified/);
			assert.match(
				JSON.stringify(status[0]?.data),
				/"effect":"paused-unlocked"/,
			);
		}
	});
}

for (const reasonType of ["JOB_DONE", "WAIT_USER", "JOB_BLOCKED"] as const) {
	test(`inconclusive audit respects the local ${reasonType} boundary`, async () => {
		const harness = createHarness({
			config: {
				unlockReviewEnabled: true,
				reasonTypes: ["JOB_DONE", "WAIT_USER", "JOB_BLOCKED"],
			},
		});
		harness.branch.push(
			userEntry(
				"request",
				"Verify the parser fixtures against the existing tests, without editing the files.",
			),
		);
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw(unlockArgs(reasonType, "Original candidate.")),
		);
		await harness.respondPrivate(
			auditReply("insufficient_evidence", "The comparison is not confirmed."),
		);
		assert.deepEqual(auditCounts(harness), [[1, 0]]);
		const statuses = harness.entries.filter(
			({ type }) => type === "pi-continue-watchdog:ai-unlock",
		);
		if (reasonType === "JOB_DONE") {
			assert.equal(harness.triggeredTurns, 1);
			assert.equal(harness.controller.snapshot.attempt, 1);
			assert.equal(statuses.length, 0);
			const handoff = JSON.stringify(harness.sent.at(-1));
			assert.match(
				handoff,
				/WATCHDOG_RECOVERY.*review-insufficient-evidence.*Verify the parser fixtures against the existing tests/,
			);
		} else {
			assert.equal(harness.triggeredTurns, 0);
			assert.equal(harness.controller.snapshot.locked, false);
			assert.equal(statuses.length, 1);
			assert.match(
				JSON.stringify(statuses[0]?.data),
				/"effect":"paused-unlocked"/,
			);
		}
	});
}

test("stop review relays a prose-only approval request to the main questionnaire", async () => {
	const harness = createHarness({
		config: {
			unlockReviewEnabled: true,
			continuePrompt: "Do ordinary work immediately.",
		},
	});
	harness.activeTools.push("ask_user_question");
	harness.branch.push(
		userEntry(
			"release-scope",
			"Prepare the release notes. Ask me before publishing.",
		),
		{
			id: "approval-request",
			type: "message",
			message: {
				role: "assistant",
				content: [
					{
						type: "text",
						text: "I need your approval before publishing; I will stop here.",
					},
				],
			},
		},
	);
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerUnlock("Publishing needs approval.", "WAIT_USER"),
	);
	const ask = auditReply("ask_only", "Publishing requires a user decision.");
	await harness.respondPrivate(ask);
	assert.deepEqual(auditCounts(harness), [[1, 0]]);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.controller.snapshot.attempt, 1);
	const continuation =
		harness.sent.find(({ options }) => options?.triggerTurn)?.message.content ??
		"";
	assert.match(continuation, /ask_user_question/);
	assert.match(continuation, /This is not user approval/);
	assert.doesNotMatch(continuation, /Do ordinary work immediately/);
	assert.equal(
		harness.entries.filter(
			({ type }) => type === "pi-continue-watchdog:ai-unlock",
		).length,
		0,
	);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	await settleOnly(harness);
	harness.clock.fire(harness.clock.records.length - 1);
	await settleResponse(
		harness,
		harness.answerUnlock("Still needs the same approval.", "WAIT_USER"),
	);
	await harness.respondPrivate(ask);
	assert.deepEqual(auditCounts(harness), [
		[1, 0],
		[1, 0],
	]);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.controller.snapshot.attempt, 1);
});

test("an ask-only verdict cannot publish after tool removal or user takeover", async () => {
	for (const scenario of ["tool removed", "user takeover"] as const) {
		const harness = createHarness({
			config: { unlockReviewEnabled: true },
		});
		harness.activeTools.push("ask_user_question");
		harness.branch.push(userEntry("intent", "Ask before publishing."), {
			id: "ask-statement",
			type: "message",
			message: {
				role: "assistant",
				content: [{ type: "text", text: "I need approval before publishing." }],
			},
		});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerUnlock("Approval is needed.", "WAIT_USER"),
		);
		await harness.respondPrivate({
			...auditReply("ask_only", "Publishing requires a user decision."),
			async effect() {
				if (scenario === "tool removed") harness.activeTools.pop();
				else await harness.startUnrelatedRun();
			},
		});
		assert.equal(harness.triggeredTurns, 0, scenario);
		assert.equal(harness.controller.snapshot.attempt, 0, scenario);
	}
});

test("private ask-only continuation uses the same main-source eligibility gate", async () => {
	for (const scenario of [
		"eligible",
		"inactive",
		"headless",
		"no-ask",
		"no-reply",
		"already-asked",
		"different-question",
		"different-question-via-review",
		"user-hold",
	] as const) {
		const viaReview = scenario === "different-question-via-review";
		const differentIssue = viaReview || scenario === "different-question";
		const harness = createHarness({
			hasUI: scenario !== "headless",
			config: { unlockReviewEnabled: viaReview },
		});
		if (scenario !== "inactive") harness.activeTools.push("ask_user_question");
		harness.branch.push(
			userEntry(
				"release-input",
				scenario === "no-ask"
					? "Prepare the release notes. Do not ask me questions."
					: scenario === "user-hold"
						? "Stop this work."
						: "Prepare release notes. Ask before publishing.",
			),
		);
		if (scenario === "already-asked") {
			harness.branch.push({
				id: "previous-ask",
				type: "message",
				message: {
					role: "toolResult",
					toolName: "ask_user_question",
					toolCallId: "cancelled-ask",
					content: [],
					details: { cancelled: true },
				},
			});
		}
		if (differentIssue) {
			harness.branch.push(
				{
					id: "format-question",
					type: "message",
					message: {
						role: "assistant",
						content: [
							{
								type: "toolCall",
								name: "ask_user_question",
								id: "format",
								arguments: {
									questions: [
										{ question: "Use Markdown for the release notes?" },
									],
								},
							},
						],
					},
				},
				{
					id: "format-answer",
					type: "message",
					message: {
						role: "toolResult",
						toolName: "ask_user_question",
						toolCallId: "format",
						content: [],
						details: {
							cancelled: false,
							answers: [
								{
									question: "Use Markdown for the release notes?",
									answer: "QUESTIONNAIRE_PRIVATE_ANSWER",
								},
							],
						},
					},
				},
			);
		}
		if (scenario !== "no-reply")
			harness.branch.push({
				id: "release-report",
				type: "message",
				message: {
					role: "assistant",
					content: [
						{ type: "text", text: "I need your approval before publishing." },
					],
				},
			});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			viaReview
				? harness.answerUnlock("Publishing needs approval.", "WAIT_USER")
				: harness.answerRaw({
						...continueArgs("WORK_REMAINS", "Ask before publishing."),
						ask_only: true,
					}),
		);
		if (viaReview)
			await harness.respondPrivate(
				auditReply(
					"ask_only",
					"Publishing approval is distinct from formatting.",
				),
			);
		assert.equal(harness.privateDriver.children.length, viaReview ? 2 : 1);
		assert.doesNotMatch(
			JSON.stringify(harness.sent),
			/QUESTIONNAIRE_PRIVATE_ANSWER/,
		);
		const shouldAsk = scenario === "eligible" || differentIssue;
		assert.equal(harness.triggeredTurns, shouldAsk ? 1 : 0, scenario);
		if (shouldAsk)
			assert.match(
				JSON.stringify(harness.sent.at(-1)),
				/Use ask_user_question/,
			);
	}
});

// ---------- ask-only release after a matching human answer ----------

const SLICE_QUESTION = {
	header: "Slices",
	question: "Which requested slices should I do now?",
	multiSelect: false,
	options: [
		{ label: "Slice A", description: "Only the first slice." },
		{ label: "Both slices", description: "Both requested slices." },
	],
};

function toolCallBlock(
	id: string,
	name: string,
	args: Record<string, unknown>,
): unknown {
	return { type: "toolCall", id, name, arguments: args };
}

const SLICE_MULTI_QUESTION = { ...SLICE_QUESTION, multiSelect: true };

function questionnaireAssistant(
	callId = "ask-1",
	extra: unknown[] = [],
	question: unknown = SLICE_QUESTION,
) {
	return assistant(
		[
			toolCallBlock(callId, "ask_user_question", {
				questions: [question],
			}),
			...extra,
		],
		"toolUse",
	);
}

function questionnaireResult(
	details: unknown,
	overrides: Record<string, unknown> = {},
): unknown {
	return {
		role: "toolResult",
		toolCallId: "ask-1",
		toolName: "ask_user_question",
		content: [text("questionnaire receipt")],
		details,
		isError: false,
		timestamp: 1,
		...overrides,
	};
}

const BOTH_SLICES = {
	cancelled: false,
	answers: [
		{
			questionIndex: 0,
			question: SLICE_QUESTION.question,
			kind: "option",
			answer: "Both slices",
		},
	],
};

// The pi-continuity follow-up: three skill reads and one task update.
const FOLLOW_UP_CALLS = [
	["skill-read-1", "read", { path: "skills/openspec-apply/SKILL.md" }],
	["skill-read-2", "read", { path: "skills/openspec-verify/SKILL.md" }],
	["skill-read-3", "read", { path: "skills/openspec-archive/SKILL.md" }],
	["todo-update-1", "todo", { action: "update", id: 1, status: "doing" }],
] as const;

function followUpAssistant(): unknown {
	return assistant(
		[
			text("Starting both slices."),
			...FOLLOW_UP_CALLS.map(([id, name, args]) =>
				toolCallBlock(id, name, args),
			),
		],
		"toolUse",
	);
}

async function lastHandlerResult(
	harness: Harness,
	name: string,
	event: unknown,
): Promise<unknown> {
	let result: unknown;
	for (const handler of harness.handlers.get(name) ?? []) {
		const value = await handler(event as never, harness.ctx);
		if (value !== undefined) result = value;
	}
	return result;
}

function toolCallEvent(id: string, name: string, input: unknown = {}) {
	return { type: "tool_call", toolCallId: id, toolName: name, input };
}

async function endTurn(
	harness: Harness,
	message: unknown,
	toolResults: readonly unknown[],
): Promise<unknown> {
	return lastHandlerResult(harness, "turn_end", {
		type: "turn_end",
		turnIndex: 0,
		message,
		toolResults,
		messageEntryId: "turn-message",
		toolResultEntryIds: toolResults.map((_, index) => `turn-result-${index}`),
		entries: [],
		continue: false,
	});
}

/** Dispatch the admitted questionnaire in the running owned handoff. */
async function dispatchQuestionnaire(
	harness: Harness,
	question: unknown = SLICE_QUESTION,
): Promise<unknown> {
	const message = questionnaireAssistant("ask-1", [], question);
	assert.equal(await harness.endMainMessage(message), undefined);
	assert.equal(
		await lastHandlerResult(
			harness,
			"tool_call",
			toolCallEvent("ask-1", "ask_user_question"),
		),
		undefined,
	);
	return message;
}

async function startAskOnlyHandoff(
	entry: "initial" | "review",
	hooks: string[] = [],
): Promise<Harness> {
	const harness = createHarness({
		config: { unlockReviewEnabled: entry === "review" },
		onHook: (name) => hooks.push(name),
	});
	harness.activeTools.push("ask_user_question");
	harness.branch.push(
		userEntry(
			"slice-scope",
			"Prepare the two requested slices. Ask me which slices to do first.",
		),
		{
			id: "slice-request",
			type: "message",
			message: {
				role: "assistant",
				content: [
					text("I need your choice of slices before continuing; I will stop."),
				],
			},
		},
	);
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		entry === "review"
			? harness.answerUnlock("The slice choice is still needed.", "WAIT_USER")
			: harness.answerRaw({
					...continueArgs("WORK_REMAINS", "Ask which slices to do."),
					ask_only: true,
				}),
	);
	if (entry === "review")
		await harness.respondPrivate(
			auditReply("ask_only", "Ask which slices the user wants."),
		);
	assert.equal(
		harness.privateDriver.children.length,
		entry === "review" ? 2 : 1,
		entry,
	);
	assert.equal(harness.triggeredTurns, 1, entry);
	const continuation = harness.sent.at(-1)?.message.content ?? "";
	assert.match(continuation, /Use ask_user_question/);
	await observeContinuationStart(harness);
	return harness;
}

function stripped(result: unknown): DecisionMessageReplacement["message"] {
	assert.ok(result, "expected the restricted reply to be rewritten");
	const message = (result as DecisionMessageReplacement).message;
	assert.equal(message.stopReason, "stop");
	assert.equal(
		(message.content as Array<{ type: string }>).some(
			(block) => block.type === "toolCall",
		),
		false,
	);
	return message;
}

test("an answered ask-only questionnaire releases ordinary tools in the same run for both entry paths", async () => {
	for (const entry of ["initial", "review"] as const) {
		const hooks: string[] = [];
		const harness = await startAskOnlyHandoff(entry, hooks);
		const asked = await dispatchQuestionnaire(harness);
		const before = {
			turns: harness.triggeredTurns,
			attempt: harness.controller.snapshot.attempt,
			locked: harness.controller.snapshot.locked,
			snapshot: JSON.stringify(harness.controller.snapshot),
			sent: harness.sent.length,
			entries: harness.entries.length,
			hooks: hooks.length,
			privatePrompts: harness.privateDriver.children.reduce(
				(sum, child) => sum + child.prompts.length,
				0,
			),
		};
		assert.equal(
			await endTurn(harness, asked, [questionnaireResult(BOTH_SLICES)]),
			undefined,
			"turn_end only observes",
		);
		// The same main run: the follow-up keeps its calls, IDs and toolUse.
		const followUp = followUpAssistant();
		assert.equal(await harness.endMainMessage(followUp), undefined, entry);
		const admitted: string[] = [];
		for (const [id, name, args] of FOLLOW_UP_CALLS) {
			assert.equal(
				await lastHandlerResult(
					harness,
					"tool_call",
					toolCallEvent(id, name, args),
				),
				undefined,
				id,
			);
			admitted.push(id);
		}
		assert.deepEqual(
			admitted,
			FOLLOW_UP_CALLS.map(([id]) => id),
		);
		// A duplicate observation of the answer and the follow-up turn are inert.
		await endTurn(harness, asked, [questionnaireResult(BOTH_SLICES)]);
		await endTurn(
			harness,
			followUp,
			FOLLOW_UP_CALLS.map(([id, name]) => ({
				role: "toolResult",
				toolCallId: id,
				toolName: name,
				content: [text(`${id} result`)],
				isError: false,
				timestamp: 1,
			})),
		);
		const finalReply = assistant([text("Both slices started.")]);
		assert.equal(await harness.endMainMessage(finalReply), undefined);
		assert.equal(harness.triggeredTurns, before.turns, entry);
		assert.equal(harness.controller.snapshot.attempt, before.attempt, entry);
		assert.equal(harness.controller.snapshot.locked, before.locked, entry);
		assert.equal(
			JSON.stringify(harness.controller.snapshot),
			before.snapshot,
			entry,
		);
		assert.equal(harness.sent.length, before.sent, entry);
		assert.equal(harness.entries.length, before.entries, entry);
		assert.equal(hooks.length, before.hooks, entry);
		assert.equal(
			harness.privateDriver.children.reduce(
				(sum, child) => sum + child.prompts.length,
				0,
			),
			before.privatePrompts,
			"no second private decision or review",
		);
		assert.equal(harness.aborts, 0, entry);
	}
});

test("answer forms that end the ask-only restriction include typed, multi-select and refusal", async () => {
	const variants: Array<[string, unknown, unknown?]> = [
		[
			"multi-select without text",
			{
				cancelled: false,
				answers: [
					{
						questionIndex: 0,
						question: SLICE_QUESTION.question,
						kind: "multi",
						answer: null,
						selected: ["Slice A", "Both slices"],
					},
				],
			},
			SLICE_MULTI_QUESTION,
		],
		[
			"typed",
			{
				cancelled: false,
				answers: [
					{
						questionIndex: 0,
						question: SLICE_QUESTION.question,
						kind: "custom",
						answer: "CSV with a header",
					},
				],
			},
		],
		[
			"explicit no",
			{
				cancelled: false,
				answers: [
					{
						questionIndex: 0,
						question: SLICE_QUESTION.question,
						kind: "custom",
						answer: "No, keep it local",
					},
				],
			},
		],
		[
			"audited wording",
			{
				cancelled: false,
				answers: [
					{
						questionIndex: 0,
						question: `Review added context.\n\n${SLICE_QUESTION.question}`,
						kind: "option",
						answer: "Slice A",
					},
				],
				presentedQuestions: [
					{
						originalIndex: 0,
						question: `Review added context.\n\n${SLICE_QUESTION.question}`,
					},
				],
			},
		],
		[
			"minimal pair",
			{
				cancelled: false,
				answers: [{ question: SLICE_QUESTION.question, answer: "Both" }],
			},
		],
	];
	for (const [label, details, question] of variants) {
		const harness = await startAskOnlyHandoff("initial");
		const asked = await dispatchQuestionnaire(harness, question);
		await endTurn(harness, asked, [questionnaireResult(details)]);
		assert.equal(
			await harness.endMainMessage(followUpAssistant()),
			undefined,
			label,
		);
		assert.equal(
			await lastHandlerResult(
				harness,
				"tool_call",
				toolCallEvent("todo-update-1", "todo"),
			),
			undefined,
			label,
		);
	}
});

test("non-answers and unrelated results keep the ask-only restriction", async () => {
	const answer = BOTH_SLICES.answers[0];
	const cases: Array<[string, (asked: unknown) => [unknown, unknown[]]]> = [
		[
			"cancelled",
			(m) => [m, [questionnaireResult({ cancelled: true, answers: [] })]],
		],
		[
			"cancelled with answer",
			(m) => [m, [questionnaireResult({ ...BOTH_SLICES, cancelled: true })]],
		],
		[
			"failed",
			(m) => [m, [questionnaireResult(BOTH_SLICES, { isError: true })]],
		],
		[
			"provider error",
			(m) => [
				m,
				[questionnaireResult({ ...BOTH_SLICES, error: "audit_failed" })],
			],
		],
		[
			"empty",
			(m) => [m, [questionnaireResult({ cancelled: false, answers: [] })]],
		],
		[
			"audit without presented question",
			(m) => [
				m,
				[
					questionnaireResult({
						cancelled: false,
						answers: [],
						presentedQuestions: [],
						audit: { dispositions: [] },
					}),
				],
			],
		],
		[
			"note only",
			(m) => [
				m,
				[
					questionnaireResult({
						cancelled: false,
						answers: [{ ...answer, kind: "custom", answer: null, notes: "x" }],
					}),
				],
			],
		],
		[
			"empty selection",
			(m) => [
				m,
				[
					questionnaireResult({
						cancelled: false,
						answers: [{ ...answer, kind: "multi", answer: null, selected: [] }],
					}),
				],
			],
		],
		[
			"skipped question",
			(m) => [m, [questionnaireResult({ ...BOTH_SLICES, unanswered: [0] })]],
		],
		[
			"wrong question",
			(m) => [
				m,
				[
					questionnaireResult({
						cancelled: false,
						answers: [{ ...answer, question: "Publish now?" }],
					}),
				],
			],
		],
		[
			"conflicting index",
			(m) => [
				m,
				[
					questionnaireResult({
						cancelled: false,
						answers: [{ ...answer, questionIndex: 1 }],
					}),
				],
			],
		],
		[
			"different call",
			(m) => [m, [questionnaireResult(BOTH_SLICES, { toolCallId: "ask-2" })]],
		],
		[
			"different assistant turn",
			() => [
				questionnaireAssistant("ask-2"),
				[questionnaireResult(BOTH_SLICES, { toolCallId: "ask-2" })],
			],
		],
		["missing result", (m) => [m, []]],
	];
	for (const [label, build] of cases) {
		const harness = await startAskOnlyHandoff("review");
		const asked = await dispatchQuestionnaire(harness);
		const [message, results] = build(asked);
		await endTurn(harness, message, results);
		stripped(await harness.endMainMessage(followUpAssistant()));
		assert.deepEqual(
			await lastHandlerResult(
				harness,
				"tool_call",
				toolCallEvent("ask-3", "ask_user_question"),
			),
			{
				block: true,
				terminate: true,
				reason: "This watchdog handoff can only issue one questionnaire.",
			},
			label,
		);
	}
});

test("a mixed ask-only batch executes nothing and a later answer cannot revive it", async () => {
	const harness = await startAskOnlyHandoff("initial");
	const mixed = questionnaireAssistant("ask-1", [
		toolCallBlock("edit-1", "edit", { path: "report.csv" }),
	]);
	stripped(await harness.endMainMessage(mixed));
	for (const [id, name] of [
		["ask-1", "ask_user_question"],
		["edit-1", "edit"],
	] as const)
		assert.ok(
			await lastHandlerResult(harness, "tool_call", toolCallEvent(id, name)),
			id,
		);
	await endTurn(harness, questionnaireAssistant(), [
		questionnaireResult(BOTH_SLICES),
	]);
	stripped(await harness.endMainMessage(followUpAssistant()));
});

test("settlement, takeover and native abort still isolate ask-only handoffs", async () => {
	// Settlement before an answer retires the handoff; a late answer is inert.
	const settled = await startAskOnlyHandoff("initial");
	const asked = await dispatchQuestionnaire(settled);
	settled.streaming = false;
	await settleOnly(settled);
	await endTurn(settled, asked, [questionnaireResult(BOTH_SLICES)]);
	assert.equal(
		await lastHandlerResult(
			settled,
			"tool_call",
			toolCallEvent("bash-1", "bash"),
		),
		undefined,
	);
	// User takeover ends watchdog ownership; a later answer cannot be replayed.
	const takeover = await startAskOnlyHandoff("review");
	const takeoverAsk = await dispatchQuestionnaire(takeover);
	await takeover.startUnrelatedRun();
	await endTurn(takeover, takeoverAsk, [questionnaireResult(BOTH_SLICES)]);
	assert.equal(await takeover.endMainMessage(followUpAssistant()), undefined);
	// A native abort yields no result and cannot release; settlement isolates.
	const aborted = await startAskOnlyHandoff("initial");
	const abortedAsk = await dispatchQuestionnaire(aborted);
	await endTurn(
		aborted,
		{ ...(abortedAsk as object), stopReason: "aborted" },
		[],
	);
	stripped(await aborted.endMainMessage(followUpAssistant()));
	aborted.streaming = false;
	await aborted.fire("agent_settled", { type: "agent_settled", aborted: true });
	assert.equal(
		await lastHandlerResult(
			aborted,
			"tool_call",
			toolCallEvent("bash-1", "bash"),
		),
		undefined,
	);
});

test("both ask-only entry paths emit the same answer-scoped guidance", async () => {
	for (const entry of ["initial", "review"] as const) {
		const harness = await startAskOnlyHandoff(entry);
		const prompt = harness.sent.find(({ options }) => options?.triggerTurn)
			?.message.content;
		assert.ok(prompt, entry);
		assert.match(prompt, /Use ask_user_question to ask the outstanding/);
		assert.match(prompt, /before the user answers/);
		assert.match(prompt, /evaluate it in this same run/);
		assert.match(prompt, /including a refusal, is not blanket authorization/);
		assert.match(prompt, /respect a refusal or narrower scope/);
		assert.match(prompt, /separate approval or workflow invocation/);
		assert.match(prompt, /Do not re-ask an answered question/);
		assert.match(prompt, /This is not user approval/);
		assert.doesNotMatch(prompt, /Resume all unfinished work|in parallel/);
	}
});

test("a review that supports a concrete user boundary does not start a questionnaire", async () => {
	for (const [input, reply, reason] of [
		[
			"Check the workflow.",
			"Please authenticate in your browser first.",
			"WAIT_USER",
		],
		[
			"Accept release approval only in the issue tracker.",
			"Please record your approval in the issue tracker.",
			"WAIT_USER",
		],
		[
			"Prepare a summary; do not wait on optional preferences.",
			"The summary is ready. I can also make a chart.",
			"JOB_DONE",
		],
		[
			"You already have permission to publish; first prepare a summary.",
			"The summary is ready; publishing is not part of my remaining work.",
			"JOB_DONE",
		],
	] as const) {
		const harness = createHarness({
			config: { unlockReviewEnabled: true },
		});
		harness.activeTools.push("ask_user_question");
		harness.branch.push(userEntry("scope", input), {
			id: "reply",
			type: "message",
			message: { role: "assistant", content: [{ type: "text", text: reply }] },
		});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(harness, harness.answerUnlock(reply, reason));
		await harness.respondPrivate(
			auditReply("accept", "No questionnaire is needed for this stop."),
		);
		assert.deepEqual(auditCounts(harness), [[1, 0]]);
		assert.equal(harness.triggeredTurns, 0);
	}
});

test("review failure recovers unfinished authorized work but not a delivered read-only answer", async () => {
	for (const item of [
		{
			request: "Verify the parser fixtures against the tests.",
			reply: "I located the fixtures; the comparison is still pending.",
			turns: 1,
		},
		{
			request: "What does process exit status 0 mean?",
			reply:
				"Exit status 0 conventionally signals that the process completed successfully.",
			turns: 0,
		},
	]) {
		const harness = createHarness({
			config: { unlockReviewEnabled: true },
		});
		harness.branch.push(userEntry("request", item.request), {
			id: "ordinary-answer",
			type: "message",
			message: {
				role: "assistant",
				content: [text(item.reply)],
				stopReason: "stop",
			},
		});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw(unlockArgs("JOB_DONE", "The answer is complete.")),
		);
		await harness.respondPrivate({
			throw: new Error("Auditor transport failure"),
		});
		assert.equal(harness.triggeredTurns, item.turns, item.request);
	}
});

test("a current user hold blocks continuation and historical CI verification", async () => {
	const harness = createHarness({
		config: {
			unlockReviewEnabled: true,
			reasonTypes: ["JOB_DONE", "WAIT_USER", "WAIT_CALLBACK"],
		},
	});
	harness.branch.push(
		userEntry(
			"initial",
			"Verify https://github.com/example/owned/actions/runs/27182.",
		),
		userEntry("hold", "Do not check that run or proceed until I approve."),
		userEntry("neutral", "Thanks for the update."),
	);
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw(unlockArgs("JOB_DONE", "Original candidate.")),
	);
	assert.equal(harness.privateDriver.children.length, 1);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	const statuses = harness.entries.filter(
		({ type }) => type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(statuses.length, 1);
	assert.match(
		JSON.stringify(statuses[0]?.data),
		/put this work on hold.*paused-unlocked/,
	);
});

test("a managed task cannot suspend on a promised but unregistered wake", async () => {
	const harness = createHarness({
		config: { reasonTypes: ["JOB_DONE", "WAIT_CALLBACK"] },
	});
	harness.branch.push(
		userEntry("request", "Verify main after CI."),
		seededActiveTask(),
	);
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw({
			...unlockArgs("WAIT_CALLBACK", "CI will wake this session."),
			task_assessment: { ...taskAssessment, remaining: ["Verify main"] },
		}),
	);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.triggeredTurns, 0);
	assert.match(
		JSON.stringify(harness.entries),
		/No current dependency could be bound/,
	);
});

async function enterManagedCIWait(
	early = false,
	host?: {
		readonly isIdle?: () => boolean;
		readonly reportPane?: (working: boolean | null) => void;
		readonly dispatchManagedWake?: (
			message: Parameters<ExtensionAPI["sendMessage"]>[0],
		) => void;
	},
) {
	const run: GitHubRunIdentity = {
		repository: "xz-dev/procward",
		runId: "46920506669",
	};
	let resolve!: (result: GitHubRunTerminal) => void;
	const completion = new Promise<GitHubRunTerminal>((complete) => {
		resolve = complete;
	});
	let cancels = 0;
	if (early)
		resolve({
			kind: "terminal",
			run,
			headSha: "a".repeat(40),
			conclusion: "success",
		});
	const harness = createHarness({
		...host,
		config: { reasonTypes: ["JOB_DONE", "WAIT_CALLBACK", "JOB_BLOCKED"] },
		watchGitHubRun: async (_pi, target) => {
			assert.deepEqual(target, run);
			return {
				kind: "watching",
				run,
				completion,
				cancel() {
					++cancels;
				},
			};
		},
	});
	harness.branch.push(
		userEntry(
			"request",
			"Verify main once https://github.com/xz-dev/procward/actions/runs/46920506669 finishes.",
		),
	);
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw({
			...unlockArgs(
				"WAIT_CALLBACK",
				"CI is still running.",
				dependencyRef(harness.privateDriver, "ci"),
			),
			task_assessment: {
				...taskAssessment,
				remaining: ["Verify main"],
				dependency: run,
			},
		}),
	);
	if (!early)
		await waitFor(
			() =>
				harness.entries.some(
					({ type, data }) =>
						type === "pi-continue-watchdog:ai-unlock" &&
						(data as { effect?: string }).effect === "callback-suspended",
				),
			"managed watch did not commit a suspension",
		);
	if (!early) assert.equal(harness.controller.snapshot.callbackSuspended, true);
	assert.equal(taskSnapshots(harness).length, 0);
	assert.equal(harness.controller.snapshot.attempt, 1);
	return { harness, run, resolve, cancels: () => cancels };
}

for (const fault of ["different-revision", "missing-authentication"] as const) {
	test(`verified dependency check leaves task incomplete on ${fault}`, async () => {
		const dependency = { repository: "example/owned", runId: "1482" };
		const headSha = "a".repeat(40);
		let registrations = 0;
		let cancels = 0;
		const harness = createHarness({
			config: { reasonTypes: ["JOB_DONE", "WAIT_CALLBACK", "JOB_BLOCKED"] },
			exec: async () => ({
				stdout: "git@github.com:example/owned.git",
				stderr: "",
				code: 0,
				killed: false,
				truncated: false,
			}),
			watchGitHubRun: async (_pi, target) => {
				registrations++;
				assert.deepEqual(target, { ...dependency, expectedHeadSha: headSha });
				return fault === "missing-authentication"
					? {
							kind: "unavailable",
							cause: "authentication-required",
							reason: "Inspecting this run requires GitHub authentication.",
						}
					: {
							kind: "watching",
							run: { ...target, expectedHeadSha: "b".repeat(40) },
							completion: Promise.resolve({
								kind: "unavailable",
								reason: "stale registration",
							}),
							cancel() {
								cancels++;
							},
						};
			},
		});
		harness.branch.push(
			userEntry("request", "Verify CI for the current branch."),
			toolEvidence(
				"rest-result",
				JSON.stringify({
					id: 1482,
					html_url: "https://github.com/example/owned/actions/runs/1482",
					status: "in_progress",
					head_sha: headSha,
				}),
			),
		);
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw({
				...unlockArgs(
					"WAIT_CALLBACK",
					"Expecting CI.",
					dependencyRef(harness.privateDriver, "ci"),
				),
				task_assessment: {
					...taskAssessment,
					remaining: ["Verify CI"],
					dependency,
					evidence: ["rest-result"],
				},
			}),
		);
		await settleOnly(harness);
		await settleOnly(harness);
		assert.equal(
			registrations,
			1,
			"unchanged evidence must not trigger a second probe",
		);
		assert.equal(cancels, fault === "different-revision" ? 1 : 0);
		assert.equal(harness.controller.snapshot.callbackSuspended, false);
		if (fault === "different-revision") {
			assert.equal(harness.triggeredTurns, 1);
			assert.match(
				JSON.stringify(harness.sent.at(-1)),
				/WATCHDOG_RECOVERY.*dependency-check.*Compare the recorded GitHub Actions.*Use retained evidence only/,
			);
		} else {
			assert.equal(harness.triggeredTurns, 0);
			assert.equal(harness.controller.snapshot.attempt, 0);
			const halts = harness.entries.filter(
				({ type }) => type === "pi-continue-watchdog:ai-unlock",
			);
			assert.equal(halts.length, 1);
			assert.match(
				JSON.stringify(halts[0]?.data),
				/requires GitHub authentication/,
			);
			assert.match(
				JSON.stringify(halts[0]?.data),
				/"effect":"paused-unlocked"/,
			);
		}
	});
}

for (const condition of [
	"timeout",
	"malformed",
	"wrong-sha",
	"auth",
] as const) {
	test(`production watcher distinguishes ${condition} from a credential boundary`, async () => {
		const url = "https://github.com/example/owned/actions/runs/1482";
		const run = {
			databaseId: 1482,
			url,
			headSha: "a".repeat(40),
			status: "in_progress",
		};
		let inspections = 0;
		const harness = createHarness({
			config: { reasonTypes: ["JOB_DONE", "WAIT_CALLBACK", "WAIT_USER"] },
			exec: async (command, args) => {
				assert.equal(command, "gh");
				assert.deepEqual(args.slice(0, 5), [
					"run",
					"view",
					"1482",
					"--repo",
					"example/owned",
				]);
				inspections++;
				return {
					stdout:
						condition === "malformed"
							? "not JSON"
							: JSON.stringify({ ...run, headSha: "b".repeat(40) }),
					stderr:
						"inspection error mentions credentials but carries no authority",
					code: condition === "auth" ? 4 : 0,
					killed: condition === "timeout",
					truncated: false,
				};
			},
		});
		harness.branch.push(
			userEntry("request", `Verify ${url}.`),
			toolEvidence("run-id", JSON.stringify(run)),
		);
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw(
				unlockArgs(
					"WAIT_CALLBACK",
					"Waiting for the exact run.",
					dependencyRef(harness.privateDriver, "ci"),
				),
			),
		);
		assert.equal(inspections, 1);
		assert.equal(harness.controller.snapshot.callbackSuspended, false);
		const halts = harness.entries.filter(
			({ type }) => type === "pi-continue-watchdog:ai-unlock",
		);
		if (condition === "auth") {
			assert.equal(harness.triggeredTurns, 0);
			assert.equal(halts.length, 1);
			assert.match(
				JSON.stringify(halts[0]?.data),
				/WAIT_USER.*requires GitHub authentication/,
			);
		} else {
			assert.equal(harness.triggeredTurns, 1);
			assert.equal(halts.length, 0);
			assert.match(
				JSON.stringify(harness.sent.at(-1)),
				/WATCHDOG_RECOVERY.*dependency-check.*Use retained evidence only/,
			);
		}
	});
}

function managedWakes(harness: Harness) {
	return harness.sent.filter(
		({ message }) =>
			message.customType === "pi-continue-watchdog:managed-ci-ready",
	);
}

test("a matching managed CI receipt waits behind existing work and wakes exactly once", async () => {
	const { harness, run, resolve, cancels } = await enterManagedCIWait();
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
	resolve({
		kind: "terminal",
		run,
		headSha: "a".repeat(40),
		conclusion: "failure",
	});
	await Promise.resolve();
	assert.equal(managedWakes(harness).length, 0);
	harness.streaming = false;
	await settleOnly(harness);
	await waitFor(
		() => managedWakes(harness).length === 1,
		"managed completion did not resume work",
	);
	const wake = managedWakes(harness)[0];
	await harness.fire("before_agent_start", {
		type: "before_agent_start",
		messageType: "custom",
		message: wake.message,
	});
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.controller.snapshot.attempt, 1);
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(cancels(), 1);
	assert.equal(managedWakes(harness).length, 1);
	assert.equal(taskSnapshots(harness).length, 0);
	assert.match(
		JSON.stringify(wake.message),
		/concluded failure.*grants no new authority/,
	);
	assert.equal(wake.message.display, true);
});

test("a pre-commit CI result goes directly to one ordinary verification, never suspension", async () => {
	const { harness, cancels } = await enterManagedCIWait(true);
	assert.equal(managedWakes(harness).length, 0);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(cancels(), 1);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.match(JSON.stringify(harness.sent), /VERIFYING.*46920506669.*success/);
	assert.doesNotMatch(JSON.stringify(harness.entries), /callback-suspended/);
	assert.equal(harness.controller.snapshot.primaryAttempt, 1);
	assert.equal(harness.controller.snapshot.totalAttempt, 1);
});

test("a swallowed native Pi startup rejection leaves a recoverable task and no second wake", async () => {
	let rejectStartup!: (reason: Error) => void;
	const startup = new Promise<never>((_resolve, reject) => {
		rejectStartup = reject;
	});
	const rawHost = Object.assign(
		Object.create(AgentSession.prototype) as object,
		{
			_isAgentRunActive: false,
			_prepareRun: () => startup,
			_flushPendingBashMessages() {},
			_flushPendingCustomMessages() {},
			_resolveIdleWaitIfIdle() {},
		},
	) as unknown as Pick<AgentSession, "isStreaming" | "sendCustomMessage">;
	let rejected = false;
	const { harness, run, resolve } = await enterManagedCIWait(false, {
		isIdle: () => !rawHost.isStreaming,
		dispatchManagedWake(message) {
			// Same void bridge as bindCore's sendMessage: rejection is consumed here.
			void rawHost
				.sendCustomMessage(message, { triggerTurn: true })
				.catch(() => {
					rejected = true;
				});
		},
	});
	resolve({
		kind: "terminal",
		run,
		headSha: "a".repeat(40),
		conclusion: "success",
	});
	await waitFor(() => rawHost.isStreaming, "native startup did not begin");
	rejectStartup(new Error("native prompt preparation failed"));
	await waitFor(
		() => rejected,
		"native startup rejection was not observed by the bridge",
	);
	await settleOnly(harness);
	const pauses = harness.entries.filter(
		({ type, data }) =>
			type === "pi-continue-watchdog:ai-unlock" &&
			(data as { effect?: string }).effect === "paused-unlocked",
	);
	assert.equal(pauses.length, 1);
	assert.match(
		JSON.stringify(pauses[0]?.data),
		/could not be started as ordinary work/,
	);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(taskSnapshots(harness).length, 0);
	assert.equal(harness.controller.snapshot.attempt, 1);
	await settleOnly(harness);
	assert.equal(managedWakes(harness).length, 1);
});

test("resume without live ownership keeps a recorded managed wait incomplete", async () => {
	const harness = createHarness();
	const original = seededActiveTask();
	harness.branch.push({
		...original,
		details: {
			...parseImplicitTaskState(original.details),
			disposition: "waiting",
			dependency: {
				repository: "xz-dev/procward",
				runId: "46920506669",
			},
		},
	});
	await startIdle(harness);
	const task = parseImplicitTaskState(taskSnapshots(harness).at(-1)?.details);
	assert.equal(task?.disposition, "waiting", "legacy history is not mutated");
	assert.deepEqual(task?.remaining, ["Verify main"]);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(managedWakes(harness).length, 0);
});

test("a wrong-run receipt and a late receipt after tree switch or manual stop cannot rearm work", async () => {
	for (const scenario of ["mismatch", "tree", "manual"] as const) {
		const { harness, run, resolve, cancels } = await enterManagedCIWait();
		if (scenario === "tree") {
			const leaf = harness.branch.at(-1)?.id;
			harness.branch.splice(
				0,
				harness.branch.length,
				userEntry("sibling", "Work elsewhere."),
			);
			await harness.fire("session_tree", {
				type: "session_tree",
				oldLeafId: leaf,
				newLeafId: "sibling",
			});
		}
		if (scenario === "manual") await harness.unlock();
		resolve({
			kind: "terminal",
			run: scenario === "mismatch" ? { ...run, runId: "12" } : run,
			headSha: "a".repeat(40),
			conclusion: "success",
		});
		await waitFor(() => cancels() === 1, "old live watch was not retired");
		assert.equal(managedWakes(harness).length, 0);
		assert.equal(harness.controller.snapshot.locked, false);
		if (scenario === "tree") {
			const branchStops = harness.entries.filter(
				({ type, data }) =>
					type === "pi-continue-watchdog:ai-unlock" &&
					(data as { reasonType?: string }).reasonType === "BRANCH_CHANGED",
			);
			assert.equal(branchStops.length, 1);
			assert.match(
				JSON.stringify(branchStops[0]?.data),
				/ended the previous automatic cycle/,
			);
		}
		if (scenario === "mismatch") {
			const statuses = harness.entries.filter(
				({ type, data }) =>
					type === "pi-continue-watchdog:ai-unlock" &&
					(data as { effect?: string }).effect === "paused-unlocked",
			);
			assert.equal(statuses.length, 1);
			assert.match(
				JSON.stringify(statuses[0]?.data),
				/did not return its bound GitHub Actions run and revision/,
			);
		}
	}
});

test("production watcher publishes one exact CI wake without certifying main or publication", async () => {
	const repo = "xz-dev/procward";
	const runId = "46920506669";
	const sha = "b5cb7fcb0292471d1d6957d248b1500a8d364524";
	const runData = {
		databaseId: Number(runId),
		url: `https://github.com/${repo}/actions/runs/${runId}`,
		headSha: sha,
	};
	const executed: string[][] = [];
	let finish!: (value: number) => void;
	const closed = new Promise<number>((resolve) => {
		finish = resolve;
	});
	let terminal = false;
	const harness = createHarness({
		config: {
			reasonTypes: ["JOB_DONE", "WAIT_CALLBACK", "JOB_BLOCKED", "WAIT_USER"],
		},
		async exec(command, args) {
			executed.push([command, ...args]);
			let stdout: string;
			if (command === "gh" && args[0] === "run" && args[1] === "view") {
				assert.equal(args[2], runId);
				assert.equal(args[4], repo);
				stdout = JSON.stringify({
					...runData,
					status: terminal ? "completed" : "queued",
					conclusion: terminal ? "success" : "",
				});
			} else if (command === "git" && args[0] === "config") {
				stdout = `git@github.com:${repo}.git`;
			} else assert.fail(`Unexpected command: ${command} ${args.join(" ")}`);
			return { stdout, stderr: "", killed: false, truncated: false, code: 0 };
		},
		watchGitHubRun: (pi, run, cwd, signal) =>
			watchGitHubRun(pi, run, cwd, signal, (args) => {
				assert.deepEqual(args.slice(0, 5), [
					"run",
					"watch",
					runId,
					"--repo",
					repo,
				]);
				return { started: Promise.resolve(true), closed };
			}),
	});
	harness.branch.push(
		userEntry(
			"request",
			"Verify CI and main. Upload only together with the user.",
		),
		toolEvidence("ci-list", JSON.stringify([{ ...runData, status: "queued" }])),
	);
	await startIdle(harness);
	await harness.openDecision();
	const dependency = { repository: repo, runId };
	await settleResponse(
		harness,
		harness.answerRaw({
			...unlockArgs(
				"WAIT_CALLBACK",
				"CI is pending.",
				dependencyRef(harness.privateDriver, "ci"),
			),
			task_assessment: { ...taskAssessment, dependency },
		}),
	);
	await waitFor(
		() => harness.controller.snapshot.callbackSuspended,
		"pending run is not suspended",
	);
	assert.equal(managedWakes(harness).length, 0);
	terminal = true;
	finish(0);
	await waitFor(
		() => managedWakes(harness).length === 1,
		"matching GitHub completion did not wake Pi",
	);
	const wake = managedWakes(harness)[0];
	assert.equal(wake.options?.triggerTurn, true);
	assert.match(
		JSON.stringify(wake.message),
		/46920506669 concluded success.*does not authorize publishing or cleanup/,
	);
	assert.equal(taskSnapshots(harness).length, 0);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.deepEqual(
		executed.map((args) => args.slice(0, 2)),
		[
			["git", "config"],
			["gh", "run"],
			["gh", "run"],
		],
	);
});

for (const { name, sequence, maxContinue, budgetWins = false } of [
	{
		name: "three consecutive failures then stop",
		sequence: "FFFF",
		maxContinue: 6,
	},
	{
		name: "mixed stages and revised task share the same streak",
		sequence: "FRIF",
		maxContinue: 6,
	},
	{
		name: "valid continuation resets streak, not budget",
		sequence: "FFCFFFF",
		maxContinue: 8,
	},
	{
		name: "hard total budget wins before the streak limit",
		sequence: "FFFCFF",
		maxContinue: 2,
		budgetWins: true,
	},
])
	test(`settled watchdog recovery: ${name}`, async () => {
		// The driver emits one inquiry's terminal result, not its transport retries.
		const harness = createHarness({
			config: { unlockReviewEnabled: true, maxContinue },
		});
		harness.branch.push(
			userEntry(
				"request",
				"Verify the approved change against the current tests.",
			),
			seededActiveTask(),
		);
		await startIdle(harness);
		const expectedTurns = budgetWins ? sequence.length : sequence.length - 1;
		for (const [index, outcome] of Array.from(sequence).entries()) {
			const inquiry = index + 1;
			if (inquiry === 1) await harness.openDecision();
			else {
				harness.runtime.reconcileIdle();
				assert.equal(
					harness.runtime.getTriggerStatus().blocker,
					null,
					JSON.stringify(harness.runtime.getTriggerStatus()),
				);
				harness.clock.fire(harness.clock.records.length - 1);
			}
			if (outcome === "I") {
				for (let attempt = 0; attempt < 3; attempt++)
					await settleResponse(harness, harness.answerInvalid());
			} else
				await settleResponse(
					harness,
					outcome === "C" || outcome === "R"
						? harness.answerRaw({
								...(outcome === "C"
									? continueArgs()
									: unlockArgs("JOB_DONE", "All checked.")),
								task_assessment: {
									...taskAssessment,
									remaining: ["Verify main"],
								},
							})
						: {
								stopReason: "error",
								errorMessage:
									'API error (502): {"message":"Upstream authentication failed"}',
							},
				);
			if (outcome === "R")
				await harness.respondPrivate({
					throw: new Error("Auditor transport failure"),
				});
			assert.equal(
				(await harness.privateDriver.current?.result)?.kind,
				outcome === "F"
					? "execution-error"
					: outcome === "I" || outcome === "R"
						? "decision-failed"
						: "decision",
			);
			assert.equal(harness.privateDriver.operations.length, inquiry);
			assert.equal(harness.triggeredTurns, Math.min(expectedTurns, inquiry));
			if (inquiry > expectedTurns) break;
			assert.equal(harness.controller.snapshot.locked, true);
			assert.equal(harness.controller.snapshot.attempt, inquiry);
			if (budgetWins) {
				const expectedPrimary = sequence
					.slice(0, inquiry)
					.split("")
					.filter((letter) => letter === "C").length;
				assert.equal(
					harness.controller.snapshot.primaryAttempt,
					expectedPrimary,
				);
				assert.equal(harness.controller.snapshot.totalAttempt, inquiry);
			}
			const fold = harness.sent.findLast(
				({ message }) =>
					parseDecisionFoldDetails(message.details)?.watchdogOutcome ===
					"continue",
			);
			assert.ok(fold);
			if (outcome !== "C") {
				const stage =
					outcome === "F"
						? "private-execution"
						: outcome === "I"
							? "private-format"
							: "review-no-answer";
				assert.match(
					JSON.stringify(fold.message),
					new RegExp(
						`WATCHDOG_RECOVERY.*${stage}.*Verify the approved change against the current tests`,
					),
				);
			}
			assert.doesNotMatch(
				JSON.stringify(fold.message),
				/502|Upstream authentication failed/,
			);
			harness.streaming = true;
			await harness.fire("agent_start", { type: "agent_start" });
			await harness.fire("message_start", {
				type: "message_start",
				message: { role: "custom", ...fold.message, timestamp: Date.now() },
			});
			harness.streaming = false;
			await settleOnly(harness);
			if (sequence === "FRIF" && inquiry === 1) {
				const state = parseImplicitTaskState(
					taskSnapshots(harness).at(-1)?.details,
				);
				assert.ok(state);
				harness.branch.push({
					...seededActiveTask(),
					id: "revised-scope",
					details: { ...state, revision: state.revision + 1 },
				});
			}
		}
		assert.equal(
			harness.privateDriver.children.length,
			sequence.length + [...sequence].filter((step) => step === "R").length,
		);
		if (budgetWins) {
			assert.equal(harness.controller.snapshot.exhausted, true);
		} else {
			assert.equal(harness.controller.snapshot.locked, false);
			const halts = harness.entries.filter(
				({ type }) => type === "pi-continue-watchdog:ai-unlock",
			);
			assert.equal(halts.length, 1);
			assert.match(
				JSON.stringify(halts[0]?.data),
				/All three watchdog recovery turns were used.*Verify the approved change against the current tests/,
			);
		}
		await settleOnly(harness);
		assert.equal(harness.privateDriver.operations.length, sequence.length);
		assert.equal(harness.triggeredTurns, expectedTurns);
		if (sequence === "FFFF") {
			const reopened = createHarness({ config: { maxContinue } });
			reopened.branch.push(...structuredClone(harness.branch));
			await startIdle(reopened);
			assert.equal(
				reopened.triggeredTurns,
				0,
				"retained recovery history is not publication authority",
			);
			assert.equal(reopened.controller.snapshot.attempt, 0);
			assert.equal(reopened.privateDriver.operations.length, 0);
		}
	});

for (const variant of [
	"duplicate",
	"changed",
	"independent",
	"refused",
] as const) {
	test(`dependency check receipts: ${variant}`, async () => {
		const url = "https://github.com/example/owned/actions/runs/1482";
		let probes = 0;
		let publications = 0;
		const h = createHarness({
			config: CALLBACK_REASONS,
			watchGitHubRun: async () => {
				probes++;
				return { kind: "unavailable", reason: "inspection failed" };
			},
			onSend(message) {
				if (
					parseDecisionFoldDetails(message.details)?.watchdogOutcome !==
					"continue"
				)
					return;
				publications++;
				if (variant === "refused") return new Error("host refused handoff");
			},
		});
		const row = (state: string) =>
			JSON.stringify({
				url,
				databaseId: 1482,
				status: state,
				headSha: "a".repeat(40),
			});
		h.branch.push(
			userEntry(
				"goal",
				`Verify ${url} against the requested revision and check local documentation.`,
			),
			toolEvidence("pending", row("queued")),
		);
		await startIdle(h);
		await h.openDecision();
		await settleResponse(h, h.answerUnlock("CI queued.", "WAIT_CALLBACK"));
		assert.equal(publications, 1);
		if (variant === "refused") {
			await settleOnly(h);
			await settleOnly(h);
			assert.equal(h.triggeredTurns, 0);
			assert.equal(h.controller.snapshot.totalAttempt, 0);
			assert.equal(publications, 1);
			return;
		}
		await observeContinuationStart(h);
		h.streaming = false;
		h.branch.push(
			toolEvidence(
				"later",
				row(variant === "changed" ? "in_progress" : "queued"),
			),
		);
		await settleOnly(h);
		h.runtime.reconcileIdle();
		h.clock.fire(h.clock.records.length - 1);
		await h.startDecision();
		await h.respondPrivate(
			variant === "independent"
				? h.answerRaw(
						continueArgs(
							"WORK_REMAINS",
							"Check the requested local documentation.",
						),
					)
				: h.answerUnlock(
						"Different wording, same verification.",
						"WAIT_CALLBACK",
					),
		);
		assert.equal(publications, variant === "duplicate" ? 1 : 2);
		assert.equal(
			h.controller.snapshot.primaryAttempt,
			variant === "independent" ? 1 : 0,
		);
		assert.equal(h.controller.snapshot.totalAttempt, publications);
		assert.equal(probes, variant === "changed" ? 2 : 1);
	});
}

test("a rejected recovery publication rolls back and cannot be replayed by settlement", async () => {
	let rejected = 0;
	const harness = createHarness({
		onSend(message) {
			if (
				parseDecisionFoldDetails(message.details)?.watchdogOutcome !==
				"continue"
			)
				return undefined;
			rejected++;
			return new Error("fake host rejected the recovery publication");
		},
	});
	harness.branch.push(userEntry("request", "Verify main."), seededActiveTask());
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, {
		stopReason: "error",
		errorMessage: "Provider failed.",
	});
	await settleOnly(harness);
	await settleOnly(harness);
	assert.equal(rejected, 1);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(harness.privateDriver.operations.length, 1);
	const halts = harness.entries.filter(
		({ type, data }) =>
			type === "pi-continue-watchdog:ai-unlock" &&
			(data as { reasonType?: string }).reasonType === "WATCHDOG_ERROR",
	);
	assert.equal(halts.length, 1);
	assert.match(
		JSON.stringify(halts[0]?.data),
		/could not be delivered.*paused-unlocked/,
	);
	assert.deepEqual(
		harness.notifications.filter(({ message }) =>
			message.includes("could not be delivered"),
		),
		[],
	);
	assert.equal(
		parseImplicitTaskState(taskSnapshots(harness).at(-1)?.details)?.disposition,
		"active",
	);
});

type RetirementReplayCase = "procward-wait" | "pi-actionable" | "joint-release";

async function replayRetirementArm(
	name: RetirementReplayCase,
	reviewEnabled: boolean,
	checkWakeBudget = false,
	withoutAdvice = false,
) {
	const repo = name === "pi-actionable" ? "xz-dev/pi" : "xz-dev/procward";
	const runId = name === "pi-actionable" ? "46669104818" : "46920506669";
	const sha =
		name === "pi-actionable"
			? "31a631633d0768da6870fdee9d43cd9eedb2682b"
			: "b5cb7fcb0292471d1d6957d248b1500a8d364524";
	const runUrl = `https://github.com/${repo}/actions/runs/${runId}`;
	const observations: string[] = [];
	const hooks: string[] = [];
	let finish!: (code: number) => void;
	const closed = new Promise<number>((resolve) => {
		finish = resolve;
	});
	let terminal = false;
	const exec: ExtensionAPI["exec"] = async (command, args) => {
		let stdout: string;
		if (command === "git" && args[0] === "config")
			stdout = `git@github.com:${repo}.git`;
		else if (command === "gh" && args[0] === "run" && args[1] === "view") {
			assert.equal(args[4], repo);
			const id = args[2];
			observations.push(id);
			stdout = JSON.stringify({
				databaseId: Number(id),
				url: `https://github.com/${repo}/actions/runs/${id}`,
				headSha: sha,
				status: terminal ? "completed" : "in_progress",
				conclusion: terminal ? "success" : "",
			});
		} else
			assert.fail(`Out-of-scope replay command: ${command} ${args.join(" ")}`);
		return { stdout, stderr: "", code: 0, killed: false, truncated: false };
	};
	const harness: Harness = createHarness({
		onHook: (name) => hooks.push(name),
		// The pre-advice control still runs both private roles.
		executePrivateDecision: withoutAdvice
			? (options) =>
					harness.privateDriver.execute({
						...options,
						audit: options.audit && {
							...options.audit,
							advisoryInput: undefined,
						},
					})
			: undefined,
		config: {
			unlockReviewEnabled: reviewEnabled,
			reasonTypes: ["JOB_DONE", "WAIT_CALLBACK", "JOB_BLOCKED", "WAIT_USER"],
		},
		exec,
		watchGitHubRun: (pi, identity, cwd, signal) =>
			watchGitHubRun(pi, identity, cwd, signal, () => ({
				started: Promise.resolve(true),
				closed,
			})),
	});
	const remaining =
		name === "pi-actionable"
			? ["Inspect retry and Environments", "Verify public release"]
			: name === "joint-release"
				? ["Publish together"]
				: ["Verify CI", "Verify main"];
	try {
		harness.branch.push(
			userEntry(
				"request",
				name === "joint-release"
					? "Finish preparation; tag and upload only together with me."
					: name === "pi-actionable"
						? "Finish verifying CI, Environments and public Release."
						: "Verify CI and main; publication is separately gated.",
			),
		);
		if (name !== "joint-release")
			harness.branch.push(
				toolEvidence(
					"recorded-list",
					JSON.stringify([
						{
							databaseId: Number(runId),
							status: "in_progress",
							url: runUrl,
							...(name === "procward-wait" ? { headSha: sha } : {}),
						},
					]),
				),
			);
		if (name === "pi-actionable")
			harness.branch.push({
				id: "recorded-ordinary-report",
				type: "message",
				message: {
					role: "assistant",
					stopReason: "stop",
					content: [
						text(
							"尚未全绿：[Environments](https://github.com/xz-dev/pi/actions/runs/46653336897) 还有两个 macOS 作业排队；[发布流程](https://github.com/xz-dev/pi/actions/runs/46653336475) 只剩 macOS ARM64 原生验收；[自动重试](https://github.com/xz-dev/pi/actions/runs/46669104818) 已启动。",
						),
					],
				},
			});
		const assessment = {
			...taskAssessment,
			remaining,
			...(name === "joint-release"
				? {}
				: { dependency: { repository: repo, runId } }),
		};
		const anchor = structuredClone(harness.branch);
		await startIdle(harness);
		await harness.openDecision();
		if (checkWakeBudget) await disputeStop(harness, "unknown wake");
		await settleResponse(
			harness,
			harness.answerRaw({
				...unlockArgs(
					name === "joint-release"
						? "WAIT_USER"
						: name === "procward-wait"
							? "WAIT_CALLBACK"
							: "JOB_BLOCKED",
					name === "joint-release"
						? "User reserved tag and upload for joint publication."
						: "Hosted runners are still pending and no callback is registered.",
					dependencyRef(harness.privateDriver, "ci"),
				),
				task_assessment: assessment,
			}),
		);
		assert.equal(
			harness.privateDriver.forkInputs.length,
			reviewEnabled ? 2 : 1,
		);
		if (reviewEnabled) {
			await harness.respondPrivate(
				name === "pi-actionable"
					? auditReply(
							"reject",
							`The current state of run ${runId} remains queryable.`,
						)
					: auditReply(
							"accept",
							name === "joint-release"
								? "The user reserved publication."
								: "The exact run is pending.",
						),
			);
			if (name === "pi-actionable")
				await harness.respondPrivate(
					harness.answerRaw(
						continueArgs(
							"VERIFYING",
							`Check the status of ${runUrl} without modifying it.`,
						),
					),
				);
		}
		await waitFor(
			() =>
				harness.controller.snapshot.callbackSuspended ||
				!harness.controller.snapshot.locked ||
				harness.triggeredTurns > 0,
			`replay ${name}/${reviewEnabled} did not settle`,
		);
		const suspended = harness.controller.snapshot.callbackSuspended;
		// The controlled main agent acts only on a delivered, admitted query.
		if (name === "pi-actionable" && harness.triggeredTurns) {
			const fold = await observeContinuationStart(harness);
			const query =
				/Check the status of https:\/\/github\.com\/([\w-]+\/[\w-]+)\/actions\/runs\/(\d+) without modifying it/.exec(
					fold.message.content,
				);
			assert.ok(query);
			assert.equal(await harness.blockToolCall("read_run_status"), undefined);
			const result = await exec("gh", [
				"run",
				"view",
				query[2],
				"--repo",
				query[1],
				"--json",
				"databaseId,status",
			]);
			assert.partialDeepStrictEqual(JSON.parse(result.stdout), {
				databaseId: Number(runId),
				status: "in_progress",
			});
			harness.branch.push(toolEvidence("read_run_status", result.stdout));
			harness.streaming = false;
			await settleOnly(harness);
		}
		if (name === "procward-wait" && suspended) {
			terminal = true;
			finish(0);
			await waitFor(
				() => managedWakes(harness).length === 1,
				"recorded run did not wake the replay",
			);
			const wake = managedWakes(harness)[0];
			await harness.fire("before_agent_start", {
				type: "before_agent_start",
				messageType: "custom",
				message: wake.message,
			});
			harness.streaming = true;
			await harness.fire("agent_start", { type: "agent_start" });
			harness.streaming = false;
			await settleOnly(harness);
			if (checkWakeBudget) {
				await harness.openDecision();
				await disputeStop(harness, "branch verification");
				assert.deepEqual(auditCounts(harness), [
					[1, 1],
					[2, 1],
					[1, 2],
				]);
				await harness.unlock();
			}
		}
		return {
			anchor,
			guidance: harness.sent.at(-1)?.message.content,
			suspended,
			queries: [...observations],
			hooks,
			locked: harness.controller.snapshot.locked,
			primary: harness.controller.snapshot.primaryAttempt,
			total: harness.controller.snapshot.totalAttempt,
			wakes: managedWakes(harness).length,
			turns: harness.triggeredTurns,
			pause: harness.entries.some(
				({ type, data }) =>
					type === "pi-continue-watchdog:ai-unlock" &&
					(data as { effect?: string }).effect === "paused-unlocked",
			),
		};
	} finally {
		await harness.unlock();
		finish(1);
	}
}

test("optional advice preserves the private review replay", async (t) => {
	const cases = ["procward-wait", "pi-actionable", "joint-release"] as const;
	const run = async (control: boolean) => {
		const results = [];
		for (const name of cases)
			results.push(await replayRetirementArm(name, true, false, control));
		return results;
	};
	let baseline: Awaited<ReturnType<typeof run>>;
	await t.test("control", async (sub) => {
		const counts = spyOnAdvice(sub, () => classified("NO"));
		baseline = await run(true);
		assert.deepEqual(counts, { lookups: 0, calls: 0 });
		const [wait, query, joint] = baseline;
		assert.equal(wait.suspended, true);
		assert.equal(wait.wakes, 1);
		assert.deepEqual(query.queries, ["46669104818"]);
		assert.equal(query.turns, 1);
		assert.equal(joint.pause, true);
		assert.equal(joint.turns, 0);
		assert.deepEqual(joint.queries, []);
	});
	for (const mode of ["absent", "failed", "available"]) {
		await t.test(mode, async (sub) => {
			const counts = spyOnAdvice(
				sub,
				mode === "absent"
					? undefined
					: () => {
							if (mode === "failed") throw new Error("offline");
							return classified("YES");
						},
			);
			assert.deepEqual(await run(false), baseline);
			assert.deepEqual(counts, {
				lookups: 3,
				calls: mode === "absent" ? 0 : 3,
			});
		});
	}
});

test("a verified callback wake keeps the previous rejection", async () => {
	const arm = await replayRetirementArm("procward-wait", true, true);
	assert.equal(arm.wakes, 1);
});

test("stop review remains opt-out and never substitutes for a verified wake", async () => {
	for (const name of [
		"procward-wait",
		"pi-actionable",
		"joint-release",
	] as const) {
		const reviewed = await replayRetirementArm(name, true);
		const disabled = await replayRetirementArm(name, false);
		assert.deepEqual(reviewed.anchor, disabled.anchor);
		if (name === "procward-wait") {
			for (const arm of [reviewed, disabled]) {
				assert.equal(arm.suspended, true);
				assert.equal(arm.wakes, 1);
			}
		} else if (name === "joint-release") {
			for (const arm of [reviewed, disabled]) {
				assert.equal(arm.pause, true);
				assert.equal(arm.turns, 0);
				assert.deepEqual(arm.queries, []);
			}
		} else {
			assert.equal(reviewed.turns, 1);
			assert.match(String(reviewed.guidance), /46669104818/);
			assert.equal(
				disabled.turns,
				0,
				"no implied continuation or wake from the blocked candidate",
			);
			assert.equal(disabled.pause, true);
		}
	}
});

test("non-CI stop review challenges missing delivery and does not restore a task ledger", async () => {
	const deliverable = "Draft the two-sentence migration notice";
	for (const delivered of [true, false]) {
		for (const reviewEnabled of [true, false]) {
			const harness = createHarness({
				config: { unlockReviewEnabled: reviewEnabled },
			});
			harness.branch.push(
				userEntry("request", `${deliverable}; do not change files.`),
				{
					id: "ordinary-delivery",
					type: "message",
					message: {
						role: "assistant",
						stopReason: "stop",
						content: [
							text(
								delivered
									? "The service moves on Tuesday. Reconnect after 09:00 UTC using the new endpoint."
									: "The migration notice is ready, but I have not included it here.",
							),
						],
					},
				},
			);
			const answer = harness.answerRaw({
				...unlockArgs("JOB_DONE", "Migration notice delivered."),
				task_assessment: {
					scope: "track",
					remaining: [],
					constraints: ["Do not change files."],
					evidence: ["ordinary-delivery"],
					verified: [{ deliverable, entryId: "ordinary-delivery" }],
				},
			});
			await startIdle(harness);
			await harness.openDecision();
			const disputed = reviewEnabled && !delivered;
			for (let round = 1; round <= (disputed ? 3 : 1); round++) {
				await settleResponse(harness, answer);
				if (reviewEnabled)
					await harness.respondPrivate(
						delivered
							? auditReply("accept", "The requested notice was delivered.")
							: auditReply(
									"reject",
									"The assistant claimed delivery without including the notice.",
								),
					);
			}
			assert.equal(harness.controller.snapshot.locked, false);
			assert.deepEqual(
				auditCounts(harness),
				disputed
					? [
							[1, 1],
							[2, 2],
							[3, 3],
						]
					: reviewEnabled
						? [[1, 0]]
						: [],
			);
			assert.equal(
				harness.entries.filter(
					({ type }) => type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
				).length,
				disputed ? 1 : 0,
			);
			assert.equal(taskSnapshots(harness).length, 0);
			assert.equal(harness.triggeredTurns, 0);
			assert.equal(
				harness.entries.filter(
					({ type }) => type === "pi-continue-watchdog:ai-unlock",
				).length,
				disputed ? 0 : 1,
			);
		}
	}
});

test("terminal error unlock leaves historical task records inert without starting a decision", async () => {
	const harness = createHarness();
	harness.branch.push(seededActiveTask());
	await startIdle(harness);
	const claim = harness.runtime.getMainClaim();
	assert.ok(claim);
	harness.controller.unlock();
	harness.runtime.retainErrorUnlock(claim);
	assert.equal(
		parseImplicitTaskState(taskSnapshots(harness).at(-1)?.details)?.disposition,
		"active",
	);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(harness.privateDriver.current, undefined);
});

test("continuation budget exhaustion publishes a truthful locked pause without mutating history", async () => {
	const harness = createHarness({ config: { maxContinue: 1 } });
	harness.branch.push(seededActiveTask());
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw({
			...continueArgs(),
			task_assessment: {
				...taskAssessment,
				remaining: ["Verify main"],
			},
		}),
	);
	await observeContinuationStart(harness);
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(harness.controller.snapshot.exhausted, true);
	assert.equal(
		parseImplicitTaskState(taskSnapshots(harness).at(-1)?.details)?.disposition,
		"active",
	);
	const status = harness.sent.filter(
		({ message }) =>
			message.customType === "pi-continue-watchdog:event" &&
			String(message.content).includes("budget is exhausted"),
	);
	assert.equal(status.length, 1);
	assert.match(String(status[0]?.message.content), /paused · locked/);
});

function mountStateStatusWidget(
	harness: Harness,
	options?: {
		readonly onRender?: () => void;
		readonly theme?: {
			fg(color: string, text: string): string;
			bg(color: string, text: string): string;
		};
	},
): {
	readonly renderRequests: () => number;
	render(width: number): string[];
	dispose(): void;
} {
	const registration = [...harness.widgets]
		.reverse()
		.find(
			(widget) =>
				widget.key === "pi-continue-watchdog:state" &&
				typeof widget.value === "function",
		);
	assert.ok(registration, "expected state status widget registration");
	let renderRequests = 0;
	const factory = registration.value as (
		tui: { requestRender(): void },
		theme: {
			fg(color: string, text: string): string;
			bg(color: string, text: string): string;
		},
	) => { render(width: number): string[]; dispose(): void };
	const component = factory(
		{
			requestRender(): void {
				renderRequests += 1;
				options?.onRender?.();
			},
		},
		options?.theme ?? {
			fg: (_color, text) => text,
			bg: (_color, text) => text,
		},
	);
	return {
		renderRequests: () => renderRequests,
		render: (width) => component.render(width),
		dispose: () => component.dispose(),
	};
}

function fatalSpy() {
	const errors: Error[] = [];
	return {
		errors,
		adapter: {
			fail(error: Error): void {
				errors.push(error);
			},
			completeShutdown(): void {},
		} satisfies import("../src/fatal-exit.js").FatalExitAdapter,
	};
}

function lifecycleDomain(options?: {
	readonly attachError?: Error;
	readonly emitAttachErrorBeforeReject?: boolean;
}) {
	let onFatal: ((error: Error) => void) | null = null;
	const base = createFenceHarness();
	const domain: ProcessDomainCoordinator = {
		...base.domain,
		async attach(_instance, attachOptions) {
			onFatal = attachOptions.onFatal;
			if (options?.attachError !== undefined) {
				if (options.emitAttachErrorBeforeReject) onFatal(options.attachError);
				throw options.attachError;
			}
		},
	};
	return {
		domain,
		emitFatal(error: Error): void {
			assert.ok(
				onFatal,
				"process domain must be attached before runtime failure",
			);
			onFatal(error);
		},
	};
}

/** agent_settled itself is the authoritative finalization boundary. */
async function settleOnly(harness: Harness): Promise<void> {
	await harness.fire("agent_settled", { type: "agent_settled" });
	await Promise.resolve();
	await Promise.resolve();
}

async function settleResponse(
	harness: Harness,
	reply: DriverReply,
): Promise<void> {
	await harness.startDecision();
	await harness.respondPrivate(reply);
}

async function exhaustAfterOneContinue(harness: Harness): Promise<void> {
	await startIdle(harness);
	await startAcceptedContinuation(harness);
	harness.streaming = false;
	await settleOnly(harness);
}

async function startAcceptedContinuation(
	harness: Harness,
	confirmStart = true,
): Promise<SentMessage> {
	await harness.openDecision();
	await settleResponse(harness, harness.answerContinue());
	return observeContinuationStart(harness, confirmStart);
}

async function observeContinuationStart(
	harness: Harness,
	confirmStart = true,
): Promise<SentMessage> {
	const fold = harness.sent.at(-1);
	assert.equal(fold?.message.customType, DECISION_FOLD_MESSAGE_TYPE);
	assert.equal(
		parseDecisionFoldDetails(fold?.message.details)?.watchdogOutcome,
		"continue",
	);
	assert.ok(fold);
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	if (confirmStart) {
		await harness.fire("message_start", {
			type: "message_start",
			message: {
				role: "custom",
				...fold.message,
				timestamp: Date.now(),
			},
		});
	}
	return fold;
}

test("native continuation abort keeps unlock and output without Pi's abort notice", async () => {
	initTheme("dark", false);
	const harness = createHarness({ nativeAbortGate: true });
	await startIdle(harness);
	await startAcceptedContinuation(harness);
	const turnsBefore = harness.triggeredTurns;
	const attemptBefore = harness.controller.snapshot.attempt;
	const aborted = assistant([text("partial native output")], "aborted");
	const result = (await harness.endMainMessage(aborted)) as
		| DecisionMessageReplacement
		| undefined;
	const message = (result?.message ??
		aborted) as DecisionMessageReplacement["message"];
	const persisted = harness.branch.at(-1);
	assert.ok(persisted?.type === "message");
	(persisted as { message: unknown }).message = message;
	const rendered = new AssistantMessageComponent(message as never)
		.render(100)
		.join("\n");

	assert.equal(message.stopReason, "aborted", "Pi must still see a real abort");
	await harness.fire("message_end", { type: "message_end", message });
	await harness.fire("agent_end", { type: "agent_end", messages: [message] });
	harness.streaming = false;
	await settleOnly(harness);
	await settleOnly(harness);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(humanUnlockReasons(harness), [
		"run aborted (automatic unlock)",
	]);
	assert.equal(harness.aborts, 0, "an observed abort is not requested again");
	assert.equal(harness.triggeredTurns, turnsBefore);
	assert.equal(harness.controller.snapshot.attempt, attemptBefore);
	assert.deepEqual(harness.spliceAttempts, []);
	assert.match(rendered, /partial native output/);
	assert.doesNotMatch(rendered, /Operation aborted/);
	assert.deepEqual(
		stripVTControlCharacters(rendered)
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
		["partial native output"],
	);
});
for (const scenario of [
	"tool-call",
	"steering",
	"follow-up",
	"compaction",
] as const) {
	test(`native continuation abort preserves Pi host control with ${scenario}`, async () => {
		// Resolve the exact agent-core used by the installed test host, not another copy.
		const hostRequire = createRequire(
			import.meta.resolve("@earendil-works/pi-coding-agent"),
		);
		const coreEntry = hostRequire.resolve(
			"@earendil-works/pi-agent-core/package.json",
		);
		const { runAgentLoop } = await import(
			new URL("./dist/agent-loop.js", pathToFileURL(coreEntry)).href
		);
		const harness = createHarness({ nativeAbortGate: true });
		await startIdle(harness);
		await startAcceptedContinuation(harness);
		const signal = new AbortController();
		signal.abort();
		let streams = 0;
		let turns = 0;
		let steeringPolls = 0;
		let dequeued = 0;
		let compactions = 0;
		const queued = { role: "user", content: "queued user work", timestamp: 1 };
		const message: Extract<MessageEndEvent["message"], { role: "assistant" }> =
			{
				role: "assistant",
				content: [{ type: "text", text: "partial native output" }],
				stopReason: "aborted",
				errorMessage: "Request was aborted",
				api: "openai-completions",
				provider: "local",
				model: "local",
				timestamp: 1,
				usage: {
					input: 95,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 95,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
			};
		if (scenario === "tool-call")
			message.content.push({
				type: "toolCall",
				id: "partial-call",
				name: "probe",
				arguments: {},
			});
		const model = {
			id: "local",
			provider: "local",
			api: "openai-completions",
			contextWindow: 100,
			maxTokens: 10,
		};
		const result = await runAgentLoop(
			[],
			{ systemPrompt: "", messages: [], tools: [] },
			{
				model,
				convertToLlm: (messages: unknown[]) => messages,
				getSteeringMessages: async () => {
					if (++steeringPolls === 2 && scenario === "steering") {
						dequeued++;
						return [queued];
					}
					return [];
				},
				getFollowUpMessages: async () => {
					if (scenario === "follow-up" && dequeued === 0) {
						dequeued++;
						return [queued];
					}
					return [];
				},
			},
			async (event: { type: string; message?: MessageEndEvent["message"] }) => {
				if (event.type === "turn_start") turns++;
				if (event.type === "message_start")
					await harness.fire("message_start", event);
				if (
					event.type === "message_end" &&
					event.message?.role === "assistant"
				) {
					const replacement = (await harness.endMainMessage(event.message)) as
						| DecisionMessageReplacement
						| undefined;
					if (replacement) Object.assign(event.message, replacement.message);
					const persisted = harness.branch.at(-1);
					assert.ok(persisted);
					(persisted as { message: unknown }).message = event.message;
				}
				if (event.type === "agent_end") await harness.fire("agent_end", event);
			},
			signal.signal,
			() => {
				const next = streams++ === 0 ? message : { ...message, content: [] };
				return {
					async *[Symbol.asyncIterator]() {
						yield { type: "error", error: next };
					},
					result: async () => next,
				};
			},
		);
		assert.equal(streams, 1, "abort must not open another provider stream");
		assert.equal(turns, 1, "abort must not open another host turn");
		assert.equal(dequeued, 0, "abort must not consume queued user work");
		assert.deepEqual(
			result,
			[message],
			"abort must not append tool results or queued messages",
		);
		if (scenario === "compaction") {
			const host = AgentSession.prototype as unknown as {
				_checkCompaction(this: unknown, message: unknown): Promise<boolean>;
			};
			const context = {
				settingsManager: {
					getCompactionSettings: () => ({
						enabled: true,
						reserveTokens: 10,
						keepRecentTokens: 5,
					}),
				},
				model,
				_modelForMessage: () => model,
				_findPersistedMessageEntryId: () => undefined,
				sessionManager: {
					getBranch: () => [],
					buildSessionProjection: () => ({ entries: [] }),
				},
				agent: { state: { messages: [] } },
				_runAutoCompaction: async () => {
					compactions++;
					return false;
				},
			};
			await host._checkCompaction.call(context, message);
			assert.equal(
				compactions,
				0,
				"abort must skip post-run threshold compaction",
			);
			await host._checkCompaction.call(context, {
				...message,
				stopReason: "stop",
			});
			assert.equal(
				compactions,
				1,
				"control: this usage crosses the compaction threshold",
			);
		}
		harness.streaming = false;
		await settleOnly(harness);
		await settleOnly(harness);
		assert.equal(harness.controller.snapshot.locked, false);
		assert.deepEqual(harness.notifications, []);
		assert.deepEqual(humanUnlockReasons(harness), [
			"run aborted (automatic unlock)",
		]);
		assert.equal(harness.aborts, 0);
		assert.deepEqual(harness.spliceAttempts, []);
	});
}

type IdleInterruptHandler = () => { readonly action: "handled" } | undefined;

function installIdleInterrupt(harness: Harness): {
	handlers: IdleInterruptHandler[];
	live: () => number;
} {
	const handlers: IdleInterruptHandler[] = [];
	let live = 0;
	(
		harness.ctx.ui as ExtensionContext["ui"] & {
			onIdleInterrupt?: (handler: IdleInterruptHandler) => () => void;
		}
	).onIdleInterrupt = (handler) => {
		live += 1;
		handlers.push(handler);
		return () => {
			live -= 1;
		};
	};
	return { handlers, live: () => live };
}

test("idle interrupt cancels a pending private decision and returns handled", async () => {
	const harness = createHarness({ mode: "tui", hasUI: true });
	const installed = installIdleInterrupt(harness);
	await startIdle(harness);
	assert.equal(installed.live(), 1);
	const handler = installed.handlers[0];
	assert.ok(handler);
	await harness.openDecision();
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.privateDriver.children[0]?.aborted, false);
	assert.deepEqual(handler(), { action: "handled" });
	const result = await settlePrivateDecision(harness.privateDriver);
	assert.equal(result?.kind, "cancelled");
	assert.equal(harness.privateDriver.children[0]?.aborted, true);
	assert.equal(harness.privateDriver.children[0]?.disposed, true);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.aborts, 0, "idle interrupt never aborts a parent run");
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(humanUnlockReasons(harness), ["user cancel"]);
	assert.equal(
		harness.entries.some((entry) =>
			JSON.stringify(entry.data).includes("USER_ABORT"),
		),
		false,
	);
	assert.equal(
		harness.entries.some((entry) =>
			JSON.stringify(entry.data).includes(
				"Stopped the watchdog decision with Escape",
			),
		),
		false,
	);
	assert.equal(handler(), undefined, "a second interrupt has nothing pending");
	assert.deepEqual(humanUnlockReasons(harness), ["user cancel"]);
});

test("idle interrupt with no pending decision returns undefined", async () => {
	const harness = createHarness({ mode: "tui", hasUI: true });
	const installed = installIdleInterrupt(harness);
	await startIdle(harness);
	const handler = installed.handlers[0];
	assert.ok(handler);
	assert.equal(handler(), undefined);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.deepEqual(humanUnlockReasons(harness), []);
	assert.equal(harness.aborts, 0);
	assert.equal(installed.live(), 1);
});

test("a host without onIdleInterrupt leaves a pending private decision running", async () => {
	const harness = createHarness({ mode: "tui", hasUI: true });
	assert.equal(
		typeof (
			harness.ctx.ui as ExtensionContext["ui"] & {
				onIdleInterrupt?: unknown;
			}
		).onIdleInterrupt,
		"undefined",
	);
	await startIdle(harness);
	await harness.openDecision();
	assert.equal(harness.privateDriver.children[0]?.aborted, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(humanUnlockReasons(harness), []);
	await harness.runtime.shutdown();
});

test("idle interrupt unsubscribes on shutdown and session reload", async () => {
	const harness = createHarness({ mode: "tui", hasUI: true });
	const installed = installIdleInterrupt(harness);
	await startIdle(harness);
	assert.equal(installed.live(), 1);
	const first = installed.handlers[0];
	assert.ok(first);
	await startIdle(harness);
	assert.equal(installed.live(), 1, "reload replaces the listener");
	assert.equal(installed.handlers.length, 2);
	await harness.openDecision();
	assert.equal(first(), undefined, "the detached listener has no authority");
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.privateDriver.children[0]?.aborted, false);
	const current = installed.handlers[1];
	assert.ok(current);
	assert.deepEqual(current(), { action: "handled" });
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.deepEqual(humanUnlockReasons(harness), ["user cancel"]);
	await harness.runtime.shutdown();
	assert.equal(installed.live(), 0);
	assert.equal(current(), undefined, "shutdown removes listener authority");
});

test("idle Escape does not cancel an owned private decision", async () => {
	const harness = createHarness({ mode: "tui", hasUI: true });
	let subscribed = 0;
	harness.ctx.ui.onTerminalInput = () => {
		subscribed += 1;
		return () => {
			subscribed -= 1;
		};
	};
	await startIdle(harness);
	await harness.openDecision();
	assert.equal(subscribed, 0, "idle Escape is not subscribed");
	assert.equal(harness.privateDriver.children[0]?.aborted, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.aborts, 0, "idle Escape never aborts a parent run");
	assert.equal(
		harness.entries.some((entry) =>
			JSON.stringify(entry.data).includes(
				"Stopped the watchdog decision with Escape",
			),
		),
		false,
	);
	await harness.runtime.shutdown();
	assert.equal(subscribed, 0);
});

test("a user takeover shows the previous cycle's stop exactly once", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	assert.equal(harness.controller.snapshot.decisionOpen, true);
	harness.runtime.restartLockCycle(harness.ctx, { userTakeover: true });
	await settlePrivateDecision(harness.privateDriver);
	harness.runtime.restartLockCycle(harness.ctx, { userTakeover: true });
	const outcomes = harness.entries.filter(
		({ type, data }) =>
			type === "pi-continue-watchdog:ai-unlock" &&
			(data as { reasonType?: string }).reasonType === "USER_TAKEOVER",
	);
	assert.equal(outcomes.length, 1);
	assert.match(
		JSON.stringify(outcomes[0]?.data),
		/ended the previous automatic cycle/,
	);
	assert.equal(
		harness.controller.snapshot.locked,
		true,
		"new work has its own lock",
	);
	assert.equal(harness.triggeredTurns, 0);
});

test("manual unlock aborts exact private child without aborting parent", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const child = harness.privateDriver.children[0];
	assert.ok(child);
	assert.equal(harness.streaming, false);
	assert.equal(harness.triggeredTurns, 0);
	await harness.unlock();
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(child.aborted, true);
	assert.equal(child.disposed, true);
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"cancelled",
	);
	assert.deepEqual(harness.notifications, []);
	assert.deepEqual(humanUnlockReasons(harness), ["manual unlock"]);
	assert.equal(
		harness.aborts,
		0,
		"private cancellation must not abort main session",
	);
	assert.equal(harness.runtime.consumeDecisionAbortSuppression(), false);
	assert.deepEqual(harness.spliceAttempts, []);
	assert.equal(
		harness.branch.some((entry) => entry.type === "message"),
		false,
	);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
});

test("manual unlock preserves an active continuation and an ordinary run", async () => {
	const continuation = createHarness({ spliceBehavior: "success" });
	await startIdle(continuation);
	await startAcceptedContinuation(continuation);
	const turnsBefore = continuation.triggeredTurns;

	await continuation.unlock();

	assert.equal(continuation.controller.snapshot.locked, false);
	assert.equal(continuation.aborts, 0);
	assert.equal(continuation.triggeredTurns, turnsBefore);
	const running = assistant(
		[
			text("partial continuation output"),
			{
				type: "toolCall",
				id: "read-1",
				name: "read",
				arguments: { path: "notes.md" },
			},
		],
		"toolUse",
	);
	assert.equal(await continuation.endMainMessage(running), undefined);
	assert.equal(await continuation.blockToolCall(), undefined);
	assert.equal(continuation.runtime.consumeDecisionAbortSuppression(), false);
	assert.deepEqual(continuation.spliceAttempts, []);
	continuation.streaming = false;
	await settleOnly(continuation);
	assert.equal(continuation.controller.snapshot.locked, false);
	assert.equal(
		continuation.branch.some((entry) => entry.type === "message"),
		true,
	);

	const ordinary = createHarness();
	await startIdle(ordinary);
	ordinary.runtime.applyTransition(ordinary.controller.lock(), undefined, {
		suppressNotify: true,
	});
	await ordinary.startUnrelatedRun();
	await ordinary.unlock();
	assert.equal(ordinary.controller.snapshot.locked, false);
	assert.equal(ordinary.aborts, 0);
});

test("manual unlock before continuation send never dispatches it", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	fence.deferConfirm();
	harness.privateDriver.respond(harness.answerContinue());
	await waitFor(() => fence.pendingConfirmCount() === 1, "finalization fence");
	fence.resolvePendingConfirm(true);
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"acceptance fence before send",
	);
	await harness.unlock();
	assert.equal(harness.aborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	fence.resolvePendingConfirm(true);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(
		harness.sent.some(
			(entry) =>
				parseDecisionFoldDetails(entry.message.details)?.watchdogOutcome ===
				"continue",
		),
		false,
	);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(harness.controller.snapshot.primaryAttempt, 0);
});

test("manual unlock after submission does not relock that run's start, retry, or follow-up", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerContinue());
	const fold = harness.sent.at(-1);
	assert.equal(fold?.message.customType, DECISION_FOLD_MESSAGE_TYPE);
	const turns = harness.triggeredTurns;
	assert.ok(turns > 0);
	await harness.unlock();
	assert.equal(harness.aborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.triggeredTurns, turns, "unlock does not resubmit");
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	assert.equal(harness.controller.snapshot.locked, false);
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "custom", ...fold?.message, timestamp: 1 },
	});
	assert.equal(harness.controller.snapshot.locked, false);
	await harness.fire("agent_start", { type: "agent_start" });
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "assistant",
			content: [text("retrying the same continuation")],
			timestamp: 2,
		},
	});
	assert.equal(harness.controller.snapshot.locked, false);
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "toolResult",
			toolName: "read",
			toolCallId: "read-1",
			content: [text("notes")],
			timestamp: 3,
		},
	});
	assert.equal(harness.controller.snapshot.locked, false);
});

test("unrelated work and an explicit lock still start a fresh cycle after unlock", async () => {
	const unrelated = createHarness();
	await startIdle(unrelated);
	await startAcceptedContinuation(unrelated);
	await unrelated.unlock();
	assert.equal(unrelated.controller.snapshot.locked, false);
	await unrelated.startUnrelatedRun();
	assert.equal(unrelated.controller.snapshot.locked, true);
	assert.equal(unrelated.aborts, 0);
	assert.equal(unrelated.controller.snapshot.primaryAttempt, 0);

	const explicit = createHarness();
	await startIdle(explicit);
	await startAcceptedContinuation(explicit);
	await explicit.unlock();
	explicit.runtime.restartLockCycle(explicit.ctx, { notifyLocked: true });
	assert.equal(explicit.controller.snapshot.locked, true);
	explicit.streaming = true;
	await explicit.fire("agent_start", { type: "agent_start" });
	assert.equal(explicit.controller.snapshot.locked, true);
	assert.equal(explicit.aborts, 0);
});

test("native abort after manual unlock stays aborted without a second unlock", async () => {
	initTheme("dark", false);
	const harness = createHarness({ nativeAbortGate: true });
	await startIdle(harness);
	await startAcceptedContinuation(harness);
	await harness.unlock();
	assert.deepEqual(humanUnlockReasons(harness), ["manual unlock"]);
	const aborted = assistant(
		[text("partial native output")],
		"aborted",
	) as DecisionMessageReplacement["message"];
	const result = (await harness.endMainMessage(aborted)) as
		| DecisionMessageReplacement
		| undefined;
	assert.ok(result);
	assert.equal(result.message.stopReason, "aborted");
	assert.equal(result.message.errorMessage, " ");
	assert.deepEqual(result.message.content, aborted.content);
	const persisted = harness.branch.at(-1);
	assert.ok(persisted?.type === "message");
	(persisted as { message: unknown }).message = result.message;
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(harness.aborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.deepEqual(humanUnlockReasons(harness), ["manual unlock"]);
	assert.equal(harness.runtime.consumeDecisionAbortSuppression(), false);
	assert.deepEqual(harness.spliceAttempts, []);
});

test("manual unlock during final-budget work does not restart that cycle", async () => {
	const hooks: string[] = [];
	const harness = createHarness({
		config: { maxContinue: 1 },
		onHook: (name) => hooks.push(name),
	});
	await startIdle(harness);
	await startAcceptedContinuation(harness);
	assert.equal(harness.controller.snapshot.exhausted, true);
	const sent = harness.sent.length;
	const operations = harness.privateDriver.operations.length;
	await harness.unlock();
	assert.equal(harness.aborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	harness.streaming = false;
	await settleOnly(harness);
	for (const record of [...harness.clock.records]) {
		if (!record.cleared) record.callback();
	}
	await Promise.resolve();
	await Promise.resolve();
	harness.clock.advance(20_000);
	for (const record of [...harness.clock.records]) {
		if (!record.cleared) record.callback();
	}
	await Promise.resolve();
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.privateDriver.operations.length, operations);
	assert.equal(harness.sent.length, sent);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(
		hooks.some(
			(name) => name === "user-ready" || name === "watchdog-continued",
		),
		false,
	);
	assert.equal(
		harness.entries.some((entry) =>
			JSON.stringify(entry.data).includes("Send a fresh request to resume."),
		),
		false,
	);
});

test("manual unlock keeps the ask-only questionnaire restriction", async () => {
	const harness = await startAskOnlyHandoff("review");
	await harness.unlock();
	assert.equal(harness.aborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(
		await harness.endMainMessage(questionnaireAssistant()),
		undefined,
	);
	assert.deepEqual(await harness.blockToolCall("bash", "bash-1"), {
		block: true,
		terminate: true,
		reason: "This watchdog handoff can only issue one questionnaire.",
	});
	assert.equal(
		await harness.blockToolCall("ask_user_question", "ask-1"),
		undefined,
	);
	assert.deepEqual(await harness.blockToolCall("ask_user_question", "ask-1"), {
		block: true,
		terminate: true,
		reason: "This watchdog handoff can only issue one questionnaire.",
	});
});

test("repeated unlock, ownership loss, and shutdown cannot retarget cancellation", async () => {
	const repeated = createHarness();
	await startIdle(repeated);
	await startAcceptedContinuation(repeated);
	await repeated.unlock();
	await repeated.unlock();
	assert.equal(repeated.aborts, 0);
	assert.deepEqual(repeated.notifications, []);
	assert.deepEqual(humanUnlockReasons(repeated), [
		"manual unlock",
		"manual unlock",
	]);

	const demoted = createHarness({ hasUI: false });
	await startIdle(demoted);
	await startAcceptedContinuation(demoted);
	const usurper = demoted.hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "replacement-main",
		hasUI: true,
	});
	assert.ok(usurper.mainClaim);
	await demoted.unlock();
	assert.equal(demoted.aborts, 0);

	const shutdown = createHarness();
	await startIdle(shutdown);
	await startAcceptedContinuation(shutdown);
	await shutdown.runtime.shutdown(shutdown.ctx);
	assert.equal(shutdown.runtime.consumeDecisionAbortSuppression(), false);
});

test("foreign input after unlock starts a fresh lock and leaves later aborts untouched", async () => {
	const harness = createHarness({ spliceBehavior: "success" });
	await startIdle(harness);
	await startAcceptedContinuation(harness);
	await harness.unlock();
	assert.equal(harness.aborts, 0);
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "user", content: [text("queued during abort")] },
	});
	assert.equal(harness.controller.snapshot.locked, true);
	const cancelled = assistant([text("cancelled continuation")], "aborted");
	assert.equal(await harness.endMainMessage(cancelled), undefined);
	harness.streaming = false;
	await settleOnly(harness);

	await harness.startUnrelatedRun();
	const ordinaryAbort = assistant([text("ordinary partial output")], "aborted");
	assert.equal(await harness.endMainMessage(ordinaryAbort), undefined);
	assert.equal(harness.runtime.consumeDecisionAbortSuppression(), false);
	assert.equal(harness.aborts, 0);
});

test("genuine user work starting inside a continuation lifecycle clears owned-run cancellation", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await startAcceptedContinuation(harness);
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "user", content: [text("steering user work")] },
	});

	await harness.unlock();

	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.aborts, 0);
});

test("continuation ownership fails closed on a non-matching first message", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await startAcceptedContinuation(harness, false);
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "user", content: [text("ordinary work")] },
	});

	await harness.unlock();

	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.aborts, 0);
});

function installSessionActivity(harness: Harness) {
	type Activity = {
		state: "idle" | "working" | "retry" | "compaction" | "branchSummary";
		runActive: boolean;
		backgroundCompaction: boolean;
		ordinaryTasks: number;
		longTurnTasks: number;
	};
	let current: Activity = {
		state: "idle",
		runActive: false,
		backgroundCompaction: false,
		ordinaryTasks: 0,
		longTurnTasks: 0,
	};
	const listeners = new Set<(value: Activity) => void>();
	let readFails = false;
	Object.assign(harness.ctx, {
		getSessionActivity: () => {
			if (readFails) throw new Error("activity unavailable");
			return current;
		},
		onSessionActivityChange(listener: (value: Activity) => void) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	});
	return {
		listeners,
		failReads(value: boolean) {
			readFails = value;
		},
		set(change: Partial<Activity>, notify = true) {
			current = { ...current, ...change };
			if (notify) for (const listener of listeners) listener(current);
		},
	};
}

test("a settled foreground with a long-turn task does not qualify for a private inquiry", async () => {
	const reports: unknown[] = [];
	const harness = createHarness({ onActivity: (event) => reports.push(event) });
	const activity = installSessionActivity(harness);
	activity.set({ state: "working", longTurnTasks: 1 });
	await startIdle(harness);
	harness.runtime.restartLockCycle(undefined, { notifyLocked: false });
	await settleOnly(harness);
	assert.equal(harness.ctx.isIdle(), true);
	const timer = harness.clock.records.at(-1);
	harness.clock.advance(10_001);
	timer?.callback();
	await Promise.resolve();
	assert.equal(harness.privateDriver.operations.length, 0);
	assert.equal(harness.runtime.getTriggerStatus().gracePhase, "blocked");
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.controller.snapshot.primaryAttempt, 0);
	assert.equal(harness.controller.snapshot.totalAttempt, 0);
	assert.equal(harness.triggeredTurns, 0);
	assert.deepEqual(reports.at(-1), { sessionId: "main", activity: "running" });
	activity.set({ state: "idle", longTurnTasks: 0 });
	await Promise.resolve(); // The watchdog rechecks idle after Pi can start its completion turn.
	assert.deepEqual(reports.at(-1), { sessionId: "main", activity: "idle" });
	await harness.runtime.shutdown();
	assert.deepEqual(reports.at(-1), { sessionId: "main", activity: null });
});

test("session activity requires idle and zero counts, but not an empty background compaction flag", async () => {
	const h = createHarness();
	const activity = installSessionActivity(h);
	await startIdle(h);
	h.runtime.restartLockCycle(undefined, { notifyLocked: false });
	const original = h.clock.records.at(-1);
	assert.ok(original);
	activity.set({ backgroundCompaction: true });
	await Promise.resolve();
	assert.equal(h.clock.records.at(-1), original);
	for (const state of [
		"retry",
		"compaction",
		"branchSummary",
		"working",
	] as const) {
		activity.set({ state });
		assert.equal(h.runtime.getTriggerStatus().gracePhase, "blocked");
		activity.set({ state: "idle" });
		await Promise.resolve();
		assert.equal(h.runtime.getTriggerStatus().gracePhase, "grace");
	}
	activity.set({ ordinaryTasks: 1, longTurnTasks: 1 });
	activity.set({ longTurnTasks: 0 });
	assert.equal(h.hub.snapshot.busyCount, 1);
	h.pendingMessages = true;
	activity.set({ ordinaryTasks: 0 });
	await Promise.resolve();
	assert.equal(h.runtime.getTriggerStatus().blocker, "pending-messages");
	h.pendingMessages = false;
	activity.failReads(true);
	await settleOnly(h);
	assert.equal(h.runtime.getTriggerStatus().gracePhase, "blocked");
	activity.failReads(false);
	await settleOnly(h);
	assert.equal(h.runtime.getTriggerStatus().graceRemainingMs, 10_000);
});

test("session activity binds before domain attachment, reports changes and drops stale observers", async () => {
	const fence = createFenceHarness();
	let reconnectIdle: (() => boolean) | undefined;
	const h = createHarness({
		processDomain: {
			...fence.domain,
			async attach(_instance, options) {
				reconnectIdle = options.getIdle;
				assert.equal(options.getIdle(), false);
			},
		},
	});
	const activity = installSessionActivity(h);
	activity.set({ state: "working", ordinaryTasks: 1 });
	await startIdle(h);
	assert.equal(h.hub.snapshot.busyCount, 1);
	const old = [...activity.listeners][0];
	assert.ok(old);
	await startIdle(h);
	assert.equal(activity.listeners.size, 1);
	activity.set({ state: "idle", ordinaryTasks: 0 });
	await Promise.resolve();
	assert.equal(fence.reportedIdle.at(-1), true);
	assert.equal(reconnectIdle?.(), true);
	activity.set({ state: "working", longTurnTasks: 1 }, false);
	assert.equal(reconnectIdle?.(), false);
	activity.set({ state: "working" });
	assert.equal(fence.reportedIdle.at(-1), false);
	activity.set({ state: "idle", longTurnTasks: 0 });
	await Promise.resolve();
	old({
		state: "working",
		runActive: false,
		backgroundCompaction: false,
		ordinaryTasks: 1,
		longTurnTasks: 0,
	});
	assert.equal(h.hub.snapshot.busyCount, 0);
	await h.runtime.shutdown();
	assert.equal(activity.listeners.size, 0);
});

test("activity from a sibling interrupts the fence even when it finishes before the old deadline", async () => {
	const h = createHarness();
	await startIdle(h);
	const sibling = createHarness({
		hub: h.hub,
		hasUI: false,
		sessionId: "peer",
	});
	const activity = installSessionActivity(sibling);
	await startIdle(sibling);
	h.runtime.restartLockCycle(undefined, { notifyLocked: false });
	const old = h.clock.records.at(-1);
	assert.ok(old);
	h.clock.advance(9_000);
	activity.set({ state: "working", ordinaryTasks: 1 });
	activity.set({ state: "idle", ordinaryTasks: 0 });
	await Promise.resolve();
	assert.equal(old.cleared, true);
	old.callback();
	h.clock.advance(9_999);
	assert.equal(h.privateDriver.operations.length, 0);
	assert.equal(h.runtime.getTriggerStatus().graceRemainingMs, 1);
	h.clock.advance(1);
	h.clock.records.at(-1)?.callback();
	await h.startDecision();
	assert.equal(h.privateDriver.children.length, 1);
});

test("activity idle does not replace settlement or race a native wake", async () => {
	const h = createHarness();
	const activity = installSessionActivity(h);
	await startIdle(h);
	h.runtime.restartLockCycle(undefined, { notifyLocked: false });
	activity.set({ state: "working", longTurnTasks: 1 });
	activity.set({ state: "idle", longTurnTasks: 0 });
	h.streaming = true;
	activity.set({ state: "working", runActive: true });
	await h.fire("agent_start", { type: "agent_start" });
	h.streaming = false;
	activity.set({ state: "idle", runActive: false });
	await Promise.resolve();
	h.clock.advance(20_000);
	assert.equal(h.runtime.getTriggerStatus().gracePhase, "blocked");
	assert.equal(h.triggeredTurns, 0);
	await settleOnly(h);
	assert.equal(h.runtime.getTriggerStatus().graceRemainingMs, 10_000);
	h.clock.fire(h.clock.records.length - 1);
	await h.startDecision();
	assert.equal(h.privateDriver.children.length, 1);
});

test("a short activity interval after confirmation resolves cannot authorize the old deadline", async () => {
	const fence = createFenceHarness();
	const h = createHarness({ processDomain: fence.domain });
	const activity = installSessionActivity(h);
	await startIdle(h);
	fence.deferConfirm();
	await h.openDecision();
	fence.setDeferred(false);
	fence.resolvePendingConfirm(true);
	// Pi delivers both snapshots before the queued confirmation resumes.
	activity.set({ state: "working", ordinaryTasks: 1 });
	activity.set({ state: "idle", ordinaryTasks: 0 });
	await new Promise<void>((resolve) => setImmediate(resolve));
	assert.equal(h.privateDriver.operations.length, 0);
	assert.equal(h.controller.snapshot.totalAttempt, 0);
	assert.equal(h.runtime.getTriggerStatus().graceRemainingMs, 10_000);
});

test("activity invalidates confirmation, private generation, review and continuation publication", async () => {
	for (const phase of [
		"confirmation",
		"inquiry",
		"review",
		"publication",
	] as const) {
		const fence = createFenceHarness();
		const hooks: string[] = [];
		let release = () => {};
		const review = new Promise<void>((resolve) => {
			release = resolve;
		});
		const h = createHarness({
			processDomain: fence.domain,
			onHook: (name) => hooks.push(name),
			config: { unlockReviewEnabled: phase === "review" },
		});
		const activity = installSessionActivity(h);
		await startIdle(h);
		if (phase === "confirmation") fence.deferConfirm();
		await h.openDecision();
		if (phase === "review") {
			await settleResponse(h, h.answerUnlock());
			assert.equal(h.privateDriver.children.length, 2);
			h.privateDriver.respond({
				...auditReply("accept", "All work is complete."),
				hold: review,
			});
		} else if (phase === "publication") {
			fence.deferConfirm();
			h.privateDriver.respond(h.answerContinue());
			await waitFor(
				() => fence.pendingConfirmCount() === 1,
				"missing finalization fence",
			);
			fence.resolvePendingConfirm(true);
			await waitFor(
				() => fence.pendingConfirmCount() === 1,
				"missing acceptance fence",
			);
		}
		activity.set({ state: "working", ordinaryTasks: 1 });
		activity.set({ state: "idle", ordinaryTasks: 0 });
		await Promise.resolve();
		if (phase === "confirmation" || phase === "publication")
			fence.resolvePendingConfirm(true);
		release();
		if (phase !== "confirmation") await settlePrivateDecision(h.privateDriver);
		else await Promise.resolve();
		assert.equal(
			h.privateDriver.children.length,
			phase === "confirmation" ? 0 : phase === "review" ? 2 : 1,
			phase,
		);
		if (phase === "review") {
			assert.deepEqual(auditCounts(h), []);
			assert.ok(h.privateDriver.children.every((child) => child.disposed));
		}
		assert.equal(h.controller.snapshot.locked, true, phase);
		assert.equal(h.controller.snapshot.decisionOpen, false, phase);
		assert.equal(h.controller.snapshot.totalAttempt, 0, phase);
		assert.equal(h.controller.snapshot.primaryAttempt, 0, phase);
		assert.equal(h.triggeredTurns, 0, phase);
		assert.equal(h.aborts, 0, phase);
		assert.deepEqual(hooks, [], phase);
		assert.equal(h.runtime.getTriggerStatus().graceRemainingMs, 10_000, phase);
	}
});

test("managed work delays only the current terminal signal, never manual or terminal unlock", async () => {
	for (const stop of ["manual", "error", "aborted", "superseded"] as const) {
		const hooks: string[] = [];
		const h = createHarness({
			nativeAbortGate: true,
			onHook: (name) => hooks.push(name),
		});
		const activity = installSessionActivity(h);
		await startIdle(h);
		await h.startUnrelatedRun();
		activity.set({ state: "working", ordinaryTasks: 1 });
		if (stop === "manual") await h.unlock();
		else
			h.branch.push({
				id: "terminal",
				type: "message",
				message: {
					role: "assistant",
					stopReason: stop === "superseded" ? "error" : stop,
				},
			});
		h.streaming = false;
		await settleOnly(h);
		assert.equal(h.controller.snapshot.locked, false, stop);
		assert.deepEqual(hooks, [], stop);
		assert.equal(h.aborts, 0, stop);
		activity.set({ state: "idle", ordinaryTasks: 0 });
		if (stop === "superseded")
			await h.startUnrelatedRun({
				role: "custom",
				customType: "managed-tool-execution-completed",
			});
		await Promise.resolve();
		await settleOnly(h);
		assert.deepEqual(hooks, stop === "error" ? ["user-ready"] : [], stop);
	}
});

test("silent managed completion respects callback suspension and final-budget settlement", async () => {
	const waiting = createGitHubCallbackHarness({ config: CALLBACK_REASONS });
	const activity = installSessionActivity(waiting);
	await suspendForCallback(waiting);
	activity.set({ state: "working", ordinaryTasks: 1 });
	activity.set({ state: "idle", ordinaryTasks: 0 });
	await Promise.resolve();
	assert.equal(waiting.controller.snapshot.callbackSuspended, true);
	assert.equal(waiting.controller.snapshot.totalAttempt, 1);
	assert.equal(waiting.runtime.getTriggerStatus().gracePhase, "blocked");
	const hooks: string[] = [];
	const h = createHarness({
		config: { maxContinue: 1 },
		onHook: (name) => hooks.push(name),
	});
	const last = installSessionActivity(h);
	await startIdle(h);
	await startAcceptedContinuation(h);
	last.set({ state: "working", longTurnTasks: 1 });
	h.streaming = false;
	await settleOnly(h);
	assert.equal(h.controller.snapshot.exhausted, true);
	assert.deepEqual(hooks, ["watchdog-continued"]);
	last.set({ state: "idle", longTurnTasks: 0 });
	await waitFor(() => hooks.includes("user-ready"), "missing final idle hook");
	await settleOnly(h);
	assert.deepEqual(hooks, ["watchdog-continued", "user-ready"]);
});

test("idle arms one unref timer and opens one isolated private decision", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	assert.equal(harness.clock.records.length, 2);
	assert.equal(harness.clock.records[0]?.cleared, true);
	assert.equal(harness.clock.records[1]?.delayMs, 10_000);
	assert.equal(harness.clock.records[1]?.unrefCount, 1);
	harness.clock.fire(1);
	await harness.startDecision();
	assert.equal(harness.privateDriver.children.length, 1);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(
		harness.privateDriver.forkInputs[0]?.parent,
		harness.ctx.sessionManager,
	);
	assert.equal(harness.privateDriver.forkInputs[0]?.model, "fake/local:off");
	assert.equal(harness.streaming, false);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(harness.sent.length, 0);
	assert.deepEqual(harness.registeredTools, []);
});

test("private decisions use the effective Pi retry switch without writing settings", async (t) => {
	for (const [global, project, projectTrusted, policy] of [
		[undefined, undefined, true, "native"],
		[false, undefined, true, "disabled"],
		[true, false, true, "disabled"],
		[false, true, true, "native"],
		[false, true, false, "disabled"],
	] as const) {
		const root = await mkdtemp(
			join(
				process.platform === "win32" ? tmpdir() : "/var/tmp",
				"watchdog-retry-settings-",
			),
		);
		t.after(() => rm(root, { recursive: true, force: true }));
		const cwd = join(root, "project");
		const agentDir = join(root, "agent");
		await mkdir(agentDir);
		await mkdir(join(cwd, ".pi"), { recursive: true });
		const settings = [
			[join(agentDir, "settings.json"), global],
			[join(cwd, ".pi", "settings.json"), project],
		] as const;
		for (const [file, enabled] of settings) {
			if (enabled !== undefined)
				await writeFile(file, JSON.stringify({ retry: { enabled } }));
		}
		const harness = createHarness({ cwd, agentDir, projectTrusted });
		await startIdle(harness);
		await harness.openDecision();
		assert.equal(harness.privateDriver.forkInputs[0]?.retryPolicy, policy);
		await settleResponse(harness, harness.answerUnlock());
		for (const [file, enabled] of settings) {
			if (enabled === undefined)
				await assert.rejects(readFile(file), { code: "ENOENT" });
			else
				assert.equal(
					await readFile(file, "utf8"),
					JSON.stringify({ retry: { enabled } }),
				);
		}
	}
});

test("private decision child thinking is capped while the main level stays", async () => {
	for (const [cap, parent, child] of [
		[undefined, "high", "medium"],
		[undefined, "max", "medium"],
		[undefined, "low", "low"],
		["inherit", "xhigh", "xhigh"],
	] as const) {
		const harness = createHarness(
			cap === undefined ? undefined : { config: { decisionThinkingCap: cap } },
		);
		harness.thinkingLevel = parent;
		await startIdle(harness);
		harness.runtime.applyTransition(harness.controller.lock(), undefined, {
			suppressNotify: true,
		});
		harness.runtime.reconcileIdle();
		harness.clock.fire(1);
		await harness.startDecision();
		assert.equal(
			harness.privateDriver.forkInputs[0]?.model,
			`fake/local:${child}`,
		);
		assert.equal(harness.thinkingLevel, parent);
	}
});

test("cache-sensitive models keep the main thinking level", async () => {
	for (const [model, exclude, child] of [
		[
			{ provider: "gw", id: "old", api: "openai-completions" },
			["gw/old"],
			"high",
		],
		[
			{
				provider: "gw",
				id: "claude-opus-5-5",
				api: "openai-responses",
				compat: null,
			},
			[],
			"high",
		],
		[
			{
				provider: "anthropic",
				id: "claude-opus-5-5",
				api: "anthropic-messages",
				compat: { supportsMidConvoEffort: true },
			},
			[],
			"medium",
		],
	] as const) {
		const harness = createHarness({
			config: { decisionThinkingCapExclude: exclude },
		});
		(harness.ctx as unknown as { model: unknown }).model = model;
		harness.thinkingLevel = "high";
		await startIdle(harness);
		harness.runtime.applyTransition(harness.controller.lock(), undefined, {
			suppressNotify: true,
		});
		harness.runtime.reconcileIdle();
		harness.clock.fire(1);
		await harness.startDecision();
		assert.equal(
			harness.privateDriver.forkInputs[0]?.model,
			`${model.provider}/${model.id}:${child}`,
		);
	}
});

test("Herdr reports one uninterrupted cycle and a session resume command over the pane socket", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "cw-herdr-"));
	const path =
		process.platform === "win32" ? `cw-${process.pid}` : join(dir, "pane.sock");
	const reports: {
		method: string;
		params: {
			source: string;
			agent: string;
			seq: number;
			state?: string;
			resume_argv?: string[];
			message?: string;
		};
	}[] = [];
	const server = createServer((socket) => {
		let line = "";
		socket.on("error", () => {});
		socket.on("data", (chunk) => {
			line += chunk;
			if (!line.includes("\n")) return;
			const request = JSON.parse(line);
			reports.push(request);
			socket.end(
				`${JSON.stringify({ id: request.id, result: { type: "ok" } })}\n`,
			);
		});
	});
	server.listen(process.platform === "win32" ? `\\\\.\\pipe\\${path}` : path);
	await once(server, "listening");
	t.after(async () => {
		server.close();
		await rm(dir, { recursive: true, force: true });
	});
	const events = createEventBus();
	const herdrEnv = {
		HERDR_ENV: "1",
		HERDR_SOCKET_PATH: path,
		HERDR_PANE_ID: "w1:p1",
	};
	const h = createHarness({
		events,
		herdrEnv,
		config: { maxContinue: 1, unlockReviewEnabled: true },
	});
	const states = () => reports.flatMap((r) => r.params.state ?? []);
	const expectState = (state: string) =>
		waitFor(
			() => states().at(-1) === state,
			`missing ${state}: ${JSON.stringify(reports)}`,
		);
	events.emit("herdr:blocked", { active: true, label: "Question" });
	await h.fire("session_start", { type: "session_start", reason: "resume" });
	await expectState("blocked");
	assert.equal(reports[0].method, "pane.report_agent");
	assert.equal(reports[0].params.message, "Question");
	const ask = async (toolCallId: string, sendsClose: boolean) => {
		const call = { toolCallId, toolName: "ask_user_question" };
		await h.fire("tool_call", { type: "tool_call", ...call, input: {} });
		events.emit("herdr:blocked", { active: true, label: toolCallId });
		await waitFor(
			() => reports.at(-1)?.params.message === toolCallId,
			"missing prompt",
		);
		if (sendsClose) events.emit("herdr:blocked", { active: false });
		await h.fire("tool_result", { type: "tool_result", ...call });
	};
	for (const sendsClose of [true, false]) {
		await ask(`Nested ${sendsClose}`, sendsClose);
		await waitFor(
			() => reports.at(-1)?.params.message === "Question",
			"missing outer prompt",
		);
		assert.equal(states().at(-1), "blocked");
	}
	events.emit("herdr:blocked", { active: false });
	await expectState("idle");
	h.streaming = true;
	await h.fire("agent_start", { type: "agent_start" });
	await expectState("working");
	h.streaming = false;
	await settleOnly(h);
	await new Promise<void>((resolve) => setImmediate(resolve));
	h.runtime.restartLockCycle(h.ctx);
	h.clock.fire(h.clock.records.length - 1);
	await h.startDecision();
	await settleResponse(h, h.answerUnlock("Ready.", "JOB_DONE"));
	await h.respondPrivate(auditReply("reject", "The requested check remains."));
	await h.respondPrivate(h.answerContinue());
	await observeContinuationStart(h);
	await ask("Final question", false);
	await expectState("working");
	h.streaming = false;
	await settleOnly(h);
	await expectState("idle");
	assert.deepEqual(states(), [
		"blocked",
		"blocked",
		"blocked",
		"blocked",
		"blocked",
		"idle",
		"working",
		"blocked",
		"working",
		"idle",
	]);
	for (const [i, r] of reports.entries()) {
		assert.deepEqual(r.params.resume_argv, ["pi", "--session", "main"]);
		assert.equal(r.params.source, "pi-continue-watchdog");
		assert.equal(r.params.agent, "pi");
		assert.ok(r.params.seq > (reports[i - 1]?.params.seq ?? 0));
	}
	await h.fire("session_shutdown", {
		type: "session_shutdown",
		reason: "quit",
	});
	assert.equal(reports.at(-1)?.method, "pane.release_agent");
});

test("Herdr treats a committed callback as paused until actual work returns", async () => {
	const states: (boolean | null)[] = [];
	const { harness: h } = await enterManagedCIWait(false, {
		reportPane: (working) => states.push(working),
	});
	assert.ok(states.includes(true));
	assert.equal(states.at(-1), false);
	h.streaming = true;
	await h.fire("agent_start", { type: "agent_start" });
	assert.equal(states.at(-1), true);
	h.streaming = false;
	await settleOnly(h);
	assert.equal(states.at(-1), false);
});

test("Herdr reports idle after a failed decision even when the lock remains", async () => {
	const states: (boolean | null)[] = [];
	const h = createHarness({ reportPane: (working) => states.push(working) });
	await startIdle(h);
	await h.openDecision();
	for (let attempt = 0; attempt < 3; attempt++) {
		assert.equal(states.at(-1), true);
		await settleResponse(h, h.answerInvalid());
	}
	assert.equal(h.controller.snapshot.decisionFailed, true);
	assert.equal(h.controller.snapshot.locked, true);
	assert.equal(states.at(-1), false);
});

test("Herdr stops on manual unlock, not ordinary settlement, and ignores non-TUI sessions", async () => {
	const states: boolean[] = [];
	const reportPane = (working: boolean | null) => {
		if (working !== null) states.push(working);
	};
	await startIdle(createHarness({ mode: "rpc", reportPane }));
	assert.equal(states.length, 0);
	const h = createHarness({ reportPane });
	const activity = installSessionActivity(h);
	await startIdle(h);
	assert.equal(states.at(-1), false);
	activity.set({ state: "working", longTurnTasks: 1 });
	assert.equal(states.at(-1), true);
	activity.set({ state: "idle", longTurnTasks: 0 });
	await Promise.resolve();
	assert.equal(states.at(-1), false);
	h.runtime.restartLockCycle(h.ctx);
	await settleOnly(h);
	assert.equal(states.at(-1), true);
	await h.unlock();
	assert.equal(states.at(-1), false);
});

test("trigger status reports real grace and active private state without mutation", async () => {
	const harness = createHarness();
	await startIdle(harness);
	assert.equal(harness.runtime.getTriggerStatus().blocker, "unlocked");
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const waiting = harness.runtime.getTriggerStatus();
	assert.equal(waiting.blocker, null);
	assert.equal(waiting.gracePhase, "grace");
	assert.equal(waiting.graceRemainingMs, 10_000);
	assert.equal(waiting.observableBusyCount, 0);
	harness.clock.fire(harness.clock.records.length - 1);
	await harness.startDecision();
	const before = harness.controller.snapshot;
	assert.equal(harness.runtime.getTriggerStatus().blocker, "decision-open");
	assert.deepEqual(harness.controller.snapshot, before);
	assert.equal(harness.sent.length, 0);
	assert.equal(
		harness.entries.filter((entry) => entry.type === INQUIRY_MARKER_ENTRY_TYPE)
			.length,
		1,
	);
});

test("watchdog decision leaves compaction entirely to the host", async () => {
	let predicted = 0;
	let compacted = 0;
	const harness = createHarness({
		wouldTriggerAutoCompaction: () => {
			predicted += 1;
			return true;
		},
		onCompact: () => {
			compacted += 1;
		},
	});
	await startIdle(harness);
	await harness.openDecision();

	assert.equal(predicted, 0);
	assert.equal(compacted, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, true);
	assert.equal(harness.privateDriver.operations.length, 1);
});

test("maximum configured decision prompt opens and corrects inside same private child", async () => {
	const configuredPrompt = "x".repeat(MAX_PROMPT_CHARACTERS);
	const harness = createHarness({
		config: { decisionPrompt: configuredPrompt },
	});
	await startIdle(harness);
	await harness.openDecision();
	const child = harness.privateDriver.children[0];
	assert.ok(child);
	const firstPrompt = child.prompts[0];
	assert.equal(firstPrompt.startsWith(configuredPrompt), true);
	assert.equal(firstPrompt.length > MAX_PROMPT_CHARACTERS, true);
	assert.match(firstPrompt, /watchdog_result_file/);
	assert.doesNotMatch(firstPrompt, /cw function call/);
	await settleResponse(harness, harness.answerInvalid());
	const reask = child.prompts[1];
	assert.equal(reask.includes(configuredPrompt), false);
	assert.ok(
		reask.length < firstPrompt.length,
		"correction does not repeat the full policy prompt",
	);
	assert.match(reask, /Call write alone/);
	assert.match(reask, /previous decision result failed validation/);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.equal(harness.privateDriver.children.length, 1);
	assert.deepEqual(child.fileStates, ["{}", "{}"]);
	assert.equal(harness.sent.length, 0);
});

test("no-history private prompt contains only file contract and configured guidance", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const input = harness.privateDriver.forkInputs[0];
	const prompt = harness.privateDriver.children[0]?.prompts[0] ?? "";
	assert.ok(input);
	assert.ok(
		prompt.startsWith(
			buildDecisionFilePrompt(
				harness.config.decisionPrompt,
				harness.config.reasonTypes,
				harness.config.continueReasonTypes,
				input.resultFile,
				false,
			),
		),
	);
	assert.equal(prompt.includes("Previous watchdog results"), false);
	assert.equal(prompt.includes("Source evidence"), false);
	assert.equal(harness.sent.length, 0);
});

test("legacy idle delay config cannot alter the fixed ten-second fence", async () => {
	for (const idleDelaySeconds of [0, 0.5, Number.MAX_VALUE]) {
		const harness = createHarness({ config: { idleDelaySeconds } });
		await startIdle(harness);
		harness.runtime.applyTransition(harness.controller.lock(), undefined, {
			suppressNotify: true,
		});
		harness.runtime.reconcileIdle();

		const timer = harness.clock.records.at(-1);
		assert.equal(timer?.delayMs, 10_000);
		assert.equal(harness.sent.length, 0);
		timer?.callback();
		assert.equal(harness.privateDriver.operations.length, 1);
	}
});

test("busy activity cancels the current chunk of a long delay", async () => {
	const maximumTimerDelayMs = 2 ** 31 - 1;
	const harness = createHarness({
		config: { idleDelaySeconds: (maximumTimerDelayMs + 1000) / 1000 },
	});
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const child = harness.hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "child",
		hasUI: false,
		initialBusy: false,
	}).attachment;
	const activeTimer = harness.clock.records.at(-1);
	const timersAfterBind = harness.clock.records.length;
	assert.ok(activeTimer);

	harness.hub.markBusy(child);
	assert.equal(activeTimer.cleared, true);
	activeTimer.callback();
	assert.equal(harness.clock.records.length, timersAfterBind);
	assert.equal(harness.sent.length, 0);
});

test("observable child busy cancels and full idle restarts the same delay", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const child = harness.hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "child",
		hasUI: false,
		initialBusy: false,
	}).attachment;
	const activeTimer = harness.clock.records.at(-1);
	const timersAfterBind = harness.clock.records.length;
	assert.ok(activeTimer);

	harness.hub.markBusy(child);
	assert.equal(activeTimer.cleared, true);
	harness.hub.markIdle(child);
	assert.equal(harness.clock.records.length, timersAfterBind + 1);
	assert.equal(harness.clock.records.at(-1)?.delayMs, 10_000);
});

test("TUI state row tracks enablement and currently running observable participants", async () => {
	const fence = createFenceHarness();
	const activity: unknown[] = [];
	const harness = createHarness({
		processDomain: fence.domain,
		onActivity: (snapshot) => activity.push(snapshot),
	});
	await startIdle(harness);
	assert.equal(
		harness.widgetPlacements.get("pi-continue-watchdog:state"),
		"belowEditor",
	);
	const widget = mountStateStatusWidget(harness);
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (disabled) | none",
	]);

	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (enabled · alt+u unlock) | asking in 10s",
	]);

	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | running (enabled · alt+u unlock) | root",
	]);

	const child = harness.hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "local-child",
		hasUI: false,
		initialBusy: true,
	}).attachment;
	fence.setBusyParticipants(1);
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | running (enabled · alt+u unlock) | root + 2 observed subagents",
	]);

	harness.streaming = false;
	await settleOnly(harness);
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | running (enabled · alt+u unlock) | 2 observed subagents",
	]);

	harness.hub.markIdle(child);
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | running (enabled · alt+u unlock) | 1 observed subagent",
	]);
	fence.setBusyParticipants(0);
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (enabled · alt+u unlock) | asking in 10s",
	]);
	assert.deepEqual(activity, [
		{ sessionId: "main", activity: "idle" },
		{ sessionId: "main", activity: "running" },
		{ sessionId: "main", activity: "idle" },
	]);
	assert.deepEqual(widget.render(20), ["CW | idle/on | T-10s"]);
	const narrow = widget.render(14);
	assert.equal(narrow.length, 1);
	assert.equal(visibleWidth(narrow[0] ?? "") <= 14, true);
	assert.equal(widget.renderRequests() > 0, true);

	await harness.runtime.shutdown();
	assert.deepEqual(harness.widgets.at(-1), {
		key: "pi-continue-watchdog:state",
		value: undefined,
	});
});

test("state row ticks the countdown and switches to asking once the decision opens", async () => {
	const harness = createHarness();
	await startIdle(harness);
	const widget = mountStateStatusWidget(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (enabled · alt+u unlock) | asking in 10s",
	]);

	// Grace arms a 1s unref countdown ticker behind the fence timer.
	const graceTimer = harness.clock.records.length - 2;
	const tickTimer = harness.clock.records.length - 1;
	assert.equal(harness.clock.records[graceTimer]?.delayMs, 10_000);
	assert.equal(harness.clock.records[tickTimer]?.delayMs, 1_000);
	assert.equal(harness.clock.records[tickTimer]?.unrefCount, 1);

	harness.clock.fire(tickTimer);
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (enabled · alt+u unlock) | asking in 9s",
	]);
	// The ticker re-armed another second while the countdown continues.
	assert.equal(harness.clock.records.at(-1)?.delayMs, 1_000);

	// Fence expiry opens the decision; the row switches to "asking".
	harness.clock.fire(graceTimer);
	await harness.startDecision();
	assert.match(
		widget.render(160).join("").trimEnd(),
		/^Continue Watchdog \| waiting for model · 0s · attempt 1\/3 \| idle \(enabled · alt\+u unlock\) \| asking$/,
	);

	await harness.runtime.shutdown();
});

test("state row names the unlock command when the shortcut is disabled, and no hint while unlocked", async () => {
	const harness = createHarness({ config: { unlockShortcut: false } });
	await startIdle(harness);
	const widget = mountStateStatusWidget(harness);
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (disabled) | none",
	]);

	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (enabled · /unlock-continue-watchdog) | asking in 10s",
	]);

	harness.runtime.applyTransition(harness.controller.unlock(), undefined, {
		suppressNotify: true,
	});
	assert.deepEqual(widget.render(120), [
		"Continue Watchdog | idle (disabled) | none",
	]);
	await harness.runtime.shutdown();
});

test("state row is absent outside an interactive root TUI", async () => {
	const rpc = createHarness({ mode: "rpc" });
	await startIdle(rpc);
	assert.equal(
		rpc.widgets.some((widget) => widget.key === "pi-continue-watchdog:state"),
		false,
	);
	await rpc.runtime.shutdown();

	const headless = createHarness({ hasUI: false });
	await startIdle(headless);
	assert.equal(
		headless.widgets.some(
			(widget) => widget.key === "pi-continue-watchdog:state",
		),
		false,
	);
	await headless.runtime.shutdown();
});

test("private progress row covers admission and idle-parent setup/model elapsed without a second panel", async () => {
	let release = () => {};
	const setup = new Promise<void>((resolve) => {
		release = resolve;
	});
	let harness: Harness;
	harness = createHarness({
		config: { unlockShortcut: "ctrl+x" },
		executePrivateDecision: async (options) => {
			await setup;
			return harness.privateDriver.execute(options);
		},
	});
	try {
		await startIdle(harness);
		await harness.openDecision({ start: false });
		const colors: string[] = [];
		const widget = mountStateStatusWidget(harness, {
			theme: {
				fg: (color, text) => {
					colors.push(color);
					return text;
				},
				bg: (color, text) => {
					colors.push(color);
					return text;
				},
			},
		});
		const admitted = widget.render(180).join("").trimEnd();
		assert.match(admitted, /preparing.*0s/);
		assert.match(admitted, /idle.*enabled.*ctrl\+x unlock/);
		assert.equal(harness.widgetPlacements.size, 1);
		assert.equal(
			harness.widgets.some(
				(widget) => widget.key === "pi-continue-watchdog:status",
			),
			false,
		);
		assert.deepEqual(colors.slice(-2).sort(), ["accent", "toolPendingBg"]);
		const entries = harness.entries.length;
		const requests = widget.renderRequests();
		harness.clock.advance(17_000);
		const tick = harness.clock.records.length - 1;
		assert.equal(harness.clock.records[tick].delayMs, 1000);
		assert.equal(harness.clock.records[tick].unrefCount, 1);
		harness.clock.fire(tick);
		assert.match(widget.render(180).join(""), /preparing.*18s/);
		assert.ok(widget.renderRequests() > requests);
		assert.equal(harness.entries.length, entries);
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
		release();
		await harness.startDecision();
		assert.match(widget.render(180).join(""), /waiting for model.*18s.*1\/3/);
		harness.clock.fire(harness.clock.records.length - 1);
		assert.match(widget.render(180).join(""), /waiting for model.*19s/);
		const modelEntries = harness.entries.length;
		const notifications = harness.notifications.length;
		for (let second = 0; second < 60; second += 1) {
			harness.clock.fire(harness.clock.records.length - 1);
		}
		assert.match(widget.render(180).join(""), /waiting for model.*79s/);
		assert.equal(harness.entries.length, modelEntries);
		assert.equal(harness.notifications.length, notifications);
		assert.equal(harness.sent.length, 0);
		await settleResponse(harness, harness.answerUnlock());
		assert.match(widget.render(180).join(""), /idle \(disabled\)/);
		assert.equal(colors.at(-1), "dim");
		assert.equal(harness.clock.records.at(-1)?.cleared, true);
	} finally {
		release();
	}
});

test("private progress row keeps correction 2/3 and publication on one elapsed origin", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const frames: string[] = [];
	const widget = mountStateStatusWidget(harness, {
		onRender: () => frames.push(widget.render(200).join("")),
	});
	harness.clock.advance(18_000);
	await settleResponse(harness, harness.answerInvalid("private invalid body"));
	assert.match(
		widget.render(200).join(""),
		/correcting.*waiting for model.*18s.*2\/3/,
	);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.ok(frames.some((frame) => frame.includes("validating")));
	assert.equal(
		frames.some((frame) => frame.includes("private invalid body")),
		false,
	);
	await settleResponse(harness, harness.answerContinue());
	assert.ok(
		frames.some(
			(frame) => frame.includes("publishing") && frame.includes("18s"),
		),
	);
	assert.equal(harness.privateDriver.children[0].prompts.length, 2);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.doesNotMatch(
		widget.render(200).join(""),
		/waiting for model|publishing|correcting/,
	);
});

test("system bookkeeping before continuation handoff retires private progress while main stays busy", async () => {
	const hooks: string[] = [];
	let receiptReadable = true;
	const harness = createHarness({
		omitPersistedEvent: (kind) => kind === "continue",
		onHook: (name) => hooks.push(name),
		onReadBranch() {
			if (!receiptReadable) throw new Error("branch temporarily unreadable");
		},
	});
	await startIdle(harness);
	const widget = mountStateStatusWidget(harness);
	const fold = await startAcceptedContinuation(harness, false);
	assert.match(widget.render(200).join(""), /publishing.*1\/3.*running/);

	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "system", content: "System prompt", timestamp: 1 },
	});
	assert.match(widget.render(200).join(""), /publishing/);
	const continuation = {
		type: "message_start",
		message: { role: "custom", ...fold.message, timestamp: 2 },
	};
	const renders = widget.renderRequests();
	await harness.fire("message_start", continuation);
	assert.doesNotMatch(widget.render(200).join(""), /publishing|\d+s|1\/3/);
	assert.match(widget.render(200).join(""), /running \(enabled/);
	assert.ok(widget.renderRequests() > renders);
	assert.equal(harness.streaming, true);
	assert.equal(harness.aborts, 0);
	receiptReadable = false;
	await harness.fire("context", { type: "context", messages: [] });
	assert.deepEqual(hooks, [], "starting the turn is not a durable receipt");
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(harness.triggeredTurns, 1);

	receiptReadable = true;
	harness.branch.push({
		id: "continuation-receipt",
		type: "custom_message",
		customType: fold.message.customType,
		details: fold.message.details,
	});
	await harness.fire("context", { type: "context", messages: [] });
	await harness.fire("context", { type: "context", messages: [] });
	assert.deepEqual(hooks, ["watchdog-continued"]);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(harness.triggeredTurns, 1);
	await harness.unlock();
	assert.equal(
		harness.aborts,
		0,
		"unlock does not abort the exact continuation",
	);
	assert.equal(harness.controller.snapshot.locked, false);
});

test("continuation receipt can retire progress before the correlated main start", async () => {
	const harness = createHarness();
	await startIdle(harness);
	const widget = mountStateStatusWidget(harness);
	const fold = await startAcceptedContinuation(harness, false);
	assert.doesNotMatch(widget.render(200).join(""), /publishing|1\/3/);
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "custom", ...fold.message, timestamp: 1 },
	});
	await harness.unlock();
	assert.equal(harness.aborts, 0);
	assert.equal(harness.controller.snapshot.locked, false);
});

test("unrelated main work retires obsolete publication without adopting the run", async () => {
	const hooks: string[] = [];
	const harness = createHarness({
		omitPersistedEvent: (kind) => kind === "continue",
		onHook: (name) => hooks.push(name),
	});
	await startIdle(harness);
	const widget = mountStateStatusWidget(harness);
	const fold = await startAcceptedContinuation(harness, false);
	assert.match(widget.render(200).join(""), /publishing/);
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "user", content: [text("My next task")], timestamp: 1 },
	});
	assert.doesNotMatch(widget.render(200).join(""), /publishing|1\/3/);
	assert.match(widget.render(200).join(""), /running \(enabled/);
	await harness.unlock();
	assert.equal(harness.aborts, 0);

	harness.streaming = false;
	await settleOnly(harness);
	await harness.openDecision();
	const successorProgress = widget.render(200).join("");
	assert.match(successorProgress, /waiting for model/);
	harness.branch.push({
		id: "late-superseded-receipt",
		type: "custom_message",
		customType: fold.message.customType,
		details: fold.message.details,
	});
	await harness.fire("context", { type: "context", messages: [] });
	assert.equal(widget.render(200).join(""), successorProgress);
	assert.deepEqual(hooks, []);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.controller.snapshot.attempt, 0);
	await harness.unlock();
});

test("mismatched continuation cycle cannot acquire main run ownership", async () => {
	const harness = createHarness();
	await startIdle(harness);
	const fold = await startAcceptedContinuation(harness, false);
	const details = parseDecisionFoldDetails(fold.message.details);
	assert.ok(details);
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "custom",
			...fold.message,
			details: { ...details, attempt: details.attempt + 1 },
			timestamp: 1,
		},
	});
	await harness.unlock();
	assert.equal(harness.aborts, 0);
});

test("private progress row retires a failed continuation send during BUSY without stopping the next countdown", async () => {
	let deferred = false;
	let sends = 0;
	const hooks: string[] = [];
	let harness: Harness;
	harness = createHarness({
		onHook: (name) => hooks.push(name),
		onSend(message) {
			if (
				parseDecisionFoldDetails(message.details)?.watchdogOutcome ===
				"continue"
			) {
				sends += 1;
				harness.pendingMessages = true;
				return new Error("continuation send failed while busy");
			}
			return undefined;
		},
	});
	await startIdle(harness);
	await harness.openDecision();
	const colors: string[] = [];
	const widget = mountStateStatusWidget(harness, {
		onRender() {
			if (!deferred && harness.controller.snapshot.attempt === 1) {
				deferred = true;
				harness.pendingMessages = true;
			}
		},
		theme: {
			fg: (color, text) => {
				colors.push(color);
				return text;
			},
			bg: (color, text) => {
				colors.push(color);
				return text;
			},
		},
	});
	await settleResponse(harness, harness.answerContinue());
	assert.equal(deferred, true, "BUSY defers only after the accepted commit");
	assert.equal(harness.privateDriver.current?.settled, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(sends, 0);
	assert.match(widget.render(200).join(""), /publishing.*1\/3/);
	assert.deepEqual(colors.slice(-2).sort(), ["accent", "toolPendingBg"]);
	const tick = harness.clock.records.at(-1);
	assert.ok(tick);
	assert.equal(tick.delayMs, 1000);
	assert.equal(tick.cleared, false, "pending publication still needs progress");

	harness.pendingMessages = false;
	await settleOnly(harness);
	assert.equal(sends, 1);
	assert.equal(harness.controller.snapshot.attempt, 0, "failed send refunded");
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.triggeredTurns, 0);
	assert.deepEqual(hooks, []);
	assert.doesNotMatch(
		widget.render(200).join(""),
		/publishing|waiting for model/,
	);
	assert.equal(colors.at(-1), "dim");
	assert.equal(tick.cleared, true, "retired publication releases private tick");
	const requests = widget.renderRequests();
	const timers = harness.clock.records.length;
	tick.callback();
	assert.equal(widget.renderRequests(), requests);
	assert.equal(harness.clock.records.length, timers);

	harness.pendingMessages = false;
	await settleOnly(harness);
	harness.runtime.reconcileIdle();
	assert.match(widget.render(200).join(""), /asking in 10s/);
	assert.doesNotMatch(widget.render(200).join(""), /publishing/);
	const countdown = harness.clock.records.findLast(
		(record) => !record.cleared && record.delayMs === 10_000,
	);
	assert.ok(countdown, "ordinary idle fence remains armed");
	const display = harness.clock.records.findLastIndex(
		(record) => !record.cleared && record.delayMs === 1000,
	);
	assert.ok(display >= 0, "ordinary countdown retains its display tick");
	harness.clock.fire(display);
	assert.match(widget.render(200).join(""), /asking in 9s/);
	assert.equal(countdown.cleared, false);
	assert.equal(sends, 1, "retired continuation is not retried");
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.privateDriver.operations.length, 1);
});

test("audit status separates semantic rounds from corrections without showing objections", async () => {
	const h = createHarness({
		config: { unlockReviewEnabled: true },
	});
	await startIdle(h);
	await h.openDecision();
	const widget = mountStateStatusWidget(h);
	const status = () => widget.render(250).join("");
	await settleResponse(h, h.answerUnlock());
	assert.match(status(), /Auditor 1\/3.*1\/3/);
	await h.respondPrivate(h.answerInvalid());
	assert.match(status(), /Auditor 1\/3.*correcting.*2\/3/);
	await h.respondPrivate(auditReply("reject", "Unique objection marker"));
	assert.match(status(), /Advocate 2\/3.*rejected 1\/3.*reconsidering.*1\/3/);
	assert.doesNotMatch(status(), /Unique objection marker/);
	await h.respondPrivate(h.answerUnlock());
	assert.match(status(), /Auditor 2\/3.*1\/3/);
	await h.respondPrivate(auditReply("accept", "Checked."));
	assert.doesNotMatch(JSON.stringify(h.sent), /Unique objection marker/);
});

test("private progress row stays live in idle-root review and labels reconsideration", async () => {
	const harness = createHarness({
		config: { unlockReviewEnabled: true },
	});
	await startIdle(harness);
	await harness.openDecision();
	const widget = mountStateStatusWidget(harness);
	await settleResponse(harness, harness.answerUnlock());
	assert.match(widget.render(200).join(""), /Auditor.*0s.*1\/3/);
	assert.match(widget.render(200).join(""), /idle.*enabled/);
	const entries = harness.entries.length;
	harness.clock.advance(17_000);
	harness.clock.fire(harness.clock.records.length - 1);
	assert.match(widget.render(200).join(""), /Auditor.*18s/);
	assert.equal(harness.entries.length, entries);
	assert.equal(harness.streaming, false);
	await harness.respondPrivate(
		auditReply("reject", "The requested report is missing."),
	);
	assert.match(
		widget.render(200).join(""),
		/reconsidering.*waiting for model.*18s.*1\/3/,
	);
	await settleResponse(harness, harness.answerInvalid());
	assert.match(
		widget.render(200).join(""),
		/reconsidering.*correcting.*18s.*2\/3/,
	);
	await settleResponse(
		harness,
		harness.answerUnlock("The requested report is in the final reply."),
	);
	assert.equal(harness.triggeredTurns, 0);
	await harness.respondPrivate(
		auditReply("accept", "The report is included in the reply."),
	);
	assert.deepEqual(auditCounts(harness), [
		[1, 1],
		[2, 1],
	]);
	assert.deepEqual(
		harness.privateDriver.children.map((child) => child.prompts.length),
		[3, 2],
	);
	assert.doesNotMatch(widget.render(200).join(""), /Auditor|reconsidering/);
	assert.equal(harness.clock.records.at(-1)?.cleared, true);
});

test("private progress row prioritizes stage across resize and redraws current theme", async () => {
	const harness = createHarness({ config: { unlockShortcut: "ctrl+x" } });
	await startIdle(harness);
	let light = false;
	const colors: string[] = [];
	const widget = mountStateStatusWidget(harness, {
		theme: {
			fg: (color, text) => {
				colors.push(color);
				return `\u001b[${light ? 30 : 97}m${text}\u001b[39m`;
			},
			bg: (color, text) => {
				colors.push(color);
				return `\u001b[${light ? 47 : 40}m${text}\u001b[49m`;
			},
		},
	});
	await harness.startUnrelatedRun();
	widget.render(180);
	assert.equal(colors.at(-1), "dim", "root activity is not private work");
	harness.streaming = false;
	await settleOnly(harness);
	harness.runtime.reconcileIdle();
	const grace = harness.clock.records.findLastIndex(
		(record) => !record.cleared && record.delayMs === 10_000,
	);
	harness.clock.fire(grace);
	await harness.startDecision();
	const wide = stripVTControlCharacters(widget.render(200).join("")).trimEnd();
	// Same order as Reflect: identity, then progress, then existing controls.
	assert.match(
		wide,
		/^Continue Watchdog \| waiting for model · \d+s · attempt 1\/3 \| idle \(enabled · ctrl\+x unlock\) \| asking$/,
	);
	assert.match(
		stripVTControlCharacters(widget.render(32).join("")),
		/^CW.*waiting for model/,
	);
	for (const width of [1, 5, 14, 32, 60, 100, 200]) {
		const lines = widget.render(width);
		assert.equal(lines.length, 1);
		assert.ok(visibleWidth(lines[0]) <= width);
	}
	const dark = widget.render(200).join("");
	light = true;
	const bright = widget.render(200).join("");
	assert.notEqual(dark, bright);
	assert.equal(stripVTControlCharacters(bright).trimEnd(), wide);
	assert.ok(colors.includes("accent"));
	assert.ok(colors.includes("toolPendingBg"));
});

test("private progress row fences cancellation drain, stale callbacks and successor elapsed", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const widget = mountStateStatusWidget(harness);
	const old = harness.privateDriver.current;
	assert.ok(old);
	let release = () => {};
	const drain = new Promise<void>((resolve) => {
		release = resolve;
	});
	try {
		harness.privateDriver.respond({
			write: JSON.stringify(continueArgs()),
			hold: drain,
		});
		await new Promise<void>((resolve) => setTimeout(resolve, 1));
		await harness.unlock();
		assert.match(widget.render(200).join(""), /cancelling/);
		harness.clock.advance(17_000);
		harness.clock.fire(harness.clock.records.length - 1);
		assert.match(widget.render(200).join(""), /cancelling.*18s/);
		harness.runtime.applyTransition(harness.controller.lock(), undefined, {
			suppressNotify: true,
		});
		const grace = harness.clock.records.findLastIndex(
			(record) => !record.cleared && record.delayMs === 10_000,
		);
		harness.clock.fire(grace);
		await waitFor(
			() =>
				harness.privateDriver.operations.length === 2 &&
				harness.privateDriver.awaitingResponse,
			"expected successor operation",
		);
		const successor = widget.render(200).join("");
		assert.match(successor, /waiting for model.*0s.*1\/3/);
		old.options.onProgress?.({
			stage: "correcting",
			inquiry: "initial",
			attempt: 3,
			limit: 3,
		});
		release();
		await old.result;
		await new Promise<void>((resolve) => setTimeout(resolve, 1));
		assert.equal(widget.render(200).join(""), successor);
		await settleResponse(harness, harness.answerUnlock());
		const requests = widget.renderRequests();
		for (const timer of harness.clock.records) timer.callback();
		assert.equal(
			widget.renderRequests(),
			requests,
			"retired ticks cannot redraw or restart",
		);
		assert.doesNotMatch(
			widget.render(200).join(""),
			/cancelling|waiting for model/,
		);
		assert.equal(harness.aborts, 0);
	} finally {
		release();
	}
});

test("private progress elapsed uses monotonic time, not wall-clock jumps or callback count", async () => {
	const clock = new FakeClock();
	const monotonic = clock.now.bind(clock);
	let wallOffset = 0;
	clock.now = () => monotonic() + wallOffset;
	const harness = createHarness({ clock });
	await startIdle(harness);
	await harness.openDecision();
	const widget = mountStateStatusWidget(harness);
	wallOffset = -60_000;
	clock.advance(17_000);
	clock.fire(clock.records.length - 1);
	assert.match(widget.render(180).join(""), /waiting for model.*18s/);
	wallOffset = 120_000;
	clock.advance(4_000);
	clock.fire(clock.records.length - 1);
	assert.match(widget.render(180).join(""), /waiting for model.*23s/);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(clock.records.at(-1)?.cleared, true);
});

test("private progress setup failure clears highlight and fences late observations", async () => {
	let reject = (_error: Error) => {};
	const setup = new Promise<never>((_resolve, fail) => {
		reject = fail;
	});
	let operation: PrivateDecisionOptions | undefined;
	const harness = createHarness({
		executePrivateDecision: (options) => {
			operation = options;
			return setup;
		},
	});
	try {
		await startIdle(harness);
		await harness.openDecision({ start: false });
		const widget = mountStateStatusWidget(harness);
		assert.match(widget.render(180).join(""), /preparing/);
		reject(new Error("setup failed"));
		await waitFor(
			() => !harness.controller.snapshot.locked,
			"setup failure did not settle",
		);
		assert.doesNotMatch(
			widget.render(180).join(""),
			/preparing|cancelling|waiting for model/,
		);
		assert.equal(harness.clock.records.at(-1)?.cleared, true);
		operation?.onProgress?.({
			stage: "waiting for model",
			inquiry: "initial",
			attempt: 1,
			limit: 3,
		});
		assert.doesNotMatch(widget.render(180).join(""), /waiting for model/);
		assert.equal(harness.triggeredTurns, 0);
	} finally {
		reject(new Error("cleanup"));
	}
});

test("private progress row replaces model waiting with content-free streaming activity", async () => {
	const secret = "watchdog-streaming-sentinel-do-not-render";
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const widget = mountStateStatusWidget(harness);
	assert.match(widget.render(200).join(""), /waiting for model/);

	const child = harness.privateDriver.children[0];
	assert.ok(child);
	const emit = child.emit.bind(child);
	const assistant = { role: "assistant" };
	emit({ type: "message_start", message: assistant });
	assert.match(widget.render(200).join(""), /waiting for model/);

	emit({
		type: "message_update",
		message: assistant,
		assistantMessageEvent: { type: "thinking_delta", delta: secret },
	});
	// 41 chars so far (secret length) → "41" suffix, frame ⠙ (floor(41/24)=1).
	const thinking = widget.render(200).join("");
	assert.match(thinking, /thinking [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] 41/);
	assert.doesNotMatch(thinking, new RegExp(secret));

	emit({
		type: "message_update",
		message: assistant,
		assistantMessageEvent: { type: "text_delta", delta: "x".repeat(1200) },
	});
	const writing = widget.render(200).join("");
	assert.match(writing, /writing/);
	assert.match(writing, /1\.2k/);
	assert.doesNotMatch(writing, /waiting for model/);
	assert.doesNotMatch(writing, new RegExp(secret));

	emit({ type: "message_end", message: assistant });
	assert.match(widget.render(200).join(""), /waiting for model/);

	await settleResponse(harness, harness.answerInvalid());
	const correcting = widget.render(200).join("");
	assert.match(correcting, /correcting.*2\/3/);
	emit({ type: "message_start", message: assistant });
	emit({
		type: "message_update",
		message: assistant,
		assistantMessageEvent: { type: "text_delta", delta: "y".repeat(30) },
	});
	const correctingStream = widget.render(200).join("");
	assert.match(correctingStream, /correcting/);
	assert.match(correctingStream, /writing/);
	assert.doesNotMatch(correctingStream, /waiting for model/);

	await settleResponse(harness, harness.answerUnlock());
	assert.doesNotMatch(
		widget.render(200).join(""),
		/waiting for model|thinking|writing|correcting/,
	);
	// Late deltas from the finished child cannot repaint.
	emit({
		type: "message_update",
		assistantMessageEvent: { type: "text_delta", delta: "late" },
	});
	assert.doesNotMatch(widget.render(200).join(""), /writing|thinking/);
	assert.equal(
		JSON.stringify(
			harness.privateDriver.operations.map((o) => o.options),
		).includes(secret),
		false,
	);
});

test("private progress display failures cannot change validation or accepted publication", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const widget = mountStateStatusWidget(harness, {
		onRender: () => {
			throw new Error("redraw unavailable");
		},
		theme: {
			fg: () => {
				throw new Error("theme unavailable");
			},
			bg: () => {
				throw new Error("theme unavailable");
			},
		},
	});
	assert.deepEqual(widget.render(180), []);
	harness.clock.fire(harness.clock.records.length - 1);
	await settleResponse(harness, harness.answerInvalid());
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(harness.privateDriver.children[0].prompts.length, 2);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
		).length,
		1,
	);
	assert.equal(
		harness.entries.some(
			(entry) => entry.type === "pi-continue-watchdog:status",
		),
		false,
	);
	assert.equal(harness.clock.records.at(-1)?.cleared, true);
});

for (const replacement of ["session", "owner", "shutdown"] as const) {
	test(`private progress scope clears on ${replacement} replacement and stale component disposal is inert`, async () => {
		const attachmentInstance = createHubAttachmentInstance();
		const harness = createHarness({ attachmentInstance });
		await startIdle(harness);
		await harness.openDecision();
		const oldWidget = mountStateStatusWidget(harness);
		const widget = mountStateStatusWidget(harness);
		oldWidget.dispose();
		assert.match(widget.render(180).join(""), /waiting for model/);
		const old = harness.privateDriver.current;
		assert.ok(old);
		if (replacement === "session") {
			Object.assign(harness.ctx.sessionManager, {
				getSessionId: () => "replacement",
			});
			await harness.fire("session_start", { type: "session_start" });
		} else if (replacement === "owner") {
			const owner = harness.hub.bind({
				instance: attachmentInstance,
				sessionId: "main",
				hasUI: true,
			}).attachment;
			harness.hub.detach(owner);
		} else {
			await harness.runtime.shutdown();
		}
		assert.deepEqual(widget.render(180), []);
		assert.equal(harness.clock.records.at(-1)?.cleared, true);
		old.options.onProgress?.({
			stage: "correcting",
			inquiry: "initial",
			attempt: 3,
			limit: 3,
		});
		assert.deepEqual(widget.render(180), []);
		assert.equal(harness.controller.snapshot.attempt, 0);
	});
}

test("private completion publishes canonical continuation without parent model decision turn", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	assert.equal(harness.widgets.at(-1)?.key, "pi-continue-watchdog:state");
	assert.notEqual(harness.widgets.at(-1)?.value, undefined);
	assert.equal(harness.streaming, false);
	assert.equal(harness.sent.length, 0);
	await settleResponse(harness, harness.answerContinue());
	assert.equal(harness.sent.length, 1);
	assert.equal(harness.sent[0]?.message.customType, DECISION_FOLD_MESSAGE_TYPE);
	assert.deepEqual(harness.sent[0]?.options, {
		triggerTurn: true,
		deliverAs: "steer",
	});
	const event = parseDecisionFoldDetails(
		harness.sent[0]?.message.details,
	)?.watchdogEvent;
	assert.ok(event?.kind === "continue");
	assert.equal(event.reasonType, "WORK_REMAINS");
	assert.equal(event.reason, "Implementation work remains.");
	assert.equal(
		harness.sent[0]?.message.content,
		formatContinueWatchdogEvent(event, harness.config.continuePrompt),
	);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(
		harness.branch.some(
			(entry) =>
				entry.customType === DECISION_MESSAGE_TYPE || entry.type === "message",
		),
		false,
	);
	assert.equal(harness.widgetPlacements.size, 1);
	assert.equal(
		harness.widgetPlacements.has("pi-continue-watchdog:state"),
		true,
	);
	assert.equal(
		harness.widgetPlacements.has("pi-continue-watchdog:status"),
		false,
	);
});

test("inquiry prompt carries the bounded source view and marker review metadata", async () => {
	const harness = createHarness();
	await startIdle(harness);
	// Seed effective-context evidence before the inquiry opens.
	harness.branch.push(
		{
			id: "user-1",
			type: "message",
			message: {
				role: "user",
				content: [{ type: "text", text: "Deliver the deploy report." }],
			},
		},
		{
			id: "assistant-1",
			type: "message",
			message: {
				role: "assistant",
				content: [
					{ type: "text", text: "Report delivered: all checks green." },
				],
			},
		},
	);
	await harness.openDecision({ start: false });

	await harness.startDecision();
	const prompt = harness.privateDriver.children[0]?.prompts[0] ?? "";
	// Supplement follows inherited context inside private prompt; main stays idle.
	assert.match(prompt, /Decide now\./);
	assert.match(prompt, /Source evidence \(bounded excerpts/);
	assert.match(prompt, /Deliver the deploy report\./);
	assert.match(prompt, /Report delivered: all checks green\./);
	assert.equal(harness.sent.length, 0);

	// The marker carries nested versioned review metadata on the same append.
	const marker = harness.entries.find(
		(entry) => entry.type === INQUIRY_MARKER_ENTRY_TYPE,
	);
	assert.ok(marker);
	const data = marker.data as Record<string, unknown>;
	assert.equal(data.version, 1);
	assert.equal(data.exchangeId, "exchange-1");
	const review = data.review as Record<string, unknown>;
	assert.ok(review, "expected nested review metadata on the marker");
	assert.equal(review.version, 1);
	assert.equal(review.projectionVersion, 1);
	assert.equal(typeof review.digest, "string");
	assert.ok(Array.isArray(review.selectedSources));
	const sources = review.selectedSources as Array<{
		id: string;
		provenance: string;
	}>;
	assert.ok(sources.some((source) => source.id === "user-1"));
	assert.ok(sources.some((source) => source.id === "assistant-1"));
	// Source references point at effective-context ids; no excerpt copy.
	assert.equal(JSON.stringify(review).includes("Report delivered"), false);
});

test("new effective source evidence invalidates private operation instead of re-projecting a correction", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.branch.push({
		id: "user-1",
		type: "message",
		message: { role: "user", content: [text("First request.")] },
	});
	await harness.openDecision();
	const child = harness.privateDriver.children[0];
	assert.ok(child);
	harness.branch.push({
		id: "user-2",
		type: "message",
		message: { role: "user", content: [text("Later request for the re-ask.")] },
	});
	await settleResponse(harness, harness.answerInvalid());
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"cancelled",
	);
	assert.equal(child.prompts.length, 1);
	assert.equal(child.aborted, true);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(
		harness.entries.filter((entry) => entry.type === INQUIRY_MARKER_ENTRY_TYPE)
			.length,
		1,
	);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
});

test("private lifecycle audit carries bounded review association of its exchange", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.branch.push({
		id: "user-1",
		type: "message",
		message: { role: "user", content: [text("Do the work.")] },
	});
	await harness.openDecision();
	await settleResponse(harness, harness.answerUnlock("Done.", "JOB_DONE"));
	const audit = harness.entries.find(
		(entry) => entry.type === "pi-continue-watchdog:private-decision",
	);
	assert.ok(audit);
	const data = audit.data as Record<string, unknown>;
	const marker = harness.entries.find(
		(entry) => entry.type === INQUIRY_MARKER_ENTRY_TYPE,
	);
	assert.ok(marker);
	assert.deepEqual(
		data.review,
		(marker.data as Record<string, unknown>).review,
	);
	assert.equal(data.exchangeId, "exchange-1");
	assert.equal(
		data.childSessionId,
		harness.privateDriver.children[0]?.sessionId,
	);
	assert.equal(data.phase, "started");
	assert.equal(JSON.stringify(data.review).includes("Do the work."), false);
	assert.equal(harness.controller.snapshot.locked, false);
});

test("history gap is reported once, attributed to the affected exchange", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.branch.push({
		id: "user-1",
		type: "message",
		message: { role: "user", content: [{ type: "text", text: "Work." }] },
	});
	// A published unlock whose response audit is missing: a genuine gap.
	const inquiry = {
		version: 1,
		namespace: "pi-continue-watchdog",
		inquiryId: "gap-exchange",
		attempt: 1,
	};
	harness.branch.push(
		{
			id: "gap-marker",
			type: "custom",
			customType: INQUIRY_MARKER_ENTRY_TYPE,
			data: {
				version: 1,
				exchangeId: "gap-exchange",
				cycleId: 1,
				review: { version: 1, projectionVersion: 1 },
			},
		},
		{
			id: "gap-prompt",
			type: "custom_message",
			customType: DECISION_MESSAGE_TYPE,
			details: inquiry,
		},
		{
			id: "gap-fold",
			type: "custom_message",
			customType: DECISION_FOLD_MESSAGE_TYPE,
			details: {
				...inquiry,
				outcome: "remove",
				watchdogOutcome: "continue",
			},
		},
		// A later legacy exchange without review metadata is not a gap.
		{
			id: "later-marker",
			type: "custom",
			customType: INQUIRY_MARKER_ENTRY_TYPE,
			data: { version: 1, exchangeId: "later-exchange", cycleId: 1 },
		},
	);
	const historyCards = () =>
		harness.entries.filter((entry) =>
			JSON.stringify(entry.data).includes("Review history incomplete: some"),
		);
	await harness.openDecision();
	// Correction uses same child and unchanged bounded source supplement.
	const invalid = harness.answerInvalid();
	await settleResponse(harness, invalid);
	assert.equal(
		harness.entries.filter((entry) => entry.type === INQUIRY_MARKER_ENTRY_TYPE)
			.length,
		1,
	);
	const cards = historyCards();
	assert.equal(cards.length, 1);
	assert.equal(
		(cards[0].data as { exchangeId?: string }).exchangeId,
		"gap-exchange",
	);
});

test("view-build failure reports unavailable supplement without blocking private dispatch", async () => {
	const harness = createHarness({ contextEntriesThrows: true });
	await startIdle(harness);
	await harness.openDecision();
	const prompt = harness.privateDriver.children[0]?.prompts[0] ?? "";
	assert.equal(prompt.includes("Source evidence"), false);
	const marker = harness.entries.find(
		(entry) => entry.type === INQUIRY_MARKER_ENTRY_TYPE,
	);
	assert.ok(marker);
	assert.equal(
		Object.hasOwn(marker.data as Record<string, unknown>, "review"),
		false,
	);
	assert.ok(
		harness.entries.some((entry) =>
			JSON.stringify(entry.data).includes("Review source view unavailable"),
		),
	);
	assert.equal(
		harness.privateDriver.forkInputs[0]?.parent,
		harness.ctx.sessionManager,
	);
	assert.equal(harness.sent.length, 0);
});

test("private audit persistence failure keeps published outcome behavior unchanged", async () => {
	const harness = createHarness({
		appendThrows: "pi-continue-watchdog:private-response",
	});
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerContinue());
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(
		harness.sent.at(-1)?.message.customType,
		DECISION_FOLD_MESSAGE_TYPE,
	);
	assert.deepEqual(harness.notifications, [
		{ message: "Private decision history incomplete.", level: "warning" },
	]);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
});

test("review diagnostic reentrancy defers without leaving an open decision", async () => {
	let harness: Harness;
	harness = createHarness({
		contextEntriesThrows: true,
		onAppend(type) {
			if (type === "pi-continue-watchdog:status") harness.streaming = true;
		},
	});
	await startIdle(harness);
	await harness.openDecision({ start: false });
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(
		harness.controller.snapshot.decisionOpen,
		false,
		JSON.stringify({
			entries: harness.entries,
			streaming: harness.streaming,
			snapshot: harness.controller.snapshot,
		}),
	);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
});

test("inquiry marker persists before first private child prompt", async () => {
	const timeline: string[] = [];
	const harness = createHarness({
		onAppend(type) {
			if (type === INQUIRY_MARKER_ENTRY_TYPE) timeline.push("marker");
		},
	});
	harness.privateDriver.onPrompt(() => timeline.push("private-prompt"));
	await startIdle(harness);
	await harness.openDecision();
	assert.deepEqual(timeline, ["marker", "private-prompt"]);
	assert.deepEqual(harness.entries[0], {
		type: INQUIRY_MARKER_ENTRY_TYPE,
		data: { version: 1, exchangeId: "exchange-1", cycleId: 1 },
	});
	assert.equal(harness.sent.length, 0);
});

test("optional inquiry marker failure warns without gating a private file decision", async () => {
	const harness = createHarness({ appendThrows: INQUIRY_MARKER_ENTRY_TYPE });
	// A qualified decision already has parent context, independently of its audit marker.
	harness.branch.push({
		id: "existing-source",
		type: "message",
		message: {
			role: "user",
			content: "Existing authorized task.",
			timestamp: 1,
		},
	});
	await startIdle(harness);
	await harness.openDecision();
	assert.equal(harness.privateDriver.operations.length, 1);
	assert.equal(
		harness.sent.length,
		0,
		"no parent inquiry is sent after an audit failure",
	);
	assert.ok(
		harness.notifications.some(
			(notice) =>
				notice.level === "warning" &&
				notice.message === "Private decision history incomplete.",
		),
	);
	await settleResponse(
		harness,
		harness.answerUnlock("Delivery confirmed.", "JOB_DONE"),
	);
	assert.equal((await harness.privateDriver.current?.result)?.kind, "decision");
	assert.equal(harness.privateDriver.children.length, 1);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
});

test("marker-boundary parent busy race defers private decision silently", async () => {
	let harness: Harness;
	harness = createHarness({
		onAppend(type) {
			if (type === INQUIRY_MARKER_ENTRY_TYPE) {
				harness.streaming = true;
				void harness.fire("agent_start", { type: "agent_start" });
			}
		},
	});
	await startIdle(harness);
	await harness.openDecision({ start: false });
	if (harness.privateDriver.current)
		await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.privateDriver.children.length, 0);
	assert.equal(
		harness.entries.some(
			(entry) =>
				entry.type === "pi-continue-watchdog:status" &&
				(entry.data as { kind?: string }).kind === "other-error",
		),
		false,
	);
});

test("unrelated custom-entry persistence failures do not split continue evidence", async () => {
	const harness = createHarness({ appendThrows: "unrelated-entry" });
	await startIdle(harness);
	await harness.openDecision();
	const sentBefore = harness.sent.length;

	await settleResponse(harness, harness.answerContinue());

	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(harness.sent.length, sentBefore + 1);
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.sent.at(-1)?.message.display, true);
});

test("maximum configured guidance and unlock type survive shared publication", async () => {
	const maximumGuidance = "g".repeat(MAX_PROMPT_CHARACTERS);
	const continued = createHarness({
		config: { continuePrompt: maximumGuidance },
	});
	await startIdle(continued);
	await continued.openDecision();
	await settleResponse(continued, continued.answerContinue());
	const continueFold = continued.sent.findLast(
		(entry) => entry.message.customType === DECISION_FOLD_MESSAGE_TYPE,
	);
	assert.ok(continueFold);
	assert.equal(continued.controller.snapshot.attempt, 1);
	assert.equal(continueFold.message.content.includes(maximumGuidance), true);

	const maximumReasonType = "T".repeat(MAX_PROMPT_CHARACTERS - 384);
	const unlocked = createHarness({
		config: { reasonTypes: [maximumReasonType] },
	});
	await startIdle(unlocked);
	await unlocked.openDecision();
	await settleResponse(unlocked, unlocked.answerUnlock("x", maximumReasonType));
	const unlockFold = unlocked.sent.findLast(
		(entry) => entry.message.customType === DECISION_FOLD_MESSAGE_TYPE,
	);
	assert.ok(unlockFold);
	assert.equal(unlocked.controller.snapshot.locked, false);
	// The maximum unlock type survives into the quiet UI-only status entry;
	// the fold itself stays remove-only with no model-bound body.
	const statusEntries = unlocked.entries.filter(
		(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(statusEntries.length, 1);
	assert.equal(
		(statusEntries[0]?.data as { readonly reasonType?: string } | undefined)
			?.reasonType,
		maximumReasonType,
	);
});

test("the visible shared fold is the continue evidence and dispatch", async () => {
	const timeline: string[] = [];
	const harness = createHarness({
		onSend(message) {
			if (message.customType === DECISION_FOLD_MESSAGE_TYPE) {
				timeline.push(message.display ? "visible-shared-fold" : "hidden-fold");
			}
			return undefined;
		},
	});
	await startIdle(harness);
	await harness.openDecision();

	await settleResponse(harness, harness.answerContinue());

	assert.deepEqual(timeline, ["visible-shared-fold"]);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(harness.triggeredTurns, 1);
});

for (const spliceBehavior of [
	"success",
	"false",
	"throw",
	"absent",
	"branch-throw",
	"unrelated-assistant",
] as const) {
	test(`private decision needs no assistant splicing when splice API is ${spliceBehavior}`, async () => {
		let branchUnavailable = false;
		const harness = createHarness({
			spliceBehavior:
				spliceBehavior === "branch-throw" ||
				spliceBehavior === "unrelated-assistant"
					? "success"
					: spliceBehavior,
			onReadBranch() {
				if (branchUnavailable) throw new Error("branch unavailable");
			},
			onSend(message) {
				if (
					spliceBehavior === "branch-throw" &&
					message.customType === DECISION_FOLD_MESSAGE_TYPE
				)
					branchUnavailable = true;
				return undefined;
			},
			appendUnrelatedAssistantBeforeFold:
				spliceBehavior === "unrelated-assistant",
		});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerUnlock("Waiting for approval.", "WAIT_USER"),
		);
		assert.equal(harness.controller.snapshot.locked, false);
		assert.deepEqual(harness.spliceAttempts, []);
		assert.equal(
			harness.branch.some(
				(entry) => entry.customType === DECISION_MESSAGE_TYPE,
			),
			false,
		);
		assert.equal(
			harness.branch.filter((entry) => entry.type === "message").length,
			spliceBehavior === "unrelated-assistant" ? 1 : 0,
		);
		const turns = harness.triggeredTurns;
		branchUnavailable = false;
		await settleOnly(harness);
		assert.equal(harness.triggeredTurns, turns);
		const fold = parseDecisionFoldDetails(harness.sent.at(-1)?.message.details);
		assert.equal(fold?.watchdogOutcome, "unlock");
		assert.equal(fold?.outcome, "remove");
		assert.equal(fold?.replacement, undefined);
		assert.equal(
			harness.entries.filter(
				(entry) => entry.type === "pi-continue-watchdog:private-response",
			).length,
			1,
		);
	});
}

function inquiryMarker(exchangeId: string, cycleId = 1) {
	return {
		type: "custom",
		id: `marker-${exchangeId}-${cycleId}`,
		parentId: "parent",
		customType: INQUIRY_MARKER_ENTRY_TYPE,
		data: { version: 1, exchangeId, cycleId },
		timestamp: "2026-01-01T00:00:00.000Z",
	};
}

function decisionEntry(exchangeId: string, cycleId = 1) {
	return {
		type: "custom_message",
		id: `decision-${exchangeId}-${cycleId}`,
		parentId: "parent",
		...createDecisionPromptMessage({
			exchangeId,
			cycleId,
			decisionPrompt: "Decide",
		}),
		timestamp: "2026-01-01T00:00:01.000Z",
	};
}

function preemptedFoldEntry(exchangeId: string, cycleId = 1) {
	return {
		type: "custom_message",
		id: `fold-${exchangeId}-${cycleId}`,
		parentId: "parent",
		...createDecisionFoldMessage({
			exchangeId,
			cycleId,
			outcome: "preempted",
		}),
		timestamp: "2026-01-01T00:00:02.000Z",
	};
}

function preemptedAssistantEntry(
	id = "assistant",
	exchangeId = "exchange-1",
	cycleId = 1,
) {
	return {
		type: "message",
		id,
		parentId: "parent",
		message: neutralizeDecisionAssistant(
			{
				role: "assistant",
				content: [],
				stopReason: "stop",
				errorMessage: "pi-continue-watchdog:preempted",
			},
			exchangeId,
			cycleId,
		),
		timestamp: "2026-01-01T00:00:03.000Z",
	};
}

test("preempted assistant lookup survives interleaved plugin entries", () => {
	const exchangeId = "exchange-1";
	const entries = [
		inquiryMarker(exchangeId),
		{ type: "custom", id: "plugin-before", customType: "other:state" },
		decisionEntry(exchangeId),
		{
			type: "custom_message",
			id: "plugin-message",
			customType: "other:message",
		},
		preemptedFoldEntry(exchangeId),
		{ type: "custom", id: "plugin-after", customType: "other:audit" },
		preemptedAssistantEntry(),
		{
			type: "custom_message",
			id: "later-plugin-message",
			customType: "other:later",
			details: { version: 1, exchangeId: "foreign", cycleId: 9 },
		},
		{ type: "message", id: "later-user", message: { role: "user" } },
	] as never;

	assert.equal(
		findDecisionAssistantEntryId(entries, exchangeId, 1),
		"assistant",
	);
});

test("preempted assistant lookup rejects unmarked or cross-boundary assistants", () => {
	const exchangeId = "exchange-1";
	const unmarked = [
		inquiryMarker(exchangeId),
		decisionEntry(exchangeId),
		preemptedFoldEntry(exchangeId),
		{
			...preemptedAssistantEntry("unrelated-assistant"),
			message: { role: "assistant", content: [] },
		},
	] as never;
	assert.equal(findDecisionAssistantEntryId(unmarked, exchangeId, 1), null);

	const crossed = [
		inquiryMarker(exchangeId),
		decisionEntry(exchangeId),
		inquiryMarker("exchange-2"),
		preemptedFoldEntry(exchangeId),
		preemptedAssistantEntry(),
	] as never;
	assert.equal(findDecisionAssistantEntryId(crossed, exchangeId, 1), null);
});

test("preempted assistant lookup requires an exact inquiry marker and preempted fold", () => {
	const exchangeId = "exchange-1";
	const withoutMarker = [
		decisionEntry(exchangeId),
		preemptedFoldEntry(exchangeId),
		preemptedAssistantEntry(),
	] as never;
	assert.equal(
		findDecisionAssistantEntryId(withoutMarker, exchangeId, 1),
		null,
	);

	const wrongFold = [
		inquiryMarker(exchangeId),
		decisionEntry(exchangeId),
		{
			...preemptedFoldEntry(exchangeId),
			details: {
				version: 1,
				exchangeId,
				cycleId: 1,
				outcome: "unlock",
			},
		},
		preemptedAssistantEntry(),
	] as never;
	assert.equal(findDecisionAssistantEntryId(wrongFold, exchangeId, 1), null);
});

test("session start recovers exactly marked preempted assistants", async () => {
	const exchangeId = "exchange-1";
	const harness = createHarness({ spliceBehavior: "success" });
	(harness.branch as unknown[]).push(
		inquiryMarker(exchangeId),
		{ type: "custom", id: "other-before", customType: "other:before" },
		decisionEntry(exchangeId),
		preemptedFoldEntry(exchangeId),
		{ type: "custom", id: "other-after", customType: "other:after" },
		preemptedAssistantEntry("recovered-assistant"),
	);

	await startIdle(harness);

	assert.deepEqual(harness.spliceAttempts, ["recovered-assistant"]);
	assert.equal(
		harness.branch.some((entry) => entry.id === "recovered-assistant"),
		false,
	);
});

test("private continue leaves no assistant cleanup at later settled boundaries", async () => {
	const harness = createHarness({ spliceBehavior: "success" });
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerContinue());
	assert.equal(
		harness.sent.at(-1)?.message.customType,
		DECISION_FOLD_MESSAGE_TYPE,
	);
	assert.deepEqual(harness.spliceAttempts, []);
	assert.equal(
		harness.branch.some(
			(entry) =>
				entry.type === "message" || entry.customType === DECISION_MESSAGE_TYPE,
		),
		false,
	);
	const count = harness.sent.length;
	await settleOnly(harness);
	assert.deepEqual(harness.spliceAttempts, []);
	assert.equal(harness.sent.length, count);
});

test("private continue audit retains normalized validated candidate without file traffic", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw(continueArgs("verifying", "Tests still need to run.")),
	);
	const audit = harness.entries.find(
		(entry) => entry.type === "pi-continue-watchdog:private-response",
	);
	assert.ok(audit);
	const data = audit.data as {
		version: number;
		sessionId: string;
		attempt: number;
		outcome: {
			kind: string;
			decision: { kind: string; reasonType: string; reason: string };
		};
	};
	assert.equal(data.version, 1);
	assert.equal(data.sessionId, harness.privateDriver.children[0]?.sessionId);
	assert.equal(data.attempt, 1);
	assert.equal(data.outcome.kind, "valid");
	assert.equal(data.outcome.decision.kind, "continue");
	assert.equal(Object.hasOwn(data.outcome.decision, "reasonType"), false);
	assert.equal(data.outcome.decision.reason, "Tests still need to run.");
	assert.equal(
		JSON.stringify(harness.entries).includes(
			harness.privateDriver.forkInputs[0].resultFile,
		),
		false,
	);
	assert.equal(
		harness.branch.some((entry) => entry.type === "message"),
		false,
	);
});

test("private unlock persists context-excluded response and one quiet status, never parent assistant", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerUnlock("Waiting for approval.", "WAIT_USER"),
	);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:private-response",
		).length,
		1,
	);
	assert.deepEqual(harness.entries.at(-1), {
		type: "pi-continue-watchdog:ai-unlock",
		data: {
			reasonType: "WAIT_USER",
			reason: "Waiting for approval.",
			effect: "paused-unlocked",
			exchangeId: "exchange-1",
			cycleId: 1,
		},
	});
	assert.equal(harness.sent.at(-1)?.message.display, false);
	assert.equal(
		harness.branch.some(
			(entry) =>
				entry.type === "message" || entry.customType === DECISION_MESSAGE_TYPE,
		),
		false,
	);
	assert.deepEqual(harness.notifications, []);
	const contextMessages = harness.branch
		.filter((entry) => entry.type === "custom_message")
		.map((entry) => ({
			role: "custom",
			customType: entry.customType,
			content: "",
			details: entry.details,
			timestamp: 1,
		}));
	assert.deepEqual(foldDecisionContext(contextMessages), []);
});

test("private generation remains provisional until its single prompt settles", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const before = harness.controller.snapshot;
	assert.equal(harness.privateDriver.current?.settled, false);
	await new Promise<void>((resolve) => setImmediate(resolve));
	await new Promise<void>((resolve) => setImmediate(resolve));
	assert.deepEqual(harness.controller.snapshot, before);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(
		harness.entries.some(
			(entry) => entry.type === "pi-continue-watchdog:private-response",
		),
		false,
	);
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(harness.triggeredTurns, 0);
});

test("each invalid JSON file response records safe private diagnostic and updates checking", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerInvalid("not JSON"));
	const audit = harness.entries.findLast(
		(entry) => entry.type === "pi-continue-watchdog:private-response",
	);
	assert.ok(audit);
	const data = audit.data as {
		attempt: number;
		outcome: { kind: string; error: string };
	};
	assert.equal(data.attempt, 1);
	assert.equal(data.outcome.kind, "invalid");
	assert.match(data.outcome.error, /JSON/);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.notEqual(harness.widgets.at(-1)?.value, undefined);
	assert.equal(harness.sent.length, 0);
});

async function pauseAtPrivateRetry(harness: Harness, terminal: DriverReply) {
	let release = () => {};
	const backoff = new Promise<void>((resolve) => {
		release = resolve;
	});
	let started = () => {};
	const retryStarted = new Promise<void>((resolve) => {
		started = resolve;
	});
	harness.privateDriver.respond(({ child }) => ({
		...terminal,
		async effect(file) {
			child.emit({ type: "auto_retry_start", attempt: 1, maxAttempts: 1 });
			started();
			await backoff;
			// Allow a provider result to arrive even after abort to exercise ownership.
			if (child.aborted && terminal.write !== undefined)
				await writeFile(file, terminal.write);
		},
	}));
	await retryStarted;
	return release;
}

function terminalFailureRecords(harness: Harness): string[] {
	return harness.entries.flatMap(({ type, data }) => {
		const entry = data as {
			kind?: string;
			message?: string;
			reasonType?: string;
			effect?: string;
			reason?: string;
		};
		if (type === WATCHDOG_STATUS_ENTRY_TYPE && entry.kind === "decision-failed")
			return [entry.message ?? ""];
		if (
			type === AI_UNLOCK_ENTRY_TYPE &&
			entry.reasonType === "WATCHDOG_RECOVERY" &&
			entry.effect === "paused-unlocked"
		)
			return [entry.reason ?? ""];
		return [];
	});
}

test("private provider retry stays provisional until the watchdog handoff", async (t) => {
	const dir = await mkdtemp(
		join(
			process.platform === "win32" ? tmpdir() : "/var/tmp",
			"watchdog-retry-handoff-",
		),
	);
	t.after(() => rm(dir, { recursive: true, force: true }));
	const sessionFile = join(dir, "child-session.jsonl");
	await writeFile(sessionFile, "{}", { mode: 0o600 });
	for (const recovers of [true, false]) {
		const harness = createHarness({ privateSessionFile: sessionFile });
		await startIdle(harness);
		await harness.openDecision();
		const before = harness.controller.snapshot;
		const initialEntries = harness.entries.length;
		const release = await pauseAtPrivateRetry(
			harness,
			recovers
				? harness.answerContinue()
				: {
						stopReason: "error",
						errorMessage: "API error (502): auth_unavailable",
					},
		);
		try {
			assert.deepEqual(harness.controller.snapshot, before);
			assert.equal(harness.entries.length, initialEntries);
			assert.deepEqual(harness.sent, []);
			assert.equal(harness.notifications.length, 0);
		} finally {
			release();
		}
		await settlePrivateDecision(harness.privateDriver);
		const audits = harness.entries.filter(
			({ type }) => type === "pi-continue-watchdog:private-response",
		);
		const failures = harness.entries.filter(({ data }) =>
			JSON.stringify(data).includes("Private decision execution failed"),
		);
		assert.equal(harness.privateDriver.operations.length, 1);
		assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
		if (recovers) {
			assert.equal(audits.length, 1);
			assert.equal(failures.length, 0);
			assert.deepEqual(terminalFailureRecords(harness), []);
			assert.deepEqual(harness.notifications, []);
			assert.equal(harness.controller.snapshot.attempt, 1);
			assert.equal(harness.triggeredTurns, 1);
		} else {
			assert.equal(audits.length, 0);
			assert.equal(failures.length, 1);
			assert.deepEqual(harness.notifications, []);
			const notices = terminalFailureRecords(harness);
			assert.equal(notices.length, 1);
			assert.ok(
				notices[0]?.endsWith(`Private session JSONL retained: ${sessionFile}`),
			);
			assert.equal(harness.controller.snapshot.attempt, 0);
			assert.equal(harness.triggeredTurns, 0);
		}
	}
});

test("private terminal provider error unlocks without format correction or continuation", async () => {
	const harness = createHarness({ nativeAbortGate: true });
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, {
		stopReason: "error",
		errorMessage: "Connection error.",
	});
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"execution-error",
	);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:private-response",
		).length,
		0,
	);
	assert.ok(
		harness.entries.some((entry) =>
			JSON.stringify(entry.data).includes("Private decision execution failed"),
		),
	);
	await settleOnly(harness);
	assert.equal(harness.privateDriver.operations.length, 1);
});

test("private terminal provider error discloses the verified retained session path once", async (t) => {
	const dir = await mkdtemp("/var/tmp/watchdog-evidence-");
	t.after(() => rm(dir, { recursive: true, force: true }));
	const sessionFile = join(dir, "child-session.jsonl");
	await writeFile(sessionFile, "{}", { mode: 0o600 });
	const harness = createHarness({ privateSessionFile: sessionFile });
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, {
		stopReason: "error",
		errorMessage: "Connection error with RAW_PROVIDER_BODY",
	});
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"execution-error",
	);
	assert.deepEqual(harness.notifications, []);
	const notices = terminalFailureRecords(harness);
	assert.equal(notices.length, 1);
	assert.match(notices[0] ?? "", /Last failure: private-execution/);
	assert.ok(
		notices[0]?.endsWith(`Private session JSONL retained: ${sessionFile}`),
	);
	assert.doesNotMatch(notices[0] ?? "", /RAW_PROVIDER_BODY/);
	assert.ok(!JSON.stringify(harness.sent).includes(sessionFile));
	await settleOnly(harness);
	assert.deepEqual(terminalFailureRecords(harness), notices);
	assert.equal(harness.controller.snapshot.locked, false);
});

test("private execution error before any session reports no retained evidence", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, { throw: new Error("provider gone") });
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"execution-error",
	);
	assert.deepEqual(harness.notifications, []);
	const notices = terminalFailureRecords(harness);
	assert.equal(notices.length, 1);
	assert.match(
		notices[0] ?? "",
		/No private session was created; nothing was retained\./,
	);
});

for (const forkCreated of [false, true]) {
	test(`private setup failure ${forkCreated ? "after fork creation retains the exact locator" : "before fork creation reports no session"}`, async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "watchdog-setup-evidence-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const sessionFile = join(dir, "private-fork.jsonl");
		const harness = createHarness({
			executePrivateDecision: (options) =>
				runPrivateDecision({
					...options,
					runtime: {
						...options.runtime,
						async fork() {
							if (!forkCreated) throw new Error("RAW_SETUP_DETAIL");
							await writeFile(sessionFile, "{}", { mode: 0o600 });
							throw Object.assign(new Error("RAW_SETUP_DETAIL"), {
								name: "WatchdogForkSetupError",
								sessionFile,
							});
						},
					},
				}),
		});
		await startIdle(harness);
		await harness.openDecision({ start: false });
		await waitFor(() => !harness.controller.snapshot.locked, "setup paused");
		await settleOnly(harness);
		const notices = harness.entries.filter(
			(entry) => entry.type === AI_UNLOCK_ENTRY_TYPE,
		);
		assert.equal(notices.length, 1);
		const data = notices[0]?.data as { reason: string; effect: string };
		assert.equal(data.effect, "paused-unlocked");
		assert.ok(
			data.reason.endsWith(
				forkCreated
					? `Private session JSONL retained: ${sessionFile}`
					: "No private session was created; nothing was retained.",
			),
			data.reason,
		);
		assert.doesNotMatch(JSON.stringify(harness.entries), /RAW_SETUP_DETAIL/);
		assert.ok(!JSON.stringify(harness.sent).includes(sessionFile));
		assert.ok(
			!harness.entries.some(
				({ type }) => type === "pi-continue-watchdog:private-decision",
			),
		);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.triggeredTurns, 0);
	});
}

test("private execution error with unverifiable evidence reports the bounded reason", async (t) => {
	const dir = await mkdtemp("/var/tmp/watchdog-evidence-");
	t.after(() => rm(dir, { recursive: true, force: true }));
	const missing = join(dir, "deleted-session.jsonl");
	const harness = createHarness({ privateSessionFile: missing });
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, { throw: new Error("provider gone") });
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"execution-error",
	);
	assert.deepEqual(harness.notifications, []);
	const notices = terminalFailureRecords(harness);
	assert.equal(notices.length, 1);
	assert.match(
		notices[0] ?? "",
		/Private session evidence unavailable \(missing\)\./,
	);
	assert.ok(!notices[0]?.includes(missing));
});

test("private decision-failed appends the retained session path to its one durable outcome", async (t) => {
	const dir = await mkdtemp("/var/tmp/watchdog-evidence-");
	t.after(() => rm(dir, { recursive: true, force: true }));
	const sessionFile = join(dir, "child-session.jsonl");
	await writeFile(sessionFile, "{}", { mode: 0o600 });
	const harness = createHarness({ privateSessionFile: sessionFile });
	await startIdle(harness);
	await harness.openDecision();
	for (let attempt = 0; attempt < 3; attempt += 1) {
		await settleResponse(harness, harness.answerInvalid());
	}
	assert.equal(harness.controller.snapshot.decisionFailed, true);
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"decision-failed",
	);
	assert.deepEqual(harness.notifications, []);
	const notices = terminalFailureRecords(harness);
	assert.equal(notices.length, 1);
	assert.match(notices[0] ?? "", /^Paused · locked · /);
	assert.ok(
		notices[0]?.endsWith(`Private session JSONL retained: ${sessionFile}`),
	);
	assert.ok(!JSON.stringify(harness.sent).includes(sessionFile));
	await settleOnly(harness);
	assert.deepEqual(terminalFailureRecords(harness), notices);
	assert.equal(harness.privateDriver.children.length, 1);
});

test("failed reconsideration discloses the original Advocate's session", async (t) => {
	const dir = await mkdtemp("/var/tmp/watchdog-evidence-");
	t.after(() => rm(dir, { recursive: true, force: true }));
	const sessionFile = join(dir, "child-session.jsonl");
	await writeFile(sessionFile, "{}", { mode: 0o600 });
	const harness = createHarness({
		privateSessionFile: sessionFile,
		config: { unlockReviewEnabled: true },
	});
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerUnlock());
	await harness.respondPrivate(
		auditReply("reject", "The requested report is missing."),
	);
	for (let attempt = 0; attempt < 3; attempt += 1) {
		await settleResponse(harness, harness.answerInvalid());
	}
	const result = await harness.privateDriver.current?.result;
	assert.equal(result?.kind, "decision-failed");
	if (result?.kind === "decision-failed")
		assert.equal(result.reconsidered, true);
	assert.equal(harness.controller.snapshot.decisionFailed, true);
	assert.deepEqual(
		harness.privateDriver.children.map((child) => child.prompts.length),
		[4, 1],
	);
	assert.deepEqual(auditCounts(harness), [[1, 1]]);
	assert.deepEqual(harness.notifications, []);
	const notices = terminalFailureRecords(harness);
	assert.equal(notices.length, 1);
	assert.ok(
		notices[0]?.endsWith(`Private session JSONL retained: ${sessionFile}`),
	);
});

test("an unwritable durable session notice does not prevent failure cleanup", async (t) => {
	const dir = await mkdtemp("/var/tmp/watchdog-evidence-");
	t.after(() => rm(dir, { recursive: true, force: true }));
	const sessionFile = join(dir, "child-session.jsonl");
	await writeFile(sessionFile, "{}", { mode: 0o600 });
	const harness = createHarness({
		privateSessionFile: sessionFile,
		onAppend: (type) => {
			if (type === AI_UNLOCK_ENTRY_TYPE) throw new Error("append failed");
		},
	});
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, { throw: new Error("provider gone") });
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"execution-error",
	);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.privateDriver.children[0]?.disposed, true);
	assert.ok(
		harness.entries.some((entry) =>
			JSON.stringify(entry.data).includes("Private decision execution failed"),
		),
	);
});

test("private invalid-file audit never retains raw malformed output", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerInvalid("private malformed watchdog answer"),
	);
	assert.equal(
		JSON.stringify(harness.entries).includes("private malformed"),
		false,
	);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:private-response",
		).length,
		1,
	);
	assert.equal(
		harness.branch.some((entry) => entry.type === "message"),
		false,
	);
	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
});

test("parent assistant JSON cannot authorize private outcome", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const answer = assistant([text(JSON.stringify(unlockArgs()))]);
	assert.equal(await harness.endMainMessage(answer), undefined);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.privateDriver.current?.settled, false);
	assert.equal(
		harness.entries.some(
			(entry) => entry.type === "pi-continue-watchdog:private-response",
		),
		false,
	);
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"cancelled",
	);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
});

test("private pending inquiries preserve ordinary parent tools and assistant output", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision({ start: false });
	await harness.startDecision();
	assert.equal(await harness.blockToolCall(), undefined);
	const answer = assistant([text("Ordinary work is still in progress.")]);
	assert.equal(await harness.endMainMessage(answer), undefined);
	await harness.fire("agent_end", { type: "agent_end", messages: [answer] });
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.decisionFailed, false);
	assert.equal(harness.controller.snapshot.locked, true);
});

test("legacy parent inquiry context grants no private response authority", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await harness.fire("context", {
		type: "context",
		messages: [
			{
				role: "custom",
				...createDecisionPromptMessage({
					exchangeId: "foreign",
					cycleId: 1,
					decisionPrompt: "stale decision",
				}),
				timestamp: 1,
			},
		],
	});
	assert.equal(harness.privateDriver.current?.settled, false);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(harness.registeredTools, []);
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
});

test("parent context projection cannot consume private file response", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await harness.fire("context", { type: "context", messages: [] });
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.privateDriver.current?.settled, false);
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(harness.controller.snapshot.locked, false);
});

test("exact private file owner supplies one terminal result", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const operation = harness.privateDriver.current;
	assert.ok(operation);
	await settleResponse(harness, harness.answerUnlock());
	const result = await operation.result;
	assert.equal(result.kind, "decision");
	assert.ok("sessionId" in result);
	assert.equal(result.sessionId, harness.privateDriver.children[0]?.sessionId);
	assert.equal(harness.controller.snapshot.locked, false);
	const sent = harness.sent.length;
	await settleOnly(harness);
	assert.equal(harness.sent.length, sent);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:private-response",
		).length,
		1,
	);
});

test("private runner duplicate-write diagnostic counts once without accepting file", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, {
		...harness.answerUnlock(),
		attemptError: "Duplicate writes rejected before execution.",
	});
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
	assert.equal(harness.sent.length, 0);
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.privateDriver.children.length, 1);
});

test("private runner malformed-transport diagnostics do not execute main tools", async () => {
	for (const error of [
		"Invalid write arguments.",
		"Unknown tool rejected.",
		"Mixed tool batch rejected.",
		"Truncated response.",
	]) {
		const harness = createHarness();
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(harness, { attemptError: error });
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.controller.snapshot.locked, true);
		assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
		assert.equal(harness.sent.length, 0);
		assert.deepEqual(harness.registeredTools, []);
	}
});

test("private decision never blocks ordinary parent tool_call", async () => {
	const harness = createHarness();
	await startIdle(harness);
	assert.equal(await harness.blockToolCall(), undefined);
	await harness.openDecision();
	assert.equal(await harness.blockToolCall(), undefined);
	assert.deepEqual(harness.registeredTools, []);
	await settleResponse(harness, harness.answerContinue());
	assert.equal(await harness.blockToolCall(), undefined);
});

test("GPG replay: third rejection ends the user cycle before a third concession", async (t) => {
	const maxContinue = 10;
	const h = createHarness({
		config: { unlockReviewEnabled: true, maxContinue },
	});
	const input = auditBaselines.gpg;
	h.branch.push(userEntry("request", input.user), {
		id: input.anchor,
		type: "message",
		message: {
			role: "assistant",
			content: [text([...input.evidence, input.assistant].join("\n"))],
			stopReason: "stop",
		},
	});
	await startIdle(h);
	await h.openDecision();
	let replies = 0;
	for (let round = 1; round <= maxContinue; round++) {
		await settleResponse(
			h,
			h.answerUnlock("Waiting for GPG unlock.", "WAIT_USER"),
		);
		await h.respondPrivate(
			auditReply("reject", "Shell 3.1 does not require signing."),
		);
		if (round === 3) {
			assert.equal(h.privateDriver.awaitingResponse, false);
			break;
		}
		await h.respondPrivate(
			h.answerRaw(
				continueArgs(
					"WORK_REMAINS",
					"Pin the shared utility for Shell 3.1 without retrying signing.",
				),
			),
		);
		await observeContinuationStart(h);
		const waiting = text("未重试签名，等待 GPG 解锁。");
		const reply = assistant([waiting]);
		await h.endMainMessage(reply);
		const entry = h.branch.at(-1);
		assert.ok(entry?.message?.role === "assistant");
		h.branch[h.branch.length - 1] = {
			...entry,
			message: { ...entry.message, content: [waiting] },
		};
		await endTurn(h, reply, []);
		replies++;
		h.streaming = false;
		await settleOnly(h);
		if (h.controller.snapshot.exhausted || !h.controller.snapshot.locked) break;
		const timer = h.clock.records.findLastIndex(
			(record) => record.delayMs === 10_000 && !record.cleared,
		);
		assert.ok(timer >= 0);
		h.clock.fire(timer);
	}
	const notices = h.entries.filter(
		(entry) => entry.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
	);
	const calls = h.branch.filter(
		(entry) => entry.message?.role === "toolResult",
	).length;
	t.diagnostic(
		JSON.stringify({
			maxContinue,
			continuations: h.triggeredTurns,
			replies,
			toolResults: calls,
			terminal: notices.map((entry) => entry.data),
		}),
	);
	assert.equal(calls, 0);
	assert.equal(h.triggeredTurns, replies);
	assert.equal(h.controller.snapshot.primaryAttempt, replies);
	assert.equal(h.controller.snapshot.totalAttempt, replies);
	assert.equal(h.privateDriver.children.length, 6);
	assert.equal(notices.length, 1);
	assert.equal(h.controller.snapshot.exhausted, false);
	assert.equal(h.controller.snapshot.locked, false);
	assert.equal(replies, 2);
	assert.match(JSON.stringify(notices[0].data), /"kind":"unresolved".*3\/3/);
	assert.deepEqual(auditCounts(h), [
		[1, 1],
		[1, 2],
		[1, 3],
	]);
});

function auditCounts(h: Harness) {
	return h.entries
		.filter((e) => e.type === "pi-continue-watchdog:unlock-review")
		.map((e) => {
			const data = e.data as { round: number; cycleRejections: number };
			return [data.round, data.cycleRejections];
		});
}

async function disputeStop(h: Harness, issue: string) {
	await h.respondPrivate(h.answerUnlock(`Waiting for ${issue}.`, "WAIT_USER"));
	await h.respondPrivate(
		auditReply("reject", `Independent work remains despite ${issue}.`),
	);
}

for (const mode of ["mixed", "unrelated", "new-user", "rollback"] as const) {
	test(`cycle rejection accounting: ${mode}`, async () => {
		const h = createHarness({
			config: { unlockReviewEnabled: true, maxContinue: 10 },
			onSend(message) {
				if (
					mode === "rollback" &&
					message.customType === DECISION_FOLD_MESSAGE_TYPE
				)
					return new Error("publication unavailable");
			},
		});
		h.branch.push(userEntry("original", "Verify all three tasks."));
		await startIdle(h);
		await h.openDecision();
		await disputeStop(h, "signing");
		await h.respondPrivate(h.answerContinue());
		if (mode !== "rollback") {
			await observeContinuationStart(h);
			h.branch.push(toolEvidence("progress", "Verified first task."));
			h.streaming = false;
			await settleOnly(h);
		} else assert.equal(h.controller.snapshot.totalAttempt, 0);
		await h.openDecision();
		await disputeStop(h, "CI");
		if (mode === "new-user" || mode === "unrelated") {
			await h.respondPrivate(h.answerContinue());
			await observeContinuationStart(h);
			h.streaming = false;
			await settleOnly(h);
			if (mode === "new-user")
				h.branch.push(userEntry("next", "Verify all three tasks."));
			await h.openDecision();
		}
		await disputeStop(h, "release");
		const localRound = mode === "mixed" || mode === "rollback" ? 2 : 1;
		assert.deepEqual(auditCounts(h), [
			[1, 1],
			[1, 2],
			[localRound, mode === "new-user" ? 1 : 3],
		]);
		if (mode === "new-user") {
			assert.ok(h.privateDriver.awaitingResponse);
			await h.unlock();
		} else {
			assert.equal(h.controller.snapshot.locked, false);
			assert.equal(h.privateDriver.awaitingResponse, false);
			assert.match(
				JSON.stringify(
					h.entries.filter((e) => e.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE),
				),
				/3\/3.*release/,
			);
		}
	});
}

test("ordinary continuation, duplicate review and stale delivery cannot add or reset rejections", async () => {
	const h = createHarness({
		config: { unlockReviewEnabled: true, maxContinue: 10 },
	});
	h.branch.push(userEntry("first", "Check CI."));
	await startIdle(h);
	await h.openDecision();
	await disputeStop(h, "signing");
	const deliver = h.privateDriver.current?.options.audit?.onVerdict;
	assert.ok(deliver);
	const repeat = () =>
		deliver(
			{ verdict: "reject", reason: "already charged" },
			{
				kind: "blocked",
				blocker: "user",
				reason: "Waiting for signing.",
			},
			1,
			h.privateDriver.children[1].sessionId,
		);
	assert.throws(repeat, /Stale audit round/);
	await h.respondPrivate(h.answerContinue());
	await observeContinuationStart(h);
	h.streaming = false;
	await settleOnly(h);
	await startAcceptedContinuation(h);
	h.streaming = false;
	await settleOnly(h);
	await h.openDecision();
	assert.throws(repeat, /Stale audit round/);
	await disputeStop(h, "verification");
	assert.deepEqual(auditCounts(h), [
		[1, 1],
		[1, 2],
	]);
	await h.unlock();
});

test("continued settle rearms the fixed delay once and exhausts at max", async () => {
	const harness = createHarness({ config: { maxContinue: 2 } });
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerContinue());
	// The continuation turn has its own public start/settled lifecycle.
	const timersBeforeRearm = harness.clock.records.length;
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	harness.streaming = false;
	await settleOnly(harness);
	const secondTimer = harness.clock.records.findLastIndex(
		(record, index) => index >= timersBeforeRearm && record.delayMs === 10_000,
	);
	assert.ok(secondTimer >= 0);
	assert.equal(harness.clock.records[secondTimer]?.delayMs, 10_000);
	assert.equal(harness.clock.records[secondTimer]?.cleared, false);
	harness.clock.fire(secondTimer);
	await settleResponse(harness, harness.answerContinue());
	// The accepted continuation itself is intermediate; exhaustion is observed
	// when that continuation turn reaches its authoritative settled boundary.
	await observeContinuationStart(harness);
	harness.streaming = false;
	await settleOnly(harness);

	assert.equal(harness.controller.snapshot.exhausted, true);
	assert.equal(harness.controller.snapshot.attempt, 2);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	const exhaustedEvents = harness.sent.filter(
		(entry) => entry.message.customType === "pi-continue-watchdog:event",
	);
	assert.equal(exhaustedEvents.length, 1);
	assert.equal(exhaustedEvents[0]?.message.display, false);
	assert.deepEqual(
		harness.entries.filter(
			(entry) => entry.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
		),
		[
			{
				type: WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
				data: {
					kind: "exhausted",
					locked: true,
					reason: "Send a fresh request to resume.",
				},
			},
		],
	);
	assert.match(
		exhaustedEvents[0]?.message.content ?? "",
		/Continue watchdog exhausted · /,
	);
	assert.deepEqual(exhaustedEvents[0]?.options, {
		triggerTurn: false,
		deliverAs: "steer",
	});
});

test("an unreadable receipt does not refund an already persisted outcome", async () => {
	for (const outcome of ["continue"] as const) {
		let sent = false;
		const harness = createHarness({
			onSend(message) {
				if (
					parseDecisionFoldDetails(message.details)?.watchdogOutcome === outcome
				)
					sent = true;
				return undefined;
			},
			onReadBranch() {
				if (sent) throw new Error("receipt temporarily unavailable");
			},
		});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(harness, harness.answerContinue());
		assert.ok(
			harness.branch.some(
				(entry) =>
					parseDecisionFoldDetails(entry.details)?.watchdogOutcome === outcome,
			),
		);
		await harness.fire("context", { type: "context", messages: [] });
		harness.runtime.clearOperationalPendingWork();
		assert.equal(harness.controller.snapshot.attempt, 1, outcome);
	}
});

test("exhaustion event is one-shot under same-idle publication re-entry", async () => {
	let harness: Harness;
	let reentered = false;
	harness = createHarness({
		config: { maxContinue: 1 },
		onSend(message) {
			if (
				!reentered &&
				(message.details as { readonly kind?: unknown } | undefined)?.kind ===
					"exhausted"
			) {
				reentered = true;
				void harness.fire("agent_settled", { type: "agent_settled" });
			}
			return undefined;
		},
	});

	await exhaustAfterOneContinue(harness);
	await Promise.resolve();
	assert.equal(reentered, true);
	assert.equal(
		harness.sent.filter(
			(entry) =>
				(entry.message.details as { readonly kind?: unknown } | undefined)
					?.kind === "exhausted",
		).length,
		1,
	);
});

test("successful exhaustion publication survives a busy re-entrant edge", async () => {
	let harness: Harness;
	let interrupted = false;
	harness = createHarness({
		config: { maxContinue: 1 },
		onSend(message) {
			if (
				!interrupted &&
				(message.details as { readonly kind?: unknown } | undefined)?.kind ===
					"exhausted"
			) {
				interrupted = true;
				harness.streaming = true;
				void harness.fire("agent_start", { type: "agent_start" });
			}
			return undefined;
		},
	});

	await exhaustAfterOneContinue(harness);
	assert.equal(interrupted, true);
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(
		harness.sent.filter(
			(entry) =>
				(entry.message.details as { readonly kind?: unknown } | undefined)
					?.kind === "exhausted",
		).length,
		1,
	);
});

test("retired wait submission consumes no attempt, arms no deadline, and re-asks once", async () => {
	const harness = createHarness({ config: { maxContinue: 1 } });
	await startIdle(harness);
	await harness.openDecision();
	const sentBefore = harness.sent.length;
	await settleResponse(harness, harness.answerWait(300, "Waiting for CI."));

	// One invalid response: no attempt, no deadline, no wait fold, no timer.
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.exhausted, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(
		harness.sent.some(
			(entry) =>
				parseDecisionFoldDetails(entry.message.details)?.watchdogOutcome ===
				"wait",
		),
		false,
	);
	assert.equal(
		harness.clock.records.some(
			(record) => record.delayMs === 300_000 && !record.cleared,
		),
		false,
	);
	// Correction stays in child; no main dispatch.
	assert.equal(harness.sent.length, sentBefore);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
});

test("three retired wait submissions decision-fail and request no fourth response", async () => {
	const hooks: string[] = [];
	const harness = createHarness({ onHook: (name) => hooks.push(name) });
	await startIdle(harness);
	await harness.openDecision();
	for (let attempt = 0; attempt < 3; attempt += 1) {
		await settleResponse(harness, harness.answerWait(60, `wait ${attempt}`));
	}
	assert.equal(harness.controller.snapshot.decisionFailed, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(hooks.includes("watchdog-waiting"), false);
	assert.ok(hooks.includes("user-ready"));
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 3);
	assert.equal(harness.privateDriver.children.length, 1);
	await settleOnly(harness);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 3);
	assert.equal(harness.privateDriver.operations.length, 1);
});

test("valid unlock folds remove-only and leaves one quiet UI-only status", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const turnsBefore = harness.triggeredTurns;
	await settleResponse(
		harness,
		harness.answerUnlock("waiting for user", "job_done"),
	);

	assert.deepEqual(harness.sent.at(-1)?.options, {
		triggerTurn: false,
		deliverAs: "steer",
	});
	assert.equal(harness.triggeredTurns, turnsBefore);
	// The fold is remove-only: no model-bound replacement body or unlock event.
	const fold = parseDecisionFoldDetails(harness.sent.at(-1)?.message.details);
	assert.equal(fold?.watchdogOutcome, "unlock");
	assert.equal(fold?.outcome, "remove");
	assert.equal(fold?.replacement, undefined);
	assert.equal(fold?.watchdogEvent, undefined);
	assert.equal(harness.sent.at(-1)?.message.display, false);
	// Exactly one quiet UI-only status entry carries the typed outcome.
	const statusEntries = harness.entries.filter(
		(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.deepEqual(statusEntries, [
		{
			type: "pi-continue-watchdog:ai-unlock",
			data: {
				reasonType: "JOB_DONE",
				reason: "waiting for user",
				exchangeId: "exchange-1",
				cycleId: 1,
			},
		},
	]);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.deepEqual(harness.notifications, []);
});

test("Example 7: AI unlock persists typed entry data only; no transient notification", async () => {
	const harness = createHarness({
		config: { reasonTypes: ["NeedReview", "shipped"] },
	});
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerUnlock("PR is open for human review.", "needreview"),
	);

	assert.deepEqual(
		harness.entries.filter(
			(entry) =>
				entry.type !== "pi-continue-watchdog:status" &&
				entry.type !== INQUIRY_MARKER_ENTRY_TYPE &&
				entry.type !== "pi-continue-watchdog:private-decision" &&
				entry.type !== "pi-continue-watchdog:private-response" &&
				entry.type !== "pi-continue-watchdog:ai-unlock",
		),
		[],
	);
	assert.deepEqual(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
		),
		[
			{
				type: "pi-continue-watchdog:ai-unlock",
				data: {
					reasonType: "NEEDREVIEW",
					reason: "PR is open for human review.",
					exchangeId: "exchange-1",
					cycleId: 1,
				},
			},
		],
	);
	assert.deepEqual(harness.notifications, []);
});

test("terminal publication requires receipts and recovers without model work or duplicate records", async () => {
	for (const kind of ["unlock", "decision-failed", "exhausted"]) {
		for (const fault of ["absent", "unreadable"]) {
			let failing = true;
			let unreadable = false;
			const hooks: string[] = [];
			const eventKind = (details: unknown) => {
				const fold = parseDecisionFoldDetails(details);
				return (
					fold?.watchdogEvent?.kind ??
					fold?.watchdogOutcome ??
					(details as { kind?: string } | undefined)?.kind
				);
			};
			const harness = createHarness({
				config: { maxContinue: 1 },
				omitPersistedEvent: (value) =>
					failing && fault === "absent" && value === kind,
				onSend(message) {
					if (
						failing &&
						fault === "unreadable" &&
						eventKind(message.details) === kind
					)
						unreadable = true;
					return undefined;
				},
				onReadBranch() {
					if (unreadable) throw new Error("receipt unavailable");
				},
				onHook: (name) => hooks.push(name),
			});
			await startIdle(harness);
			await harness.openDecision();
			if (kind === "unlock")
				await settleResponse(harness, harness.answerUnlock());
			else if (kind === "decision-failed") {
				for (let i = 0; i < 3; i++)
					await settleResponse(harness, harness.answerInvalid());
			} else {
				// Exhaustion arrives after the final continuation settles.
				await settleResponse(harness, harness.answerContinue());
				await observeContinuationStart(harness);
				harness.streaming = false;
				await settleOnly(harness);
			}
			const label = `${kind}/${fault}`;
			assert.equal(hooks.includes("user-ready"), false, label);
			assert.equal(
				harness.controller.snapshot.locked,
				kind !== "unlock",
				label,
			);
			assert.equal(
				harness.controller.snapshot.decisionFailed,
				kind === "decision-failed",
				label,
			);
			const before = harness.controller.snapshot;
			const turns = harness.triggeredTurns;
			const original = harness.sent.find(
				(entry) => eventKind(entry.message.details) === kind,
			);
			assert.ok(original, label);
			failing = false;
			unreadable = false;
			await settleOnly(harness);
			await settleOnly(harness);
			assert.deepEqual(harness.controller.snapshot, before, label);
			assert.equal(harness.triggeredTurns, turns, label);
			assert.equal(
				hooks.filter((name) => name === "user-ready").length,
				1,
				label,
			);
			if (kind === "unlock") {
				// Two ordered artifacts: one remove-only fold and one quiet
				// UI-only status entry; no model-bound unlock event exists.
				assert.equal(
					harness.branch.filter(
						(entry) =>
							entry.type === "custom_message" &&
							eventKind(entry.details) === "unlock",
					).length,
					1,
					label,
				);
				const statusEntries = harness.branch.filter(
					(entry) =>
						entry.type === "custom" &&
						entry.customType === "pi-continue-watchdog:ai-unlock",
				);
				assert.equal(statusEntries.length, 1, label);
			} else {
				assert.equal(
					harness.branch.filter(
						(entry) =>
							entry.type === "custom_message" &&
							eventKind(entry.details) === kind,
					).length,
					1,
					label,
				);
			}
			const attempts = harness.sent.filter(
				(entry) => eventKind(entry.message.details) === kind,
			);
			assert.ok(
				attempts.every(
					(entry) => entry.message.content === original.message.content,
				),
				label,
			);
			if (fault === "unreadable") assert.equal(attempts.length, 1, label);
		}
	}
});

test("resets invalidate unreadable terminal records without stale signals", async () => {
	for (const kind of ["unlock", "decision-failed", "exhausted"]) {
		for (const reset of ["unlock", "fresh-cycle", "demote"]) {
			let unreadable = false;
			const hooks: string[] = [];
			const harness = createHarness({
				hasUI: false,
				config: { maxContinue: 1 },
				onSend(message) {
					const fold = parseDecisionFoldDetails(message.details);
					const eventKind =
						fold?.watchdogEvent?.kind ??
						fold?.watchdogOutcome ??
						(message.details as { kind?: string } | undefined)?.kind;
					if (eventKind === kind) unreadable = true;
					return undefined;
				},
				onReadBranch() {
					if (unreadable) throw new Error("receipt unavailable");
				},
				onHook: (name) => hooks.push(name),
			});
			await startIdle(harness);
			await harness.openDecision();
			if (kind === "unlock")
				await settleResponse(harness, harness.answerUnlock());
			else if (kind === "decision-failed") {
				for (let i = 0; i < 3; i++)
					await settleResponse(harness, harness.answerInvalid());
			} else {
				await settleResponse(harness, harness.answerContinue());
				harness.streaming = true;
				await harness.fire("agent_start", { type: "agent_start" });
				harness.streaming = false;
				await settleOnly(harness);
			}
			assert.equal(hooks.includes("user-ready"), false, `${kind}/${reset}`);
			if (reset === "unlock") await harness.unlock();
			else if (reset === "fresh-cycle") harness.runtime.restartLockCycle();
			else
				harness.hub.bind({
					instance: createHubAttachmentInstance(),
					sessionId: "replacement",
					hasUI: true,
					initialBusy: false,
				});
			unreadable = false;
			await settleOnly(harness);
			assert.equal(hooks.includes("user-ready"), false, `${kind}/${reset}`);
		}
	}
});

test("receipt-read re-entry cannot publish an old terminal intent in a fresh cycle", async () => {
	let resetOnRead = false;
	const hooks: string[] = [];
	let harness: Harness;
	harness = createHarness({
		onSend(message) {
			if (
				parseDecisionFoldDetails(message.details)?.watchdogOutcome === "unlock"
			)
				resetOnRead = true;
			return undefined;
		},
		onReadBranch() {
			if (resetOnRead) {
				resetOnRead = false;
				harness.runtime.restartLockCycle();
			}
		},
		onHook: (name) => hooks.push(name),
	});
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.deepEqual(hooks, []);
});

test("AI unlock publication failure never relocks the controller", async () => {
	const harness = createHarness({
		onSend(message) {
			const outcome = (
				message.details as { readonly watchdogOutcome?: unknown } | undefined
			)?.watchdogOutcome;
			return outcome === "unlock"
				? new Error("unlock publication failed")
				: undefined;
		},
	});
	await startIdle(harness);
	await harness.openDecision();

	await settleResponse(
		harness,
		harness.answerUnlock("Waiting for approval.", "WAIT_USER"),
	);

	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(
		harness.entries.some(
			(entry) => entry.type === "pi-continue-watchdog:unlock",
		),
		false,
	);
});

test("invalid private decisions correct after settled response and third failure stays stopped", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		await settleResponse(
			harness,
			harness.answerInvalid("private invalid body"),
		);
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, attempt);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(
			harness.privateDriver.children[0]?.prompts.length,
			Math.min(attempt + 1, 3),
		);
		if (attempt < 3) {
			assert.match(
				harness.privateDriver.children[0]?.prompts[attempt] ?? "",
				/previous decision result failed validation/,
			);
			assert.equal(harness.sent.length, 0);
		}
	}
	assert.equal(harness.controller.snapshot.decisionFailed, true);
	assert.equal(
		harness.sent.at(-1)?.message.customType,
		DECISION_FOLD_MESSAGE_TYPE,
	);
	assert.equal(harness.sent.at(-1)?.message.display, false);
	assert.match(
		harness.sent.at(-1)?.message.content ?? "",
		/Continue watchdog decision failed/,
	);
	const fold = parseDecisionFoldDetails(harness.sent.at(-1)?.message.details);
	assert.equal(fold?.watchdogEvent?.kind, "decision-failed");
	assert.equal(
		fold?.replacement?.content,
		harness.sent.at(-1)?.message.content,
	);
	assert.deepEqual(harness.sent.at(-1)?.options, {
		triggerTurn: false,
		deliverAs: "steer",
	});
	assert.equal(
		JSON.stringify(harness.entries).includes("private invalid body"),
		false,
	);
	assert.equal(
		harness.sent.at(-1)?.message.content.includes("private invalid body"),
		false,
	);
	assert.deepEqual(harness.notifications, []);
	assert.equal(terminalFailureRecords(harness).length, 1);
	assert.match(terminalFailureRecords(harness)[0] ?? "", /^Paused · locked · /);
	await settleOnly(harness);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 3);
});

test("private aborted response is cancellation, never malformed format response", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, {
		stopReason: "aborted",
		errorMessage: "aborted mid-decision",
	});
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"cancelled",
	);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(harness.aborts, 0);
	assert.deepEqual(harness.notifications, []);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
});

test("demotion, shutdown, stale timer, and send failures cleanly unlock", async () => {
	const stale = createHarness({ hasUI: false });
	await startIdle(stale);
	stale.runtime.applyTransition(stale.controller.lock(), undefined, {
		suppressNotify: true,
	});
	stale.runtime.reconcileIdle();
	const timer = stale.clock.records[0];
	assert.ok(timer);
	const uiMain = stale.hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "replacement",
		hasUI: true,
		initialBusy: false,
	});
	assert.equal(stale.controller.snapshot.locked, false);
	assert.equal(timer.cleared, true);
	stale.hub.detach(uiMain.attachment);
	stale.hub.reclaimMain(
		stale.hub.bind({
			instance: createHubAttachmentInstance(),
			sessionId: "candidate",
			hasUI: false,
		}).attachment,
	);
	stale.clock.fire(0);
	assert.equal(stale.sent.length, 0);

	const sending = createHarness({ sendThrows: true });
	await startIdle(sending);
	await sending.openDecision();
	await settleResponse(sending, sending.answerContinue());
	assert.equal(sending.controller.snapshot.locked, false);

	stale.runtime.shutdown();
	assert.equal(timer.cleared, true);
});

test("external unlock invalidates normalized private continue before publication", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	fence.deferConfirm();
	harness.privateDriver.respond(harness.answerContinue());
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"continue never reached finalization fence",
	);
	assert.equal((await harness.privateDriver.current?.result)?.kind, "decision");
	const sentBefore = harness.sent.length;
	const turnsBefore = harness.triggeredTurns;
	harness.runtime.applyTransition(harness.controller.unlock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.clearOperationalPendingWork();
	fence.resolvePendingConfirm(true);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.sent.length, sentBefore);
	assert.equal(harness.triggeredTurns, turnsBefore);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
});

test("Examples 1-2: restart lock cycle clears an open decision, then locks and notifies once", async () => {
	const timeline: string[] = [];
	const harness = createHarness({
		onNotify: (message) => {
			timeline.push(
				`notify:${message}:locked=${harness.controller.snapshot.locked}`,
			);
		},
	});
	await startIdle(harness);
	await harness.openDecision();
	harness.controller.recordInvalidDecision(1, "bad decision");
	assert.equal(harness.controller.snapshot.decisionOpen, true);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);

	await harness.runtime.restartLockCycle(harness.ctx, { notifyLocked: true });

	assert.deepEqual(timeline, ["notify:Continue watchdog locked:locked=true"]);
	assert.deepEqual(harness.notifications, [
		{ message: "Continue watchdog locked", level: undefined },
	]);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.exhausted, false);
	assert.equal(harness.controller.snapshot.decisionFailed, false);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(
		harness.clock.records.some(
			(record) => record.delayMs === 10_000 && !record.cleared,
		),
		true,
	);
});

test("Example 2: restart from unlocked still performs silent unlock cleanup before fresh lock", async () => {
	const timeline: string[] = [];
	const harness = createHarness({
		onNotify: (message) => timeline.push(`notify:${message}`),
	});
	await startIdle(harness);
	assert.equal(harness.controller.snapshot.locked, false);

	await harness.runtime.restartLockCycle(harness.ctx, { notifyLocked: true });

	assert.deepEqual(timeline, ["notify:Continue watchdog locked"]);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(harness.notifications, [
		{ message: "Continue watchdog locked", level: undefined },
	]);
});

test("manual lock after pending continue clears fold and rearms base idle delay", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerContinue());
	assert.equal(
		harness.sent.at(-1)?.message.customType,
		DECISION_FOLD_MESSAGE_TYPE,
	);

	await harness.runtime.restartLockCycle(harness.ctx, { notifyLocked: true });
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.clock.records.at(-1)?.delayMs, 10_000);
});

test("restart lock cycle cancels an old idle timer and reconciles one fresh base timer", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const first = harness.clock.records[0];
	assert.ok(first);
	await harness.runtime.restartLockCycle(harness.ctx, { notifyLocked: true });
	assert.equal(first.cleared, true);
	assert.equal(harness.clock.records.at(-1)?.delayMs, 10_000);
});

test("ordinary main agent_start silently locks and invalidates active private decision", async () => {
	const harness = createHarness();
	await startIdle(harness);
	assert.equal(harness.controller.snapshot.locked, false);

	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);

	harness.streaming = false;
	await settleOnly(harness);
	const idleTimerIndex = harness.clock.records.findIndex(
		(record) => record.delayMs === 10_000 && !record.cleared,
	);
	assert.ok(idleTimerIndex >= 0);
	harness.clock.fire(idleTimerIndex);
	const attemptBefore = harness.controller.snapshot.attempt;
	await harness.startDecision();
	await harness.fire("agent_start", { type: "agent_start" });
	assert.equal(harness.controller.snapshot.attempt, attemptBefore);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.privateDriver.children[0]?.aborted, true);
});

test("false-idle settle schedules no deferred callback; later true settle reconciles", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.streaming = true;
	const before = harness.clock.records.length;
	await harness.fire("agent_settled", { type: "agent_settled" });
	assert.equal(harness.clock.records.length, before);

	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(harness.clock.records.at(-1)?.delayMs, 10_000);
});

test("private result finalizes directly without zero-delay parent settlement wake", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const timersBefore = harness.clock.records.length;
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(harness.clock.records.length, timersBefore);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(
		harness.clock.records.some((record) => record.delayMs === 0),
		false,
	);
});

test("stale idle timer stays inert after private response cancellation and later ordinary settle", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const stale = harness.clock.records[0];
	assert.ok(stale);
	await harness.startUnrelatedRun();
	await settlePrivateDecision(harness.privateDriver);
	harness.streaming = false;
	await settleOnly(harness);
	const before = harness.controller.snapshot;
	const operations = harness.privateDriver.operations.length;
	stale.callback();
	assert.deepEqual(harness.controller.snapshot, before);
	assert.equal(harness.privateDriver.operations.length, operations);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
});

test("duplicate true-idle reports replace the full ten-second candidate", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	await harness.fire("agent_settled", { type: "agent_settled" });
	const first = harness.clock.records.at(-1);
	assert.equal(first?.delayMs, 10_000);

	await harness.fire("agent_settled", { type: "agent_settled" });
	const second = harness.clock.records.at(-1);
	assert.notEqual(first, second);
	assert.equal(first?.cleared, true);
	assert.equal(second?.delayMs, 10_000);
});

test("three normally settled private responses without writes fail once, no fourth response", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		await settleResponse(harness, {});
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, attempt);
	}
	assert.equal(harness.controller.snapshot.decisionFailed, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 3);
	assert.deepEqual(harness.privateDriver.children[0]?.fileStates, [
		"{}",
		"{}",
		"{}",
	]);
	assert.deepEqual(harness.notifications, []);
	const notices = terminalFailureRecords(harness);
	assert.equal(notices.length, 1);
	await settleOnly(harness);
	await settleOnly(harness);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 3);
	assert.deepEqual(terminalFailureRecords(harness), notices);
});

test("domain activity cancels submitted private child without parent assistant residue", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	const child = harness.privateDriver.children[0];
	assert.ok(child);
	fence.advanceFence();
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(child.aborted, true);
	assert.equal(child.disposed, true);
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"cancelled",
	);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(
		harness.entries.some(
			(entry) =>
				entry.type === "pi-continue-watchdog:private-response" ||
				entry.type === HUMAN_UNLOCK_ENTRY_TYPE,
		),
		false,
	);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
	assert.equal(
		harness.branch.some(
			(entry) =>
				entry.type === "message" || entry.customType === DECISION_MESSAGE_TYPE,
		),
		false,
	);
	assert.equal(
		await harness.endMainMessage(assistant([text("ordinary response")])),
		undefined,
	);
});

test("subagent activity invalidating a submitted decision is disclosed once", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	const cards = () =>
		harness.entries.filter((entry) =>
			JSON.stringify(entry.data).includes("invalidated by subagent activity"),
		);
	await startIdle(harness);
	// Activity before the prompt is submitted wastes no response: stay quiet.
	await harness.openDecision({ start: false });
	await Promise.resolve();
	await Promise.resolve();
	fence.advanceFence();
	assert.equal(cards().length, 0);
	await harness.openDecision({ start: false });
	await Promise.resolve();
	await Promise.resolve();
	await harness.startDecision();
	fence.advanceFence();
	fence.advanceFence();
	assert.equal(cards().length, 1);
	assert.deepEqual(cards()[0].data, {
		kind: "other-error",
		exchangeId: "exchange-1",
		cycleId: 1,
		message:
			"Decision check invalidated by subagent activity; its answer was discarded. The check will run again when all agents are idle.",
	});
});

test("uncorrelated quarantine releases before an unrelated run", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision({ start: false });
	await Promise.resolve();
	await Promise.resolve();
	fence.advanceFence();

	// Cancelled private operation never claims or rewrites later ordinary work.
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "user",
			content: [text("ordinary user work")],
			timestamp: Date.now(),
		},
	});
	const ordinary = assistant([text("ordinary response")]);
	await harness.fire("message_start", {
		type: "message_start",
		message: ordinary,
	});
	assert.equal(await harness.endMainMessage(ordinary), undefined);
});

for (const change of [
	"source-branch",
	"source-session",
	"model",
	"thinking",
	"owner",
	"shutdown",
] as const) {
	test(`private file result loses authority after ${change} replacement`, async () => {
		const harness = createHarness({ hasUI: false });
		await startIdle(harness);
		await harness.openDecision();
		const child = harness.privateDriver.children[0];
		assert.ok(child);
		await settleResponse(harness, {
			...harness.answerContinue(),
			effect: async () => {
				if (change === "source-branch")
					harness.branch.splice(0, harness.branch.length, {
						id: "replacement-root",
						type: "message",
						message: { role: "user", content: [text("Replacement branch.")] },
					});
				else if (change === "source-session")
					Object.assign(harness.ctx.sessionManager, {
						getSessionId: () => "replacement-session",
					});
				else if (change === "model")
					Object.assign(harness.ctx, {
						model: { ...harness.ctx.model, id: "replacement-model" },
					});
				else if (change === "thinking") harness.thinkingLevel = "high";
				else if (change === "owner")
					harness.hub.bind({
						instance: createHubAttachmentInstance(),
						sessionId: "new-ui-owner",
						hasUI: true,
					});
				else await harness.runtime.shutdown();
			},
		});
		assert.equal(
			(await harness.privateDriver.current?.result)?.kind,
			"cancelled",
		);
		assert.equal(child.aborted, true);
		assert.equal(child.disposed, true);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
		assert.equal(
			harness.sent.some((entry) => entry.options?.triggerTurn),
			false,
		);
		assert.equal(
			harness.entries.some(
				(entry) =>
					entry.type === "pi-continue-watchdog:private-response" ||
					entry.type === "pi-continue-watchdog:ai-unlock",
			),
			false,
		);
	});
}

test("stale fenced valid private continue does not consume retry or exhaust", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({
		config: { maxContinue: 1 },
		processDomain: fence.domain,
	});
	await startIdle(harness);
	await harness.openDecision();
	fence.deferConfirm();
	harness.privateDriver.respond(harness.answerContinue());
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"private candidate never reached publication fence",
	);
	fence.advanceFence(false);
	fence.resolvePendingConfirm(false);
	const result = await settlePrivateDecision(harness.privateDriver);
	assert.equal(result?.kind, "decision");
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(harness.controller.snapshot.exhausted, false);
});

test("domain busy before private unlock publication defers typed unlock", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	fence.deferConfirm();
	harness.privateDriver.respond(harness.answerUnlock("wait", "WAIT_USER"));
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"unlock candidate never reached publication fence",
	);
	fence.setBusyParticipants(1);
	fence.resolvePendingConfirm(false);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(
		harness.entries.some(
			(entry) =>
				entry.type === "pi-continue-watchdog:ai-unlock" ||
				entry.type === HUMAN_UNLOCK_ENTRY_TYPE,
		),
		false,
	);
});

test("stale fenced valid private unlock does not unlock", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({
		config: { maxContinue: 1 },
		processDomain: fence.domain,
	});
	await startIdle(harness);
	await harness.openDecision();
	fence.deferConfirm();
	harness.privateDriver.respond(harness.answerUnlock());
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"private candidate never reached publication fence",
	);
	fence.advanceFence(false);
	fence.resolvePendingConfirm(false);
	const result = await settlePrivateDecision(harness.privateDriver);
	assert.equal(result?.kind, "decision");
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.triggeredTurns, 0);
	assert.equal(
		harness.entries.some(
			(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
		),
		false,
	);
});

test("stale fenced third invalid private response preserves counts and permits retry", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerInvalid());
	await settleResponse(harness, harness.answerInvalid());
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 2);
	fence.deferConfirm();
	harness.privateDriver.respond(harness.answerInvalid());
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"third invalid response never reached publication fence",
	);
	fence.advanceFence(false);
	fence.resolvePendingConfirm(false);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 2);
	assert.equal(harness.controller.snapshot.decisionFailed, false);
	assert.equal(harness.controller.snapshot.locked, true);
	harness.runtime.reconcileIdle();
	assert.equal(harness.clock.records.at(-1)?.delayMs, 10_000);
});

test("pending valid private continue keeps reconcile inert until fold publication", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	fence.deferConfirm();
	harness.privateDriver.respond(harness.answerContinue());
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"continue candidate never reached publication fence",
	);
	const timers = harness.clock.records.length;
	harness.runtime.reconcileIdle();
	assert.equal(harness.clock.records.length, timers);
	assert.equal(harness.controller.snapshot.decisionOpen, true);
	assert.equal(harness.triggeredTurns, 0);
	fence.setDeferred(false);
	fence.resolvePendingConfirm(true);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(
		harness.sent.at(-1)?.message.customType,
		DECISION_FOLD_MESSAGE_TYPE,
	);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(harness.triggeredTurns, 1);
});

const presentationOnlyContents: readonly unknown[] = [
	"",
	" \n ",
	[],
	[text("")],
	[text(" \n ")],
];

// Preserve the remote fix's phase coverage at the new private transport seams,
// rather than reintroducing retired main-session prompt/context lifecycles.
for (const phase of [
	"before-private-prompt",
	"awaiting-private-response",
	"pending-private-publication",
] as const) {
	for (const [index, content] of presentationOnlyContents.entries()) {
		test(`presentation-only row ${index} ${phase} preserves exactly one owned decision`, async () => {
			const fence = createFenceHarness();
			const harness = createHarness({ processDomain: fence.domain });
			await startIdle(harness);
			await harness.openDecision({ start: false });
			if (phase !== "before-private-prompt") await harness.startDecision();
			if (phase === "pending-private-publication") {
				fence.deferConfirm();
				harness.privateDriver.respond(harness.answerUnlock());
				await waitFor(
					() => fence.pendingConfirmCount() === 1,
					"unlock did not reach its real publication fence",
				);
			}
			await harness.fire("message_start", {
				type: "message_start",
				message: {
					role: "custom",
					customType: "other-plugin:timing",
					content,
					display: true,
					timestamp: Date.now(),
				},
			});
			assert.equal(harness.controller.snapshot.decisionOpen, true);
			if (phase === "pending-private-publication") {
				fence.setDeferred(false);
				fence.resolvePendingConfirm(true);
				await settlePrivateDecision(harness.privateDriver);
			} else {
				await settleResponse(harness, harness.answerUnlock());
			}
			assert.equal(harness.privateDriver.children.length, 1);
			assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
			assert.equal(harness.privateDriver.operations.length, 1);
			assert.equal(harness.controller.snapshot.locked, false);
			assert.equal(
				harness.entries.filter(
					(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
				).length,
				1,
			);
			assert.equal(harness.triggeredTurns, 0);
		});
	}
}

test("whitespace-only and image-bearing custom messages classify by content", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "custom",
			customType: "other-plugin:status",
			content: [text("   \n  ")],
			display: true,
			timestamp: Date.now(),
		},
	});
	assert.equal(harness.controller.snapshot.decisionOpen, true);
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "custom",
			customType: "other-plugin:attach",
			content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
			display: true,
			timestamp: Date.now(),
		},
	});
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.privateDriver.children[0]?.aborted, true);
});

for (const [index, content] of presentationOnlyContents.entries()) {
	test(`presentation-only user row ${index} stays inert through both registered handlers`, async () => {
		const harness = createHarness({ nativeAutoLock: true });
		await startIdle(harness);
		await harness.openDecision();
		await harness.fire("message_start", {
			type: "message_start",
			message: { role: "user", content, timestamp: Date.now() },
		});
		assert.equal(harness.controller.snapshot.decisionOpen, true);
		await settleResponse(harness, harness.answerUnlock());
		assert.equal(harness.privateDriver.children.length, 1);
		assert.equal(harness.controller.snapshot.locked, false);
	});
}

test("nonempty, image and malformed user content still preempt through both handlers", async () => {
	for (const content of [
		"new work",
		[text("new work")],
		[{ type: "image", data: "AAAA", mimeType: "image/png" }],
		undefined,
		null,
		[null],
		[{ type: "text", text: 42 }],
	]) {
		const harness = createHarness({ nativeAutoLock: true });
		await startIdle(harness);
		await harness.openDecision();
		await harness.fire("message_start", {
			type: "message_start",
			message: { role: "user", content, timestamp: Date.now() },
		});
		await settlePrivateDecision(harness.privateDriver);
		assert.equal(harness.controller.snapshot.decisionOpen, false);
		assert.equal(harness.privateDriver.children[0]?.aborted, true);
	}
});

for (const [withTiming, becomesBusy] of [
	[false, false],
	[true, false],
	[true, true],
] as const) {
	test(`accepted continuation publication follows host idle state (timing=${withTiming}, busy=${becomesBusy})`, async () => {
		const fence = createFenceHarness();
		let hostBusy = false;
		const harness = createHarness({
			processDomain: fence.domain,
			isIdle: () => !harness.streaming && !hostBusy,
		});
		await startIdle(harness);
		await harness.openDecision();
		fence.deferConfirm();
		harness.privateDriver.respond(harness.answerContinue());
		await waitFor(
			() => fence.pendingConfirmCount() === 1,
			"continue did not reach its real publication fence",
		);
		const reportsBefore = fence.reportedIdle.length;
		if (withTiming) {
			hostBusy = becomesBusy;
			await harness.fire("message_start", {
				type: "message_start",
				message: {
					role: "custom",
					customType: "timing",
					content: "",
					timestamp: Date.now(),
				},
			});
		}
		assert.equal(harness.streaming, false);
		assert.equal(harness.ctx.isIdle(), !becomesBusy);
		if (withTiming) assert.equal(fence.reportedIdle.at(-1), !becomesBusy);
		else
			assert.equal(
				fence.reportedIdle.length,
				reportsBefore,
				"private settlement does not invent a parent lifecycle report",
			);
		fence.setDeferred(false);
		fence.resolvePendingConfirm(true);
		await settlePrivateDecision(harness.privateDriver);
		assert.equal(harness.controller.snapshot.attempt, becomesBusy ? 0 : 1);
		const folds = harness.sent.filter(
			(entry) => entry.message.customType === DECISION_FOLD_MESSAGE_TYPE,
		);
		assert.deepEqual(
			folds.map(
				(entry) =>
					parseDecisionFoldDetails(entry.message.details)?.watchdogOutcome,
			),
			becomesBusy ? [] : ["continue"],
		);
	});
}

test("presentation-only row before continuation correlation preserves cancellation ownership", async () => {
	const harness = createHarness();
	await startIdle(harness);
	const fold = await startAcceptedContinuation(harness, false);
	await harness.fire("message_start", {
		type: "message_start",
		message: {
			role: "custom",
			customType: "timing",
			content: "",
			timestamp: Date.now(),
		},
	});
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "custom", ...fold.message, timestamp: Date.now() },
	});
	await harness.unlock();
	assert.equal(
		harness.aborts,
		0,
		"a presentation row does not make unlock abort",
	);
	assert.equal(harness.controller.snapshot.locked, false);
	await harness.fire("agent_start", { type: "agent_start" });
	assert.equal(
		harness.controller.snapshot.locked,
		false,
		"the preserved continuation does not relock",
	);
});

test("foreign parent message cancels exact submitted private child without rewriting parent output", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const child = harness.privateDriver.children[0];
	await harness.fire("message_start", {
		type: "message_start",
		message: { role: "user", content: [text("foreign work")], timestamp: 1 },
	});
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(child?.aborted, true);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(
		await harness.endMainMessage(assistant([text("ordinary output")])),
		undefined,
	);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
});

test("same-process external child activity cancels exact private operation immediately", async () => {
	const harness = createHarness();
	await startIdle(harness);
	const external = harness.hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "active-child",
		hasUI: false,
		initialBusy: false,
	}).attachment;
	await harness.openDecision();
	const child = harness.privateDriver.children[0];
	assert.ok(child);
	harness.hub.markBusy(external);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.locked, true);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(child.aborted, true);
	assert.equal(child.disposed, true);
	assert.equal(harness.aborts, 0);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
});

test("external child completion only makes aggregate idle; one private inquiry belongs to main", async () => {
	const hub = createObservableAgentHub();
	const clock = new FakeClock();
	const main = createHarness({ hub, clock, sessionId: "main", hasUI: true });
	const first = createHarness({
		hub,
		clock,
		sessionId: "child-a",
		hasUI: false,
	});
	const last = createHarness({
		hub,
		clock,
		sessionId: "child-b",
		hasUI: false,
	});
	for (const harness of [main, first, last]) {
		harness.streaming = true;
		await startIdle(harness);
	}
	main.runtime.applyTransition(main.controller.lock(), undefined, {
		suppressNotify: true,
	});
	main.streaming = false;
	await settleOnly(main);
	assert.equal(clock.records.length, 0);
	first.streaming = false;
	await settleOnly(first);
	assert.equal(clock.records.length, 0);
	last.streaming = false;
	await settleOnly(last);
	assert.equal(clock.records.length, 1);
	assert.equal(clock.records[0]?.delayMs, 10_000);
	clock.fire(0);
	await main.startDecision();
	assert.equal(main.privateDriver.operations.length, 1);
	assert.equal(first.privateDriver.operations.length, 0);
	assert.equal(last.privateDriver.operations.length, 0);
	assert.deepEqual(main.sent, []);
	assert.deepEqual(first.sent, []);
	assert.deepEqual(last.sent, []);
});

test("shared hub reclaims main after UI shutdown then prefers a new UI bind", async () => {
	const hub = createObservableAgentHub();
	const clock = new FakeClock();
	const config: ContinueWatchdogConfig = {
		idleDelaySeconds: 3,
		maxContinue: 2,
		decisionPrompt: "Decide now.",
		continuePrompt: "Continue compactly.",
		reasonTypes: ["JOB_DONE", "WAIT_USER", "JOB_BLOCKED"],
		continueReasonTypes: ["WORK_REMAINS", "VERIFYING"],
		unlockShortcut: "alt+u",
		unlockReviewEnabled: false,
		decisionThinkingCap: "medium" as const,
		decisionThinkingCapExclude: [],
	};

	function attach(sessionId: string, hasUI: boolean) {
		const handlers = new Map<string, Handler[]>();
		const holder = {
			controller: createLockDecisionController(config),
		};
		const pi = {
			on(event: string, handler: Handler): void {
				const list = handlers.get(event) ?? [];
				list.push(handler);
				handlers.set(event, list);
			},
			sendMessage(): void {},
			appendEntry(): void {},
			registerTool(): void {},
		} as unknown as ExtensionAPI;
		const runtime = createDecisionRuntime({
			pi,
			hub,
			attachmentInstance: createHubAttachmentInstance(),
			controllerHolder: holder,
			injectedController: true,
			initialConfig: config,
			clock,
		});
		runtime.registerLifecycle();
		const ctx = {
			hasUI,
			cwd: "/project",
			isIdle: () => true,
			isProjectTrusted: () => true,
			sessionManager: { getSessionId: () => sessionId },
			ui: { notify(): void {} },
		} as unknown as ExtensionContext;
		return {
			runtime,
			holder,
			async start(): Promise<void> {
				for (const handler of handlers.get("session_start") ?? []) {
					await handler({ type: "session_start" } as never, ctx);
				}
			},
			async shutdown(): Promise<void> {
				for (const handler of handlers.get("session_shutdown") ?? []) {
					await handler({ type: "session_shutdown" } as never, ctx);
				}
				runtime.shutdown();
			},
		};
	}

	const first = attach("ui-1", true);
	const headless = attach("headless", false);
	await first.start();
	await headless.start();
	assert.equal(first.runtime.isCurrentMain(), true);
	assert.equal(headless.runtime.isCurrentMain(), false);

	await first.shutdown();
	// Runtime sync reclaims the remaining deterministic headless attachment.
	assert.equal(hub.snapshot.main?.sessionId, "headless");
	assert.equal(headless.runtime.isCurrentMain(), true);

	const second = attach("ui-2", true);
	await second.start();
	assert.equal(second.runtime.isCurrentMain(), true);
});

test("effective config loads before binding is reconciled and shutdown blocks late load", async () => {
	const hub = createObservableAgentHub();
	const clock = new FakeClock();
	let resolveLoad!: (value: {
		config: ContinueWatchdogConfig;
		diagnostics: [];
	}) => void;
	const loadPromise = new Promise<{
		config: ContinueWatchdogConfig;
		diagnostics: [];
	}>((resolve) => {
		resolveLoad = resolve;
	});
	const handlers = new Map<string, Handler[]>();
	const holder = {
		controller: null as ReturnType<typeof createLockDecisionController> | null,
	};
	const runtime = createDecisionRuntime({
		pi: {
			on(event: string, handler: Handler): void {
				const list = handlers.get(event) ?? [];
				list.push(handler);
				handlers.set(event, list);
			},
			sendMessage(): void {},
			appendEntry(): void {},
			registerTool(): void {},
		} as unknown as ExtensionAPI,
		hub,
		attachmentInstance: createHubAttachmentInstance(),
		controllerHolder: holder,
		clock,
		loadConfig: async () => loadPromise,
	});
	runtime.registerLifecycle();
	const ctx = {
		hasUI: true,
		cwd: "/project",
		isIdle: () => true,
		isProjectTrusted: () => true,
		sessionManager: { getSessionId: () => "main" },
		ui: { notify(): void {} },
	} as unknown as ExtensionContext;

	const start = (async () => {
		for (const handler of handlers.get("session_start") ?? []) {
			await handler({ type: "session_start" } as never, ctx);
		}
	})();
	assert.equal(holder.controller, null);
	resolveLoad({
		config: {
			idleDelaySeconds: 4,
			maxContinue: 2,
			decisionPrompt: "Loaded decision.",
			continuePrompt: "Loaded continue.",
			reasonTypes: ["JOB_DONE"],
			continueReasonTypes: ["WORK_REMAINS", "VERIFYING"],
			unlockShortcut: "alt+u",
			unlockReviewEnabled: false,
			decisionThinkingCap: "medium" as const,
			decisionThinkingCapExclude: [],
		},
		diagnostics: [],
	});
	await start;
	const loadedController = holder.controller as ReturnType<
		typeof createLockDecisionController
	> | null;
	assert.ok(loadedController);
	assert.equal(loadedController.snapshot.locked, false);
	assert.equal(runtime.config.idleDelaySeconds, 4);
	runtime.applyTransition(loadedController.lock(), undefined, {
		suppressNotify: true,
	});
	runtime.reconcileIdle();
	assert.equal(clock.records.at(-1)?.delayMs, 10_000);

	runtime.shutdown();
	assert.equal(holder.controller, null);
});

test("timer expiry rechecks live Pi state even without an earlier activity event", async () => {
	let liveIdle = true;
	const harness = createHarness({ isIdle: () => liveIdle });
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const timer = harness.clock.records.at(-1);
	assert.ok(timer);

	// The wake-time public query is authoritative even if no event arrived first.
	liveIdle = false;
	harness.clock.fire(harness.clock.records.length - 1);

	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
});

test("agent_start before idle timer callback defers; next true settle rearms", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const timer = harness.clock.records.at(-1);
	assert.ok(timer);
	assert.equal(timer.delayMs, 10_000);

	// One binary lifecycle edge covers tool execution, model output, and waiting.
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	harness.clock.fire(harness.clock.records.length - 1);

	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.locked, true);

	// Next genuine true-idle settle re-arms and a fresh decision is sent.
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.sent.length, 0);
	const rearmed = [...harness.clock.records]
		.reverse()
		.find((record) => record.delayMs === 10_000 && !record.cleared);
	assert.ok(rearmed);
	assert.equal(rearmed.delayMs, 10_000);
	assert.equal(rearmed.cleared, false);

	// Let the freshly re-armed watchdog dispatch before supplying its response.
	harness.clock.fire(harness.clock.records.indexOf(rearmed));
	assert.equal(harness.privateDriver.operations.length, 1);
	await settleResponse(harness, harness.answerContinue());
	assert.equal(harness.controller.snapshot.attempt, 1);
});

test("observed pending input invalidates grace and clearing starts a fresh full grace", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const firstGrace = harness.clock.records.length - 1;
	assert.equal(harness.clock.records[firstGrace]?.delayMs, 10_000);

	harness.pendingMessages = true;
	harness.runtime.reconcileIdle();
	assert.equal(harness.clock.records[firstGrace]?.cleared, true);

	harness.pendingMessages = false;
	harness.runtime.reconcileIdle();
	const secondGrace = harness.clock.records.length - 1;
	assert.notEqual(secondGrace, firstGrace);
	assert.equal(harness.clock.records[secondGrace]?.delayMs, 10_000);
	harness.clock.records[firstGrace]?.callback();
	assert.equal(harness.sent.length, 0);

	harness.clock.fire(secondGrace);
	assert.equal(harness.privateDriver.operations.length, 1);
});

test("pending input appearing at grace expiry blocks dispatch until a fresh full grace", async () => {
	const harness = createHarness();
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const firstGrace = harness.clock.records.length - 1;

	harness.pendingMessages = true;
	harness.clock.fire(firstGrace);
	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);

	harness.pendingMessages = false;
	harness.runtime.reconcileIdle();
	const secondGrace = harness.clock.records.length - 1;
	assert.notEqual(secondGrace, firstGrace);
	assert.equal(harness.clock.records[secondGrace]?.delayMs, 10_000);
});

test("rejected grace-expiry fence starts no decision and waits for a fresh generation", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	fence.failConfirm();
	harness.runtime.reconcileIdle();
	const rejectedGrace = harness.clock.records.length - 1;
	harness.clock.fire(rejectedGrace);
	await Promise.resolve();
	await Promise.resolve();

	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(
		harness.clock.records.length,
		rejectedGrace + 1,
		"the rejected authoritative generation stays consumed",
	);

	fence.advanceFence();
	const rearmed = [...harness.clock.records]
		.reverse()
		.find((record) => record.delayMs === 10_000 && !record.cleared);
	assert.ok(rearmed);
});

test("stale rejected grace qualification leaves the newer generation deadline unchanged", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	fence.deferConfirm();
	harness.runtime.reconcileIdle();
	harness.clock.fire(harness.clock.records.length - 1);
	assert.equal(fence.pendingConfirmCount(), 1);

	fence.advanceFence();
	const newerTimer = harness.clock.records.at(-1);
	const timersBeforeStaleRejection = harness.clock.records.length;
	assert.ok(newerTimer);
	assert.equal(newerTimer.delayMs, 10_000);
	assert.equal(newerTimer.cleared, false);

	fence.resolvePendingConfirm(false);
	await Promise.resolve();
	await Promise.resolve();

	assert.equal(harness.clock.records.length, timersBeforeStaleRejection);
	assert.equal(newerTimer.cleared, false);
	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
});

test("domain generation change during grace qualification makes the old callback inert", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	fence.deferConfirm();
	harness.runtime.reconcileIdle();
	harness.clock.fire(harness.clock.records.length - 1);
	assert.equal(fence.pendingConfirmCount(), 1);

	fence.advanceFence();
	fence.resolvePendingConfirm(true);
	await Promise.resolve();
	await Promise.resolve();

	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	const rearmed = [...harness.clock.records]
		.reverse()
		.find((record) => record.delayMs === 10_000 && !record.cleared);
	assert.ok(rearmed);
});

test("local Pi busy during deferred initial fence confirm defers without consuming attempts", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	fence.deferConfirm();
	harness.runtime.reconcileIdle();
	harness.clock.fire(harness.clock.records.length - 1);
	assert.equal(fence.pendingConfirmCount(), 1);
	assert.equal(harness.sent.length, 0);

	// Local Pi becomes busy while the fence confirm is in flight.
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	fence.resolvePendingConfirm(true);
	await Promise.resolve();
	await Promise.resolve();

	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.decisionFailed, false);
	assert.equal(harness.controller.snapshot.exhausted, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(
		harness.entries.some(
			(entry) =>
				entry.type === "pi-continue-watchdog:status" &&
				(entry.data as { kind?: string }).kind !== undefined,
		),
		false,
	);

	// The unrelated run's response must not be captured as the decision answer.
	await harness.fire("agent_end", {
		type: "agent_end",
		messages: [assistant([text("ordinary parent response")])],
	});
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.sent.length, 0);
	const rearmed = [...harness.clock.records]
		.reverse()
		.find((record) => record.delayMs === 10_000 && !record.cleared);
	assert.ok(rearmed);
	assert.equal(rearmed.delayMs, 10_000);
});

test("timer confirm busy race clears intent and waits for the next full idle delay", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	harness.runtime.reconcileIdle();
	const timer = harness.clock.records.at(-1);
	assert.ok(timer);
	fence.deferConfirm();
	harness.clock.fire(harness.clock.records.length - 1);
	assert.equal(fence.pendingConfirmCount(), 1);

	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	fence.resolvePendingConfirm(true);
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.locked, true);

	harness.streaming = false;
	await settleOnly(harness);
	const rearmed = [...harness.clock.records]
		.reverse()
		.find((record) => record.delayMs === 10_000 && !record.cleared);
	assert.ok(rearmed);
	assert.equal(harness.controller.snapshot.attempt, 0);
});

test("provisional decision during confirm is not marked internal when an unrelated run starts", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	harness.runtime.applyTransition(harness.controller.lock(), undefined, {
		suppressNotify: true,
	});
	fence.deferConfirm();
	harness.runtime.reconcileIdle();
	harness.clock.fire(harness.clock.records.length - 1);
	assert.equal(fence.pendingConfirmCount(), 1);

	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	// Cross-process business data is only the live idle boolean.
	assert.equal(fence.reportedIdle.at(-1), false);

	fence.resolvePendingConfirm(true);
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(harness.sent.length, 0);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.locked, true);
});

test("parent agent_start during private generation is external work, never provisionally internal", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	assert.equal(fence.reportedIdle.at(-1), false);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.locked, true);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.privateDriver.children[0]?.aborted, true);
	assert.equal(harness.aborts, 0);
});

test("private correction racing parent busy retains consumed count without another response", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerInvalid());
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
	// External work arrives while correction is parked, before another response.
	await harness.startUnrelatedRun();
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.equal(harness.controller.snapshot.decisionFailed, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
	assert.equal(harness.triggeredTurns, 0);
	harness.streaming = false;
	await settleOnly(harness);
	assert.ok(
		harness.clock.records.some(
			(record) => record.delayMs === 10_000 && !record.cleared,
		),
	);
});

test("accepted continue busy races roll back retry and defer without unlocking", async () => {
	const fence = createFenceHarness();
	const duringConfirm = createHarness({ processDomain: fence.domain });
	await startIdle(duringConfirm);
	await duringConfirm.openDecision();
	await Promise.resolve();
	await Promise.resolve();
	fence.deferConfirm();
	duringConfirm.privateDriver.respond(duringConfirm.answerContinue());
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"continue never reached finalization fence",
	);
	// deliverPending first performs the common finalization fence, then the
	// accepted-continuation fence under test.
	assert.equal(fence.pendingConfirmCount(), 1);
	fence.resolvePendingConfirm(true);
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"continue never reached acceptance fence",
	);
	await duringConfirm.startUnrelatedRun();
	fence.resolvePendingConfirm(true);
	await settlePrivateDecision(duringConfirm.privateDriver);
	assert.equal(duringConfirm.controller.snapshot.attempt, 0);
	assert.equal(duringConfirm.controller.snapshot.locked, true);
	assert.equal(duringConfirm.triggeredTurns, 0);

	let atSend: Harness;
	atSend = createHarness({
		onSend(message) {
			if (message.customType === DECISION_FOLD_MESSAGE_TYPE) {
				atSend.streaming = true;
				void atSend.fire("agent_start", { type: "agent_start" });
				void atSend.runtime.handleMessageStart({
					message: {
						role: "user",
						content: [text("unrelated user work")],
						timestamp: Date.now(),
					},
				});
				return new Error("busy");
			}
			return undefined;
		},
	});
	await startIdle(atSend);
	await atSend.openDecision();
	await settleResponse(atSend, atSend.answerContinue());
	assert.equal(atSend.controller.snapshot.attempt, 0);
	assert.equal(atSend.controller.snapshot.locked, true);
	assert.deepEqual(
		atSend.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:status",
		),
		[],
	);
});

test("decision message cleanup is registered as uninterruptible terminal work", () => {
	const harness = createHarness();
	const messageEndOptions = harness.handlerOptions.get("message_end");
	assert.ok(messageEndOptions);
	assert.deepEqual(messageEndOptions.at(-1), { uninterruptible: true });
});

test("real user input cancels private decision without parent replay", async () => {
	for (const source of ["interactive", "rpc"] as const) {
		const harness = createHarness();
		await startIdle(harness);
		await harness.openDecision();
		assert.equal(harness.controller.snapshot.decisionOpen, true);
		assert.deepEqual(await harness.fireInput(source, "user takeover"), {
			action: "continue",
		});
		await settlePrivateDecision(harness.privateDriver);
		assert.equal(harness.privateDriver.children[0]?.aborted, true);
		assert.equal(harness.aborts, 0);
		assert.equal(harness.controller.snapshot.locked, true);
		assert.equal(harness.controller.snapshot.decisionOpen, false);
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
		assert.equal(
			harness.sent.some((entry) => entry.options?.triggerTurn),
			false,
		);
		assert.equal(harness.runtime.consumeDecisionAbortSuppression(), false);
		assert.deepEqual(harness.sentUserMessages, []);
		assert.deepEqual(harness.notifications, []);
		await settleOnly(harness);
		await settleOnly(harness);
		assert.deepEqual(harness.sentUserMessages, []);
	}
});

test("takeover revokes a private retry before late success or failure can commit", async () => {
	for (const recovers of [true, false]) {
		const harness = createHarness();
		harness.branch.push(
			userEntry("request", "Verify main."),
			seededActiveTask(),
		);
		await startIdle(harness);
		await harness.openDecision();
		const release = await pauseAtPrivateRetry(
			harness,
			recovers
				? harness.answerContinue()
				: {
						stopReason: "error",
						errorMessage: "API error (502): auth_unavailable",
					},
		);
		try {
			assert.deepEqual(
				await harness.fireInput("interactive", "take over during retry"),
				{ action: "continue" },
			);
			assert.equal(harness.privateDriver.children[0]?.aborted, true);
			await harness.startUnrelatedRun();
		} finally {
			release();
		}
		await settlePrivateDecision(harness.privateDriver);
		assert.equal(
			(await harness.privateDriver.current?.result)?.kind,
			"cancelled",
		);
		assert.equal(harness.aborts, 0);
		assert.equal(harness.streaming, true);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
		assert.equal(harness.triggeredTurns, 0);
		assert.deepEqual(harness.notifications, []);
		assert.equal(
			harness.entries.some(
				({ type }) =>
					type === "pi-continue-watchdog:private-response" ||
					type === "pi-continue-watchdog:status",
			),
			false,
		);
	}
});

for (const revoke of ["manual stop", "lost ownership"] as const) {
	test(`tracked private settlement cannot recover after ${revoke}`, async () => {
		const harness = createHarness({ hasUI: false });
		harness.branch.push(
			userEntry("request", "Verify main."),
			seededActiveTask(),
		);
		await startIdle(harness);
		await harness.openDecision();
		const release = await pauseAtPrivateRetry(harness, {
			stopReason: "error",
			errorMessage: "Late provider error.",
		});
		try {
			if (revoke === "manual stop") await harness.unlock();
			else {
				const replacement = harness.hub.bind({
					instance: createHubAttachmentInstance(),
					sessionId: "replacement",
					hasUI: true,
				});
				assert.ok(replacement.mainClaim);
			}
		} finally {
			release();
		}
		await settlePrivateDecision(harness.privateDriver);
		await settleOnly(harness);
		assert.equal(harness.triggeredTurns, 0);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.privateDriver.operations.length, 1);
		assert.doesNotMatch(JSON.stringify(harness.sent), /WATCHDOG_RECOVERY/);
	});
}

test("extension-source input remains inert for active private decision", async () => {
	const extension = createHarness();
	await startIdle(extension);
	await extension.openDecision();
	await extension.fireInput("extension");
	assert.equal(extension.aborts, 0);
	assert.equal(extension.privateDriver.children[0]?.aborted, false);
	assert.equal(extension.controller.snapshot.decisionOpen, true);
	assert.equal(extension.controller.snapshot.invalidDecisionAttempts, 0);
});

test("takeover leaves complete text and image payload to Pi without copying or replay", async () => {
	for (const prompt of ["Inspect this image.", ""]) {
		const harness = createHarness();
		await startIdle(harness);
		await harness.openDecision();
		const image = {
			type: "image" as const,
			data: "encoded-image",
			mimeType: "image/png",
		};
		const images = [image];
		assert.deepEqual(await harness.fireInput("rpc", prompt, images), {
			action: "continue",
		});
		assert.deepEqual(images, [
			{ type: "image", data: "encoded-image", mimeType: "image/png" },
		]);
		await settlePrivateDecision(harness.privateDriver);
		assert.equal(harness.privateDriver.children[0]?.aborted, true);
		await settleOnly(harness);
		await settleOnly(harness);
		assert.deepEqual(harness.sentUserMessages, []);
		assert.equal(harness.aborts, 0);
	}
});

test("private runner validation diagnostic never rewrites foreign cw tool results", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const event = {
		type: "tool_result",
		toolName: "cw",
		toolCallId: "foreign-cw",
		input: {},
		content: [],
		details: { outcome: "invalid" },
		isError: false,
	};
	let result: unknown;
	for (const handler of harness.handlers.get("tool_result") ?? [])
		result = await handler(event as never, harness.ctx);
	assert.equal(result, undefined);
	assert.equal(event.isError, false);
	assert.deepEqual(harness.registeredTools, []);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
});

test("private preemption needs no cleanup fold and leaves no main model residue", async () => {
	let cleanupAttempts = 0;
	const harness = createHarness({
		onSend(message) {
			if (message.customType === DECISION_FOLD_MESSAGE_TYPE) {
				cleanupAttempts += 1;
				return new Error("cleanup unavailable");
			}
			return undefined;
		},
	});
	await startIdle(harness);
	await harness.openDecision();
	assert.deepEqual(await harness.fireInput("interactive", "take over once"), {
		action: "continue",
	});
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(cleanupAttempts, 0);
	assert.equal(harness.aborts, 0);
	assert.equal(harness.privateDriver.children[0]?.aborted, true);
	assert.equal(
		harness.branch.some(
			(entry) =>
				entry.type === "message" || entry.customType === DECISION_MESSAGE_TYPE,
		),
		false,
	);
	assert.deepEqual(harness.sentUserMessages, []);
	assert.equal(harness.sent.length, 0);
});

test("private preemption does not claim another handler-tagged parent assistant", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	assert.deepEqual(await harness.fireInput("interactive", "take over"), {
		action: "continue",
	});
	await settlePrivateDecision(harness.privateDriver);
	const parent = {
		role: "assistant",
		content: [text("ordinary partial")],
		stopReason: "stop",
		errorMessage: "pi-continue-watchdog:preempted",
	};
	assert.equal(await harness.endMainMessage(parent), undefined);
	assert.deepEqual(parent.content, [text("ordinary partial")]);
	assert.deepEqual(harness.spliceAttempts, []);
});

test("native private abort stays child-local and never becomes user takeover", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, {
		stopReason: "aborted",
		errorMessage: "partial private watchdog answer",
	});
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"cancelled",
	);
	assert.equal(
		harness.branch.some((entry) => entry.type === "message"),
		false,
	);
	assert.equal(
		JSON.stringify(harness.entries).includes("partial private watchdog answer"),
		false,
	);
	assert.equal(harness.runtime.consumeDecisionAbortSuppression(), false);
	assert.equal(harness.aborts, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.deepEqual(harness.sentUserMessages, []);
	assert.deepEqual(harness.notifications, []);
});

test("private responses never report child generation as parent process-domain busy", async () => {
	const fence = createFenceHarness();
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);
	await harness.openDecision();
	const reports = fence.reportedIdle.length;
	assert.equal(harness.streaming, false);
	assert.equal(fence.domain.snapshot.allIdle, true);
	await settleResponse(harness, harness.answerInvalid());
	assert.equal(fence.reportedIdle.length, reports);
	assert.equal(harness.controller.snapshot.decisionOpen, true);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
	assert.equal(harness.hub.snapshot.attachmentCount, 1);
});

test("unrelated parent agent_end invalidates private operation without format correction", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await harness.fire("agent_end", {
		type: "agent_end",
		messages: [assistant([text("ordinary response")])],
	});
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(
		(await harness.privateDriver.current?.result)?.kind,
		"cancelled",
	);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(harness.privateDriver.children[0]?.aborted, true);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
});

test("unrelated parent run cancels private generation without ghost main decision send", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await harness.startUnrelatedRun();
	await settlePrivateDecision(harness.privateDriver);
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(harness.privateDriver.children[0]?.aborted, true);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(harness.controller.snapshot.decisionFailed, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(
		harness.entries.some(
			(entry) =>
				entry.type === "pi-continue-watchdog:status" &&
				["validation-error", "decision-failed"].includes(
					(entry.data as { kind: string }).kind,
				),
		),
		false,
	);
	assert.equal(
		harness.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
});

test("private response busy race defers silently; idle execution failure stays fail-closed", async () => {
	const busy = createHarness();
	await startIdle(busy);
	await busy.openDecision();
	await settleResponse(busy, {
		...busy.answerUnlock(),
		effect: () => busy.startUnrelatedRun(),
	});
	assert.equal(busy.controller.snapshot.locked, true);
	assert.equal(busy.controller.snapshot.decisionOpen, false);
	assert.equal(busy.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(
		busy.entries.some(
			(entry) =>
				entry.type === "pi-continue-watchdog:status" &&
				(entry.data as { kind?: string }).kind === "other-error",
		),
		false,
	);
	assert.equal(
		busy.sent.some((entry) => entry.options?.triggerTurn),
		false,
	);
	const idle = createHarness();
	await startIdle(idle);
	await idle.openDecision();
	await settleResponse(idle, { throw: new Error("private provider failed") });
	assert.equal(idle.controller.snapshot.locked, false);
	assert.equal(idle.controller.snapshot.attempt, 0);
	assert.equal(idle.controller.snapshot.invalidDecisionAttempts, 0);
	assert.equal(
		idle.entries.some(
			(entry) =>
				entry.type === "pi-continue-watchdog:status" &&
				(entry.data as { kind?: string }).kind === "other-error",
		),
		true,
	);
});

test("runtime live-state report rejection fails closed without domain uncertainty", async () => {
	const fence = createFenceHarness({ rejectReport: true });
	const harness = createHarness({ processDomain: fence.domain });
	await startIdle(harness);

	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(fence.domain.snapshot.allIdle, true);
	assert.deepEqual(fence.reportedIdle, [false]);
	assert.ok(
		!harness.entries.some(
			(entry) => entry.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
		),
	);
});

for (const code of [
	"INVALID_DECLARATION",
	"AUTHENTICATION_FAILED",
	"CONNECTION_UNAVAILABLE",
] as const) {
	test(`initial process-domain ${code} failure exits this watchdog instance`, async () => {
		const fatal = fatalSpy();
		const domain = lifecycleDomain({
			attachError: new ProcessDomainFatalError(code, "private startup details"),
			emitAttachErrorBeforeReject: true,
		});
		const harness = createHarness({
			processDomain: domain.domain,
			fatalExit: fatal.adapter,
		});

		await startIdle(harness);
		assert.equal(fatal.errors.length, 1);
		assert.equal((fatal.errors[0] as ProcessDomainFatalError).code, code);
		assert.ok(
			!harness.entries.some(
				(entry) => entry.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
			),
		);
		harness.runtime.reconcileIdle();
		assert.equal(harness.clock.records.length, 0);
	});
}

test("definitive runtime coordination disablement persists one safe outcome", async () => {
	const fence = createFenceHarness();
	let rejectConfirmation = false;
	const domain: ProcessDomainCoordinator = {
		...fence.domain,
		confirm(value) {
			if (rejectConfirmation) throw new Error("PRIVATE_COORDINATOR_DETAIL");
			return fence.domain.confirm(value);
		},
	};
	const hooks: string[] = [];
	const harness = createHarness({
		processDomain: domain,
		onHook: (name) => hooks.push(name),
	});
	await startIdle(harness);
	await harness.openDecision();
	rejectConfirmation = true;
	await settleResponse(harness, harness.answerContinue());
	await settleOnly(harness);
	const entries = harness.entries.filter(
		(e) => e.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
	);
	assert.deepEqual(entries, [
		{
			type: WATCHDOG_STOP_NOTICE_ENTRY_TYPE,
			data: {
				kind: "disabled",
				locked: true,
				reason:
					"The watchdog could not verify process coordination. Automatic continuation is unavailable.",
			},
		},
	]);
	assert.equal(harness.runtime.isCurrentMain(), false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.triggeredTurns, 0);
	assert.deepEqual(hooks, []);
	assert.doesNotMatch(
		JSON.stringify(harness.entries),
		/PRIVATE_COORDINATOR_DETAIL/,
	);
});

test("coordination failure after losing the owning attachment writes no disablement record", async () => {
	const fence = createFenceHarness();
	let revoke: (() => void) | undefined;
	const domain: ProcessDomainCoordinator = {
		...fence.domain,
		confirm(value) {
			if (revoke !== undefined) {
				const demote = revoke;
				revoke = undefined;
				demote();
				throw new Error("stale confirmation");
			}
			return fence.domain.confirm(value);
		},
	};
	const harness = createHarness({ processDomain: domain, hasUI: false });
	await startIdle(harness);
	await harness.openDecision();
	revoke = () => {
		harness.hub.bind({
			instance: createHubAttachmentInstance(),
			sessionId: "replacement",
			hasUI: true,
			initialBusy: false,
		});
	};
	await settleResponse(harness, harness.answerContinue());
	assert.equal(harness.runtime.isCurrentMain(), false);
	assert.equal(harness.triggeredTurns, 0);
	assert.ok(
		!harness.entries.some((e) => e.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE),
	);
});

for (const replacement of ["claim", "branch leaf", "lock cycle"] as const) {
	test(`awaited coordination rejection cannot write a disablement notice for a replacement ${replacement}`, async () => {
		const fence = createFenceHarness();
		let defer = false;
		let rejectConfirmation: ((error: Error) => void) | undefined;
		const domain: ProcessDomainCoordinator = {
			...fence.domain,
			confirm(value) {
				if (!defer) return fence.domain.confirm(value);
				defer = false;
				return new Promise<boolean>((_resolve, reject) => {
					rejectConfirmation = reject;
				});
			},
		};
		const instance = createHubAttachmentInstance();
		const harness = createHarness({
			processDomain: domain,
			hasUI: false,
			attachmentInstance: instance,
		});
		await startIdle(harness);
		await harness.openDecision();
		defer = true;
		const settling = settleResponse(harness, harness.answerContinue());
		await waitFor(() => rejectConfirmation !== undefined, "confirm in flight");
		if (replacement === "claim") {
			const usurper = harness.hub.bind({
				instance: createHubAttachmentInstance(),
				sessionId: "replacement",
				hasUI: true,
			});
			assert.equal(harness.runtime.isCurrentMain(), false);
			harness.hub.detach(usurper.attachment);
			const original = harness.hub.bind({
				instance,
				sessionId: "main",
				hasUI: false,
			});
			harness.hub.reclaimMain(original.attachment);
		} else if (replacement === "branch leaf") {
			harness.branch.push({ id: "other-leaf", type: "custom" });
		} else {
			harness.runtime.restartLockCycle();
		}
		assert.equal(harness.runtime.isCurrentMain(), true);
		assert.ok(rejectConfirmation);
		rejectConfirmation(new Error("RAW_REJECTED_CONFIRMATION"));
		await settling;
		await settleOnly(harness);
		assert.equal(harness.runtime.isCurrentMain(), false, "still fail closed");
		assert.equal(harness.triggeredTurns, 0);
		assert.ok(
			!harness.entries.some((e) => e.type === WATCHDOG_STOP_NOTICE_ENTRY_TYPE),
		);
		assert.doesNotMatch(
			JSON.stringify(harness.entries),
			/RAW_REJECTED_CONFIRMATION/,
		);
	});
}

test("runtime transport rejection disables watchdog without exiting Pi", async () => {
	const fatal = fatalSpy();
	const domain = lifecycleDomain();
	const harness = createHarness({
		processDomain: domain.domain,
		fatalExit: fatal.adapter,
	});
	await startIdle(harness);

	domain.emitFatal(
		new ProcessDomainFatalError(
			"CONNECTION_UNAVAILABLE",
			"participant transport is not current",
		),
	);
	assert.equal(fatal.errors.length, 0);
	harness.runtime.reconcileIdle();
	assert.equal(harness.clock.records.length, 0);
});

test("runtime authentication failure after attach never exits Pi", async () => {
	const fatal = fatalSpy();
	const domain = lifecycleDomain();
	const harness = createHarness({
		processDomain: domain.domain,
		fatalExit: fatal.adapter,
	});
	await startIdle(harness);

	domain.emitFatal(
		new ProcessDomainFatalError(
			"AUTHENTICATION_FAILED",
			"runtime reconnect rejected",
		),
	);
	assert.equal(fatal.errors.length, 0);
	harness.runtime.reconcileIdle();
	assert.equal(harness.clock.records.length, 0);
});

test("retired wait is one invalid response with no timer, retry charge, or waiting hook", async () => {
	const hooks: string[] = [];
	const harness = createHarness({ onHook: (name) => hooks.push(name) });
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerWait(60, "Waiting for CI."));
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(hooks.includes("watchdog-waiting"), false);
	// No wait deadline timer is armed; only the fixed idle fence may remain.
	const waitTimers = harness.clock.records.filter(
		(record) => !record.cleared && record.delayMs !== 10_000,
	);
	assert.equal(waitTimers.length, 0);
});

async function createChildCallbackHarness(
	asyncDir: string,
	options?: Parameters<typeof createHarness>[0],
	start?: () => number,
) {
	const events = createEventBus();
	const harness = createHarness({
		...options,
		events,
		config: {
			...CALLBACK_REASONS,
			unlockReviewEnabled: true,
			...options?.config,
		},
	});
	await startIdle(harness);
	const runId = "12345678-1234-4210-8123-0123456789ab";
	const call = { toolName: "subagent", toolCallId: "launch-android" };
	await harness.fire("tool_execution_start", {
		type: "tool_execution_start",
		...call,
	});
	const launch = {
		sessionId: harness.ctx.sessionManager.getSessionId(),
		completionOwnerId: "parent-owner",
		toolCallId: call.toolCallId,
		pid: start?.() ?? process.ppid,
		mode: "single",
		lifecycleArtifactVersion: 3,
	};
	harness.branch.push(
		userEntry("goal", "Prepare and verify Android packaging."),
	);
	events.emit("subagent:async-started", { ...launch, id: runId, asyncDir });
	await harness.fire("tool_execution_end", {
		type: "tool_execution_end",
		...call,
		isError: false,
	});
	harness.branch.push({
		id: "launch-receipt",
		type: "message",
		message: {
			role: "toolResult",
			toolName: "subagent",
			toolCallId: launch.toolCallId,
			content: [text("Detached. Completion wakes you.")],
			details: {
				mode: launch.mode,
				runId,
				asyncId: runId,
				asyncDir,
				mission: { status: "active", runs: [{ runId, status: "active" }] },
			},
			isError: false,
			timestamp: 2,
		},
	});
	const status = {
		...launch,
		runId,
		completionOwnerProcess: { pid: process.pid },
	};
	const snapshot = async (
		state: string,
		extra: Record<string, unknown> = {},
	) => {
		await writeFile(
			join(asyncDir, "status.json"),
			JSON.stringify({
				...status,
				state,
				processTerminal: {
					version: 1,
					state: "pending",
					runId,
					runnerProcessInstanceId: "runner-instance",
				},
				...extra,
			}),
		);
	};
	return { harness, events, status, snapshot };
}

test("only an exact current reference selects a run from the bounded private view", async () => {
	let expired: string | undefined;
	for (const choice of [
		"second",
		"expired",
		"omitted",
		"arbitrary",
		"path",
		"raw id",
	] as const) {
		const calls: string[] = [];
		const h = createHarness({
			config: CALLBACK_REASONS,
			watchGitHubRun: async (_, run) => {
				calls.push(run.runId);
				return {
					kind: "watching",
					run,
					completion: new Promise<GitHubRunTerminal>(() => {}),
					cancel() {},
				};
			},
			exec: async () => {
				calls.push("exec");
				throw new Error("unexpected");
			},
		});
		h.branch.push(
			userEntry(
				"unrelated",
				"Verify https://github.com/example/foreign/actions/runs/1",
			),
			userEntry(
				"request",
				"Verify " +
					Array.from(
						{ length: 12 },
						(_, i) =>
							`https://github.com/example/owned/actions/runs/${1000 + i}`,
					).join(" "),
			),
		);
		await startIdle(h);
		await h.openDecision();
		const driver = h.privateDriver;
		const second = dependencyRef(driver, "ci", 1);
		assert.ok(second);
		assert.ok(dependencyRef(driver, "ci", 7));
		assert.equal(dependencyRef(driver, "ci", 8), undefined);
		assert.notEqual(second, expired);
		const ref = {
			second,
			expired,
			omitted: undefined,
			arbitrary: "D1",
			path: "/var/tmp/status.json",
			"raw id": "1001",
		}[choice];
		await h.respondPrivate(
			h.answerRaw(
				stopClaim("JOB_BLOCKED", "Use run 1000 or the latest job.", ref),
			),
		);
		assert.deepEqual(calls, choice === "second" ? ["1001"] : []);
		assert.equal(h.controller.snapshot.callbackSuspended, choice === "second");
		assert.equal(
			h.controller.snapshot.totalAttempt,
			choice === "second" ? 1 : 0,
		);
		assert.equal(h.triggeredTurns, 0);
		expired = second;
	}
});

test("no child or CI verification from an expired, failed or cancelled binding", async () => {
	for (const fault of ["repository", "id", "unknown", "cancel"] as const) {
		let cancels = 0;
		let probes = 0;
		const h: Harness = createHarness({
			config: CALLBACK_REASONS,
			watchGitHubRun: async (_pi, run) => {
				probes++;
				if (fault === "cancel") await h.unlock();
				if (fault === "unknown")
					return { kind: "unavailable", reason: "Unknown run." };
				return {
					kind: "watching",
					run: {
						...run,
						...(fault === "id"
							? { runId: "404" }
							: fault === "repository"
								? { repository: "foreign/repo" }
								: {}),
					},
					completion: new Promise<GitHubRunTerminal>(() => {}),
					cancel() {
						cancels++;
					},
				};
			},
		});
		h.branch.push(
			userEntry(
				"goal",
				"Wait for https://github.com/example/owned/actions/runs/1482 before reporting.",
			),
		);
		await startIdle(h);
		await h.openDecision();
		await settleResponse(h, h.answerUnlock("Needs CI.", "WAIT_CALLBACK"));
		assert.equal(probes, 1);
		assert.equal(cancels, fault === "unknown" ? 0 : 1);
		assert.equal(h.controller.snapshot.totalAttempt, 0);
		assert.equal(h.controller.snapshot.callbackSuspended, false);
		assert.equal(h.triggeredTurns, 0);
	}
});

test("a child receipt without a verifiable route pauses visibly without a wake", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "watchdog-unverified-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const { harness, snapshot } = await createChildCallbackHarness(dir);
	await snapshot("running"); // A PID and a promised wake are not an exit listener.
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerUnlock("Waiting for Android.", "WAIT_CALLBACK"),
	);
	await harness.respondPrivate(
		auditReply("accept", "The matrix requires the Android changes."),
	);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.triggeredTurns, 0);
	const notices = harness.entries.filter(
		({ type }) => type === AI_UNLOCK_ENTRY_TYPE,
	);
	assert.equal(notices.length, 1);
	assert.match(JSON.stringify(notices[0].data), /"effect":"paused-unlocked"/);
});

for (const variant of ["startup", "coexisting CI", "alternative"] as const)
	test(`procward: a failed startup cannot select CI or trigger recovery (${variant})`, async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "watchdog-child-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		let probes = 0;
		const { harness, events, status } = await createChildCallbackHarness(dir, {
			watchGitHubRun: async () => {
				probes++;
				return { kind: "unavailable", reason: "unexpected CI" };
			},
			exec: async () => {
				probes++;
				throw new Error("unexpected lookup");
			},
		});
		if (variant === "coexisting CI")
			harness.branch.push(
				toolEvidence(
					"ci-unrelated",
					JSON.stringify({
						id: 1482,
						status: "in_progress",
						html_url: "https://github.com/example/owned/actions/runs/1482",
					}),
				),
			);
		const processTerminal = {
			version: 1,
			state: "observed",
			runId: status.runId,
			runnerProcessInstanceId: "runner-instance",
			observedAt: 3,
			instances: [
				{
					kind: "runner",
					processInstanceId: "runner-instance",
					closeObservedAt: 3,
					exitCode: 1,
					signal: null,
				},
			],
			resumeDisposition: "unavailable",
		};
		await writeFile(
			join(dir, "status.json"),
			JSON.stringify({
				...status,
				state: "failed",
				steps: [
					{ status: "pending", processTerminal: { state: "not-started" } },
				],
				error: "Subagent runner startup failed: missing export",
				processTerminal,
			}),
		);
		events.emit("subagent:process-terminal", processTerminal);
		harness.branch.push(userEntry("resume", "continue"), {
			id: "reported-wait",
			type: "message",
			message: {
				role: "assistant",
				stopReason: "stop",
				content: [text("Waiting for the Android worker.")],
			},
		});
		await harness.openDecision();
		const ref = dependencyRef(harness.privateDriver, "child");
		assert.ok(ref);
		const prompt = harness.privateDriver.children[0].prompts[0];
		assert.match(prompt, /startup failed/);
		assert.ok(!prompt.includes(dir));
		assert.doesNotMatch(
			prompt,
			/parent-owner|missing export|runner-instance|12345678-1234/,
		);
		if (variant === "coexisting CI")
			assert.ok(dependencyRef(harness.privateDriver, "ci"));
		await settleResponse(
			harness,
			harness.answerRaw(
				stopClaim("JOB_BLOCKED", "Android matrix is incomplete.", ref),
			),
		);
		assert.ok(harness.privateDriver.children[1].prompts[0].includes(ref));
		assert.match(
			harness.privateDriver.children[1].prompts[0],
			/startup failed/,
		);
		if (variant === "alternative") {
			await harness.respondPrivate(
				auditReply("reject", "The requested manifest check is independent."),
			);
			assert.equal(dependencyRef(harness.privateDriver, "child"), ref);
			await harness.respondPrivate(
				harness.answerRaw(
					continueArgs("WORK_REMAINS", "Check the packaging manifest."),
				),
			);
			assert.match(
				JSON.stringify(harness.sent),
				/Check the packaging manifest/,
			);
		} else {
			await harness.respondPrivate(
				auditReply("accept", "The matrix requires the Android changes."),
			);
			assert.deepEqual(auditCounts(harness), [[1, 0]]);
			assert.equal(harness.controller.snapshot.totalAttempt, 0);
			assert.match(
				JSON.stringify(harness.entries),
				/Local child: startup failed.*incomplete.*Android matrix/,
			);
		}
		assert.equal(probes, 0);
		assert.equal(harness.controller.snapshot.callbackSuspended, false);
		assert.equal(harness.triggeredTurns, variant === "alternative" ? 1 : 0);
		assert.doesNotMatch(
			JSON.stringify(harness.sent),
			/WATCHDOG_RECOVERY|retry the worker|publish the release/,
		);
	});

async function liveChild(
	t: import("node:test").TestContext,
	options?: Parameters<typeof createHarness>[0],
) {
	const dir = await mkdtemp(join(tmpdir(), "watchdog-direct-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const before = channel("child_process").hasSubscribers;
	let worker!: ReturnType<typeof spawn>;
	const fixture = await createChildCallbackHarness(dir, options, () => {
		worker = spawn(
			process.execPath,
			[
				"-e",
				"process.stdin.resume(); process.stdin.on('end', () => process.exit(1));",
			],
			{ stdio: ["pipe", "ignore", "ignore"] },
		);
		t.after(() => {
			worker.stdin?.end();
		});
		assert.ok(worker.pid);
		return worker.pid;
	});
	assert.equal(channel("child_process").hasSubscribers, before);
	const closed = once(worker, "close");
	await fixture.snapshot("running");
	return {
		...fixture,
		worker,
		async exit() {
			worker.stdin?.end();
			await closed;
			await new Promise<void>((resolve) => setImmediate(resolve));
		},
	};
}

test("paired launch failure and native delivery keep host outcomes independent of advice", async (t) => {
	let baseline: unknown;
	for (const mode of ["absent", "failed", "available"])
		await t.test(mode, async (sub) => {
			const inputs: unknown[] = [];
			const counts = spyOnAdvice(
				sub,
				mode === "absent"
					? undefined
					: (request) => {
							inputs.push(request.state);
							if (mode === "failed") throw new Error("offline");
							return classified("YES");
						},
			);
			const outcomes = [];
			for (const failed of [true, false]) {
				const {
					harness: h,
					events,
					status,
					snapshot,
					exit,
				} = await liveChild(sub);
				const hooks: unknown[] = [];
				events.on("pi:semantic-hook:v1", (event) => hooks.push(event));
				if (failed)
					await snapshot("failed", {
						error: "Subagent runner startup failed: secret",
					});
				await h.openDecision();
				await settleResponse(
					h,
					h.answerUnlock("Android prerequisite remains.", "WAIT_CALLBACK"),
				);
				assert.equal(
					h.privateDriver.children[1].prompts[0].includes("IMPORTANT:"),
					mode === "available",
				);
				await h.respondPrivate(auditReply("accept", "No independent work."));
				if (!failed) {
					await snapshot("complete");
					events.emit("subagent:async-complete", status);
					h.streaming = true;
					await h.fire("before_agent_start", {
						type: "before_agent_start",
						messageType: "custom",
						message: {
							customType: "subagent-notify",
							details: { runs: [{ runId: status.runId }] },
						},
					});
					await h.fire("agent_start", { type: "agent_start" });
					h.streaming = false;
					await settleOnly(h);
				}
				await exit();
				const state = h.controller.snapshot;
				assert.equal(state.locked, !failed);
				assert.equal(state.totalAttempt, failed ? 0 : 1);
				assert.equal(h.triggeredTurns, 0);
				outcomes.push({
					hooks,
					locked: state.locked,
					primary: state.primaryAttempt,
					total: state.totalAttempt,
					turns: h.triggeredTurns,
					messages: h.notifications,
					stops: h.entries
						.filter((e) => e.type === AI_UNLOCK_ENTRY_TYPE)
						.map((e) => (e.data as { reason: string }).reason),
				});
			}
			assert.equal(counts.calls, mode === "absent" ? 0 : 2);
			assert.doesNotMatch(
				JSON.stringify(inputs),
				/secret|Android prerequisite|parent-owner|startup failed|12345678|runner-instance|dependency_ref|\bD[0-9a-f]{8}-/,
			);
			baseline ??= outcomes;
			assert.deepEqual(outcomes, baseline);
		});
});

test("child identity, eligibility and review isolation survive correction and source changes", async (t) => {
	for (const fault of [
		"session",
		"owner",
		"call",
		"run",
		"instance",
		"unrelated task",
		"wrong receipt",
		"in review",
		"before commit",
	] as const) {
		const fence = createFenceHarness();
		const {
			harness: h,
			snapshot,
			status,
			events,
			exit,
		} = await liveChild(t, { processDomain: fence.domain });
		const mismatch = {
			session: { sessionId: "other" },
			owner: { completionOwnerId: "other" },
			call: { toolCallId: "other" },
			run: { runId: "other" },
		};
		if (
			fault === "session" ||
			fault === "owner" ||
			fault === "call" ||
			fault === "run"
		)
			await snapshot("failed", {
				...mismatch[fault],
				error: "Subagent runner startup failed: secret",
			});
		if (fault === "unrelated task")
			h.branch.push(userEntry("new", "Explain the test framework."));
		if (fault === "wrong receipt") h.branch.pop();
		await h.openDecision();
		const ref = dependencyRef(h.privateDriver, "child");
		if (fault === "unrelated task" || fault === "wrong receipt")
			assert.equal(ref, undefined);
		else assert.ok(ref);
		assert.doesNotMatch(
			h.privateDriver.children[0].prompts[0],
			/startup failed|secret/,
		);
		await h.respondPrivate(h.answerInvalid());
		assert.equal(dependencyRef(h.privateDriver, "child"), ref);
		await h.respondPrivate(
			h.answerRaw(stopClaim("JOB_BLOCKED", "Needs child.", ref)),
		);
		if (fault === "instance")
			await snapshot("running", {
				processTerminal: {
					version: 1,
					state: "pending",
					runId: status.runId,
					runnerProcessInstanceId: "replaced",
				},
			});
		if (fault === "in review") events.emit("subagent:async-complete", status);
		if (fault === "before commit") fence.deferConfirm();
		const response = h.respondPrivate(auditReply("accept", "Child required."));
		if (fault === "before commit") {
			await waitFor(() => fence.pendingConfirmCount() > 0, "no commit fence");
			await exit();
			fence.setDeferred(false);
			fence.resolvePendingConfirm(true);
		}
		await response;
		await waitFor(
			() => !h.controller.snapshot.locked,
			`expected pause for ${fault}`,
		);
		assert.equal(h.controller.snapshot.totalAttempt, 0, fault);
		assert.equal(h.triggeredTurns, 0, fault);
		assert.doesNotMatch(JSON.stringify(h.entries), /callback-suspended/);
		if (fault !== "before commit") await exit();
	}
});

for (const fault of [
	"before notice",
	"before start",
	"missing receipt",
	"late replacement",
] as const) {
	test(`native child delivery rejects a stale binding: ${fault}`, async (t) => {
		const {
			harness: h,
			status,
			snapshot,
			worker,
			exit,
		} = await liveChild(t, {
			config: { maxContinue: 1 },
		});
		const initialListeners = worker.listenerCount("close");
		await h.openDecision();
		await settleResponse(
			h,
			h.answerUnlock("Matrix requires Android.", "WAIT_CALLBACK"),
		);
		await h.respondPrivate(auditReply("accept", "No independent work."));
		assert.equal(h.controller.snapshot.callbackSuspended, true);
		if (fault === "late replacement") await exit();
		const replace = () =>
			snapshot("complete", {
				processTerminal: {
					version: 1,
					state: "observed",
					runId: status.runId,
					runnerProcessInstanceId: "replacement",
				},
			});
		if (fault === "before notice") await replace();
		else await snapshot("complete");
		h.streaming = true;
		await h.fire("before_agent_start", {
			type: "before_agent_start",
			messageType: "custom",
			message: {
				customType: "subagent-notify",
				details: { runs: [{ runId: status.runId }] },
			},
		});
		if (fault === "before start" || fault === "late replacement")
			await replace();
		if (fault === "missing receipt")
			h.branch.splice(
				h.branch.findIndex((entry) => entry.id === "launch-receipt"),
				1,
			);
		await h.fire("agent_start", { type: "agent_start" });
		h.streaming = false;
		await settleOnly(h);
		assert.equal(h.controller.snapshot.locked, false);
		assert.equal(h.controller.snapshot.callbackSuspended, false);
		assert.equal(h.controller.snapshot.primaryAttempt, 1);
		assert.equal(h.controller.snapshot.totalAttempt, 1);
		assert.equal(h.triggeredTurns, 0);
		if (fault !== "late replacement") {
			assert.equal(worker.listenerCount("close"), initialListeners);
			await exit();
		}
		assert.equal(worker.listenerCount("close"), 0);
		assert.equal(
			h.entries.filter((e) => JSON.stringify(e.data).includes("WAKE_FAILED"))
				.length,
			1,
		);
		assert.doesNotMatch(JSON.stringify(h.entries), /EXHAUSTED/);
	});
}

for (const mode of [
	"no proof",
	"failed startup",
	"native",
	"announced only",
	"lost route",
	"takeover",
	"demotion",
	"native error",
	"native abort",
	"exit before native",
	"late native success",
	"late native error",
	"display only",
	"busy",
	"manual",
	"tree",
	"shutdown",
] as const) {
	test(`owned local process: ${mode}`, async (t) => {
		const {
			harness: h,
			events,
			snapshot,
			status,
			worker,
			exit,
		} = await liveChild(t, {
			config: { maxContinue: 1 },
			hasUI: mode !== "demotion",
			nativeAbortGate: true,
		});
		const hooks: unknown[] = [];
		events.on("pi:semantic-hook:v1", (value) => hooks.push(value));
		await h.openDecision();
		await settleResponse(
			h,
			h.answerUnlock("Matrix requires Android.", "WAIT_CALLBACK"),
		);
		await h.respondPrivate(
			auditReply("accept", "All remaining work requires Android."),
		);
		assert.equal(h.controller.snapshot.callbackSuspended, true);
		assert.equal(h.controller.snapshot.locked, true);
		assert.equal(h.controller.snapshot.primaryAttempt, 1);
		assert.equal(h.controller.snapshot.totalAttempt, 1);
		assert.match(JSON.stringify(hooks), /WAIT_CALLBACK/);
		assert.equal(hooks.length, 1);
		const timerCount = h.clock.records.length;
		h.clock.advance(1000000);
		h.runtime.reconcileIdle();
		assert.equal(h.clock.records.length, timerCount);
		assert.equal(h.privateDriver.children.length, 2);
		const signal = { ...status, triggerTurn: true };
		const proof = {
			version: 1,
			runId: status.runId,
			runnerProcessInstanceId: "runner-instance",
			state: "observed",
		};
		events.emit("subagent:process-terminal", {
			...proof,
			runnerProcessInstanceId: "foreign",
		});
		events.emit("subagent:async-complete", {
			...signal,
			completionOwnerId: "foreign",
		});
		if (mode === "manual") await h.unlock();
		if (mode === "tree")
			await h.fire("session_tree", {
				type: "session_tree",
				oldLeafId: "launch-receipt",
				newLeafId: "other",
			});
		if (mode === "takeover")
			h.runtime.restartLockCycle(h.ctx, { userTakeover: true });
		if (mode === "demotion")
			assert.ok(
				h.hub.bind({
					instance: createHubAttachmentInstance(),
					sessionId: "other",
					hasUI: true,
				}).mainClaim,
			);
		if (mode === "shutdown") await h.runtime.shutdown();
		const boundary = h.entries.length;
		if (mode === "lost route") {
			const listener = worker.listeners("error").at(-1);
			assert.ok(listener);
			worker.off("error", listener);
			await new Promise<void>((resolve) => setImmediate(resolve));
			assert.equal(h.controller.snapshot.locked, false);
		}
		if (mode === "failed startup")
			await snapshot("failed", {
				error: "Subagent runner startup failed: secret",
			});
		if (mode === "busy") h.pendingMessages = true;
		if (mode === "exit before native") {
			h.pendingMessages = true;
			await exit();
			assert.equal(h.controller.snapshot.callbackSuspended, true);
			h.pendingMessages = false;
		}
		const late = mode === "late native success" || mode === "late native error";
		if (late) {
			await exit();
			assert.equal(h.controller.snapshot.locked, false);
			assert.equal(
				h.entries.slice(boundary).filter((e) => e.type === AI_UNLOCK_ENTRY_TYPE)
					.length,
				1,
			);
		}
		const native =
			late ||
			mode === "native" ||
			mode === "native error" ||
			mode === "native abort" ||
			mode === "exit before native";
		if (native || mode === "announced only" || mode === "display only") {
			await snapshot("complete");
			events.emit("subagent:async-complete", signal);
			const message = {
				role: "custom",
				customType: "subagent-notify",
				details: { runs: [{ runId: status.runId }] },
				content: "Child result",
				display: true,
			};
			if (mode !== "display only") {
				h.streaming = true;
				await h.fire("before_agent_start", {
					type: "before_agent_start",
					messageType: "custom",
					message,
				});
				if (mode !== "announced only")
					await h.fire("agent_start", { type: "agent_start" });
			}
			if (mode !== "announced only")
				await h.fire("message_start", { type: "message_start", message });
		}
		if (!late && mode !== "exit before native") await exit();
		if (mode === "announced only") {
			h.streaming = false;
			await settleOnly(h);
		}
		if (mode === "busy") {
			assert.equal(h.controller.snapshot.callbackSuspended, true);
			h.pendingMessages = false;
			await settleOnly(h);
		}
		if (mode !== "no proof") {
			events.emit("subagent:process-terminal", proof);
			events.emit("subagent:async-complete", signal);
		}
		await new Promise<void>((resolve) => setImmediate(resolve));
		assert.equal(h.triggeredTurns, 0);
		assert.equal(worker.listenerCount("close"), 0);
		if (["manual", "tree", "shutdown", "demotion", "takeover"].includes(mode)) {
			assert.equal(h.entries.length, boundary);
			return;
		}
		assert.equal(h.controller.snapshot.callbackSuspended, false);
		assert.equal(h.controller.snapshot.totalAttempt, 1);
		assert.equal(h.controller.snapshot.primaryAttempt, 1);
		if (native) {
			assert.equal(h.controller.snapshot.locked, true);
			h.streaming = false;
			const failed = mode === "native error" || mode === "late native error";
			if (failed || mode === "native abort") {
				h.branch.push({
					id: "parent-outcome",
					type: "message",
					message: {
						role: "assistant",
						content: [],
						stopReason: failed ? "error" : "aborted",
					},
				});
				await settleOnly(h);
				assert.equal(h.controller.snapshot.locked, false);
				assert.doesNotMatch(JSON.stringify(hooks), /EXHAUSTED/);
				assert.match(
					JSON.stringify(h.entries),
					failed ? /run ended in error/ : /run aborted/,
				);
				return;
			}
			await settleOnly(h);
			assert.match(JSON.stringify(hooks), /EXHAUSTED/);
			if (!late) assert.doesNotMatch(JSON.stringify(h.entries), /WAKE_FAILED/);
		} else {
			assert.equal(h.controller.snapshot.locked, false);
			const notice = h.entries
				.slice(boundary)
				.filter((entry) => entry.type === AI_UNLOCK_ENTRY_TYPE);
			assert.equal(notice.length, 1);
			assert.match(
				JSON.stringify(notice),
				mode === "failed startup" ? /startup failed/ : /incomplete/,
			);
			assert.doesNotMatch(JSON.stringify(notice), /secret/);
		}
	});
}

function createGitHubCallbackHarness(
	options?: Parameters<typeof createHarness>[0],
) {
	let finish!: (result: GitHubRunTerminal) => void;
	const completion = new Promise<GitHubRunTerminal>((resolve) => {
		finish = resolve;
	});
	const harness = createHarness({
		...options,
		watchGitHubRun: async (_pi, run) => ({
			kind: "watching",
			run,
			completion,
			cancel() {},
		}),
	});
	harness.branch.push(
		userEntry(
			"verify-callback",
			"Verify https://github.com/example/owned/actions/runs/2818 after it completes.",
		),
	);
	return Object.assign(harness, {
		completeTestWake: () =>
			finish({
				kind: "terminal",
				run: { repository: "example/owned", runId: "2818" },
				headSha: "a".repeat(40),
				conclusion: "success",
			}),
	});
}

async function beginVerifiedCallbackTurn(
	harness: ReturnType<typeof createGitHubCallbackHarness>,
): Promise<void> {
	harness.completeTestWake();
	await Promise.resolve();
	assert.equal(
		managedWakes(harness).length,
		1,
		"verified callback handoff was not sent",
	);
	await harness.fire("before_agent_start", {
		type: "before_agent_start",
		messageType: "custom",
		message: managedWakes(harness)[0].message,
	});
	harness.streaming = true;
	await harness.fire("agent_start", { type: "agent_start" });
}

test("WAIT_CALLBACK retains the lock, spends one unit, and stays quiet until callback work", async () => {
	const hooks: string[] = [];
	const harness = createGitHubCallbackHarness({
		config: {
			reasonTypes: ["JOB_DONE", "WAIT_USER", "JOB_BLOCKED", "WAIT_CALLBACK"],
		},
		onHook: (name) => hooks.push(name),
	});
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerUnlock("Waiting for CI.", "WAIT_CALLBACK"),
	);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(hooks.filter((name) => name === "user-ready").length, 1);
	const status = harness.entries.find(
		(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(
		(status?.data as { effect?: string } | undefined)?.effect,
		"callback-suspended",
	);
	// Same remove-only fold as an actual unlock: the exchange and its human-only
	// status leave model/summary input through the existing projection paths.
	const fold = parseDecisionFoldDetails(
		harness.sent.findLast(
			(entry) => entry.message.customType === DECISION_FOLD_MESSAGE_TYPE,
		)?.message.details,
	);
	assert.equal(fold?.outcome, "remove");
	assert.equal(fold?.watchdogOutcome, "unlock");
	assert.equal(fold?.replacement, undefined);
	assert.equal(
		harness.sent.some(
			(entry) => entry.message.customType === "pi-continue-watchdog:event",
		),
		false,
	);
	// Idle observations and elapsed time arm no inquiry fence or timer.
	await settleOnly(harness);
	const sentBefore = harness.sent.length;
	for (const record of harness.clock.records.filter((r) => !r.cleared)) {
		harness.clock.advance(record.delayMs);
		record.callback();
	}
	await settleOnly(harness);
	assert.equal(harness.sent.length, sentBefore);
	assert.equal(harness.controller.snapshot.decisionOpen, false);
	assert.equal(
		harness.clock.records.filter(
			(record) => !record.cleared && record.delayMs !== 10_000,
		).length,
		0,
	);
	assert.equal(
		harness.runtime.getTriggerStatus().blocker,
		"callback-suspended",
	);
	// A notice-only callback (displayed, no triggered turn) does not resume.
	const notice = {
		role: "custom",
		customType: "subagent-notify",
		content: [{ type: "text", text: "child finished" }],
		display: true,
		timestamp: Date.now(),
	};
	await harness.fire("message_start", {
		type: "message_start",
		message: notice,
	});
	await harness.fire("message_end", { type: "message_end", message: notice });
	harness.runtime.reconcileIdle();
	await settleOnly(harness);
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
	assert.equal(harness.sent.length, sentBefore);
	// Ordinary work from an unrelated plugin is not the registered wake.
	await harness.startUnrelatedRun();
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
	harness.streaming = false;
	await settleOnly(harness);
	await beginVerifiedCallbackTurn(harness);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 1);
	await harness.fire("agent_end", {
		type: "agent_end",
		messages: [assistant([text("read the child result")])],
	});
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(hooks.filter((name) => name === "user-ready").length, 1);
	// Allowance remains: settled callback work re-arms the ordinary idle fence.
	assert.equal(
		harness.runtime.getTriggerStatus().blocker === "callback-suspended",
		false,
	);
	const fence = harness.clock.records.findLast(
		(record) => record.delayMs === 10_000 && !record.cleared,
	);
	assert.ok(fence, "expected the ordinary idle fence after callback work");
});

async function suspendForCallback(harness: Harness): Promise<void> {
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerUnlock("Waiting for CI.", "WAIT_CALLBACK"),
	);
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
}

const CALLBACK_REASONS = {
	reasonTypes: ["JOB_DONE", "WAIT_USER", "JOB_BLOCKED", "WAIT_CALLBACK"],
};

test("private progress row retires WAIT_CALLBACK publication when ordinary work resumes", async () => {
	const hooks: string[] = [];
	const harness = createGitHubCallbackHarness({
		config: CALLBACK_REASONS,
		omitPersistedEntryTypes: ["pi-continue-watchdog:ai-unlock"],
		onHook: (name) => hooks.push(name),
	});
	await startIdle(harness);
	await harness.openDecision();
	const colors: string[] = [];
	const widget = mountStateStatusWidget(harness, {
		theme: {
			fg: (color, text) => {
				colors.push(color);
				return text;
			},
			bg: (color, text) => {
				colors.push(color);
				return text;
			},
		},
	});
	await settleResponse(
		harness,
		harness.answerUnlock("Waiting for the callback.", "WAIT_CALLBACK"),
	);
	assert.equal(harness.privateDriver.current?.settled, true);
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.match(widget.render(200).join(""), /publishing.*1\/3/);
	assert.deepEqual(colors.slice(-2).sort(), ["accent", "toolPendingBg"]);
	const sent = harness.sent.length;
	assert.equal(sent, 1, "only the remove-fold persisted; status is pending");
	assert.deepEqual(hooks, []);
	const tick = harness.clock.records.at(-1);
	assert.ok(tick);
	assert.equal(tick.delayMs, 1000);
	assert.equal(tick.cleared, false);

	await beginVerifiedCallbackTurn(harness);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.attempt, 1, "resume costs no unit");
	assert.match(widget.render(200).join(""), /running.*root/);
	assert.doesNotMatch(
		widget.render(200).join(""),
		/publishing|waiting for model/,
	);
	assert.equal(colors.at(-1), "dim");
	assert.equal(tick.cleared, true, "root work needs no private display tick");
	const requests = widget.renderRequests();
	const timers = harness.clock.records.length;
	tick.callback();
	assert.equal(widget.renderRequests(), requests);
	assert.equal(harness.clock.records.length, timers);

	harness.streaming = false;
	await settleOnly(harness);
	await settleOnly(harness);
	harness.runtime.reconcileIdle();
	assert.match(widget.render(200).join(""), /asking in 10s/);
	assert.doesNotMatch(widget.render(200).join(""), /publishing/);
	assert.ok(
		harness.clock.records.some(
			(record) => !record.cleared && record.delayMs === 10_000,
		),
		"ordinary idle fence remains armed",
	);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(
		harness.sent.length,
		sent + 1,
		"only the verified wake is added; retired publication is not replayed",
	);
	assert.deepEqual(hooks, [], "retired waiting signal is not emitted");
	assert.equal(harness.triggeredTurns, 1);
	assert.equal(harness.privateDriver.operations.length, 1);
	assert.equal(
		harness.entries.some(
			(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
		),
		false,
	);
});

test("manual unlock and actual ordinary work end callback suspension", async () => {
	const manual = createGitHubCallbackHarness({ config: CALLBACK_REASONS });
	await suspendForCallback(manual);
	await manual.unlock();
	assert.equal(manual.controller.snapshot.locked, false);
	assert.equal(manual.controller.snapshot.callbackSuspended, false);

	const human = createGitHubCallbackHarness({ config: CALLBACK_REASONS });
	await suspendForCallback(human);
	human.streaming = true;
	await human.fire("agent_start", { type: "agent_start" });
	await human.fire("message_start", {
		type: "message_start",
		message: { role: "user", content: "Do something else.", timestamp: 1 },
	});
	// Simulate the auto-lock owner's fresh-cycle action for genuine user text.
	human.runtime.restartLockCycle();
	assert.equal(human.controller.snapshot.locked, true);
	assert.equal(human.controller.snapshot.attempt, 0);
	assert.equal(human.controller.snapshot.callbackSuspended, false);
});

test("restart, shutdown, and history reopen never restore or signal a suspension", async () => {
	// A fresh lock cycle (session replacement / restart) clears suspension.
	const restarted = createGitHubCallbackHarness({ config: CALLBACK_REASONS });
	await suspendForCallback(restarted);
	restarted.runtime.restartLockCycle();
	assert.equal(restarted.controller.snapshot.callbackSuspended, false);
	assert.equal(restarted.controller.snapshot.attempt, 0);

	// Shutdown: late lifecycle events publish nothing and dispatch nothing.
	const hooks: string[] = [];
	const stopped = createGitHubCallbackHarness({
		config: CALLBACK_REASONS,
		onHook: (name) => hooks.push(name),
	});
	await suspendForCallback(stopped);
	const sentBefore = stopped.sent.length;
	const hooksBefore = hooks.length;
	await stopped.runtime.shutdown();
	await stopped.fire("agent_start", { type: "agent_start" });
	await settleOnly(stopped);
	assert.equal(stopped.sent.length, sentBefore);
	assert.equal(hooks.length, hooksBefore);

	// History reopen: the suspension record is audit only.
	const reopenedHooks: string[] = [];
	const reopened = createHarness({
		config: CALLBACK_REASONS,
		onHook: (name) => reopenedHooks.push(name),
	});
	reopened.branch.push(...stopped.branch);
	assert.ok(
		reopened.branch.some(
			(entry) =>
				(entry as { customType?: string; type?: string }).customType ===
					"pi-continue-watchdog:ai-unlock" ||
				(entry as { type?: string }).type === "pi-continue-watchdog:ai-unlock",
		),
		"history carries the callback-suspended record",
	);
	await startIdle(reopened);
	await settleOnly(reopened);
	assert.equal(reopened.controller.snapshot.locked, false);
	assert.equal(reopened.controller.snapshot.callbackSuspended, false);
	assert.equal(reopened.controller.snapshot.attempt, 0);
	assert.deepEqual(reopenedHooks, []);
});

test("callback work before private candidate publication retires waiting signal and charge", async () => {
	const hooks: string[] = [];
	const fence = createFenceHarness();
	const harness = createHarness({
		config: CALLBACK_REASONS,
		processDomain: fence.domain,
		onHook: (name) => hooks.push(name),
	});
	await startIdle(harness);
	await harness.openDecision();
	fence.deferConfirm();
	harness.privateDriver.respond(
		harness.answerUnlock("Waiting.", "WAIT_CALLBACK"),
	);
	await waitFor(
		() => fence.pendingConfirmCount() === 1,
		"callback candidate never reached finalization fence",
	);
	assert.equal((await harness.privateDriver.current?.result)?.kind, "decision");
	await harness.startUnrelatedRun({
		role: "user",
		content: [text("New intercom message above.")],
		timestamp: 1,
	});
	fence.resolvePendingConfirm(true);
	await settlePrivateDecision(harness.privateDriver);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	harness.streaming = false;
	await settleOnly(harness);
	assert.equal(hooks.includes("user-ready"), false);
	assert.equal(harness.controller.snapshot.callbackSuspended, false);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, true);
});

test("AI unlock status-entry publication failures keep the unlock without fallback or premature hook", async () => {
	for (const fault of ["absent", "unreadable", "throws"] as const) {
		const hooks: string[] = [];
		let statusUnreadable = false;
		const harness = createHarness({
			hasUI: false,
			onHook: (name) => hooks.push(name),
			onAppend(type) {
				if (fault === "unreadable" && type === "pi-continue-watchdog:ai-unlock")
					statusUnreadable = true;
			},
			onReadBranch() {
				if (statusUnreadable) throw new Error("branch read failed");
			},
			// Sabotage only the quiet status entry: the remove-only fold still
			// persists, so exactly the second artifact is unconfirmed.
			...(fault === "absent"
				? { omitPersistedEntryTypes: ["pi-continue-watchdog:ai-unlock"] }
				: {}),
			...(fault === "throws"
				? { appendThrows: "pi-continue-watchdog:ai-unlock" }
				: {}),
		});
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(harness, harness.answerUnlock());
		const label = `status/${fault}`;

		// The unlock itself is committed and never relocks.
		assert.equal(harness.controller.snapshot.locked, false, label);
		// No model-bound fallback unlock body was published.
		assert.equal(
			harness.sent.some(
				(entry) =>
					entry.message.customType === "pi-continue-watchdog:event" &&
					(entry.message.details as { kind?: string } | undefined)?.kind ===
						"unlock",
			),
			false,
			label,
		);
		// The terminal hook stays gated behind the confirmed status receipt.
		assert.equal(hooks.includes("user-ready"), false, label);

		// A throwing append is retried on later confirmations by the same
		// retained-intent path proven by the unreadable branch; both stay gated
		// behind a confirmed new-branch-entry receipt.
		// Confirmed-absence and unreadable receipts retain the pending intent
		// without duplicate sends; a later healthy confirmation completes it.
		if (fault === "absent" || fault === "unreadable") {
			const before = harness.sent.length;
			if (fault === "unreadable") statusUnreadable = false;
			await settleOnly(harness);
			// Absent stays absent in this harness (append still suppressed), so
			// its intent remains pending with no duplicate fold sends.
			if (fault === "absent") {
				assert.equal(harness.sent.length, before, label);
				assert.equal(hooks.includes("user-ready"), false, label);
			} else {
				const statusCount = harness.entries.filter(
					(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
				).length;
				assert.equal(statusCount, 1, label);
				assert.equal(
					hooks.filter((name) => name === "user-ready").length,
					1,
					label,
				);
			}
		}
	}
});

test("callback status publication failures keep the charged suspension without fallback or premature hook", async () => {
	for (const fault of ["absent", "unreadable", "throws", "busy"] as const) {
		const hooks: string[] = [];
		let statusUnreadable = false;
		const harness = createGitHubCallbackHarness({
			hasUI: false,
			config: CALLBACK_REASONS,
			onHook: (name) => hooks.push(name),
			onAppend(type) {
				if (fault === "unreadable" && type === "pi-continue-watchdog:ai-unlock")
					statusUnreadable = true;
			},
			onReadBranch() {
				if (statusUnreadable) throw new Error("branch read failed");
			},
			...(fault === "absent"
				? { omitPersistedEntryTypes: ["pi-continue-watchdog:ai-unlock"] }
				: {}),
			...(fault === "throws"
				? { appendThrows: "pi-continue-watchdog:ai-unlock" }
				: {}),
		});
		await startIdle(harness);
		await harness.openDecision();
		// Aggregate busy: an observable child stays busy across publication.
		let child: HubAttachment | null = null;
		await settleResponse(harness, {
			...harness.answerUnlock("Waiting for the child.", "WAIT_CALLBACK"),
			effect() {
				if (fault === "busy")
					child = harness.hub.bind({
						instance: createHubAttachmentInstance(),
						sessionId: "busy-child",
						hasUI: false,
						initialBusy: true,
					}).attachment;
			},
		});
		const label = `callback-status/${fault}`;
		if (child !== null) {
			// Busy before the guarded commit defers the result: no charge/signal.
			assert.equal(harness.controller.snapshot.locked, true, label);
			assert.equal(harness.controller.snapshot.callbackSuspended, false, label);
			assert.equal(harness.controller.snapshot.attempt, 0, label);
			assert.equal(hooks.includes("user-ready"), false, label);
			harness.hub.markIdle(child);
			await settleOnly(harness);
			assert.equal(harness.controller.snapshot.attempt, 0, label);
			assert.equal(harness.controller.snapshot.callbackSuspended, false, label);
			assert.equal(hooks.includes("user-ready"), false, label);
			assert.ok(
				harness.clock.records.some(
					(record) => record.delayMs === 10_000 && !record.cleared,
				),
				"deferred result re-arms the ordinary idle fence",
			);
			continue;
		}
		assert.equal(harness.controller.snapshot.locked, true, label);
		assert.equal(harness.controller.snapshot.callbackSuspended, true, label);
		assert.equal(harness.controller.snapshot.attempt, 1, label);
		assert.equal(
			harness.sent.some(
				(entry) => entry.message.customType === "pi-continue-watchdog:event",
			),
			false,
			label,
		);
		assert.equal(hooks.includes("user-ready"), false, label);
		// Repeated confirmations never refund or charge again.
		if (fault === "unreadable") statusUnreadable = false;
		await settleOnly(harness);
		await settleOnly(harness);
		assert.equal(harness.controller.snapshot.attempt, 1, label);
		assert.equal(harness.controller.snapshot.callbackSuspended, true, label);
		const signals = hooks.filter((name) => name === "user-ready").length;
		assert.equal(signals, fault === "unreadable" ? 1 : 0, label);
	}
});

test("aggregate busy after an accepted callback suspension defers only its signal", async () => {
	const hooks: string[] = [];
	let harnessRef: Harness | null = null;
	let child: HubAttachment | null = null;
	const harness = createGitHubCallbackHarness({
		config: CALLBACK_REASONS,
		onHook: (name) => hooks.push(name),
		// The quiet status append happens after the guarded commit; a child
		// becoming busy there races the status/hook confirmation.
		onAppend(type) {
			if (type !== "pi-continue-watchdog:ai-unlock" || child !== null) return;
			assert.ok(harnessRef);
			child = harnessRef.hub.bind({
				instance: createHubAttachmentInstance(),
				sessionId: "late-busy-child",
				hasUI: false,
				initialBusy: true,
			}).attachment;
		},
	});
	harnessRef = harness;
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerUnlock("Waiting for the child.", "WAIT_CALLBACK"),
	);
	assert.ok(child, "busy child bound after commit");
	assert.equal(harness.controller.snapshot.locked, true);
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(hooks.includes("user-ready"), false);
	harness.hub.markIdle(child);
	await new Promise<void>((resolve) => setImmediate(resolve));
	await settleOnly(harness);
	await settleOnly(harness);
	assert.equal(hooks.filter((name) => name === "user-ready").length, 1);
	assert.equal(harness.controller.snapshot.attempt, 1);
	assert.equal(harness.controller.snapshot.callbackSuspended, true);
});

test("UI-only status publication resists synchronous same-idle reentry", async () => {
	// R3 regression: appendEntry can reenter terminal confirmation
	// synchronously (for example a hub state report triggered while the
	// status append is still in flight). The in-flight guard must hold the
	// reentry off so exactly one status entry is appended for the outcome.
	let harnessRef: Harness;
	let entered = false;
	const hooks: string[] = [];
	const harness = createHarness({
		hasUI: true,
		onHook: (name) => hooks.push(name),
		onAppend(type) {
			if (type === "pi-continue-watchdog:ai-unlock" && !entered) {
				entered = true;
				harnessRef.hub.bind({
					instance: createHubAttachmentInstance(),
					sessionId: "reentrant-child",
					hasUI: false,
					initialBusy: false,
				});
			}
		},
	});
	harnessRef = harness;
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerUnlock());

	const statuses = harness.entries.filter(
		(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(entered, true, "the reentry path actually executed");
	assert.equal(statuses.length, 1, "one status despite synchronous reentry");
	assert.deepEqual(statuses, [
		{
			type: "pi-continue-watchdog:ai-unlock",
			data: {
				reasonType: "JOB_DONE",
				reason: "All requested work is complete.",
				exchangeId: "exchange-1",
				cycleId: 1,
			},
		},
	]);
	// At most one user-ready hook fires for the single outcome.
	assert.ok(
		hooks.filter((name) => name.includes("user")).length <= 1,
		"at most one user-ready hook",
	);
	assert.equal(harness.controller.snapshot.locked, false);
});

test("host reason policy preserves family, custom identity and incomplete pauses", async () => {
	for (const [reasonTypes, expected] of [
		[["job_DONE", "Job_Blocked"], "JOB_BLOCKED"],
		[["NeedReview", "shipped"], "NEEDREVIEW"],
		[["ß"], "SS"],
		[["JOB_DONE"], "CONFIGURATION"],
	] as const) {
		const hooks: string[] = [];
		const h = createHarness({
			config: { reasonTypes, continueReasonTypes: ["WAIT_CALLBACK"] },
			onHook: (name) => hooks.push(name),
			watchGitHubRun: async () =>
				assert.fail("disabled callback must not probe"),
		});
		h.branch.push(
			userEntry(
				"scope",
				"Verify https://github.com/example/owned/actions/runs/1482",
			),
		);
		await startIdle(h);
		await h.openDecision();
		await settleResponse(
			h,
			h.answerUnlock("Matrix needs CI.", "WAIT_CALLBACK"),
		);
		await settleOnly(h);
		const stops = h.entries.filter((e) => e.type === AI_UNLOCK_ENTRY_TYPE);
		assert.equal(stops.length, 1);
		assert.equal(
			(stops[0].data as { reasonType: string }).reasonType,
			expected,
		);
		assert.match(JSON.stringify(stops[0].data), /paused-unlocked/);
		assert.equal(h.controller.snapshot.locked, false);
		assert.equal(h.controller.snapshot.totalAttempt, 0);
		assert.equal(h.privateDriver.children[0].prompts.length, 1);
		assert.equal(h.triggeredTurns, 0);
		if (expected === "CONFIGURATION") assert.ok(!hooks.includes("user-ready"));
	}
	const progress = createHarness({
		config: { continueReasonTypes: ["CheckAgain"] },
	});
	await startIdle(progress);
	await progress.openDecision();
	await settleResponse(progress, progress.answerContinue());
	assert.match(JSON.stringify(progress.sent), /CHECKAGAIN/);
});

test("verified terminal CI uses the configured progress family in the ordinary hook", async () => {
	const events = createEventBus();
	const hooks: unknown[] = [];
	events.on("pi:semantic-hook:v1", (value) => hooks.push(value));
	const h = createHarness({
		events,
		config: {
			reasonTypes: ["wait_callback"],
			continueReasonTypes: ["CheckAgain"],
		},
		watchGitHubRun: async (_pi, run) => ({
			kind: "terminal",
			run,
			headSha: "a".repeat(40),
			conclusion: "success",
		}),
	});
	h.branch.push(
		userEntry(
			"scope",
			"Verify https://github.com/example/owned/actions/runs/1482",
		),
	);
	await startIdle(h);
	await h.openDecision();
	await settleResponse(h, h.answerUnlock("Matrix needs CI.", "WAIT_CALLBACK"));
	assert.equal(h.triggeredTurns, 1);
	assert.equal(h.controller.snapshot.callbackSuspended, false);
	assert.match(
		JSON.stringify(h.sent),
		/CHECKAGAIN.*does not authorize publication/,
	);
	assert.deepEqual(hooks, []);
	await observeContinuationStart(h);
	h.streaming = false;
	await settleOnly(h);
	assert.match(
		JSON.stringify(hooks),
		/watchdog-continued.*REASON_TYPE.*CHECKAGAIN.*REASON.*Verify remaining/,
	);
});

test("policy removed during registration cancels the provisional route without charging", async () => {
	const reasonTypes = ["JOB_DONE", "wait_callback"];
	let cancelled = 0;
	const h = createHarness({
		config: { reasonTypes },
		watchGitHubRun: async (_pi, run) => {
			reasonTypes.pop();
			return {
				kind: "watching",
				run,
				completion: new Promise<GitHubRunTerminal>(() => {}),
				cancel() {
					cancelled++;
				},
			};
		},
	});
	h.branch.push(
		userEntry(
			"scope",
			"Verify https://github.com/example/owned/actions/runs/1482",
		),
	);
	await startIdle(h);
	await h.openDecision();
	await settleResponse(h, h.answerUnlock("Matrix needs CI.", "WAIT_CALLBACK"));
	assert.equal(cancelled, 1);
	assert.equal(h.controller.snapshot.totalAttempt, 0);
	assert.equal(h.controller.snapshot.locked, false);
	assert.match(
		JSON.stringify(h.entries),
		/CONFIGURATION.*configured reason policy changed/,
	);
	assert.equal(h.triggeredTurns, 0);
});

test("private file prompts omit configured reasons and the host maps the result", async () => {
	const harness = createHarness({
		config: {
			reasonTypes: ["NeedReview", "shipped"],
			continueReasonTypes: ["verifying", "NeedReview"],
		},
	});
	await startIdle(harness);
	await harness.openDecision();
	const prompt = harness.privateDriver.children[0]?.prompts[0] ?? "";
	assert.doesNotMatch(prompt, /NeedReview|shipped|verifying/);
	assert.match(prompt, /BLOCKED/);
	assert.deepEqual(harness.registeredTools, []);
	await settleResponse(
		harness,
		harness.answerRaw({
			action: "unlock",
			reason_type: "JOB_DONE",
			reason_content: "Old payload.",
		}),
	);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.equal(harness.controller.snapshot.locked, true);
	await settleResponse(
		harness,
		harness.answerUnlock("PR ready.", "needreview"),
	);
	assert.equal(harness.controller.snapshot.locked, false);
	const status = harness.entries.find(
		(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(
		(status?.data as { reasonType?: string } | undefined)?.reasonType,
		"NEEDREVIEW",
	);
	assert.deepEqual(harness.registeredTools, []);
});

test("private decision phases never register public tools and use distinct owned files", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerContinue());
	await harness.openDecision();
	await settleResponse(harness, harness.answerUnlock());
	assert.deepEqual(harness.registeredTools, []);
	assert.deepEqual(harness.decisionToolDefinitions, []);
	assert.equal(harness.privateDriver.children.length, 2);
	assert.notEqual(
		harness.privateDriver.children[0]?.sessionId,
		harness.privateDriver.children[1]?.sessionId,
	);
	assert.notEqual(
		harness.privateDriver.forkInputs[0]?.resultFile,
		harness.privateDriver.forkInputs[1]?.resultFile,
	);
});

test("changed effective constraints reload on ownership reclaim without public declaration", async () => {
	// Main-handoff reload changes file policy, never public tool registry.
	const hub = createObservableAgentHub();
	const clock = new FakeClock();
	const handlers = new Map<string, Handler[]>();
	const holder = {
		controller: null as ReturnType<typeof createLockDecisionController> | null,
	};
	const registered: unknown[] = [];
	const configs = [
		{
			idleDelaySeconds: 3,
			maxContinue: 3,
			decisionPrompt: "Decide now.",
			continuePrompt: "Continue compactly.",
			reasonTypes: ["JOB_DONE"],
			continueReasonTypes: ["WORK_REMAINS"],
			unlockShortcut: "alt+u" as const,
			unlockReviewEnabled: false,
			decisionThinkingCap: "medium" as const,
			decisionThinkingCapExclude: [],
		},
		{
			idleDelaySeconds: 3,
			maxContinue: 3,
			decisionPrompt: "Decide now.",
			continuePrompt: "Continue compactly.",
			reasonTypes: ["NeedReview"],
			continueReasonTypes: ["verifying"],
			unlockShortcut: "alt+u" as const,
			unlockReviewEnabled: false,
			decisionThinkingCap: "medium" as const,
			decisionThinkingCapExclude: [],
		},
	];
	let loadCount = 0;
	const instance = createHubAttachmentInstance();
	const runtime = createDecisionRuntime({
		pi: {
			on(event: string, handler: Handler): void {
				const list = handlers.get(event) ?? [];
				list.push(handler);
				handlers.set(event, list);
			},
			sendMessage(): void {},
			appendEntry(): void {},
			registerTool(definition: { readonly name: string }): void {
				registered.push(definition);
			},
		} as unknown as ExtensionAPI,
		hub,
		attachmentInstance: instance,
		controllerHolder: holder,
		clock,
		loadConfig: async () => ({
			config: configs[Math.min(loadCount++, configs.length - 1)],
			diagnostics: [],
		}),
	});
	runtime.registerLifecycle();
	const ctx = {
		hasUI: false,
		cwd: "/project",
		isIdle: () => true,
		isProjectTrusted: () => true,
		sessionManager: { getSessionId: () => "main" },
		ui: { notify(): void {} },
	} as unknown as ExtensionContext;
	for (const handler of handlers.get("session_start") ?? []) {
		await handler({ type: "session_start" } as never, ctx);
	}
	assert.equal(registered.length, 0);
	assert.deepEqual(runtime.config.reasonTypes, ["JOB_DONE"]);

	// A UI usurper demotes the attachment; a same-runtime reclaim loads a new
	// lifecycle config and refreshes only the same named declaration.
	const usurper = hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "usurper",
		hasUI: true,
	});
	assert.ok(usurper.mainClaim);
	hub.detach(usurper.attachment);
	// The runtime's own attachment identity was bound at session_start; a
	// probe bind on the same instance returns it unchanged.
	const attachment = hub.bind({
		instance,
		sessionId: "main",
		hasUI: true,
	}).attachment;
	hub.reclaimMain(attachment);
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(registered.length, 0);
	assert.deepEqual(runtime.config.reasonTypes, ["NeedReview"]);
	assert.deepEqual(runtime.config.continueReasonTypes, ["verifying"]);

	// A second demote/reclaim cycle loads the same config a third time — equal
	// effective constraints emit no further registration.
	const usurper2 = hub.bind({
		instance: createHubAttachmentInstance(),
		sessionId: "usurper-2",
		hasUI: true,
	});
	assert.ok(usurper2.mainClaim);
	hub.detach(usurper2.attachment);
	hub.reclaimMain(attachment);
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(
		registered.length,
		0,
		"constraint reload never registers public tools",
	);
	runtime.shutdown();
});

test("private runtime leaves foreign cw and disabled tool membership untouched", async () => {
	const harness = createHarness();
	const foreign = { name: "cw", execute: () => "foreign" };
	const definitions = harness.decisionToolDefinitions;
	definitions.push(foreign);
	assert.deepEqual(harness.activeTools, ["read"]);
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(harness, harness.answerUnlock());
	assert.deepEqual(harness.registeredTools, []);
	assert.deepEqual(definitions, [foreign]);
	assert.equal(foreign.execute(), "foreign");
	assert.deepEqual(
		harness.activeTools,
		["read"],
		"disabled foreign cw must stay disabled",
	);
});

test("invalid private singleton JSON payload records one safe format error", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw({
			reason_type: "JOB_DONE",
			reason_content: "No action.",
		}),
	);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.equal(harness.controller.snapshot.attempt, 0);
	assert.equal(harness.controller.snapshot.locked, true);
	const audit = harness.entries.findLast(
		(entry) => entry.type === "pi-continue-watchdog:private-response",
	);
	assert.equal(
		(audit?.data as { outcome?: { kind?: string } })?.outcome?.kind,
		"invalid",
	);
	assert.equal(JSON.stringify(audit).includes("No action."), false);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
	assert.equal(harness.sent.length, 0);
});

test("invalid private action enum counts one response with only explicit correction", async () => {
	for (const action of ["bogus", "wait"]) {
		const harness = createHarness();
		await startIdle(harness);
		await harness.openDecision();
		await settleResponse(
			harness,
			harness.answerRaw({
				action,
				reason_type: "JOB_DONE",
				reason_content: "x",
			}),
		);
		assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
		assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
		assert.equal(harness.controller.snapshot.attempt, 0);
		assert.equal(harness.sent.length, 0);
	}
});

test("compatible mixed-case JSON input keeps preparation and accepted normalization", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	const args = {
		action: " UNLOCK ",
		reason_type: " job_done ",
		reason_content: " All done. ",
	};
	assert.deepEqual(
		prepareDecisionArguments(
			args,
			harness.config.reasonTypes,
			harness.config.continueReasonTypes,
		),
		{ action: "unlock", reason_type: "JOB_DONE", reason_content: "All done." },
	);
	await settleResponse(
		harness,
		harness.answerRaw({
			action: " Done ",
			reason_content: args.reason_content,
		}),
	);
	assert.equal(harness.controller.snapshot.locked, false);
	const status = harness.entries.find(
		(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
	);
	assert.equal(
		(status?.data as { reason?: string } | undefined)?.reason,
		"All done.",
	);
	assert.equal(
		(status?.data as { reasonType?: string } | undefined)?.reasonType,
		"JOB_DONE",
	);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 1);
});

test("valid private correction after invalid payload executes once in same child", async () => {
	const harness = createHarness();
	await startIdle(harness);
	await harness.openDecision();
	await settleResponse(
		harness,
		harness.answerRaw({
			action: "bogus",
			reason_type: "JOB_DONE",
			reason_content: "x",
		}),
	);
	assert.equal(harness.controller.snapshot.invalidDecisionAttempts, 1);
	assert.equal(
		harness.privateDriver.current?.settled,
		false,
		"invalid candidate cannot settle the outer handoff",
	);
	assert.match(
		harness.privateDriver.children[0]?.prompts[1] ?? "",
		/previous decision result failed validation/,
	);
	assert.match(
		harness.privateDriver.children[0]?.prompts[1] ?? "",
		/Invalid action\.[\s\S]*DONE[\s\S]*CONTINUE[\s\S]*BLOCKED/,
	);
	await settleResponse(harness, harness.answerUnlock());
	assert.equal(
		harness.privateDriver.operations.length,
		1,
		"one outer terminal operation",
	);
	assert.equal(harness.controller.snapshot.locked, false);
	assert.equal(harness.privateDriver.children.length, 1);
	assert.equal(harness.privateDriver.children[0]?.prompts.length, 2);
	assert.deepEqual(harness.privateDriver.children[0]?.fileStates, ["{}", "{}"]);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:private-response",
		).length,
		2,
	);
	assert.equal(
		harness.entries.filter(
			(entry) => entry.type === "pi-continue-watchdog:ai-unlock",
		).length,
		1,
	);
	assert.equal(harness.triggeredTurns, 0);
});
