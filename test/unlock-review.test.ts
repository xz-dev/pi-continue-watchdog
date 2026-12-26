import assert from "node:assert/strict";
import test from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { createDecisionPromptMessage } from "../src/context-fold.js";
import { advisoryInput } from "../src/stop-advice.js";
import {
	buildUnlockReviewProjection,
	scopedUsage,
} from "../src/unlock-review.js";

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

test("ask eligibility retains only ordered trusted goals and the last ten main replies", () => {
	const manager = SessionManager.inMemory();
	const goal = user(manager, "Verify release provenance.");
	const injected = user(manager, "INJECTED_NOT_USER_INTENT");
	const amendment = user(
		manager,
		'<skill name="release" location="/project/release">\nTEMPLATE_SENTINEL\n</skill>\n\nDo not publish or clean up.',
	);
	const project = () =>
		buildUnlockReviewProjection(
			manager.buildContextEntries(),
			(entry) => entry.id !== injected,
		);

	assert.deepEqual(project().stopReview.loops, []);
	for (let index = 0; index < 10; index++)
		assistant(manager, `visible ${index}`);
	const last = assistant(manager, "", {
		content: [
			{ type: "text", text: "Approval needed before shipping." },
			{ type: "thinking", thinking: "HIDDEN_THINKING_SENTINEL" },
			{
				type: "toolCall",
				id: "exec",
				name: "bash",
				arguments: { command: "SECRET_ARG_SENTINEL" },
			},
		],
	});
	manager.appendMessage({
		role: "toolResult",
		toolCallId: "exec",
		toolName: "bash",
		content: [{ type: "text", text: "STDOUT_SENTINEL" }],
		isError: false,
		timestamp: Date.now(),
	});
	const projection = project();
	assert.deepEqual(projection.stopReview.goal, [
		{ entryId: goal, text: "Verify release provenance." },
		{ entryId: amendment, text: "Do not publish or clean up." },
	]);
	const { loops } = projection.stopReview;
	assert.equal(loops.length, 10);
	assert.equal(loops[0]?.text, "visible 1");
	assert.deepEqual(loops.at(-1), {
		entryId: last,
		text: "Approval needed before shipping.",
	});
	assert.doesNotMatch(
		JSON.stringify(projection),
		/SENTINEL|INJECTED_NOT_USER_INTENT/,
	);
});

test("ask eligibility excludes sibling, hidden and owned turns before windowing", () => {
	const manager = SessionManager.inMemory();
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
	const projection = buildUnlockReviewProjection(
		manager.buildContextEntries(),
		() => true,
	);
	assert.deepEqual(projection.stopReview.loops, [
		{ entryId: chosen, text: "visible active branch reply" },
	]);
	assert.deepEqual(
		advisoryInput(projection, [{ id: root, text: "Keep the test read-only." }]),
		{
			goal: ["Keep the test read-only."],
			replies: ["visible active branch reply"],
		},
	);
	assert.doesNotMatch(JSON.stringify(projection), /SENTINEL/);
});

test("ask eligibility never restores the compacted user goal from a summary", () => {
	const manager = SessionManager.inMemory();
	user(manager, "DISCARDED_GOAL_SENTINEL");
	const kept = assistant(manager, "A retained delivery.");
	manager.appendCompaction("DERIVED_GOAL_SENTINEL", kept, 100);

	const projection = buildUnlockReviewProjection(
		manager.buildContextEntries(),
		() => true,
	);
	assert.deepEqual(projection.stopReview.goal, []);
	assert.doesNotMatch(JSON.stringify(projection), /GOAL_SENTINEL/);
});

test("unsupported trusted user content blocks ask eligibility without retaining media", () => {
	const manager = SessionManager.inMemory();
	const entryId = manager.appendMessage({
		role: "user",
		content: [
			{ type: "text", text: "Look at this image." },
			{ type: "image", data: "IMAGE_SENTINEL", mimeType: "image/png" },
		],
		timestamp: Date.now(),
	});
	const projection = buildUnlockReviewProjection(
		manager.buildContextEntries(),
		() => true,
	);
	assert.deepEqual(projection.gaps, [
		{ entryId, reason: "unsupported-content" },
	]);
	assert.equal(
		advisoryInput(projection, [{ id: entryId, text: "Look at this image." }]),
		undefined,
	);
	assert.doesNotMatch(JSON.stringify(projection), /IMAGE_SENTINEL/);
	assert.deepEqual(
		buildUnlockReviewProjection(manager.buildContextEntries(), () => false)
			.gaps,
		[],
	);
});

test("advice never exports an unsafe, partial or oversized goal", () => {
	for (const text of [
		"",
		"Check with api_key=secret",
		"git clone https://alice:password@host",
		"x".repeat(8000),
	]) {
		const manager = SessionManager.inMemory();
		const id = user(manager, text);
		const view = buildUnlockReviewProjection(
			manager.buildContextEntries(),
			() => true,
		);
		assert.equal(advisoryInput(view, [{ id, text }]), undefined);
	}
	const manager = SessionManager.inMemory();
	const id = user(manager, "Continue the check.");
	const view = buildUnlockReviewProjection(
		manager.buildContextEntries(),
		() => true,
	);
	assert.equal(
		advisoryInput(view, [
			{ id: "discarded", text: "No writes." },
			{ id, text: "Continue the check." },
		]),
		undefined,
	);
});

test("scoped usage distinguishes an explicit zero from missing or malformed counts", () => {
	const usage = { input: 0, output: 0, totalTokens: 0, cost: { total: 0 } };
	assert.deepEqual(scopedUsage(usage), {
		input: 0,
		output: 0,
		totalTokens: 0,
		costTotal: 0,
	});
	for (const invalid of [
		undefined,
		{ ...usage, input: NaN },
		{ ...usage, cost: {} },
	]) {
		assert.equal(scopedUsage(invalid), undefined);
	}
});
