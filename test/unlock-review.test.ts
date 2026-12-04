import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import {
	type CustomMessageEntry,
	SessionManager,
} from "@earendil-works/pi-coding-agent";

import {
	createDecisionPromptMessage,
	DECISION_MESSAGE_TYPE,
} from "../src/context-fold.js";
import type {
	JudgeRequest,
	JudgeResult,
	JudgmentService,
} from "../src/judgment-client.js";
import {
	buildReviewPacket,
	buildUnlockReviewProjection,
	discoverUnlockReviewService,
	HUMAN_QUESTIONNAIRE_TOOL,
	runUnlockReview,
	UNLOCK_REVIEW_PROJECTION_VERSION,
	UNLOCK_REVIEW_QUESTION_ID,
	type UnlockReviewCandidate,
	type UnlockReviewProjection,
	type UnlockTaskReview,
} from "../src/unlock-review.js";

function buildUnlockReviewRequest(
	projection: UnlockReviewProjection,
	candidate: UnlockReviewCandidate,
	task?: UnlockTaskReview,
): JudgeRequest {
	const packet = buildReviewPacket(projection, candidate, task);
	assert.equal(packet.kind, "ready");
	return packet.request;
}

test("task review preserves scope evidence without exporting unrelated old replies", () => {
	const projection: UnlockReviewProjection = {
		projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
		gaps: [],
		sourceHeadId: "proof",
		compactionBoundaryId: null,
		rows: [
			{
				index: 0,
				kind: "user" as const,
				entryId: "constraint",
				text: "Do not publish yet.",
			},
			{
				index: 1,
				kind: "assistant" as const,
				entryId: "unrelated",
				text: "Unrelated reply.",
			},
			{
				index: 2,
				kind: "user" as const,
				entryId: "request",
				text: "Verify CI and main.",
			},
			{
				index: 3,
				kind: "tool" as const,
				entryId: "proof",
				text: "gh run view returned",
				status: "returned" as const,
			},
		],
	};
	const candidate = {
		action: "unlock" as const,
		reasonType: "JOB_DONE",
		reason: "CI passed.",
	};
	const task = {
		authorityEntryIds: ["request"],
		inputEntryIds: ["constraint"],
		outstandingBefore: ["Verify CI", "Verify main"],
		remainingClaim: [],
		evidenceEntryIds: ["proof"],
		proposedCoverage: [{ deliverable: "Verify CI", entryId: "proof" }],
	};
	const request = buildUnlockReviewRequest(projection, candidate, task);
	const state = JSON.stringify(request.state);
	assert.match(state, /Verify main/);
	assert.match(state, /Do not publish yet/);
	assert.match(state, /gh run view returned/);
	assert.doesNotMatch(state, /Unrelated reply/);
	assert.deepEqual(
		buildReviewPacket(projection, candidate, {
			...task,
			evidenceEntryIds: ["discarded"],
		}),
		{ kind: "inadmissible", reason: "missing-evidence" },
	);
	assert.deepEqual(
		buildReviewPacket(projection, candidate, {
			...task,
			authorityEntryIds: ["discarded"],
		}),
		{ kind: "inadmissible", reason: "missing-authority" },
	);
	const long = {
		...projection,
		rows: [
			...projection.rows,
			{
				index: 4,
				kind: "assistant" as const,
				entryId: "wide",
				text: "a".repeat(100_000),
			},
		],
	};
	const packet = buildReviewPacket(long, candidate, task);
	assert.equal(packet.kind, "inadmissible");
	assert.equal(packet.reason, "oversize");
});

test("completion, waiting and blocker questions share only attributable scoped evidence", () => {
	const projection: UnlockReviewProjection = {
		projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
		sourceHeadId: "limit",
		compactionBoundaryId: null,
		gaps: [],
		rows: [
			{
				index: 0,
				entryId: "stale",
				kind: "assistant",
				text: "UNRELATED_OLD_DELIVERY",
			},
			{
				index: 1,
				entryId: "scope",
				kind: "user",
				text: "Verify report A and report B.",
			},
			{
				index: 2,
				entryId: "earlier",
				kind: "assistant",
				text: "Report A delivered; report B was not checked.",
			},
			{
				index: 3,
				entryId: "answer",
				kind: "tool",
				toolName: HUMAN_QUESTIONNAIRE_TOOL,
				status: "returned",
				callEntryId: "question",
				text: "Question: May I publish?\nAnswer: Yes.",
			},
			{
				index: 4,
				entryId: "workflow",
				kind: "user",
				text: "UNRELATED_WORKFLOW_TEMPLATE",
			},
			{
				index: 5,
				entryId: "label",
				kind: "custom",
				customType: "not-the-user",
				text: "External progress report.",
			},
			{
				index: 6,
				entryId: "limit",
				kind: "user",
				text: "Do not publish until I confirm again.",
			},
		],
	};
	const task = {
		authorityEntryIds: ["scope", "limit"],
		inputEntryIds: ["limit"],
		outstandingBefore: ["Report B"],
		remainingClaim: [],
		evidenceEntryIds: [],
		proposedCoverage: [],
	};
	for (const [reasonType, question] of [
		[
			"JOB_DONE",
			"Does the evidence cover each remaining authorized deliverable and its acceptance checks?",
		],
		[
			"WAIT_CALLBACK",
			"Is this an actual recoverable wait, or is another authorized check available now?",
		],
		[
			"JOB_BLOCKED",
			"Does the stated prerequisite or blocker prevent continuing the authorized work now?",
		],
	]) {
		const candidate = {
			action: "unlock" as const,
			reasonType,
			reason: "Candidate claim.",
		};
		const request = buildUnlockReviewRequest(projection, candidate, task);
		assert.deepEqual(request.state.candidate, candidate);
		assert.equal(request.state.stoppingQuestion, question);
		assert.deepEqual(Object.keys(request.questions), [
			UNLOCK_REVIEW_QUESTION_ID,
		]);
		assert.equal(request.questions[UNLOCK_REVIEW_QUESTION_ID].type, "choice");
		assert.deepEqual(request.state.evidence, {
			userMessages: [
				{
					index: 1,
					entryId: "scope",
					authority: true,
					input: false,
					text: "Verify report A and report B.",
				},
				{
					index: 6,
					entryId: "limit",
					authority: true,
					input: true,
					text: "Do not publish until I confirm again.",
				},
			],
			deliveries: [
				{
					index: 2,
					entryId: "earlier",
					text: "Report A delivered; report B was not checked.",
				},
			],
			observations: [
				{
					index: 3,
					entryId: "answer",
					toolName: HUMAN_QUESTIONNAIRE_TOOL,
					status: "returned",
					callEntryId: "question",
					cited: false,
					text: "Question: May I publish?\nAnswer: Yes.",
				},
			],
			summaries: [],
			custom: [
				{
					index: 5,
					entryId: "label",
					customType: "not-the-user",
					text: "External progress report.",
				},
			],
		});
		assert.doesNotMatch(JSON.stringify(request), /UNRELATED_/);
	}
});

async function fixture(
	t: TestContext,
): Promise<{ manager: SessionManager; dir: string }> {
	const dir = await mkdtemp(join(tmpdir(), "pi-cw-unlock-review-"));
	t.after(async () => {
		await rm(dir, { recursive: true, force: true });
	});
	return { manager: SessionManager.create(join(dir, "s.jsonl")), dir };
}

function user(manager: SessionManager, text: string): string {
	return manager.appendMessage({
		role: "user",
		content: [{ type: "text", text }],
		timestamp: Date.now(),
	});
}

function assistant(
	manager: SessionManager,
	text: string,
	extras: { details?: unknown; content?: unknown[] } = {},
): string {
	return manager.appendMessage({
		role: "assistant",
		content: extras.content ?? [{ type: "text", text }],
		api: "test",
		provider: "test",
		model: "test",
		usage: {},
		stopReason: "stop",
		...(extras.details === undefined ? {} : { details: extras.details }),
		timestamp: Date.now(),
	} as never);
}

function toolCallBlock(
	id: string,
	name: string,
	args: unknown,
): Record<string, unknown> {
	return { type: "toolCall", id, name, arguments: args };
}

function toolResult(
	manager: SessionManager,
	options: {
		readonly toolCallId?: string;
		readonly toolName?: string;
		readonly text?: string;
		readonly isError?: boolean;
		readonly details?: unknown;
	},
): string {
	return manager.appendMessage({
		role: "toolResult",
		toolCallId: options.toolCallId ?? "call-1",
		toolName: options.toolName ?? "read",
		content: [{ type: "text", text: options.text ?? "result body" }],
		isError: options.isError ?? false,
		...(options.details === undefined ? {} : { details: options.details }),
		timestamp: Date.now(),
	} as never);
}

test("stop review sends only ordered trusted intent and the last ten correlated main loops", async (t) => {
	const { manager } = await fixture(t);
	const goal = user(manager, "Verify release provenance.");
	const injected = user(manager, "INJECTED_NOT_USER_INTENT");
	const amendment = user(manager, "Do not publish or clean up.");
	let captured: JudgeRequest | undefined;
	const project = () =>
		buildUnlockReviewProjection(
			manager.buildContextEntries(),
			(entry) => entry.id !== injected,
		);
	const candidate: UnlockReviewCandidate = {
		action: "unlock",
		disposition: "pause",
		reasonType: "WAIT_USER",
		reason: "Need signing approval.",
	};
	for (let count = 0; count <= 11; count++) {
		if ([0, 2, 10, 11].includes(count)) {
			const request = buildUnlockReviewRequest(project(), candidate);
			assert.ok(Array.isArray(request.state.loops));
			assert.equal(request.state.loops.length, Math.min(10, count));
		}
		if (count === 11) break;
		if (count !== 9) {
			assistant(manager, `visible ${count}`);
			continue;
		}
		assistant(manager, "", {
			content: [
				{ type: "text", text: "parallel" },
				{ type: "thinking", thinking: "HIDDEN_THINKING_SENTINEL" },
				toolCallBlock("exec", "bash", {
					command: "npm test",
					token: "SECRET_ARG_SENTINEL",
				}),
				toolCallBlock("inspect", "inspect", { id: 42 }),
				toolCallBlock("pending", "inspect", { id: 43 }),
			],
		});
		toolResult(manager, {
			toolCallId: "inspect",
			toolName: "inspect",
			details: {
				status: "completed",
				error: { message: "ERROR_MESSAGE_SENTINEL" },
				output: "OUTPUT_SENTINEL",
			},
			text: "STDOUT_SENTINEL",
		});
		toolResult(manager, {
			toolCallId: "exec",
			toolName: "bash",
			isError: true,
			text: "STDERR_SENTINEL exit 17",
			details: { exitCode: 1 },
		});
		toolResult(manager, {
			toolCallId: "unmatched",
			toolName: "exec",
			details: { exitCode: 15 },
			text: "UNMATCHED_SENTINEL",
		});
	}
	const request = buildUnlockReviewRequest(project(), candidate);
	const report = await runUnlockReview(
		{
			async judge(value) {
				captured = value;
				return {
					stopReason: "stop",
					backend: "llm",
					model: "stop-review-test",
					answers: {
						[UNLOCK_REVIEW_QUESTION_ID]: {
							type: "choice",
							choice: "continue",
							probabilities: { continue: 1 },
							confidence: 1,
						},
					},
					dropped: [],
				};
			},
		},
		request,
		new AbortController().signal,
	);
	assert.equal(report.outcome.kind, "continue");
	assert.ok(captured);
	assert.deepEqual(captured.state.goal, [
		{ entryId: goal, text: "Verify release provenance." },
		{ entryId: amendment, text: "Do not publish or clean up." },
	]);
	assert.ok(Array.isArray(captured.state.loops));
	assert.deepEqual(captured.state.loops[8]?.tools, [
		{
			name: "bash",
			arguments: { command: "npm test", token: "[redacted]" },
			result: { isError: true, exitCode: 1 },
		},
		{
			name: "inspect",
			arguments: { id: 42 },
			result: { isError: false, status: "completed" },
		},
		{ name: "inspect", arguments: { id: 43 } },
	]);
	assert.equal(captured.state.loops[0]?.text, "visible 1");
	assert.doesNotMatch(
		JSON.stringify(captured.state),
		/SENTINEL|INJECTED_NOT_USER_INTENT|exit 17/,
	);
});

test("ask-only review requires an offered, current, non-dropped choice", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "Ask before publishing.");
	assistant(manager, "I need your approval before publishing.");
	const candidate: UnlockReviewCandidate = {
		action: "unlock",
		reasonType: "WAIT_USER",
		reason: "Approval needed.",
	};
	const live = buildUnlockReviewRequest(
		buildUnlockReviewProjection(manager.buildContextEntries(), () => true),
		candidate,
	);
	const legacy = buildUnlockReviewRequest(
		buildUnlockReviewProjection(manager.buildContextEntries()),
		candidate,
	);
	const question = live.questions[UNLOCK_REVIEW_QUESTION_ID];
	assert.ok(question?.type === "choice");
	assert.match(question.criteria.ask_only ?? "", /without a question mark/);
	assert.match(question.instructions, /answer ask_only rather than supported/);
	assert.match(
		question.criteria.supported ?? "",
		/not select this merely because approval is needed/,
	);
	assert.match(
		question.instructions,
		/whether external completion would wake the current Pi session/,
	);
	const result = (choice: string) =>
		reviewResult({
			answers: {
				[UNLOCK_REVIEW_QUESTION_ID]: {
					type: "choice",
					choice,
					probabilities: {},
					confidence: 1,
				},
			},
		});
	const cases: readonly (readonly [JudgeRequest, JudgeResult, string])[] = [
		[live, result("ask_only"), "ask_only"],
		[live, result("insufficient_evidence"), "abstained"],
		[
			live,
			{ ...result("ask_only"), dropped: [UNLOCK_REVIEW_QUESTION_ID] },
			"incomplete",
		],
		[live, { ...result("ask_only"), answers: {} }, "incomplete"],
		[legacy, result("ask_only"), "incomplete"],
	];
	for (const [request, response, kind] of cases) {
		const report = await runUnlockReview(
			fakeService(async () => response).service,
			request,
			new AbortController().signal,
		);
		assert.equal(report.outcome.kind, kind);
	}
	const cancelled = new AbortController();
	const report = await runUnlockReview(
		fakeService(async () => {
			cancelled.abort();
			return result("ask_only");
		}).service,
		live,
		cancelled.signal,
	);
	assert.deepEqual(report.outcome, {
		kind: "incomplete",
		reason: "aborted",
		stage: "submitted",
	});
});

test("stop review excludes sibling and owned turns before windowing and rejects oversized requests", async (t) => {
	const { manager } = await fixture(t);
	const root = user(manager, "Keep the test read-only.");
	const chosen = assistant(manager, "visible active branch reply");
	manager.branch(root);
	assistant(manager, "SIBLING_SENTINEL");
	manager.branch(chosen);
	manager.appendMessage({
		role: "bashExecution",
		command: "EXCLUDED_COMMAND_SENTINEL",
		output: "EXCLUDED_OUTPUT_SENTINEL",
		exitCode: 0,
		cancelled: false,
		truncated: false,
		excludeFromContext: true,
		timestamp: 1,
	});
	const control = createDecisionPromptMessage({
		exchangeId: "private",
		cycleId: 1,
		decisionPrompt: "INQUIRY_SENTINEL",
	});
	assistant(manager, "CONTROL_SENTINEL", {
		details: { piInquiry: control.details },
	});
	const project = () =>
		buildUnlockReviewProjection(manager.buildContextEntries(), () => true);
	const candidate: UnlockReviewCandidate = {
		action: "unlock",
		disposition: "stop",
		reasonType: "JOB_DONE",
		reason: "Reviewed.",
	};
	const request = buildUnlockReviewRequest(project(), candidate);
	assert.deepEqual(request.state.loops, [
		{ entryId: chosen, text: "visible active branch reply", tools: [] },
	]);
	assert.doesNotMatch(JSON.stringify(request), /SENTINEL/);
	assistant(manager, "x".repeat(100 * 1024));
	const tooLarge = buildReviewPacket(project(), candidate);
	assert.equal(tooLarge.kind, "inadmissible");
	assert.equal(tooLarge.reason, "oversize");
});

test("stop review never restores the compacted user goal from a summary", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "DISCARDED_GOAL_SENTINEL");
	const kept = assistant(manager, "A retained delivery.");
	manager.appendCompaction("DERIVED_GOAL_SENTINEL", kept, 100);
	const request = buildUnlockReviewRequest(
		buildUnlockReviewProjection(manager.buildContextEntries(), () => true),
		{
			action: "unlock",
			disposition: "stop",
			reasonType: "JOB_DONE",
			reason: "Consider ending.",
		},
	);
	assert.equal(request.state.goalAvailable, false);
	assert.deepEqual(request.state.goal, []);
	assert.doesNotMatch(JSON.stringify(request), /GOAL_SENTINEL/);
});

const QUESTIONNAIRE_CALL = "call_abc123|fc_deadbeef";
const QUESTIONNAIRE_ARGS = {
	questions: [
		{
			header: "scope",
			question: "Deploy now?",
			multiSelect: false,
			options: [{ label: "yes" }, { label: "no" }],
		},
	],
};
const QUESTIONNAIRE_DETAILS = {
	answers: [
		{
			questionIndex: 0,
			question: "Deploy now?",
			kind: "option",
			answer: "yes",
		},
	],
	cancelled: false,
};

function decisionEntries(manager: SessionManager): void {
	const prompt = createDecisionPromptMessage({
		exchangeId: "exchange-1",
		cycleId: 1,
		decisionPrompt: "hidden watchdog decision prompt",
	});
	manager.appendCustomMessageEntry(
		DECISION_MESSAGE_TYPE,
		prompt.content,
		false,
		prompt.details,
	);
}

// ---------- projection ----------

test("macro snapshot keeps full permitted sources in order and folds owned traffic", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "first request");
	assistant(manager, "first delivery report with details");
	user(manager, "second narrower instruction");
	decisionEntries(manager);
	toolResult(manager, { toolName: "read", text: "SECRET FILE BODY" });
	user(manager, "final instruction");

	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	assert.deepEqual(
		projection.rows.map((row) => row.kind),
		["user", "assistant", "user", "tool", "user"],
	);
	assert.equal(projection.rows[0]?.text, "first request");
	assert.equal(projection.rows[1]?.text, "first delivery report with details");
	assert.equal(projection.rows[2]?.text, "second narrower instruction");
	// Tool activity is an envelope: no command, arguments, or result body.
	const tool = projection.rows[3];
	assert.equal(tool?.kind, "tool");
	assert.equal(tool?.toolName, "read");
	assert.equal(tool?.status, "returned");
	assert.equal(tool?.text, "");
	assert.equal(tool?.callId, "call-1");
	// Owned decision traffic never enters the snapshot.
	assert.ok(
		projection.rows.every(
			(row) => !row.text.includes("hidden watchdog decision prompt"),
		),
	);
	assert.equal(projection.gaps.length, 0);
});

test("assistant thinking and non-text blocks are excluded; user image is an explicit gap", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "look at this");
	manager.appendMessage({
		role: "user",
		content: [
			{ type: "text", text: "and this image" },
			{ type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
		],
		timestamp: Date.now(),
	});
	manager.appendMessage({
		role: "assistant",
		content: [
			{ type: "thinking", thinking: "private chain of thought" },
			{ type: "text", text: "public report" },
		],
		api: "test",
		provider: "test",
		model: "test",
		usage: {},
		stopReason: "stop",
		timestamp: Date.now(),
	} as never);

	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	const kinds = projection.rows.map((row) => row.kind);
	assert.deepEqual(kinds, ["user", "user", "assistant"]);
	assert.ok(
		projection.rows.every((row) => !row.text.includes("private chain")),
	);
	assert.equal(
		projection.gaps.filter((gap) => gap.reason === "unsupported-content")
			.length,
		1,
	);
});

test("F6: ordinary user text questions and decisions remain complete in source order", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "Can we deploy after verification?");
	assistant(manager, "Verification passed. Deploy now or wait?");
	user(
		manager,
		`Wait until Friday. Keep the full scope: ${"x".repeat(10_000)}`,
	);
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	assert.deepEqual(
		projection.rows.map((row) => row.kind),
		["user", "assistant", "user"],
	);
	assert.deepEqual(
		projection.rows.map((row) => row.text),
		[
			"Can we deploy after verification?",
			"Verification passed. Deploy now or wait?",
			`Wait until Friday. Keep the full scope: ${"x".repeat(10_000)}`,
		],
	);
	assert.deepEqual(projection.gaps, []);
});

test("F6: public questionnaire replies preserve structured answers and text fallback", async (t) => {
	const { manager } = await fixture(t);
	const callEntryId = assistant(manager, "", {
		content: [
			toolCallBlock(
				QUESTIONNAIRE_CALL,
				HUMAN_QUESTIONNAIRE_TOOL,
				QUESTIONNAIRE_ARGS,
			),
		],
	});
	const resultEntryId = toolResult(manager, {
		toolCallId: QUESTIONNAIRE_CALL,
		toolName: HUMAN_QUESTIONNAIRE_TOOL,
		text: "UNRELATED_RESULT_BODY",
		details: {
			...QUESTIONNAIRE_DETAILS,
			answers: [
				...QUESTIONNAIRE_DETAILS.answers,
				{
					questionIndex: 1,
					question: "When?",
					kind: "custom",
					answer: "only on Friday",
				},
			],
			privateNotes: "UNRELATED_PRIVATE_DETAIL",
		},
	});
	// Missing structured data and a missing call do not suppress a public tool reply.
	const fallbackEntryId = toolResult(manager, {
		toolCallId: "no-retained-call",
		toolName: HUMAN_QUESTIONNAIRE_TOOL,
		text: "Public question: Continue?\nAnswer: yes.",
	});
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	const reply = projection.rows.find((row) => row.entryId === resultEntryId);
	assert.ok(reply);
	assert.equal(reply.kind, "tool");
	assert.equal(reply.toolName, HUMAN_QUESTIONNAIRE_TOOL);
	assert.equal(reply.callId, QUESTIONNAIRE_CALL);
	assert.equal(reply.callEntryId, callEntryId);
	assert.equal(reply.status, "returned");
	assert.match(reply.text, /Deploy now\?/);
	assert.match(reply.text, /yes/);
	assert.match(reply.text, /When\?/);
	assert.match(reply.text, /only on Friday/);
	const fallback = projection.rows.find(
		(row) => row.entryId === fallbackEntryId,
	);
	assert.equal(fallback?.text, "Public question: Continue?\nAnswer: yes.");
	assert.equal(fallback?.callEntryId, undefined);
	assert.deepEqual(projection.gaps, []);
	const request = buildUnlockReviewRequest(projection, {
		action: "unlock",
		reasonType: "JOB_DONE",
		reason: "done",
	});
	for (const secret of ["UNRELATED_RESULT_BODY", "UNRELATED_PRIVATE_DETAIL"])
		assert.equal(JSON.stringify(request).includes(secret), false);
	const fake = fakeService(async () => reviewResult());
	assert.equal(
		(await runUnlockReview(fake.service, request, new AbortController().signal))
			.outcome.kind,
		"supported",
	);
	assert.equal(fake.calls.length, 1);
});

test("F6: cancelled questionnaire reply is an envelope without answers", async (t) => {
	const { manager } = await fixture(t);
	assistant(manager, "", {
		content: [
			toolCallBlock(
				QUESTIONNAIRE_CALL,
				HUMAN_QUESTIONNAIRE_TOOL,
				QUESTIONNAIRE_ARGS,
			),
		],
	});
	const entryId = toolResult(manager, {
		toolCallId: QUESTIONNAIRE_CALL,
		toolName: HUMAN_QUESTIONNAIRE_TOOL,
		text: "DO_NOT_PUBLISH_CANCELLED_ANSWER",
		details: { ...QUESTIONNAIRE_DETAILS, cancelled: true },
	});
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	const reply = projection.rows.find((row) => row.entryId === entryId);
	assert.equal(reply?.kind, "tool");
	assert.equal(reply?.status, "cancelled");
	assert.equal(reply?.text, "");
	assert.equal("answers" in (reply ?? {}), false);
	assert.deepEqual(projection.gaps, []);
});

test("ordinary tool result quoting an approval is not promoted to a decision", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "do the work");
	toolResult(manager, {
		toolName: "bash",
		text: 'the user said "yes, deploy it"',
	});
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	assert.deepEqual(
		projection.rows.map((row) => row.kind),
		["user", "tool"],
	);
	const tool = projection.rows.find((row) => row.kind === "tool");
	assert.equal(tool?.text, "");
});

test("compaction boundary uses retained summary, not summarized-away raw text", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "ancient request body that must not be restored");
	const kept = user(manager, "kept request");
	manager.appendCompaction("derived summary of earlier work", kept, 100);
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	assert.ok(
		projection.rows.every((row) => !row.text.includes("ancient request body")),
	);
	const summary = projection.rows.find((row) => row.kind === "summary");
	assert.equal(summary?.text, "derived summary of earlier work");
	assert.equal(summary?.summaryType, "compaction");
	assert.ok(projection.rows.some((row) => row.text === "kept request"));
	assert.equal(projection.compactionBoundaryId !== null, true);
});

test("F5: native privacy filtering precedes source identities and questionnaire indexing", async (t) => {
	const { manager } = await fixture(t);
	const publicId = user(manager, "PUBLIC_SCOPE_MUST_SURVIVE");
	const excludedId = manager.appendMessage({
		role: "bashExecution",
		command: "EXCLUDED_COMMAND",
		output: "EXCLUDED_OUTPUT",
		exitCode: 0,
		cancelled: false,
		truncated: false,
		excludeFromContext: true,
		timestamp: 1,
	});
	const hiddenId = manager.appendCustomEntry("private-extension-state", {
		body: "PRIVATE_EXTENSION_BODY",
	});
	const thinkingId = assistant(manager, "", {
		content: [{ type: "thinking", thinking: "PRIVATE_THINKING_BODY" }],
	});
	const prompt = createDecisionPromptMessage({
		exchangeId: "owned-qa",
		cycleId: 1,
		decisionPrompt: "OWNED_CONTROL_BODY",
	});
	const ownedId = assistant(manager, "", {
		details: { piInquiry: prompt.details },
		content: [
			toolCallBlock(
				"OWNED_QUESTIONNAIRE_CALL",
				HUMAN_QUESTIONNAIRE_TOOL,
				QUESTIONNAIRE_ARGS,
			),
		],
	});
	const ownedResult = toolResult(manager, {
		toolCallId: "OWNED_QUESTIONNAIRE_CALL",
		toolName: HUMAN_QUESTIONNAIRE_TOOL,
		text: "OWNED_RESULT_BODY",
		details: QUESTIONNAIRE_DETAILS,
	});
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	const request = buildUnlockReviewRequest(projection, {
		action: "unlock",
		reasonType: "JOB_DONE",
		reason: "done",
	});
	const json = JSON.stringify(request);
	for (const secret of [
		excludedId,
		hiddenId,
		thinkingId,
		ownedId,
		ownedResult,
		"EXCLUDED_COMMAND",
		"EXCLUDED_OUTPUT",
		"PRIVATE_EXTENSION_BODY",
		"PRIVATE_THINKING_BODY",
		"OWNED_QUESTIONNAIRE_CALL",
		"OWNED_RESULT_BODY",
	])
		assert.equal(json.includes(secret), false, secret);
	assert.deepEqual(
		projection.rows.map((row) => row.entryId),
		[publicId],
	);
	assert.equal(projection.sourceHeadId, publicId);
	assert.deepEqual(projection.gaps, []);
});

test("F5: full public reports and producer labels retain ordered truthful activity envelopes", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "EARLY_PUBLIC_REQUEST");
	const report = `FULL_REPORT_START${"x".repeat(10_000)}FULL_REPORT_END`;
	const callEntryId = assistant(manager, report, {
		content: [
			{ type: "text", text: report },
			toolCallBlock("ordinary-read", "read", { path: "PRIVATE_ARGUMENT_PATH" }),
		],
	});
	toolResult(manager, {
		toolCallId: "ordinary-read",
		toolName: "read",
		text: "PRIVATE_FILE_BODY",
	});
	manager.appendCustomMessageEntry(
		"public-producer-a",
		"PUBLIC_OPINION_A",
		true,
	);
	manager.appendCustomMessageEntry(
		"public-producer-b",
		"PUBLIC_OPINION_B",
		true,
	);
	for (const [exitCode, cancelled] of [
		[0, false],
		[7, false],
		[undefined, true],
		[undefined, false],
	] as const)
		manager.appendMessage({
			role: "bashExecution",
			command: "PRIVATE_SHELL_COMMAND",
			output: "PRIVATE_SHELL_OUTPUT",
			exitCode,
			cancelled,
			truncated: false,
			timestamp: 2,
		});
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	assert.equal(
		projection.rows.find((row) => row.kind === "assistant")?.text,
		report,
	);
	const tools = projection.rows.filter((row) => row.kind === "tool");
	assert.deepEqual(
		tools.map((row) => row.status),
		["pending", "returned", "returned", "error", "cancelled", "unknown"],
	);
	assert.equal(tools[0]?.callId, "ordinary-read");
	assert.equal(tools[1]?.callId, "ordinary-read");
	assert.equal(tools[1]?.callEntryId, callEntryId);
	assert.deepEqual(
		projection.rows
			.filter((row) => row.kind === "custom")
			.map((row) => row.customType),
		["public-producer-a", "public-producer-b"],
	);
	const request = buildUnlockReviewRequest(projection, {
		action: "unlock",
		reasonType: "JOB_DONE",
		reason: "done",
	});
	const json = JSON.stringify(request);
	for (const privateBody of [
		"PRIVATE_ARGUMENT_PATH",
		"PRIVATE_FILE_BODY",
		"PRIVATE_SHELL_COMMAND",
		"PRIVATE_SHELL_OUTPUT",
	])
		assert.equal(json.includes(privateBody), false);
	assert.equal(json.split(report).length - 1, 1);
	assert.equal(request.evidence, undefined);
});

test("F5 admission: necessary gaps suppress even a valid service challenge without fake observations", async () => {
	const request = buildUnlockReviewRequest(
		{
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [],
			gaps: [
				{ entryId: "public-unavailable-source", reason: "unsupported-content" },
			],
			sourceHeadId: null,
			compactionBoundaryId: null,
		},
		{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
	);
	const challenge = fakeService(async () =>
		reviewResult({
			answers: {
				[UNLOCK_REVIEW_QUESTION_ID]: {
					type: "choice",
					choice: "challenged",
					probabilities: {},
					confidence: 1,
				},
			},
		}),
	);
	const report = await runUnlockReview(
		challenge.service,
		request,
		new AbortController().signal,
	);
	assert.deepEqual(report, {
		outcome: {
			kind: "incomplete",
			reason: "unsupported-content",
			stage: "not-submitted",
		},
	});
	assert.equal(challenge.calls.length, 0);
	const empty = buildUnlockReviewRequest(
		{
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [],
			gaps: [],
			sourceHeadId: null,
			compactionBoundaryId: null,
		},
		{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
	);
	const fake = fakeService(async () => reviewResult());
	assert.equal(
		(await runUnlockReview(fake.service, empty, new AbortController().signal))
			.outcome.kind,
		"supported",
	);
	assert.equal(fake.calls.length, 1);
});

// ---------- request serialization ----------

test("F4: packet retains selected scope and earlier delivery once in fixed state", async () => {
	const projection = {
		projectionVersion:
			UNLOCK_REVIEW_PROJECTION_VERSION as typeof UNLOCK_REVIEW_PROJECTION_VERSION,
		rows: [
			{
				index: 0,
				kind: "user" as const,
				entryId: "early",
				text: "EARLY_SCOPE_SENTINEL",
			},
			{
				index: 1,
				kind: "assistant" as const,
				entryId: "middle",
				text: `MIDDLE_DELIVERY_SENTINEL${"x".repeat(10_000)}`,
			},
			{
				index: 2,
				kind: "user" as const,
				entryId: "late",
				text: "LATE_RESTRICTION_SENTINEL",
			},
		],
		gaps: [],
		sourceHeadId: "late",
		compactionBoundaryId: null,
	};
	const candidate = {
		action: "unlock" as const,
		reasonType: "JOB_DONE",
		reason: "all delivered",
	};
	const task = {
		authorityEntryIds: ["early", "late"],
		outstandingBefore: [],
		remainingClaim: [],
		evidenceEntryIds: [],
		proposedCoverage: [],
	};
	const request = buildUnlockReviewRequest(projection, candidate, task);
	const fixed = request.state.evidence as {
		userMessages: { entryId: string; index: number }[];
		deliveries: { entryId: string; index: number }[];
	};
	assert.deepEqual(
		fixed.userMessages.map(({ index }) => index),
		[0, 2],
	);
	assert.deepEqual(
		fixed.deliveries.map(({ index }) => index),
		[1],
	);
	assert.equal(request.state.sourceHeadId, "late");
	assert.equal(request.evidence, undefined);
	assert.ok(JSON.stringify(request.state).length > 8_000);
	for (const row of projection.rows)
		assert.equal(JSON.stringify(request).split(row.text).length - 1, 1);
	assert.deepEqual(
		buildUnlockReviewRequest(structuredClone(projection), candidate, task),
		request,
	);
	for (const changed of [
		{
			...projection,
			rows: projection.rows.map((row) =>
				row.index === 1 ? { ...row, text: "Different delivery" } : row,
			),
		},
		{
			...projection,
			rows: projection.rows.map((row) =>
				row.index === 1 ? { ...row, entryId: "different-origin" } : row,
			),
		},
		{ ...projection, compactionBoundaryId: "summary-boundary" },
	])
		assert.notDeepEqual(
			buildUnlockReviewRequest(changed, candidate, task),
			request,
		);
});

test("request carries labelled candidate, rubric, fixed rows and gaps", async (t) => {
	const { manager } = await fixture(t);
	user(manager, "build the feature");
	assistant(manager, "feature delivered and verified");
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	const request = buildUnlockReviewRequest(projection, {
		action: "unlock",
		reasonType: "JOB_DONE",
		reason: "all delivered",
	});
	assert.equal(
		request.state.projectionVersion,
		UNLOCK_REVIEW_PROJECTION_VERSION,
	);
	const candidate = request.state.candidate as Record<string, unknown>;
	assert.equal(candidate.action, "unlock");
	assert.equal(candidate.reasonType, "JOB_DONE");
	assert.equal(candidate.reason, "all delivered");
	const question = request.questions[UNLOCK_REVIEW_QUESTION_ID];
	assert.equal(question?.type, "choice");
	assert.deepEqual(
		question.type === "choice" ? Object.keys(question.criteria) : [],
		["supported", "challenged", "insufficient_evidence"],
	);
	const fixed = request.state.evidence as {
		userMessages: { entryId: string; text: string }[];
		deliveries: { entryId: string; text: string }[];
	};
	assert.equal(request.evidence, undefined);
	assert.equal(fixed.deliveries.length, 1);
	assert.equal(fixed.userMessages[0]?.entryId, projection.rows[0]?.entryId);
	assert.equal(fixed.userMessages[0]?.text, "build the feature");
	// Changing the candidate changes the factual input identity.
	const other = buildUnlockReviewRequest(projection, {
		action: "unlock",
		reasonType: "WAIT_USER",
		reason: "needs user",
	});
	assert.notDeepEqual(other.state, request.state);
});

// ---------- discovery ----------

test("discovery is absent/incompatible/available without probes", async (t) => {
	const key = Symbol.for("pi-llm-as-jev:service");
	const globals = globalThis as Record<symbol, unknown>;
	const previous = globals[key];
	t.after(() => {
		if (previous === undefined) delete globals[key];
		else globals[key] = previous;
	});
	delete globals[key];
	assert.equal(discoverUnlockReviewService().status, "unavailable");
	globals[key] = {
		version: 1,
		judge: async () => ({}),
		reviewVersion: 1,
		review: async () => ({}),
	};
	assert.equal(discoverUnlockReviewService().status, "incompatible");
	globals[key] = { version: 2 };
	assert.equal(discoverUnlockReviewService().status, "incompatible");
	const service: JudgmentService = {
		version: 2,
		judge: async () => {
			throw new Error("unexpected");
		},
		availability: async () => ({}),
	};
	globals[key] = service;
	const found = discoverUnlockReviewService();
	assert.equal(found.status, "available");
	if (found.status === "available") assert.equal(found.service, service);
});

// ---------- review outcomes ----------

const FIXTURE_USAGE = {
	input: 10,
	output: 5,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 15,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 },
};

function reviewResult(overrides: Partial<JudgeResult> = {}): JudgeResult {
	return {
		answers: {
			[UNLOCK_REVIEW_QUESTION_ID]: {
				type: "choice",
				choice: "supported",
				probabilities: {},
				confidence: 1,
			},
		},
		dropped: [],
		backend: "classifier",
		model: "typesafe/jev-1.13",
		stopReason: "stop",
		usage: FIXTURE_USAGE,
		...overrides,
	};
}

function fakeService(
	handler: (
		req: JudgeRequest,
		opts: { signal?: AbortSignal },
	) => Promise<JudgeResult>,
): {
	service: JudgmentService;
	calls: JudgeRequest[];
	signals: (AbortSignal | undefined)[];
} {
	const calls: JudgeRequest[] = [];
	const signals: (AbortSignal | undefined)[] = [];
	return {
		calls,
		signals,
		service: {
			version: 2,
			judge: async (req, opts) => {
				calls.push(req);
				signals.push(opts?.signal);
				return handler(req, opts ?? {});
			},
			availability: async () => {
				throw new Error("availability probe must not be called");
			},
		},
	};
}

test("supported and challenged map to outcomes; signal is forwarded, no timeoutMs", async () => {
	const { service, calls, signals } = fakeService(async () => reviewResult());
	const controller = new AbortController();
	const request = buildUnlockReviewRequest(
		{
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [],
			gaps: [],
			sourceHeadId: null,
			compactionBoundaryId: null,
		},
		{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
	);
	const report = await runUnlockReview(service, request, controller.signal);
	assert.equal(report.outcome.kind, "supported");
	assert.equal(report.backend, "classifier");
	assert.equal(report.model, "typesafe/jev-1.13");
	assert.deepEqual(report.usage, {
		input: 10,
		output: 5,
		totalTokens: 15,
		costTotal: 0.001,
	});
	assert.equal(calls.length, 1);
	assert.equal(signals[0], controller.signal);
	assert.deepEqual(Object.keys(calls[0] ?? {}).sort(), ["questions", "state"]);

	const challenged = fakeService(async () =>
		reviewResult({
			answers: {
				[UNLOCK_REVIEW_QUESTION_ID]: {
					type: "choice",
					choice: "challenged",
					probabilities: {},
					confidence: 1,
				},
			},
		}),
	);
	const report2 = await runUnlockReview(
		challenged.service,
		request,
		new AbortController().signal,
	);
	assert.equal(report2.outcome.kind, "challenged");
});

test("explicit abstention differs from a submitted review with no usable answer", async () => {
	const request = buildUnlockReviewRequest(
		{
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [],
			gaps: [],
			sourceHeadId: null,
			compactionBoundaryId: null,
		},
		{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
	);
	const run = async (result: Partial<JudgeResult>) => {
		const { service } = fakeService(async () => reviewResult(result));
		return runUnlockReview(service, request, new AbortController().signal);
	};
	assert.equal(
		(await run({ stopReason: "error", errorMessage: "timeout", answers: {} }))
			.outcome.kind,
		"incomplete",
	);
	const aborted = await run({ stopReason: "aborted", answers: {} });
	assert.equal(aborted.outcome.kind, "incomplete");
	if (aborted.outcome.kind === "incomplete")
		assert.equal(aborted.outcome.reason, "aborted");
	const insufficient = await run({
		answers: {
			[UNLOCK_REVIEW_QUESTION_ID]: {
				type: "choice",
				choice: "insufficient_evidence",
				probabilities: {},
				confidence: 1,
			},
		},
	});
	assert.deepEqual(insufficient.outcome, { kind: "abstained" });
	assert.deepEqual((await run({ answers: {} })).outcome, {
		kind: "incomplete",
		reason: "malformed",
		stage: "submitted",
	});
	// A dropped required answer is a declared decline, not a challenge.
	const dropped = await run({
		dropped: [UNLOCK_REVIEW_QUESTION_ID],
		answers: {},
	});
	if (dropped.outcome.kind === "incomplete")
		assert.equal(dropped.outcome.reason, "insufficient-evidence");
	const thrown = fakeService(async () => {
		throw new Error("boom");
	});
	const report = await runUnlockReview(
		thrown.service,
		request,
		new AbortController().signal,
	);
	assert.equal(report.outcome.kind, "incomplete");
});

test("missing usage stays absent and is never reported as zero", async () => {
	const { service } = fakeService(async () =>
		reviewResult({ usage: undefined }),
	);
	const report = await runUnlockReview(
		service,
		buildUnlockReviewRequest(
			{
				projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
				rows: [],
				gaps: [],
				sourceHeadId: null,
				compactionBoundaryId: null,
			},
			{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
		),
		new AbortController().signal,
	);
	assert.equal(report.outcome.kind, "supported");
	assert.equal(report.usage, undefined);
});

test("F7: malformed result and missing observation capability never reject or authorize", async () => {
	const accepted = reviewResult({
		answers: {
			[UNLOCK_REVIEW_QUESTION_ID]: {
				type: "choice",
				choice: "challenged",
				probabilities: {},
				confidence: 1,
			},
		},
	});
	const cases: unknown[] = [
		null,
		7,
		"result",
		[],
		{},
		{ ...accepted, stopReason: undefined },
		{ ...accepted, stopReason: "unknown" },
		{ ...accepted, dropped: undefined },
		{ ...accepted, dropped: null },
		{ ...accepted, dropped: "none" },
		{ ...accepted, dropped: [7] },
		{ ...accepted, answers: null },
		{ ...accepted, answers: {} },
		{
			...accepted,
			answers: {
				[UNLOCK_REVIEW_QUESTION_ID]: { type: "choice", choice: "unknown" },
			},
		},
		{ ...accepted, contextOverflow: true },
		{ ...accepted, answers: [] },
		{ ...accepted, answers: { [UNLOCK_REVIEW_QUESTION_ID]: null } },
		{
			...accepted,
			answers: {
				[UNLOCK_REVIEW_QUESTION_ID]: { type: "bool", probability: 1 },
			},
		},
	];
	const request = buildUnlockReviewRequest(
		{
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [],
			gaps: [],
			sourceHeadId: null,
			compactionBoundaryId: null,
		},
		{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
	);
	for (const value of cases) {
		const fake = fakeService(async () => value as JudgeResult);
		const report = await runUnlockReview(
			fake.service,
			request,
			new AbortController().signal,
		);
		assert.equal(
			report.outcome.kind,
			"incomplete",
			`payload ${JSON.stringify(value)}`,
		);
		assert.equal(fake.calls.length, 1);
	}
	const throwing = {
		...accepted,
		get dropped(): string[] {
			throw new Error("decode getter failed");
		},
	};
	assert.equal(
		(
			await runUnlockReview(
				fakeService(async () => throwing).service,
				request,
				new AbortController().signal,
			)
		).outcome.kind,
		"incomplete",
	);
});

test("F7: absent usage stays unknown and zero-confidence native answers remain accepted", async () => {
	const request = buildUnlockReviewRequest(
		{
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [],
			gaps: [],
			sourceHeadId: null,
			compactionBoundaryId: null,
		},
		{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
	);
	const absent = reviewResult({ usage: undefined });
	const unknown = await runUnlockReview(
		fakeService(async () => absent).service,
		request,
		new AbortController().signal,
	);
	assert.equal(unknown.outcome.kind, "supported");
	assert.equal(unknown.usage, undefined);
	const nativeAccepted = reviewResult({
		answers: {
			[UNLOCK_REVIEW_QUESTION_ID]: {
				type: "choice" as const,
				choice: "supported",
				confidence: 0,
				probabilities: {},
			},
		},
	});
	assert.equal(
		(
			await runUnlockReview(
				fakeService(async () => nativeAccepted).service,
				request,
				new AbortController().signal,
			)
		).outcome.kind,
		"supported",
	);
});

test("F4: bounded offline capacity fixture receives whole fixed state or returns incomplete", async () => {
	const request = buildUnlockReviewRequest(
		{
			projectionVersion: UNLOCK_REVIEW_PROJECTION_VERSION,
			rows: [
				{
					index: 0,
					kind: "user",
					entryId: "scope",
					text: `ALL_FIXED_FACTS${"y".repeat(9_000)}`,
				},
			],
			gaps: [],
			sourceHeadId: "scope",
			compactionBoundaryId: null,
		},
		{ action: "unlock", reasonType: "JOB_DONE", reason: "done" },
	);
	const fixedBytes = Buffer.byteLength(JSON.stringify(request.state), "utf8");
	for (const capacity of [fixedBytes, fixedBytes - 1]) {
		const transports: JudgeRequest["state"][] = [];
		const fake = fakeService(async (actual, opts) => {
			assert.deepEqual(actual, request);
			assert.equal(actual.evidence, undefined);
			assert.ok(JSON.stringify(actual.state).includes("ALL_FIXED_FACTS"));
			assert.deepEqual(Object.keys(opts), ["signal"]);
			// Contract stub, not sealed shared-engine or transport integration.
			if (Buffer.byteLength(JSON.stringify(actual.state), "utf8") > capacity) {
				return reviewResult({
					stopReason: "error",
					answers: {},
					contextOverflow: true,
					errorMessage: "Fixed state cannot fit fixture capacity",
				});
			}
			transports.push(actual.state);
			return reviewResult();
		});
		const report = await runUnlockReview(
			fake.service,
			request,
			new AbortController().signal,
		);
		const fits = capacity >= fixedBytes;
		assert.equal(report.outcome.kind, fits ? "supported" : "incomplete");
		assert.equal(fake.calls.length, 1);
		assert.equal(transports.length, fits ? 1 : 0);
		if (fits) assert.deepEqual(transports[0], request.state);
		else assert.equal(report.contextOverflow, true);
	}
});

// ---------- CustomMessageEntry typing guard ----------

test("custom_message entries project as custom rows", async (t) => {
	const { manager } = await fixture(t);
	manager.appendCustomMessageEntry(
		"other-extension:note",
		"public extension note",
		true,
		{ some: "details" },
	);
	const projection = buildUnlockReviewProjection(manager.buildContextEntries());
	const row = projection.rows.find((entry) => entry.kind === "custom");
	assert.equal(row?.text, "public extension note");
	void (0 as unknown as CustomMessageEntry);
});
