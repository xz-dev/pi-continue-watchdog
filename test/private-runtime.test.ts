import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";

import {
	type AssistantMessage,
	type Context,
	createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import {
	type AgentSession,
	createAgentSession,
	createWriteTool,
	DefaultResourceLoader,
	type ExtensionAPI,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import {
	createWatchdogRuntime,
	type WatchdogForkInput,
	type WatchdogRuntime,
} from "private-inquiry-subagents-runtime/watchdog-runtime";
import { Type } from "typebox";
import { BUILT_IN_CONFIG, capThinkingLevel } from "../src/config.js";
import {
	DECISION_MESSAGE_TYPE,
	foldDecisionContext,
} from "../src/context-fold.js";
import { buildDecisionFileReaskPrompt } from "../src/decision-protocol.js";
import { runPrivateDecision } from "../src/private-decision.js";

function usage() {
	return {
		input: 1,
		output: 1,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 2,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

type FixtureReply =
	| AssistantMessage["content"]
	| { readonly providerError: string };

async function createFixture(
	t: TestContext,
	reply?: (request: number, resultFile: string) => FixtureReply,
	{ inheritToolState = true } = {},
) {
	const root = await mkdtemp(
		join(
			process.platform === "win32" ? tmpdir() : "/var/tmp",
			"watchdog-private-runtime-",
		),
	);
	let parent: AgentSession | undefined;
	let runtime: ReturnType<typeof createWatchdogRuntime> | undefined;
	t.after(async () => {
		await runtime?.dispose();
		parent?.dispose();
		await rm(root, { recursive: true, force: true });
	});
	const agentDir = join(root, "parent-agent");
	const childAgentDir = join(root, "private-agent");
	await Promise.all([mkdir(agentDir), mkdir(childAgentDir)]);
	const resultFile = join(childAgentDir, "decision.json");
	await writeFile(resultFile, "{}", { mode: 0o600 });
	const requests: unknown[][] = [];
	const contexts: Context[] = [];
	const reasoning: unknown[] = [];
	const modelRuntime = await ModelRuntime.create({ modelsPath: null });
	modelRuntime.registerProvider("watchdog-test", {
		baseUrl: "http://127.0.0.1:1",
		apiKey: "unused-local-test-key",
		api: "openai-completions",
		streamSimple: reply
			? (model, context, options) => {
					reasoning.push(options?.reasoning);
					requests.push(JSON.parse(JSON.stringify(context.messages)));
					contexts.push(JSON.parse(JSON.stringify(context)));
					const outcome = reply(requests.length, resultFile);
					const providerError = Array.isArray(outcome)
						? undefined
						: outcome.providerError;
					const content = Array.isArray(outcome) ? outcome : [];
					const finish = content.some((block) => block.type === "toolCall")
						? "toolUse"
						: "stop";
					const message: AssistantMessage = {
						role: "assistant",
						content,
						stopReason: providerError === undefined ? finish : "error",
						provider: model.provider,
						api: model.api,
						model: model.id,
						timestamp: Date.now(),
						usage: { ...usage(), input: 8000, totalTokens: 8001 },
						...(providerError === undefined
							? {}
							: { errorMessage: providerError }),
					};
					const stream = createAssistantMessageEventStream();
					queueMicrotask(() => {
						stream.push({
							type: "start",
							partial: { ...message, content: [] },
						});
						if (providerError === undefined) {
							stream.push({
								type: "done",
								reason: finish,
								message,
							});
						} else {
							stream.push({ type: "error", reason: "error", error: message });
						}
					});
					return stream;
				}
			: undefined,
		models: [
			{
				id: "local",
				name: "Local fixture",
				reasoning: true,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 8192,
				maxTokens: 1024,
			},
		],
	});
	const model = modelRuntime.getModel("watchdog-test", "local");
	assert.ok(model);
	const settingsManager = SettingsManager.inMemory();
	let parentApi: ExtensionAPI | undefined;
	const loader = new DefaultResourceLoader({
		cwd: root,
		agentDir,
		settingsManager,
		noExtensions: true,
		noSkills: true,
		noContextFiles: true,
		noPromptTemplates: true,
		noThemes: true,
		extensionFactories: [
			(pi) => {
				parentApi = pi;
				pi.registerTool({
					name: "cw",
					label: "Foreign cw",
					description: "Owned by a different extension",
					parameters: Type.Object({}),
					async execute() {
						return {
							content: [{ type: "text", text: "foreign" }],
							details: {},
						};
					},
				});
			},
		],
	});
	await loader.reload();
	const manager = SessionManager.create(root, join(root, "sessions"));
	const created = await createAgentSession({
		cwd: root,
		agentDir,
		modelRuntime,
		model,
		settingsManager,
		resourceLoader: loader,
		sessionManager: manager,
		tools: ["write"],
	});
	parent = created.session;
	await parent.bindExtensions({ mode: "print" });
	assert.ok(parentApi);
	const parentTools = parentApi.getAllTools();
	const timestamp = Date.now() - 1000;
	manager.appendMessage({
		role: "system",
		content: "Parent instructions",
		toolsAdded: inheritToolState ? [createWriteTool(root)] : [],
		timestamp,
	});
	manager.appendMessage({
		role: "user",
		content: "Already authorized work",
		timestamp,
	});
	manager.appendMessage({
		role: "assistant",
		content: [{ type: "text", text: "Existing delivery" }],
		provider: model.provider,
		api: model.api,
		model: model.id,
		timestamp,
		stopReason: "stop",
		usage: usage(),
	});
	runtime = createWatchdogRuntime();
	const privateRuntime = runtime;
	return {
		root,
		parent,
		parentApi,
		parentTools,
		manager,
		modelRuntime,
		model,
		resultFile,
		requests,
		contexts,
		reasoning,
		runtime: privateRuntime,
		fork: (overrides?: Partial<WatchdogForkInput>) =>
			privateRuntime.fork({
				parent: manager,
				parentProviderRegistry: modelRuntime,
				cwd: root,
				agentDir: childAgentDir,
				resultFile,
				model: `${model.provider}/${model.id}:${capThinkingLevel(created.session.thinkingLevel, BUILT_IN_CONFIG.decisionThinkingCap)}`,
				retryPolicy: "disabled",
				...overrides,
			}),
	};
}

test("private full fork owns a separate session without registering parent tools", {
	timeout: 15_000,
}, async (t) => {
	const fixture = await createFixture(t);
	const child = await fixture.fork();
	assert.notEqual(child.sessionId, fixture.parent.sessionId);
	assert.equal(child.modelId, "watchdog-test/local");
	assert.equal(child.inheritedProvider, "watchdog-test");
	assert.ok(
		child.messages.some(
			(message) =>
				message.role === "user" &&
				message.content === "Already authorized work",
		),
	);
	assert.deepEqual(fixture.parentApi.getAllTools(), fixture.parentTools);
	const metadata = JSON.parse(
		await readFile(
			new URL(
				"../node_modules/private-inquiry-subagents-runtime/package.json",
				import.meta.url,
			),
			"utf8",
		),
	);
	assert.deepEqual(Object.keys(metadata.exports), ["./watchdog-runtime"]);
	assert.equal(metadata.pi, undefined);
	await child.dispose();
	await child.dispose();
	await fixture.runtime.dispose();
});

test("full effective fork keeps native compaction, exclusions, legacy folds and capped thinking", {
	timeout: 15_000,
}, async (t) => {
	const fixture = await createFixture(t, () => [
		{ type: "text", text: "Private response." },
	]);
	const { manager, parent } = fixture;
	parent.settingsManager.setDefaultModel("different-default");
	parent.setThinkingLevel("high");
	assert.equal(parent.thinkingLevel, "high");
	const kept = manager.appendMessage({
		role: "user",
		content: "Retained active anchor",
		timestamp: 1,
	});
	manager.appendMessage({
		role: "user",
		content: "SIBLING_MUST_NOT_RETURN",
		timestamp: 2,
	});
	manager.branch(kept);
	manager.appendCompaction(
		"Retained native summary of earlier work",
		kept,
		4000,
	);
	manager.appendMessage({
		role: "bashExecution",
		command: "EXCLUDED_COMMAND",
		output: "EXCLUDED_OUTPUT",
		exitCode: 0,
		cancelled: false,
		truncated: false,
		excludeFromContext: true,
		timestamp: 3,
	});
	const legacy = {
		version: 1,
		namespace: "pi-continue-watchdog",
		inquiryId: "legacy-private",
		attempt: 1,
	};
	manager.appendCustomMessageEntry(
		DECISION_MESSAGE_TYPE,
		"OLD_PRIVATE_INQUIRY",
		false,
		legacy,
	);
	manager.appendCustomMessageEntry(
		"pi-continue-watchdog:inquiry-fold",
		"",
		false,
		{ ...legacy, outcome: "remove", watchdogOutcome: "unlock" },
	);
	const leaf = manager.getLeafId();
	const child = await fixture.fork({ projectContext: foldDecisionContext });
	assert.equal(
		child.modelId,
		"watchdog-test/local",
		"active model, not configured default",
	);
	await child.prompt("DECISION_SUPPLEMENT_AFTER_INHERITED_CONTEXT");
	assert.equal(fixture.contexts.length, 1);
	const request = JSON.stringify(fixture.contexts[0]);
	assert.match(request, /Retained native summary/);
	assert.match(request, /Retained active anchor/);
	assert.match(request, /Parent instructions/);
	assert.doesNotMatch(
		request,
		/Already authorized work|Existing delivery|SIBLING_MUST_NOT_RETURN|EXCLUDED_COMMAND|EXCLUDED_OUTPUT|OLD_PRIVATE_INQUIRY/,
	);
	assert.ok(
		request.indexOf("Retained active anchor") <
			request.indexOf("DECISION_SUPPLEMENT_AFTER_INHERITED_CONTEXT"),
	);
	assert.equal(manager.getLeafId(), leaf);
	assert.equal(parent.thinkingLevel, "high");
	assert.notEqual(child.sessionId, parent.sessionId);
	const childFile = child.sessionFile;
	assert.ok(childFile);
	// Preserve the inherited checkpoint and record the child override separately.
	const childManager = SessionManager.open(childFile);
	const childThinkingLevels = childManager
		.getBranch()
		.flatMap((entry) =>
			entry.type === "thinking_level_change" ? [entry.thinkingLevel] : [],
		);
	assert.deepEqual(childThinkingLevels.slice(-2), ["high", "medium"]);
	assert.equal(childManager.buildSessionProjection().thinkingLevel, "medium");
	assert.deepEqual(
		fixture.reasoning,
		["medium"],
		"default cap lowers the child request",
	);
	assert.deepEqual(fixture.parentApi.getAllTools(), fixture.parentTools);
	await child.dispose();
	const inherited = await fixture.fork({
		model: `${fixture.model.provider}/${fixture.model.id}:${capThinkingLevel(parent.thinkingLevel, "inherit")}`,
	});
	await inherited.prompt("INHERIT_CAP");
	assert.deepEqual(fixture.reasoning, ["medium", "high"]);
	assert.equal(parent.thinkingLevel, "high");
	await inherited.dispose();
});

test("unavailable full fork rejects without a fresh-context model request", {
	timeout: 15_000,
}, async (t) => {
	const fixture = await createFixture(t, () => [
		{ type: "text", text: "Must not run." },
	]);
	await assert.rejects(
		fixture.fork({ parent: SessionManager.inMemory(fixture.root) }),
	);
	assert.equal(fixture.requests.length, 0);
});

test("one private response completes its file write without a follow-up response", {
	timeout: 15_000,
}, async (t) => {
	const fixture = await createFixture(t, (request, resultFile) =>
		request === 1
			? [
					{
						type: "toolCall",
						id: "result-write",
						name: "write",
						arguments: {
							path: resultFile,
							content:
								'{"action":"unlock","reason_type":"JOB_DONE","reason_content":"Delivered."}',
						},
					},
				]
			: [{ type: "text", text: "This acknowledgement must not be requested." }],
	);
	const child = await fixture.fork();
	const parentLeaf = fixture.manager.getLeafId();
	assert.equal(await readFile(fixture.resultFile, "utf8"), "{}");
	await child.prompt("Write the decision to the designated result file.");
	assert.equal(
		JSON.parse(await readFile(fixture.resultFile, "utf8")).action,
		"unlock",
	);
	assert.equal(
		fixture.requests.length,
		1,
		"the write must not trigger a second model response",
	);
	assert.equal(fixture.manager.getLeafId(), parentLeaf);
});

test("validation feedback starts the next single response in the same private child", {
	timeout: 15_000,
}, async (t) => {
	const initialFiles: string[] = [];
	const fixture = await createFixture(t, (request, resultFile) => {
		initialFiles.push(readFileSync(resultFile, "utf8"));
		return request <= 2
			? [
					{
						type: "toolCall",
						id: `result-${request}`,
						name: "write",
						arguments: {
							path: resultFile,
							content:
								request === 1
									? '{"reason_type":"JOB_DONE","reason_content":"Missing action."}'
									: '{"action":"unlock","reason_type":"JOB_DONE","reason_content":"Corrected."}',
						},
					},
				]
			: [{ type: "text", text: "Unexpected automatic response." }];
	});
	const child = await fixture.fork();
	const sessionId = child.sessionId;
	const parentLeaf = fixture.manager.getLeafId();
	await child.prompt("Write the first decision.");
	assert.equal(fixture.requests.length, 1);
	assert.equal(
		JSON.parse(await readFile(fixture.resultFile, "utf8")).action,
		undefined,
	);
	const diagnostic =
		"Validation error: action is required. Write the corrected JSON result.";
	await child.prompt(diagnostic);
	assert.equal(fixture.requests.length, 2);
	assert.equal(child.sessionId, sessionId);
	assert.deepEqual(initialFiles, ["{}", "{}"]);
	assert.equal(
		JSON.parse(await readFile(fixture.resultFile, "utf8")).action,
		"unlock",
	);
	assert.match(
		JSON.stringify(fixture.requests[1]),
		/Validation error: action is required/,
	);
	assert.equal(fixture.manager.getLeafId(), parentLeaf);
});

test("private negotiation holds both roles through three rejections and separate format corrections", {
	timeout: 15_000,
}, async (t) => {
	const forks: WatchdogForkInput[] = [];
	const fixture = await createFixture(t, (request) => {
		const audit = ![1, 5, 7].includes(request);
		const payload = !audit
			? {
					action: "unlock",
					reason_type: "WAIT_USER",
					reason_content: `Signing blocked ${request}`,
				}
			: request === 2
				? { verdict: "reject" }
				: request === 3
					? { verdict: "reject", reason: "x".repeat(1001) }
					: { verdict: "reject", reason: `Independent task ${request}` };
		return [
			{
				type: "toolCall",
				id: `result-${request}`,
				name: "write",
				arguments: {
					path: forks[audit ? 1 : 0].resultFile,
					content: JSON.stringify(payload),
				},
			},
		];
	});
	const anchorId = fixture.manager.getLeafId();
	assert.ok(anchorId);
	const rounds: number[] = [];
	const usageTotals: (number | undefined)[] = [];
	const result = await runPrivateDecision({
		runtime: {
			fork(input) {
				forks.push(input);
				return fixture.runtime.fork(input);
			},
			dispose() {
				fixture.runtime.dispose();
			},
		},
		fork: {
			parent: fixture.manager,
			parentProviderRegistry: fixture.modelRuntime,
			cwd: fixture.root,
			model: "watchdog-test/local",
			retryPolicy: "disabled",
			anchorId,
		},
		reasonTypes: ["WAIT_USER"],
		continueReasonTypes: ["WORK_REMAINS"],
		isCurrent: () => true,
		prompt: (_, feedback) => feedback ?? "Advocate initial",
		correction: (error) => error,
		audit: {
			evidence: new Map(),
			canAsk: false,
			onVerdict: (_, __, round, _session, usage) => {
				rounds.push(round);
				usageTotals.push(usage?.totalTokens);
			},
		},
	});
	assert.equal(result.kind, "decision-failed");
	if (result.kind === "decision-failed")
		assert.equal(result.reviewFailure, "rejected");
	assert.deepEqual(rounds, [1, 2, 3]);
	assert.deepEqual(usageTotals, [8001, 8001, 8001]);
	assert.deepEqual(
		forks.map((input) => input.anchorId),
		[anchorId, anchorId],
	);
	assert.notEqual(forks[0].resultFile, forks[1].resultFile);
	assert.ok(forks.every((input) => !existsSync(input.resultFile)));
	assert.equal(fixture.requests.length, 8);
	const advocate = JSON.stringify(fixture.requests[6]);
	const auditor = JSON.stringify(fixture.requests[7]);
	assert.match(advocate, /Independent task 4.*Independent task 6/);
	assert.match(
		auditor,
		/Signing blocked 1.*Signing blocked 5.*Signing blocked 7/,
	);
	assert.doesNotMatch(advocate, /independent stop Auditor/);
	assert.doesNotMatch(auditor, /Advocate initial/);
	assert.equal(fixture.manager.getLeafId(), anchorId);
	assert.deepEqual(fixture.parentApi.getAllTools(), fixture.parentTools);
});

test("two private roles retain separate histories and files across two feedback rounds", {
	timeout: 15_000,
}, async (t) => {
	let auditFile: string;
	const fixture = await createFixture(t, (request, resultFile) =>
		request === 7
			? GATEWAY_FAILURE
			: [
					{
						type: "toolCall",
						id: `submission-${request}`,
						name: "write",
						arguments: {
							path: request % 2 ? resultFile : auditFile,
							content: JSON.stringify({ request }),
						},
					},
				],
	);
	const agentDir = join(fixture.root, "audit-agent");
	await mkdir(agentDir);
	auditFile = join(agentDir, "decision.json");
	await writeFile(auditFile, "{}", { mode: 0o600 });
	const anchorId = fixture.manager.getLeafId();
	assert.ok(anchorId);
	const advocate = await fixture.fork({ anchorId });
	await writeFile(
		join(agentDir, "settings.json"),
		JSON.stringify({ retry: { maxRetries: 1, baseDelayMs: 10_000 } }),
	);
	const auditor = await fixture.fork({
		anchorId,
		retryPolicy: "native",
		agentDir,
		resultFile: auditFile,
		profile: { kind: "read-only-evidence", maxHelperCalls: 10 },
	});
	const ids = [advocate.sessionId, auditor.sessionId];
	assert.notEqual(ids[0], ids[1]);
	for (let round = 0; round < 3; round++) {
		await advocate.prompt(`ADVOCATE_ONLY_${round}`);
		await auditor.prompt(`AUDITOR_ONLY_${round}`);
		assert.deepEqual([advocate.sessionId, auditor.sessionId], ids);
		assert.equal(
			JSON.parse(await readFile(fixture.resultFile, "utf8")).request,
			2 * round + 1,
		);
		assert.equal(
			JSON.parse(await readFile(auditFile, "utf8")).request,
			2 * round + 2,
		);
	}
	assert.equal(fixture.requests.length, 6);
	for (const [index, role, other] of [
		[4, "ADVOCATE", "AUDITOR"],
		[5, "AUDITOR", "ADVOCATE"],
	] as const) {
		const context = JSON.stringify(fixture.requests[index]);
		assert.match(context, /Existing delivery/);
		for (const round of [0, 1, 2])
			assert.ok(context.includes(`${role}_ONLY_${round}`));
		assert.ok(!context.includes(`${other}_ONLY`));
	}
	let cancelled = false;
	const unsubscribe = auditor.subscribe((event) => {
		if (event.type === "auto_retry_start")
			setImmediate(() => void auditor.abort());
		if (
			event.type === "auto_retry_end" &&
			event.finalError === "Retry cancelled"
		)
			cancelled = true;
	});
	await auditor.prompt("Cancellation probe");
	unsubscribe();
	assert.equal(cancelled, true);
	assert.equal(fixture.requests.length, 7);
	await advocate.abort();
	await Promise.all([advocate.dispose(), auditor.dispose()]);
	await fixture.runtime.dispose();
	assert.equal(fixture.manager.getLeafId(), anchorId);
	assert.deepEqual(fixture.parentApi.getAllTools(), fixture.parentTools);
});

test("a missing result ends after one response without automatic compaction", {
	timeout: 15_000,
}, async (t) => {
	const fixture = await createFixture(t, () => [
		{ type: "text", text: "No file was written." },
	]);
	const child = await fixture.fork();
	await child.prompt("Write the decision result.");
	assert.equal(fixture.requests.length, 1);
	assert.equal(await readFile(fixture.resultFile, "utf8"), "{}");
	assert.match(child.attemptError ?? "", /one write/);
});

const invalidResponses: Array<{
	name: string;
	rejection: string;
	feedback: RegExp;
	reply: (resultFile: string) => AssistantMessage["content"];
}> = [
	{
		name: "native schema-invalid write",
		rejection: "invalid-arguments",
		feedback: /invalid tool arguments/,
		reply: (path) => [
			{
				type: "toolCall",
				id: "invalid-write",
				name: "write",
				arguments: { path, content: 42 },
			},
		],
	},
	{
		name: "mixed write and ordinary tool",
		rejection: "mixed-submission",
		feedback: /mixed with another tool call/,
		reply: (path): AssistantMessage["content"] => [
			{
				type: "toolCall",
				id: "mixed-write",
				name: "write",
				arguments: { path, content: '{"action":"unlock"}' },
			},
			{
				type: "toolCall",
				id: "ordinary-tool",
				name: "bash",
				arguments: { command: "false" },
			},
		],
	},
	{
		name: "different result path",
		rejection: "wrong-destination",
		feedback: /did not target the designated result file/,
		reply: (path) => [
			{
				type: "toolCall",
				id: "wrong-path",
				name: "write",
				arguments: { path: join(dirname(path), "other.json"), content: "{}" },
			},
		],
	},
];

for (const scenario of invalidResponses) {
	test(`${scenario.name} stops before native tool-error follow-up`, {
		timeout: 15_000,
	}, async (t) => {
		const fixture = await createFixture(t, (request, resultFile) =>
			request === 1
				? scenario.reply(resultFile)
				: [{ type: "text", text: "Unexpected automatic repair." }],
		);
		const child = await fixture.fork();
		await child.prompt("Write the decision result.");
		assert.equal(fixture.requests.length, 1);
		assert.equal(await readFile(fixture.resultFile, "utf8"), "{}");
		assert.match(child.attemptError ?? "", /designated decision result file/);
		assert.equal(child.attemptRejection, scenario.rejection);
		assert.ok(child.attemptRejection);
		const prompt = buildDecisionFileReaskPrompt(
			"full policy",
			["JOB_DONE"],
			["VERIFYING"],
			fixture.resultFile,
			"discarded legacy error",
			{ kind: child.attemptRejection },
		);
		assert.match(prompt, scenario.feedback);
		assert.match(prompt, /Call write alone/);
		assert.doesNotMatch(
			prompt,
			/other\.json|discarded legacy error|full policy/,
		);
		assert.equal(
			existsSync(join(dirname(fixture.resultFile), "other.json")),
			false,
		);
	});
}

test("a result write failure stops without an automatic response", {
	timeout: 15_000,
}, async (t) => {
	const fixture = await createFixture(t, (request, path) =>
		request === 1
			? [
					{
						type: "toolCall",
						id: "failing-write",
						name: "write",
						arguments: { path, content: "{}" },
					},
				]
			: [{ type: "text", text: "Unexpected automatic repair." }],
	);
	const child = await fixture.fork();
	let disturbed = false;
	child.subscribe((event) => {
		if (event.type === "tool_execution_start" && event.toolName === "write") {
			rmSync(fixture.resultFile);
			mkdirSync(fixture.resultFile);
			disturbed = true;
		}
	});
	await assert.rejects(
		child.prompt("Write the result."),
		/EISDIR|regular file/,
	);
	assert.equal(disturbed, true);
	assert.equal(fixture.requests.length, 1);
});

const GATEWAY_FAILURE = {
	providerError: "openai-api-extension API error (502): auth_unavailable",
};

for (const {
	name,
	retryPolicy,
	replies,
	attempts,
	requests,
	retries,
	resultKind,
} of [
	{
		name: "recovery",
		retryPolicy: "native",
		replies: [GATEWAY_FAILURE, "valid"],
		attempts: [[1, "valid"]],
		requests: 2,
		retries: 1,
		resultKind: "decision",
	},
	{
		name: "disabled retry",
		retryPolicy: "disabled",
		replies: [GATEWAY_FAILURE],
		attempts: [],
		requests: 1,
		retries: 0,
		resultKind: "execution-error",
	},
	{
		name: "retry exhaustion",
		retryPolicy: "native",
		replies: [GATEWAY_FAILURE, GATEWAY_FAILURE],
		attempts: [],
		requests: 2,
		retries: 1,
		resultKind: "execution-error",
	},
	{
		name: "non-retryable error",
		retryPolicy: "native",
		replies: [{ providerError: "API error (401): unauthorized" }],
		attempts: [],
		requests: 1,
		retries: 0,
		resultKind: "execution-error",
	},
	{
		name: "recovery during format correction",
		retryPolicy: "native",
		replies: ["invalid", GATEWAY_FAILURE, "valid"],
		attempts: [
			[1, "invalid"],
			[2, "valid"],
		],
		requests: 3,
		retries: 1,
		resultKind: "decision",
	},
] as const) {
	test(`real private decision: ${name}`, { timeout: 15_000 }, async (t) => {
		let ownedResultFile: string;
		const fixture = await createFixture(t, (request) => {
			const reply = replies[request - 1];
			if (reply === undefined)
				return [{ type: "text", text: "Unexpected request." }];
			if (typeof reply !== "string") return reply;
			return [
				{
					type: "toolCall",
					id: `decision-${request}`,
					name: "write",
					arguments: {
						path: ownedResultFile,
						content:
							reply === "valid"
								? '{"action":"unlock","reason_type":"JOB_DONE","reason_content":"Done."}'
								: "{}",
					},
				},
			];
		});
		let promptCalls = 0;
		let writes = 0;
		const retryOrdinals: unknown[] = [];
		const observations: Array<[number, string]> = [];
		const runtime: WatchdogRuntime = {
			async fork(input) {
				ownedResultFile = input.resultFile;
				await writeFile(
					join(input.agentDir, "settings.json"),
					JSON.stringify({ retry: { maxRetries: 1, baseDelayMs: 1 } }),
				);
				const child = await fixture.runtime.fork(input);
				const prompt = child.prompt.bind(child);
				child.prompt = async (text) => {
					promptCalls += 1;
					await prompt(text);
				};
				child.subscribe((event) => {
					if (event.type === "auto_retry_start")
						retryOrdinals.push(event.attempt);
					if (
						event.type === "tool_execution_start" &&
						event.toolName === "write"
					)
						writes += 1;
				});
				return child;
			},
			dispose: () => fixture.runtime.dispose(),
		};
		const result = await runPrivateDecision({
			runtime,
			fork: {
				parent: fixture.manager,
				parentProviderRegistry: fixture.modelRuntime,
				cwd: fixture.root,
				model: `${fixture.model.provider}/${fixture.model.id}:${fixture.parent.thinkingLevel}`,
				projectContext: foldDecisionContext,
				retryPolicy,
			},
			reasonTypes: ["JOB_DONE"],
			continueReasonTypes: ["WORK_REMAINS"],
			isCurrent: () => true,
			prompt: () => "Write the decision result file.",
			correction: (error) => `Correct the result: ${error}`,
			onResponse: ({ attempt, outcome }) =>
				observations.push([attempt, outcome.kind]),
		});
		assert.equal(result.kind, resultKind);
		assert.deepEqual(retryOrdinals, retries ? [1] : []);
		assert.equal(promptCalls, Math.max(1, attempts.length));
		assert.equal(writes, attempts.length);
		assert.equal(fixture.requests.length, requests);
		assert.deepEqual(observations, attempts);
		if (result.kind === "execution-error") {
			assert.equal(result.session?.kind, "available");
			assert.equal(result.session.sessionId, result.sessionId);
			assert.match(await readFile(result.session.path, "utf8"), /API error \(/);
		}
	});
}

test("a real private retry cancels during backoff without aborting main", {
	timeout: 15_000,
}, async (t) => {
	const fixture = await createFixture(
		t,
		(request) =>
			request === 1
				? GATEWAY_FAILURE
				: [{ type: "text", text: "Main work succeeded." }],
		{ inheritToolState: false },
	);
	const abort = new AbortController();
	let cancelledDuringBackoff = false;
	const runtime: WatchdogRuntime = {
		async fork(input) {
			await writeFile(
				join(input.agentDir, "settings.json"),
				JSON.stringify({
					retry: { maxRetries: 1, baseDelayMs: 10_000 },
				}),
			);
			const child = await fixture.runtime.fork(input);
			child.subscribe((event) => {
				if (event.type === "auto_retry_start") {
					// Pi installs its retry abort controller after emitting this event.
					setImmediate(() => abort.abort());
				}
				if (
					event.type === "auto_retry_end" &&
					event.finalError === "Retry cancelled"
				) {
					cancelledDuringBackoff = true;
				}
			});
			return child;
		},
		dispose: () => fixture.runtime.dispose(),
	};
	const result = await runPrivateDecision({
		runtime,
		fork: {
			parent: fixture.manager,
			parentProviderRegistry: fixture.modelRuntime,
			cwd: fixture.root,
			model: `${fixture.model.provider}/${fixture.model.id}:${fixture.parent.thinkingLevel}`,
			retryPolicy: "native",
			signal: abort.signal,
		},
		signal: abort.signal,
		reasonTypes: ["JOB_DONE"],
		continueReasonTypes: ["WORK_REMAINS"],
		isCurrent: () => !abort.signal.aborted,
		prompt: () => "Write a result.",
		correction: (error) => `Correct the result: ${error}`,
	});
	assert.equal(result.kind, "cancelled");
	assert.equal(cancelledDuringBackoff, true);
	assert.equal(fixture.requests.length, 1);
	await fixture.parent.prompt("New user work.");
	assert.match(
		JSON.stringify(fixture.parent.messages.at(-1)),
		/Main work succeeded/,
	);
	assert.equal(fixture.requests.length, 2);
});

test("a failed real private inquiry retains the exact child JSONL shown to the user", {
	timeout: 15_000,
}, async (t) => {
	// Provider failure after the child begins: no streamSimple fixture means
	// the unreachable loopback endpoint fails the real prompt (no network).
	const fixture = await createFixture(t);
	const parentLeaf = fixture.manager.getLeafId();
	const parentSessionFile = fixture.manager.getSessionFile();
	const result = await runPrivateDecision({
		runtime: fixture.runtime,
		fork: {
			parent: fixture.manager,
			parentProviderRegistry: fixture.modelRuntime,
			cwd: fixture.root,
			model: `${fixture.model.provider}/${fixture.model.id}:${fixture.parent.thinkingLevel}`,
			retryPolicy: "disabled",
			projectContext: foldDecisionContext,
		},
		reasonTypes: ["JOB_DONE"],
		continueReasonTypes: ["WORK_REMAINS"],
		isCurrent: () => true,
		prompt: () => "PRIVATE_INQUIRY_MARKER write the result file.",
		correction: (error) => `PRIVATE_CORRECTION_MARKER ${error}`,
	});
	assert.equal(result.kind, "execution-error");
	if (result.kind !== "execution-error") return;
	// The human-notice contract: one verified absolute path of the exact child.
	assert.equal(result.session?.kind, "available");
	if (result.session?.kind !== "available") return;
	assert.match(result.session.path, /forks.*\.jsonl$/u);
	assert.equal(result.session.sessionId, result.sessionId);
	assert.notEqual(result.session.path, parentSessionFile);
	// Open the exact displayed path after cleanup: identity and private
	// history — inherited context plus the inquiry prompt — are inspectable.
	const retained = SessionManager.open(result.session.path);
	const projection = retained.buildSessionProjection();
	assert.equal(retained.getSessionId(), result.sessionId);
	const serialized = JSON.stringify(projection.messages);
	assert.match(serialized, /PRIVATE_INQUIRY_MARKER/);
	assert.match(serialized, /Already authorized work/);
	// The retained JSONL survives child disposal and temp-dir cleanup.
	assert.equal(existsSync(result.session.path), true);
	// Parent isolation: no private exchange landed in the parent session.
	assert.equal(fixture.manager.getLeafId(), parentLeaf);
	assert.equal(
		JSON.stringify(fixture.manager.buildSessionProjection().messages).includes(
			"PRIVATE_INQUIRY_MARKER",
		),
		false,
	);
	assert.deepEqual(fixture.parentApi.getAllTools(), fixture.parentTools);
});
