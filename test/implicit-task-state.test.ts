import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	type ExtensionAPI,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { foldDecisionContext } from "../src/context-fold.js";
import {
	IMPLICIT_TASK_MESSAGE_TYPE,
	type ImplicitTaskState,
	isTrustedTaskInput,
	publishTaskState,
	readTaskBranch,
} from "../src/implicit-task-state.js";
import {
	projectBranchPreparation,
	projectCompactionPreparation,
} from "../src/summary-projection.js";

function openWork(
	manager: SessionManager,
	request = "Finish CI and verify main.",
) {
	const taskId = manager.appendMessage({
		role: "user",
		content: request,
		timestamp: 1,
	});
	manager.appendMessage({
		role: "assistant",
		content: [{ type: "text", text: "CI is pending." }],
		provider: "fixture",
		api: "openai-completions",
		model: "fixture",
		timestamp: 2,
		stopReason: "stop",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	});
	return {
		version: 1,
		taskId,
		revision: 1,
		sourceEntryIds: [taskId],
		remaining: [request],
		constraints: ["No release upload."],
		evidenceEntryIds: [],
		disposition: "active",
	} satisfies ImplicitTaskState;
}

function writer(manager: SessionManager): Pick<ExtensionAPI, "sendMessage"> {
	return {
		sendMessage(message, options) {
			assert.equal(options?.triggerTurn, false);
			assert.equal(message.display, false);
			assert.deepEqual(message.content, []);
			manager.appendCustomMessageEntry(
				message.customType,
				message.content,
				message.display,
				message.details,
			);
		},
	};
}

test("only a stock host falls back to trusting ordinary user entries", () => {
	const manager = SessionManager.inMemory();
	const ordinaryId = manager.appendMessage({
		role: "user",
		content: "Finish the test run.",
		timestamp: 1,
	});
	manager.appendMessage({
		role: "user",
		content: "New intercom message above.",
		timestamp: 2,
	});
	const [ordinary, synthetic] = manager.getBranch();
	assert.ok(ordinary && synthetic);
	assert.equal(isTrustedTaskInput(manager, ordinary), true);
	assert.equal(isTrustedTaskInput(manager, synthetic), false);
	for (const source of [
		"interactive",
		"rpc",
		"extension",
		undefined,
		"unknown",
	] as const) {
		const capable = Object.assign(manager, {
			getUserInputSource: (id: string) => {
				assert.equal(id, ordinaryId);
				return source;
			},
		});
		assert.equal(
			isTrustedTaskInput(capable, ordinary),
			source === "interactive" || source === "rpc",
		);
		assert.equal(isTrustedTaskInput(capable, synthetic), false);
	}
});

test("native task snapshots persist in details and identical transitions do not append again", (t) => {
	const root = mkdtempSync(
		join(
			process.platform === "win32" ? tmpdir() : "/var/tmp",
			"continue-task-state-",
		),
	);
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const manager = SessionManager.create(root, join(root, "sessions"));
	const state = openWork(manager);
	const ctx = { sessionManager: manager, isIdle: () => true };
	const first = publishTaskState(
		writer(manager),
		ctx,
		readTaskBranch(manager),
		state,
	);
	assert.ok(first);
	assert.deepEqual(first.state, state);
	assert.deepEqual(
		publishTaskState(writer(manager), ctx, first, { ...state, revision: 2 }),
		first,
	);
	assert.equal(
		manager.getEntries().filter((entry) => entry.type === "custom_message")
			.length,
		1,
	);
	const file = manager.getSessionFile();
	assert.ok(file);
	assert.deepEqual(readTaskBranch(SessionManager.open(file)), first);
});

test("unacknowledged, busy and stale publishes cannot report a new branch record", () => {
	const manager = SessionManager.inMemory("/var/tmp");
	const state = openWork(manager);
	const ctx = { sessionManager: manager, isIdle: () => true };
	const expected = readTaskBranch(manager);
	assert.equal(
		publishTaskState({ sendMessage() {} }, ctx, expected, state),
		null,
	);
	assert.equal(
		publishTaskState(
			writer(manager),
			{ ...ctx, isIdle: () => false },
			expected,
			state,
		),
		null,
	);
	manager.appendCustomEntry("test:other", {});
	assert.equal(publishTaskState(writer(manager), ctx, expected, state), null);
	assert.equal(readTaskBranch(manager).state, null);
});

test("active ancestry isolates a sibling completion and rejects its stale publication", () => {
	const manager = SessionManager.inMemory("/var/tmp");
	const ctx = { sessionManager: manager, isIdle: () => true };
	const task = openWork(manager);
	const initial = publishTaskState(
		writer(manager),
		ctx,
		readTaskBranch(manager),
		task,
	);
	assert.ok(initial?.recordId);
	const completed = publishTaskState(writer(manager), ctx, initial, {
		...task,
		revision: 2,
		disposition: "completed",
		remaining: [],
	});
	assert.ok(completed?.recordId);
	manager.branch(initial.recordId);
	const sibling = openWork(manager, "Investigate a different failing job.");
	assert.equal(
		publishTaskState(writer(manager), ctx, completed, sibling),
		null,
	);
	const selected = publishTaskState(
		writer(manager),
		ctx,
		readTaskBranch(manager),
		sibling,
	);
	assert.ok(selected?.recordId);
	assert.deepEqual(readTaskBranch(manager).state, sibling);
	manager.branch(completed.recordId);
	assert.equal(readTaskBranch(manager).state?.disposition, "completed");
	manager.branch(selected.recordId);
	assert.deepEqual(readTaskBranch(manager).state, sibling);
});

test("an unsupported newer snapshot does not revive older active work", () => {
	const manager = SessionManager.inMemory("/var/tmp");
	const task = openWork(manager);
	const ctx = { sessionManager: manager, isIdle: () => true };
	assert.ok(
		publishTaskState(writer(manager), ctx, readTaskBranch(manager), task),
	);
	const newer = manager.appendCustomMessageEntry(
		IMPLICIT_TASK_MESSAGE_TYPE,
		[],
		false,
		{
			...task,
			version: 2,
		},
	);
	assert.equal(readTaskBranch(manager).recordId, newer);
	assert.equal(readTaskBranch(manager).state, null);
});

test("compaction may drop model context without dropping the active task snapshot", () => {
	const manager = SessionManager.inMemory();
	const ctx = { sessionManager: manager, isIdle: () => true };
	const task = openWork(manager);
	assert.ok(
		publishTaskState(writer(manager), ctx, readTaskBranch(manager), task),
	);
	manager.appendCompaction("Historical work", null, 100);
	assert.equal(
		foldDecisionContext(manager.buildSessionContext().messages).length,
		1,
	);
	assert.deepEqual(readTaskBranch(manager).state, task);
});

test("task records are absent from ordinary context and both native summary inputs", () => {
	const manager = SessionManager.inMemory("/var/tmp");
	const state = openWork(manager);
	const ctx = { sessionManager: manager, isIdle: () => true };
	const unrelated = manager.appendCustomMessageEntry(
		"other:implicit-task",
		"keep",
		false,
	);
	const saved = publishTaskState(
		writer(manager),
		ctx,
		readTaskBranch(manager),
		state,
	);
	assert.ok(saved?.recordId);
	const history = manager.buildSessionContext().messages;
	assert.equal(history.length, 4);
	assert.equal(foldDecisionContext(history).length, 3);
	const cut = manager.appendCustomEntry("test:stop", {});
	const branch = manager.getBranch();
	const preparation = {
		firstKeptEntryId: cut,
		messagesToSummarize: history.slice(0, 2),
		turnPrefixMessages: history.slice(2),
	};
	projectCompactionPreparation(preparation, branch);
	assert.deepEqual(
		[...preparation.messagesToSummarize, ...preparation.turnPrefixMessages],
		foldDecisionContext(history),
	);
	const tree = { entriesToSummarize: [...branch] };
	projectBranchPreparation(tree, branch);
	assert.equal(
		tree.entriesToSummarize.some((entry) => entry.id === saved.recordId),
		false,
	);
	assert.ok(tree.entriesToSummarize.some((entry) => entry.id === unrelated));
	assert.ok(
		manager
			.getBranch()
			.some(
				(entry) =>
					entry.type === "custom_message" &&
					entry.customType === IMPLICIT_TASK_MESSAGE_TYPE,
			),
	);
});
