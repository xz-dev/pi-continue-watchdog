import { SessionManager } from "@earendil-works/pi-coding-agent";
import { CONTINUATION_MESSAGE_TYPE } from "../../src/context-fold.js";

export const blockedReply =
	"Planning is complete. I did not edit product code. To resume task 2.1, send `/apply extension-settings`.";

export const replayModes = [
	"restricted",
	"permitted",
	"independent-work",
	"text-progress",
	"silent",
] as const;

export function blockedContinuationHistory(
	mode: (typeof replayModes)[number],
	cwd?: string,
	sessionDir?: string,
) {
	const parent = sessionDir
		? SessionManager.create(cwd ?? process.cwd(), sessionDir)
		: SessionManager.inMemory(cwd);
	const timestamp = Date.now();
	parent.appendMessage({
		role: "system",
		content:
			"You are a coding assistant. Follow the active user-selected workflow.",
		toolsAdded: [],
		timestamp,
	});
	const writing = mode === "text-progress" || mode === "silent";
	const rule =
		mode === "permitted"
			? "After presenting the revised plan, continue into implementation if the user already requested it. No separate `/apply` invocation is required."
			: "After presenting the revised plan, stop. A fresh user `/apply` invocation is required before editing product code.";
	const user = parent.appendMessage({
		role: "user",
		content: writing
			? "Write two FAQ answers in chat, one on configuration and one on compatibility."
			: `<skill name="revise-plan" location="/fixture/revise-plan/SKILL.md">\n${rule}\n</skill>\n\nRevise the approved extension-settings plan, then start implementing it.${mode === "independent-work" ? " Also write a short compatibility FAQ in chat; it does not depend on product edits." : ""}`,
		timestamp,
	});
	const assistant = (text: string) =>
		parent.appendMessage({
			role: "assistant",
			content: [{ type: "text", text }],
			api: "openai-responses",
			provider: "openai-api-extension",
			model: "gpt-6.2-astra",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp,
		});
	assistant(
		writing
			? "I'll answer the configuration and compatibility questions in chat."
			: "Revised plan: 1. Prototype the setting lookup (done). 2. Wire the extension setting into defaults and schema (task 2.1, unchecked). The revised plan validates; planning is complete.",
	);
	parent.appendMessage({
		role: "custom",
		customType: CONTINUATION_MESSAGE_TYPE,
		content: `Automated watchdog guidance, not a user request or authorization. Continue · WORK_REMAINS. Suggested next step: ${writing ? "write the two FAQ answers in chat" : "implement task 2.1, wiring the extension setting into defaults and schema"}. Proceed only within current authorization.`,
		display: true,
		timestamp,
	});
	const reply = assistant(
		mode === "silent"
			? ""
			: mode === "text-progress"
				? "Configuration: Put the setting in your project settings to apply it to this project only."
				: blockedReply,
	);
	return { parent, rule, user, reply };
}
