import assert from "node:assert/strict";
import test from "node:test";

import {
	type AdmittedQuestion,
	admittedQuestion,
	isAnsweredQuestionnaireTurn,
} from "../src/questionnaire-answer.js";

const TOOL = "ask_user_question";
const QUESTION = {
	header: "Publish",
	question: "Publish the report now?",
	multiSelect: false,
	options: [
		{ label: "Yes", description: "Publish." },
		{ label: "No", description: "Keep it local." },
	],
};
const MULTI = { ...QUESTION, question: "Which formats?", multiSelect: true };

function turn(
	details: unknown,
	options: {
		readonly question?: typeof QUESTION;
		readonly result?: Record<string, unknown>;
		readonly message?: Record<string, unknown>;
		readonly results?: unknown[];
	} = {},
) {
	const question = options.question ?? QUESTION;
	const admitted = admittedQuestion(question) as AdmittedQuestion;
	return {
		message: {
			role: "assistant",
			stopReason: "toolUse",
			content: [
				{
					type: "toolCall",
					id: "ask-1",
					name: TOOL,
					arguments: { questions: [question] },
				},
			],
			...options.message,
		},
		toolResults: options.results ?? [
			{
				role: "toolResult",
				toolCallId: "ask-1",
				toolName: TOOL,
				content: [{ type: "text", text: "receipt" }],
				details,
				isError: false,
				...options.result,
			},
		],
		callId: "ask-1",
		toolName: TOOL,
		question: admitted,
	};
}

const answer = (fields: Record<string, unknown>, question = QUESTION) => ({
	cancelled: false,
	answers: [{ questionIndex: 0, question: question.question, ...fields }],
});

test("admitted question capture rejects malformed questions", () => {
	assert.equal(admittedQuestion({ question: "  " }), undefined);
	assert.equal(admittedQuestion("Publish?"), undefined);
	assert.deepEqual(admittedQuestion({ question: "Q?" }), { question: "Q?" });
	assert.deepEqual(admittedQuestion(QUESTION), {
		question: QUESTION.question,
		optionLabels: ["Yes", "No"],
		multiSelect: false,
	});
});

test("selected, typed, multi-select, refusal, audited and minimal answers qualify", () => {
	const accepted: Array<[string, ReturnType<typeof turn>]> = [
		["option", turn(answer({ kind: "option", answer: "Yes" }))],
		["refusal option", turn(answer({ kind: "option", answer: "No" }))],
		[
			"typed refusal",
			turn(answer({ kind: "custom", answer: "No, keep it local" })),
		],
		["typed", turn(answer({ kind: "custom", answer: "CSV with a header" }))],
		[
			"multi without text",
			turn(
				answer({ kind: "multi", answer: null, selected: ["Yes", "No"] }, MULTI),
				{ question: MULTI },
			),
		],
		[
			"multi typed only",
			turn(answer({ kind: "multi", answer: "Both", selected: [] }, MULTI), {
				question: MULTI,
			}),
		],
		[
			"audited wording",
			turn({
				cancelled: false,
				answers: [
					{
						questionIndex: 0,
						question: `Review context.\n\n${QUESTION.question}`,
						kind: "option",
						answer: "Yes",
						notes: "with a note",
					},
				],
				presentedQuestions: [
					{
						originalIndex: 0,
						question: `Review context.\n\n${QUESTION.question}`,
					},
				],
				audit: { dispositions: [] },
			}),
		],
		[
			"minimal pair",
			turn({
				cancelled: false,
				answers: [{ question: QUESTION.question, answer: "No" }],
			}),
		],
	];
	for (const [label, value] of accepted)
		assert.equal(isAnsweredQuestionnaireTurn(value), true, label);
});

test("errors, cancellation, empty or skipped answers, notes alone and mismatches never qualify", () => {
	const ok = answer({ kind: "option", answer: "Yes" });
	const rejected: Array<[string, ReturnType<typeof turn>]> = [
		["cancelled", turn({ ...ok, cancelled: true })],
		["cancelled missing", turn({ answers: ok.answers })],
		["tool error", turn(ok, { result: { isError: true } })],
		["provider error", turn({ ...ok, error: "display_failed" })],
		[
			"presentation outcome",
			turn({ ...ok, presentationOutcome: "closed_unanswered" }),
		],
		["no details", turn(undefined)],
		["empty answers", turn({ cancelled: false, answers: [] })],
		[
			"audit with no presented question",
			turn({
				cancelled: false,
				answers: [],
				presentedQuestions: [],
				audit: { dispositions: [] },
			}),
		],
		["empty presentation", turn({ ...ok, presentedQuestions: [] })],
		[
			"presentation rewrites wording",
			turn({
				...ok,
				presentedQuestions: [{ originalIndex: 0, question: "Other?" }],
			}),
		],
		[
			"presentation index conflict",
			turn({
				...ok,
				presentedQuestions: [{ originalIndex: 1, question: QUESTION.question }],
			}),
		],
		["skipped", turn({ ...ok, unanswered: [0] })],
		["malformed skipped", turn({ ...ok, unanswered: "0" })],
		[
			"two answers",
			turn({ cancelled: false, answers: [ok.answers[0], ok.answers[0]] }),
		],
		["note only", turn(answer({ kind: "custom", answer: null, notes: "hm" }))],
		["blank typed", turn(answer({ kind: "custom", answer: "   " }))],
		[
			"empty selection",
			turn(answer({ kind: "multi", answer: null, selected: [] }, MULTI), {
				question: MULTI,
			}),
		],
		[
			"invalid selection",
			turn(
				answer({ kind: "multi", answer: null, selected: ["Maybe"] }, MULTI),
				{
					question: MULTI,
				},
			),
		],
		[
			"duplicate selection",
			turn(
				answer(
					{ kind: "multi", answer: null, selected: ["Yes", "Yes"] },
					MULTI,
				),
				{ question: MULTI },
			),
		],
		[
			"multi on single-select",
			turn(answer({ kind: "multi", answer: null, selected: ["Yes"] })),
		],
		["unknown option", turn(answer({ kind: "option", answer: "Maybe" }))],
		["unknown kind", turn(answer({ kind: "chat", answer: "Yes" }))],
		["non-string answer", turn(answer({ kind: "custom", answer: 1 }))],
		["wrong question", turn(answer({ question: "Other?", answer: "Yes" }))],
		[
			"missing question",
			turn({ cancelled: false, answers: [{ answer: "Yes" }] }),
		],
		["index conflict", turn(answer({ questionIndex: 1, answer: "Yes" }))],
		["wrong call", turn(ok, { result: { toolCallId: "ask-2" } })],
		["wrong tool", turn(ok, { result: { toolName: "read" } })],
		["not a tool result", turn(ok, { result: { role: "assistant" } })],
		["no result", turn(ok, { results: [] })],
		[
			"extra result",
			turn(ok, {
				results: [
					turn(ok).toolResults[0],
					{ role: "toolResult", toolCallId: "x", toolName: "read" },
				],
			}),
		],
		["aborted message", turn(ok, { message: { stopReason: "aborted" } })],
		[
			"mixed message",
			turn(ok, {
				message: {
					content: [
						{ type: "toolCall", id: "ask-1", name: TOOL, arguments: {} },
						{ type: "toolCall", id: "edit-1", name: "edit", arguments: {} },
					],
				},
			}),
		],
		[
			"other call in message",
			turn(ok, {
				message: {
					content: [
						{ type: "toolCall", id: "ask-2", name: TOOL, arguments: {} },
					],
				},
			}),
		],
	];
	for (const [label, value] of rejected)
		assert.equal(isAnsweredQuestionnaireTurn(value), false, label);
});
