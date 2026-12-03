import { isDeepStrictEqual } from "node:util";
import type {
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { isKnownCallbackWake, isPresentationOnlyMessage } from "./auto-lock.js";

export const IMPLICIT_TASK_MESSAGE_TYPE = "pi-continue-watchdog:implicit-task";

const TASK_DISPOSITIONS = [
	"active",
	"waiting",
	"paused",
	"completed",
	"cancelled",
] as const;
const MAX_TASK_ITEMS = 24;
const MAX_TASK_TEXT = 1_000;
const MAX_TASK_BYTES = 12_000;

export interface TaskDependency {
	readonly repository: string;
	readonly runId: string;
}

export interface ImplicitTaskState {
	readonly version: 1;
	readonly taskId: string;
	readonly revision: number;
	readonly sourceEntryIds: readonly string[];
	readonly remaining: readonly string[];
	readonly constraints: readonly string[];
	readonly evidenceEntryIds: readonly string[];
	readonly disposition: (typeof TASK_DISPOSITIONS)[number];
	readonly reason?: string;
	readonly dependency?: TaskDependency;
	readonly ciResult?: { readonly headSha: string; readonly success: boolean };
	readonly queriedRunIds?: readonly string[];
}

export type TaskBranch = ReturnType<typeof readTaskBranch>;

type TaskContext = Pick<ExtensionContext, "sessionManager" | "isIdle">;

function object(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.trim().length !== 0 &&
		value.length <= MAX_TASK_TEXT
	);
}

function list(value: unknown): value is string[] {
	return (
		Array.isArray(value) && value.length <= MAX_TASK_ITEMS && value.every(text)
	);
}

export function parseImplicitTaskState(
	value: unknown,
): ImplicitTaskState | null {
	if (!object(value)) return null;
	const {
		version,
		taskId,
		revision,
		sourceEntryIds,
		remaining,
		constraints,
		evidenceEntryIds,
		disposition,
		reason,
		dependency,
		ciResult,
		queriedRunIds,
	} = value;
	const validatedDisposition = TASK_DISPOSITIONS.find(
		(candidate) => candidate === disposition,
	);
	if (
		version !== 1 ||
		!text(taskId) ||
		typeof revision !== "number" ||
		!Number.isSafeInteger(revision) ||
		revision < 1 ||
		!list(sourceEntryIds) ||
		sourceEntryIds.length === 0 ||
		!list(remaining) ||
		!list(constraints) ||
		!list(evidenceEntryIds) ||
		validatedDisposition === undefined ||
		(reason !== undefined && !text(reason))
	) {
		return null;
	}
	let validatedDependency: TaskDependency | undefined;
	if (dependency !== undefined) {
		if (
			!object(dependency) ||
			!text(dependency.repository) ||
			!text(dependency.runId)
		) {
			return null;
		}
		validatedDependency = {
			repository: dependency.repository,
			runId: dependency.runId,
		};
	}
	let verifiedCI: ImplicitTaskState["ciResult"];
	if (ciResult !== undefined) {
		if (
			validatedDependency === undefined ||
			!object(ciResult) ||
			typeof ciResult.headSha !== "string" ||
			!/^[a-f0-9]{40}$/i.test(ciResult.headSha) ||
			typeof ciResult.success !== "boolean"
		)
			return null;
		verifiedCI = { headSha: ciResult.headSha, success: ciResult.success };
	}
	if (
		queriedRunIds !== undefined &&
		(validatedDependency === undefined ||
			!list(queriedRunIds) ||
			queriedRunIds.some((id) => !/^[1-9][0-9]{0,17}$/.test(id)))
	)
		return null;
	const state: ImplicitTaskState = {
		version,
		taskId,
		revision,
		sourceEntryIds: [...sourceEntryIds],
		remaining: [...remaining],
		constraints: [...constraints],
		evidenceEntryIds: [...evidenceEntryIds],
		disposition: validatedDisposition,
		...(reason === undefined ? {} : { reason }),
		...(validatedDependency === undefined
			? {}
			: { dependency: validatedDependency }),
		...(verifiedCI === undefined ? {} : { ciResult: verifiedCI }),
		...(queriedRunIds === undefined
			? {}
			: { queriedRunIds: [...new Set(queriedRunIds)] }),
	};
	return Buffer.byteLength(JSON.stringify(state)) <= MAX_TASK_BYTES
		? state
		: null;
}

export function isImplicitTaskMessage(value: unknown): boolean {
	return (
		object(value) &&
		value.role === "custom" &&
		value.customType === IMPLICIT_TASK_MESSAGE_TYPE
	);
}

function isTaskEntry(
	entry: SessionEntry,
): entry is Extract<SessionEntry, { type: "custom_message" }> {
	return (
		entry.type === "custom_message" &&
		entry.customType === IMPLICIT_TASK_MESSAGE_TYPE
	);
}

export function isTrustedTaskInput(
	session: TaskContext["sessionManager"],
	entry: SessionEntry,
): boolean {
	if (
		entry.type !== "message" ||
		entry.message.role !== "user" ||
		isPresentationOnlyMessage(entry.message) ||
		isKnownCallbackWake({ type: "message_start", message: entry.message })
	)
		return false;
	try {
		const sourceLookup = (
			session as typeof session & {
				getUserInputSource?: (entryId: string) => unknown;
			}
		).getUserInputSource;
		if (sourceLookup === undefined) return true;
		if (typeof sourceLookup !== "function") return false;
		const source = sourceLookup.call(session, entry.id);
		return source === "interactive" || source === "rpc";
	} catch {
		return false;
	}
}

export function readTaskBranch(
	session: TaskContext["sessionManager"],
	branch: readonly SessionEntry[] = session.getBranch(),
) {
	const latest = branch.findLast(isTaskEntry);
	return {
		sessionId: session.getSessionId(),
		leafId: branch.at(-1)?.id ?? null,
		recordId: latest?.id ?? null,
		// A bad newer snapshot cannot be ignored to revive older work.
		state: latest === undefined ? null : parseImplicitTaskState(latest.details),
	};
}

/** Publish only from an idle, checked branch. A queued send is not a receipt. */
export function publishTaskState(
	pi: Pick<ExtensionAPI, "sendMessage">,
	ctx: TaskContext,
	expected: TaskBranch,
	draft: ImplicitTaskState,
): TaskBranch | null {
	const state = parseImplicitTaskState(draft);
	if (state === null || !ctx.isIdle()) return null;
	const before = readTaskBranch(ctx.sessionManager);
	if (!isDeepStrictEqual(before, expected)) return null;
	if (
		isDeepStrictEqual(before.state, {
			...state,
			revision: before.state?.revision,
		})
	) {
		return before;
	}
	const revision =
		before.state?.taskId === state.taskId ? before.state.revision + 1 : 1;
	if (state.revision !== revision) return null;
	try {
		pi.sendMessage(
			{
				customType: IMPLICIT_TASK_MESSAGE_TYPE,
				content: [],
				display: false,
				details: state,
			},
			{ triggerTurn: false },
		);
	} catch {
		// An exception from a message listener need not mean the append failed.
	}
	const branch = ctx.sessionManager.getBranch();
	const record = branch.findLast(isTaskEntry);
	if (
		ctx.sessionManager.getSessionId() !== before.sessionId ||
		record === undefined ||
		record.id === before.recordId ||
		record.parentId !== before.leafId ||
		!isDeepStrictEqual(record.details, state)
	) {
		return null;
	}
	return {
		sessionId: before.sessionId,
		leafId: branch.at(-1)?.id ?? null,
		recordId: record.id,
		state,
	};
}
