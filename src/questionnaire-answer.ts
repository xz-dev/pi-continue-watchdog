/**
 * Evidence that the single questionnaire admitted by an ask-only handoff
 * received a human answer. This module validates answer evidence only; it
 * never decides what the answer means or whether it authorizes anything.
 */

/** The one question admitted for the current handoff, as the assistant sent it. */
export interface AdmittedQuestion {
	readonly question: string;
	/** Option labels when the call supplied a well-formed option list. */
	readonly optionLabels?: readonly string[];
	/** Present only when the call stated it explicitly. */
	readonly multiSelect?: boolean;
}

export interface QuestionnaireTurn {
	/** The assistant message whose single call was admitted. */
	readonly message: unknown;
	/** Finalized top-level results of that assistant message's batch. */
	readonly toolResults: readonly unknown[];
	readonly callId: string;
	readonly toolName: string;
	readonly question: AdmittedQuestion;
}

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const nonblank = (value: unknown): value is string =>
	typeof value === "string" && value.trim().length > 0;

// The provider normalizes line terminators before presenting a question.
const normalizeLines = (text: string): string =>
	text.replace(/\r\n?|\u2028|\u2029/g, "\n");

/** Capture the admitted question; malformed input admits nothing. */
export function admittedQuestion(value: unknown): AdmittedQuestion | undefined {
	if (!isObject(value) || !nonblank(value.question)) return undefined;
	let optionLabels: string[] | undefined;
	if (Array.isArray(value.options)) {
		const labels = value.options.map((option) =>
			isObject(option) && nonblank(option.label) ? option.label : undefined,
		);
		if (labels.every((label): label is string => label !== undefined))
			optionLabels = labels;
	}
	return {
		question: value.question,
		...(optionLabels !== undefined && { optionLabels }),
		...(typeof value.multiSelect === "boolean" && {
			multiSelect: value.multiSelect,
		}),
	};
}

/**
 * The wording the user actually saw. Review can prepend an explanation to the
 * original question; it cannot replace or reorder it. Absent metadata means
 * the original single question was presented unchanged.
 */
function presentedWording(
	details: JsonObject,
	question: AdmittedQuestion,
): string | undefined {
	const original = normalizeLines(question.question);
	if (!("presentedQuestions" in details)) return original;
	const presented = details.presentedQuestions;
	if (!Array.isArray(presented) || presented.length !== 1) return undefined;
	const [row] = presented;
	if (!isObject(row) || row.originalIndex !== 0 || !nonblank(row.question))
		return undefined;
	const wording = normalizeLines(row.question);
	return wording === original || wording.endsWith(`\n\n${original}`)
		? wording
		: undefined;
}

function substantiveAnswer(
	answer: JsonObject,
	question: AdmittedQuestion,
): boolean {
	const labels = question.optionLabels;
	const kind = answer.kind;
	const typed = nonblank(answer.answer);
	if (
		answer.answer !== undefined &&
		answer.answer !== null &&
		typeof answer.answer !== "string"
	)
		return false;
	if (kind === "multi" || (kind === undefined && "selected" in answer)) {
		if (question.multiSelect === false) return false;
		const selected = answer.selected ?? [];
		if (!Array.isArray(selected)) return false;
		if (
			selected.some(
				(label) =>
					!nonblank(label) || (labels !== undefined && !labels.includes(label)),
			) ||
			new Set(selected).size !== selected.length
		)
			return false;
		return selected.length > 0 || typed;
	}
	if (kind === "option") {
		if (question.multiSelect === true || !typed) return false;
		return labels === undefined || labels.includes(answer.answer as string);
	}
	if (kind === "custom" || kind === undefined) return typed;
	return false;
}

/**
 * True only when the admitted call's own completed turn carries exactly one
 * successful, non-cancelled result with one substantive answer to that exact
 * question. Notes, audit dispositions and tool success alone are not answers.
 */
export function isAnsweredQuestionnaireTurn(turn: QuestionnaireTurn): boolean {
	const { message, toolResults, callId, toolName, question } = turn;
	if (!isObject(message) || message.role !== "assistant") return false;
	if (message.stopReason !== "toolUse" || !Array.isArray(message.content))
		return false;
	const calls = message.content.filter(
		(block) => isObject(block) && block.type === "toolCall",
	) as JsonObject[];
	if (
		calls.length !== 1 ||
		calls[0]?.id !== callId ||
		calls[0]?.name !== toolName
	)
		return false;
	if (toolResults.length !== 1) return false;
	const [result] = toolResults;
	if (
		!isObject(result) ||
		result.role !== "toolResult" ||
		result.toolCallId !== callId ||
		result.toolName !== toolName ||
		result.isError === true
	)
		return false;
	const details = result.details;
	if (!isObject(details) || details.cancelled !== false) return false;
	if (details.error !== undefined || details.presentationOutcome !== undefined)
		return false;
	if (
		"unanswered" in details &&
		(!Array.isArray(details.unanswered) || details.unanswered.length > 0)
	)
		return false;
	const wording = presentedWording(details, question);
	if (wording === undefined) return false;
	const answers = details.answers;
	if (!Array.isArray(answers) || answers.length !== 1) return false;
	const [answer] = answers;
	if (!isObject(answer)) return false;
	if ("questionIndex" in answer && answer.questionIndex !== 0) return false;
	if (
		typeof answer.question !== "string" ||
		normalizeLines(answer.question) !== wording
	)
		return false;
	return substantiveAnswer(answer, question);
}
