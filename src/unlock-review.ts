import {
	convertToLlm,
	type SessionEntry,
	sessionEntryToContextMessages,
} from "@earendil-works/pi-coding-agent";
import { decisionDetails, foldDecisionContext } from "./context-fold.js";

export const UNLOCK_REVIEW_PROJECTION_VERSION = 6;
export const HUMAN_QUESTIONNAIRE_TOOL = "ask_user_question";

type VisibleText = { entryId: string; text: string };
export interface UnlockReviewProjection {
	readonly gaps: { entryId: string; reason: "unsupported-content" }[];
	readonly stopReview: { goal: VisibleText[]; loops: VisibleText[] };
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only local questionnaire eligibility needs this bounded view. The Auditor inherits the branch. */
export function buildUnlockReviewProjection(
	contextEntries: readonly SessionEntry[],
	trustedUser: (entry: SessionEntry) => boolean,
): UnlockReviewProjection {
	const pairs = contextEntries.flatMap((entry) =>
		sessionEntryToContextMessages(entry)
			.filter((wire) => convertToLlm([wire]).length > 0)
			.map((wire) => ({ entry, wire })),
	);
	const visible = new Set(foldDecisionContext(pairs.map(({ wire }) => wire)));
	const goal: VisibleText[] = [];
	const loops: VisibleText[] = [];
	const gaps: UnlockReviewProjection["gaps"] = [];
	for (const { entry, wire } of pairs) {
		if (
			!visible.has(wire) ||
			(wire.role !== "user" && wire.role !== "assistant")
		)
			continue;
		const entryId = entry.id;
		const content = wire.content;
		const text =
			typeof content === "string"
				? content
				: content
						.flatMap((block) => (block.type === "text" ? [block.text] : []))
						.join("\n");
		if (wire.role === "assistant") {
			if (
				"details" in wire &&
				isObject(wire.details) &&
				decisionDetails(wire.details.piInquiry)
			)
				continue;
			loops.push({ entryId, text });
		} else if (trustedUser(entry)) {
			const direct = text.replace(
				/^<skill name="[a-z0-9_-]+" location="[^"\n]+">\n[\s\S]*\n<\/skill>(?:\n\n|$)/i,
				"",
			);
			if (direct.trim()) goal.push({ entryId, text: direct });
			if (
				Array.isArray(content) &&
				content.some((block) => block.type !== "text")
			)
				gaps.push({ entryId, reason: "unsupported-content" });
		}
	}
	return { gaps, stopReview: { goal, loops: loops.slice(-10) } };
}

/** Terminal response only, never a cost estimate for a negotiation. */
export interface JudgeUsage {
	readonly input: number;
	readonly output: number;
	readonly totalTokens: number;
	readonly costTotal: number;
}

export function scopedUsage(value: unknown): JudgeUsage | undefined {
	if (!isObject(value)) return undefined;
	const { input, output, totalTokens, cost } = value;
	if (
		typeof input !== "number" ||
		!Number.isFinite(input) ||
		typeof output !== "number" ||
		!Number.isFinite(output) ||
		typeof totalTokens !== "number" ||
		!Number.isFinite(totalTokens) ||
		!isObject(cost) ||
		typeof cost.total !== "number" ||
		!Number.isFinite(cost.total)
	)
		return undefined;
	return { input, output, totalTokens, costTotal: cost.total };
}
