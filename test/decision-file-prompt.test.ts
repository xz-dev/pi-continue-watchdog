import assert from "node:assert/strict";
import test from "node:test";

import {
	buildDecisionFilePrompt,
	buildDecisionFileReaskPrompt,
	validateDecisionArguments,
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
		/explicitly explains why it stopped, first submit unlock/,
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
	assert.ok(prompt.includes(JSON.stringify(reasons)));
	assert.ok(prompt.includes(JSON.stringify(continueReasons)));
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

test("only an explicit continue marker carries ask-only intent", () => {
	const decision = {
		action: "continue",
		reason_type: "WORK_REMAINS",
		reason_content: "Ask first.",
	};
	for (const marker of [true, "true", undefined]) {
		const verdict = validateDecisionArguments(
			{ ...decision, ask_only: marker },
			reasons,
			continueReasons,
		);
		assert.ok(verdict.valid && verdict.decision.kind === "continue");
		assert.equal(verdict.decision.askOnly, marker === true ? true : undefined);
	}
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
