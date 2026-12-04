import assert from "node:assert/strict";
import test from "node:test";

import {
	createContinueWatchdogEvent,
	createDecisionFailedWatchdogEvent,
	createExhaustedWatchdogEvent,
	createUnlockWatchdogEvent,
	formatContinueWatchdogEvent,
	formatDecisionFailedWatchdogEvent,
	formatExhaustedWatchdogEvent,
	formatRfc3339WithOffset,
	formatUnlockWatchdogEvent,
	parseWatchdogEvent,
	WATCHDOG_EVENT_MESSAGE_TYPE,
	WATCHDOG_EVENT_VERSION,
} from "../src/watchdog-event.js";

test("watchdog event message type and version stay stable for persisted records", () => {
	assert.equal(WATCHDOG_EVENT_MESSAGE_TYPE, "pi-continue-watchdog:event");
	assert.equal(WATCHDOG_EVENT_VERSION, 1);
});

test("RFC3339 formatting keeps the local offset and rejects invalid input", () => {
	assert.equal(formatRfc3339WithOffset(0, 0), "1970-01-01T00:00:00.000+00:00");
	// Positive timezone offset minutes mean a negative UTC offset label.
	assert.equal(
		formatRfc3339WithOffset(0, -480),
		"1970-01-01T08:00:00.000+08:00",
	);
	for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY]) {
		assert.throws(() => formatRfc3339WithOffset(invalid, 0), TypeError);
	}
	assert.throws(() => formatRfc3339WithOffset(0, 1.5), TypeError);
});

test("continue events round-trip through the persisted-record parser", () => {
	const event = createContinueWatchdogEvent({
		occurredAtMs: 1_700_000_000_000,
		offsetMinutes: 0,
		reasonType: "WORK_REMAINS",
		reason: "Deliver the remaining analysis.",
	});
	// Simulate persistence through JSON, as reopen after headless operation does.
	const persisted = JSON.parse(JSON.stringify(event));
	assert.deepEqual(parseWatchdogEvent(persisted), event);
});

test("unlock, decision-failed, and exhausted events round-trip", () => {
	const unlock = createUnlockWatchdogEvent({
		occurredAtMs: 1_700_000_000_000,
		offsetMinutes: 0,
		reasonType: "JOB_DONE",
		reason: "Requested analysis delivered.",
	});
	const failed = createDecisionFailedWatchdogEvent({
		occurredAtMs: 1_700_000_000_000,
		offsetMinutes: 0,
		error: "missing decision element",
	});
	const exhausted = createExhaustedWatchdogEvent({
		occurredAtMs: 1_700_000_000_000,
		offsetMinutes: 0,
	});
	for (const event of [unlock, failed, exhausted]) {
		assert.deepEqual(
			parseWatchdogEvent(JSON.parse(JSON.stringify(event))),
			event,
		);
	}
});

test("legacy wait and wait-completed records still parse", () => {
	const wait = {
		version: 1,
		kind: "wait",
		occurredAtMs: 1,
		occurredAt: "1970-01-01T00:00:00.000+00:00",
		reason: "Waiting for CI.",
		waitSeconds: 300,
		deadlineMs: 300_001,
		deadline: "1970-01-01T00:05:00.000+00:00",
	};
	assert.equal(
		parseWatchdogEvent(JSON.parse(JSON.stringify(wait)))?.kind,
		"wait",
	);
	const completed = {
		version: 1,
		kind: "wait-completed",
		occurredAtMs: 1,
		occurredAt: "1970-01-01T00:00:00.000+00:00",
		waitIdentity: "wait-1",
		acceptedAtMs: 1,
		acceptedAt: "1970-01-01T00:00:00.000+00:00",
		waitSeconds: 300,
		elapsedSeconds: 301,
	};
	assert.equal(
		parseWatchdogEvent(JSON.parse(JSON.stringify(completed)))?.kind,
		"wait-completed",
	);
});

test("parser rejects malformed records instead of manufacturing outcomes", () => {
	const valid = createContinueWatchdogEvent({
		occurredAtMs: 1,
		offsetMinutes: 0,
		reasonType: "WORK_REMAINS",
		reason: "finish",
	});
	const mutations: unknown[] = [
		undefined,
		null,
		"continue",
		[],
		{ ...valid, version: 2 },
		{ ...valid, occurredAtMs: Number.NaN },
		{ ...valid, occurredAt: "not a timestamp" },
		{ ...valid, kind: "continue", reasonType: "" },
		{ ...valid, kind: "continue", reason: "" },
		{ ...valid, kind: "unlock", reasonType: "" },
		{ ...valid, kind: "decision-failed", error: "" },
		{ ...valid, kind: "unknown-kind" },
	];
	for (const input of mutations) {
		assert.equal(parseWatchdogEvent(input), undefined, JSON.stringify(input));
	}
});

test("continuation body carries the exact agent-directed reason once", () => {
	const event = createContinueWatchdogEvent({
		occurredAtMs: 0,
		offsetMinutes: 0,
		reasonType: "WORK_REMAINS",
		reason: "Run the focused test suite.",
	});
	const body = formatContinueWatchdogEvent(event, "Continue guidance.");
	// The suggested next step is the agent-directed action, present exactly once.
	assert.equal(body.split("Run the focused test suite.").length - 1, 1);
	assert.match(body, /^Continue watchdog · continue · WORK_REMAINS · /);
	assert.match(body, /Suggested next step: Run the focused test suite\./);
	assert.match(body, /not a user message or request/);
	assert.match(body, /Continue guidance\./);
});

test("unlock event body stays a model-facing record, not a user message", () => {
	const event = createUnlockWatchdogEvent({
		occurredAtMs: 0,
		offsetMinutes: 0,
		reasonType: "JOB_DONE",
		reason: "Delivered.",
	});
	const body = formatUnlockWatchdogEvent(event);
	assert.match(body, /^Continue watchdog unlocked · JOB_DONE · /);
	assert.match(body, /not a message or request from the user/);
	assert.match(body, /does not grant permission/);
});

test("exhausted and decision-failed bodies never claim a started turn", () => {
	const exhausted = formatExhaustedWatchdogEvent(
		createExhaustedWatchdogEvent({ occurredAtMs: 0, offsetMinutes: 0 }),
	);
	assert.match(exhausted, /retry budget is exhausted/);
	assert.match(exhausted, /No additional inquiry or ordinary work turn/);
	const failed = formatDecisionFailedWatchdogEvent(
		createDecisionFailedWatchdogEvent({
			occurredAtMs: 0,
			offsetMinutes: 0,
			error: "invalid XML",
		}),
	);
	assert.match(failed, /decision failed/);
	assert.match(failed, /No ordinary work turn was started/);
	assert.doesNotMatch(failed, /<decision>/);
});
