import type {
	ExtensionContext,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { isTrustedTaskInput } from "./implicit-task-state.js";

/**
 * Active-branch user-intent evidence used by stop review and bounded recovery.
 *
 * This module deliberately does not assess tasks, draft ledger states, or turn
 * model text into authority. Historical implicit-task records are parsed by
 * implicit-task-state.ts as inert history; the live inputs below come only
 * from trusted user entries on the current branch.
 */

export interface TrustedUserInput {
	readonly id: string;
	readonly text: string;
	readonly workflow?: string;
}

export interface AuthorizedWorkEvidence {
	/** Trusted user entries in active-branch order. */
	readonly inputs: readonly TrustedUserInput[];
	/** Original user text in the same order, workflow expansions excluded. */
	readonly trustedUserText: readonly string[];
	/** Text bodies of successful tool results, retained only inside the host. */
	readonly toolText: readonly string[];
	/** Latest ordinary assistant text, useful only for locating already-linked checks. */
	readonly latestReport?: string;
}

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.flatMap((part) =>
			typeof part === "object" &&
			part !== null &&
			(part as { readonly type?: unknown }).type === "text" &&
			typeof (part as { readonly text?: unknown }).text === "string"
				? [(part as { readonly text: string }).text]
				: [],
		)
		.join("\n");
}

/** Keep a skill invocation name and direct arguments, never its expanded file. */
function userInputText(content: unknown): {
	readonly text: string;
	readonly workflow?: string;
} {
	const text = textOfContent(content);
	const skill =
		/^<skill name="([a-z0-9_-]+)" location="[^"\n]+">\n[\s\S]*\n<\/skill>(?:\n\n([\s\S]*))?$/i.exec(
			text,
		);
	return skill === null
		? { text }
		: { text: skill[2] ?? "", workflow: skill[1] };
}

/**
 * Capture trusted active-branch evidence for local host verification. Tool
 * text never leaves the privacy boundary; reviewers receive only the typed
 * projection built by unlock-review.ts.
 */
export function captureAuthorizedWorkEvidence(
	session: ExtensionContext["sessionManager"],
	branch: readonly SessionEntry[] = session.getBranch(),
): AuthorizedWorkEvidence {
	const inputs: TrustedUserInput[] = [];
	const trustedUserText: string[] = [];
	const toolText: string[] = [];
	let latestReport: string | undefined;
	for (const entry of branch) {
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (message.role === "user" && isTrustedTaskInput(session, entry)) {
			const input = userInputText(message.content);
			inputs.push({
				id: entry.id,
				text: input.text,
				...(input.workflow === undefined ? {} : { workflow: input.workflow }),
			});
			if (input.text.length > 0) trustedUserText.push(input.text);
			continue;
		}
		if (message.role === "toolResult" && message.isError !== true) {
			for (const part of message.content) {
				if (
					part.type === "text" &&
					part.text.length > 0 &&
					part.text.length <= 131_072
				)
					toolText.push(part.text);
			}
			continue;
		}
		if (message.role === "assistant" && message.stopReason === "stop") {
			const text = textOfContent(message.content);
			if (text.length > 0 && text.length <= 32_768) latestReport = text;
		}
	}
	return {
		inputs,
		trustedUserText,
		toolText: toolText.slice(-32),
		...(latestReport === undefined ? {} : { latestReport }),
	};
}

export function hasExplicitWorkHold(text: string): boolean {
	// Recognize direct stop/hold wording; the primary decision still owns
	// interpreting broader permissions and restrictions in the conversation.
	return /^(?:please\s+)?(?:stop\b|pause\b|cancel\b|hold (?:off|this|the work)\b|wait for (?:me|my approval)\b|do not (?:continue|proceed|check|verify)\b|don't (?:continue|proceed|check|verify)\b|先停|暂停|停止|取消|等我|不要(?:再)?(?:继续|执行|查|检查|核验|验证))/i.test(
		text.trim(),
	);
}

export function isExplicitWorkResumption(text: string): boolean {
	return /^(?:please\s+)?(?:continue|resume)(?:[.!]|\s+(?:the work|that task|with\b.*))?$|^(?:请)?(?:继续|恢复)(?:[。！]|(?:这项|之前的)任务)?$/i.test(
		text.trim(),
	);
}

export function isExplicitWorkCancellation(text: string): boolean {
	return /^(?:please\s+)?(?:cancel\b|取消)/i.test(text.trim());
}

export function explicitVerificationStep(text: string): string | undefined {
	const request = text.trim();
	if (
		request.length === 0 ||
		request.length > 1_000 ||
		hasExplicitWorkHold(request)
	)
		return undefined;
	// A reviewer choice has no action body. Carry an explicit verification
	// request forward verbatim; never infer an executable action from a URL.
	if (
		!/^(?:please\s+)?(?:verify\s|check\s|inspect\s|compare\s|确认|核对|核验|检查|验证)/i.test(
			request,
		)
	)
		return undefined;
	return `Review did not support stopping. Perform the verification the latest user request specifies (${JSON.stringify(request)}), only if it remains authorized after reconciling the live context. This does not authorize additional access, writes, publication or cleanup.`;
}

function compactScopeText(text: string, limit = 700): string {
	const compact = text.replace(/\s+/g, " ").trim();
	if (compact.length <= limit) return compact;
	return `${compact.slice(0, Math.max(0, limit - 1))}…`;
}

/**
 * Compose a conservative next action from the user's own active-branch scope.
 * It asks for verification inside that scope and explicitly denies expansion;
 * it never treats a model paraphrase, tool result, or callback as permission.
 */
export function buildAuthorizedVerificationStep(
	inputs: readonly TrustedUserInput[],
): string {
	const scope = inputs
		.map((input) => compactScopeText(input.text, 240))
		.filter((text) => text.length > 0)
		.slice(-4);
	if (scope.length === 0) {
		return (
			"Inspect the current state of the work already authorized in this session and run the relevant existing verification check once. " +
			"Do not expand scope, publish, clean up, or treat this recovery message as new permission."
		);
	}
	return (
		`Check the current state of the user's authorized request (${JSON.stringify(scope.join(" → "))}) ` +
		"with the relevant existing verification step once. Continue only work still inside that original scope; " +
		"do not publish, clean up, or expand scope without explicit user approval."
	);
}

/** Specific conservative check used when a promised external wake cannot be verified. */
export function buildExternalWakeVerificationStep(): string {
	return (
		"Inspect the exact external callback dependency once from attributable evidence " +
		"(for GitHub Actions, its repository, run id, revision and current status). " +
		"Do not assume a wake is registered, retry the unchanged check, publish, clean up, or expand scope."
	);
}
