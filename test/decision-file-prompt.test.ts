import assert from "node:assert/strict";
import test from "node:test";

import {
	buildDecisionFilePrompt,
	buildDecisionFileReaskPrompt,
	validateTaskAssessment,
} from "../src/decision-protocol.js";

const reasons = ["JOB_DONE", "WAIT_USER", "WAIT_CALLBACK"];
const continueReasons = ["WORK_REMAINS", "VERIFYING"];
const file = '/var/tmp/private decision/quoted "result".json';

test("an explicit stop precedes alternatives, but silence does not force review", () => {
	const prompt = buildDecisionFilePrompt(
		"Check work.",
		reasons,
		continueReasons,
		file,
		false,
		true,
	);
	assert.match(
		prompt,
		/explicitly explains why it stopped, first submit BLOCKED or DONE/,
	);
	assert.match(prompt, /disputed next step and any gap/);
	assert.match(prompt, /format correction is not a rejection/);
	assert.match(prompt, /address that objection directly/);
	assert.match(prompt, /unexplained stop, continue directly/);
	assert.ok(
		prompt.indexOf("faithful Advocate") < prompt.indexOf("Choose the outcome"),
	);
});

test("file decision guidance preserves scope and delivery rules without a result function", () => {
	const prompt = buildDecisionFilePrompt(
		"Assess the authorized work.",
		reasons,
		continueReasons,
		file,
	);
	assert.doesNotMatch(prompt, /\bcw\b|reserved function/);
	assert.match(prompt, /using the write tool and no other tool/);
	assert.match(
		prompt,
		/Exclude work already delivered, cancelled, or superseded/,
	);
	assert.match(
		prompt,
		/Your own earlier confirmation question is not evidence/,
	);
	assert.match(prompt, /a suggested future workflow step/);
	assert.match(
		prompt,
		/reconcile that prerequisite before directing the same action again/,
	);
	assert.match(prompt, /cite the applicable instruction or observed result/);
	assert.match(
		prompt,
		/Never substitute a questionnaire for a required workflow invocation/,
	);
	assert.match(prompt, /absence of tool calls alone is not a blocker/);
	assert.match(
		prompt,
		/reason_content never substitutes for a missing deliverable/,
	);
	assert.match(prompt, /dependency_ref/);
	assert.doesNotMatch(
		prompt,
		/WAIT_CALLBACK|JOB_DONE|WORK_REMAINS|reason_type/,
	);
	const marker = prompt.match(
		/<watchdog_result_file>(.*?)<\/watchdog_result_file>/s,
	);
	assert.ok(marker);
	assert.equal(JSON.parse(marker[1]), file);
});

test("private ask-only guidance requires main tool availability and never grants child tool execution", () => {
	const available = buildDecisionFilePrompt(
		"Decide.",
		reasons,
		continueReasons,
		file,
		true,
	);
	const unavailable = buildDecisionFilePrompt(
		"Decide.",
		reasons,
		continueReasons,
		file,
		false,
	);
	assert.match(available, /statement without a question mark/);
	assert.match(available, /"ask_only": true/);
	assert.match(available, /using the write tool and no other tool/);
	assert.match(available, /Do not call the questionnaire yourself/);
	assert.doesNotMatch(unavailable, /"ask_only": true/);
});

test("private assessments separate delivery, blockers and authorized progress", () => {
	const reason = "Check the current matrix.";
	const check = (action: unknown, fields: Record<string, unknown> = {}) =>
		validateTaskAssessment({ action, reason_content: reason, ...fields });
	assert.deepEqual(check(" continue ", { ask_only: true }), {
		valid: true,
		value: { kind: "continue", reason, askOnly: true },
	});
	assert.deepEqual(check("Done", { unrelated: true }), {
		valid: true,
		value: { kind: "done", reason },
	});
	for (const blocker of ["user", "dependency"]) {
		assert.deepEqual(check("BLOCKED", { blocker }), {
			valid: true,
			value: { kind: "blocked", blocker, reason },
		});
	}
	assert.deepEqual(
		check("BLOCKED", { blocker: "dependency", dependency_ref: "D1" }),
		{
			valid: true,
			value: {
				kind: "blocked",
				blocker: "dependency",
				dependencyRef: "D1",
				reason,
			},
		},
	);
	for (const invalid of [
		check("wait"),
		check("unlock", { reason_type: "WAIT_CALLBACK" }),
		check("WAIT_CALLBACK"),
		check("CONTINUE", { reason_type: "WORK_REMAINS" }),
		check("CONTINUE", { ask_only: "true" }),
		check("CONTINUE", { blocker: "user" }),
		check("DONE", { ask_only: true }),
		check("DONE", { dependency_ref: "D1" }),
		check("BLOCKED"),
		check("BLOCKED", { blocker: "unknown" }),
		check("BLOCKED", { blocker: "user", dependency_ref: "D1" }),
		check("BLOCKED", { blocker: "dependency", dependency_ref: "  " }),
		check("BLOCKED", { blocker: "dependency", dependency_ref: ["D1"] }),
		check("DONE", { reason_content: 4 }),
		check("DONE", { reason_content: " " }),
		check("DONE", { reason_content: "𠮷".repeat(1001) }),
	])
		assert.equal(invalid.valid, false);
	assert.equal(
		check("DONE", { reason_content: "𠮷".repeat(1000) }).valid,
		true,
	);
});

test("file correction teaches the same contract and includes the concrete validator error", () => {
	const prompt = buildDecisionFileReaskPrompt(
		"Assess current work.",
		reasons,
		continueReasons,
		file,
		"action is required",
	);
	assert.match(prompt, /failed validation: action is required/);
	assert.doesNotMatch(prompt, /\bcw\b|reserved function/);
	assert.match(prompt, /Only the host may request a further correction/);
	assert.match(prompt, /There is no wait action/);
});
