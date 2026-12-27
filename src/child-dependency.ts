import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import {
	closeSync,
	constants,
	fstatSync,
	openSync,
	readFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import type {
	ExtensionAPI,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Fields)
		: {};
}

interface Launch {
	readonly id: string;
	readonly sessionId: string;
	readonly owner: string;
	readonly call: string;
	readonly dir: string;
	readonly pid: unknown;
	readonly handle?: WeakRef<ChildProcess>;
	instance?: string;
	exit?: string;
	result?: boolean;
	routeLost?: boolean;
}

export type ChildState =
	| "running"
	| "startup failed"
	| "failed"
	| "cancelled"
	| "result available"
	| "exited without a verified result"
	| "unverified";
export interface ChildDependency {
	readonly source: "child";
	readonly entryId: string;
	readonly runId: string;
	readonly state: () => ChildState;
	readonly register: () => (() => void) | undefined;
}

// Only read the producer's fixed sidecar after joining a live launch event to a branch receipt.
function statusOf(launch: Launch): Fields {
	const fd = openSync(
		join(launch.dir, "status.json"),
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile() || stat.size > 512 * 1024) return {};
		return fields(JSON.parse(readFileSync(fd, "utf8")));
	} finally {
		closeSync(fd);
	}
}

function observe(launch: Launch): ChildState {
	try {
		const status = statusOf(launch);
		const proof = fields(status.processTerminal);
		const instance = proof.runnerProcessInstanceId;
		if (
			status.lifecycleArtifactVersion !== 3 ||
			status.runId !== launch.id ||
			status.sessionId !== launch.sessionId ||
			status.completionOwnerId !== launch.owner ||
			status.toolCallId !== launch.call ||
			status.mode !== "single" ||
			proof.version !== 1 ||
			proof.runId !== launch.id ||
			typeof instance !== "string" ||
			!instance ||
			(launch.instance && instance !== launch.instance) ||
			(launch.pid !== undefined && status.pid !== launch.pid) ||
			(status.completionOwnerProcess &&
				fields(status.completionOwnerProcess).pid !== process.pid)
		)
			return "unverified";
		launch.instance = instance;
		if (status.state === "failed")
			return typeof status.error === "string" &&
				status.error.startsWith("Subagent runner startup failed:")
				? "startup failed"
				: "failed";
		if (status.state === "cancelled" || status.state === "stopped")
			return "cancelled";
		if (status.state === "complete" || launch.result) return "result available";
		if (proof.state === "observed" || launch.exit === instance)
			return "exited without a verified result";
		if (launch.routeLost) return "unverified";
		const handle = launch.handle?.deref();
		if (handle && (handle.exitCode !== null || handle.signalCode !== null))
			return "exited without a verified result";
		if (
			proof.state === "pending" &&
			status.state === "running" &&
			!status.launcher &&
			!status.isNested &&
			fields(status.completionOwnerProcess).pid === process.pid &&
			typeof launch.pid === "number" &&
			Number.isSafeInteger(launch.pid) &&
			launch.pid > 0 &&
			launch.pid !== process.pid
		)
			return "running";
	} catch {
		/* A missing file or process is not proof of a terminal result. */
	}
	return "unverified";
}

/** Attachment-local observations, never an execution queue or a source of user authority. */
export function observeChildren(
	events: ExtensionAPI["events"],
	sessionId: string,
	changed: (id: string) => void,
) {
	const launches = new Map<string, Launch>();
	// Node publishes the object before assigning its PID. Join it at async-started, not at construction.
	const spawning = channel("child_process");
	const windows = new Map<string, Set<ChildProcess>>();
	const capture = (value: unknown) => {
		const handle = fields(value).process;
		if (handle instanceof ChildProcess)
			for (const set of windows.values()) if (set.size < 32) set.add(handle);
	};
	const end = (call?: string) => {
		if (call === undefined) windows.clear();
		else windows.delete(call);
		if (!windows.size) spawning.unsubscribe(capture);
	};
	const off: (() => void)[] = [];
	const dispose = () => {
		end();
		launches.clear();
		for (const remove of off.splice(0)) remove();
	};
	if (typeof events?.on !== "function") return;
	try {
		off.push(
			events.on("subagent:async-started", (value) => {
				const {
					id,
					sessionId: parent,
					completionOwnerId: owner,
					toolCallId: call,
					asyncDir: dir,
					pid,
					mode,
					lifecycleArtifactVersion,
				} = fields(value);
				if (
					parent !== sessionId ||
					mode !== "single" ||
					lifecycleArtifactVersion !== 3 ||
					typeof id !== "string" ||
					!id ||
					typeof owner !== "string" ||
					!owner ||
					typeof call !== "string" ||
					!call ||
					typeof dir !== "string" ||
					!isAbsolute(dir)
				)
					return;
				const previous = launches.get(id);
				if (
					previous &&
					previous.call === call &&
					previous.owner === owner &&
					previous.dir === dir &&
					previous.pid === pid
				)
					return;
				const matches = [...(windows.get(call) ?? [])].filter(
					(child) => child.pid === pid,
				);
				const handle =
					matches.length === 1 ? new WeakRef(matches[0]) : undefined;
				launches.set(id, { id, sessionId, owner, call, dir, pid, handle });
				end(call);
				if (previous) changed(id);
				if (launches.size > 32) {
					const first = launches.keys().next().value;
					if (first) {
						launches.delete(first);
						changed(first);
					}
				}
			}),
		);
		off.push(
			events.on("subagent:process-terminal", (value) => {
				const {
					version,
					runId,
					runnerProcessInstanceId: instance,
					state,
				} = fields(value);
				const launch = typeof runId === "string" && launches.get(runId);
				if (
					!launch ||
					version !== 1 ||
					typeof instance !== "string" ||
					!instance ||
					state === "pending" ||
					(launch.instance && launch.instance !== instance) ||
					launch.exit === instance
				)
					return;
				launch.exit = instance;
				changed(launch.id);
			}),
		);
		off.push(
			events.on("subagent:async-complete", (value) => {
				const event = fields(value);
				const launch =
					typeof event.runId === "string" && launches.get(event.runId);
				if (
					!launch ||
					launch.result ||
					event.sessionId !== sessionId ||
					event.completionOwnerId !== launch.owner ||
					(event.asyncDir !== undefined && event.asyncDir !== launch.dir) ||
					(event.toolCallId !== undefined &&
						event.toolCallId !== launch.call) ||
					(event.runnerProcessInstanceId !== undefined &&
						event.runnerProcessInstanceId !== launch.instance)
				)
					return;
				launch.result = true;
				changed(launch.id);
			}),
		);
	} catch {
		dispose();
		return;
	}
	return {
		dispose,
		end,
		begin(call: string) {
			if (!windows.size) spawning.subscribe(capture);
			windows.set(call, new Set());
		},
		identify(entry: SessionEntry): ChildDependency | undefined {
			if (
				entry.type !== "message" ||
				entry.message.role !== "toolResult" ||
				entry.message.toolName !== "subagent" ||
				entry.message.isError
			)
				return;
			const details = fields(entry.message.details);
			const launch =
				typeof details.runId === "string" && launches.get(details.runId);
			if (
				!launch ||
				entry.message.toolCallId !== launch.call ||
				details.asyncDir !== launch.dir ||
				details.asyncId !== launch.id ||
				details.mode !== "single"
			)
				return;
			return {
				source: "child",
				entryId: entry.id,
				runId: launch.id,
				state: () =>
					launches.get(launch.id) === launch ? observe(launch) : "unverified",
				register() {
					const child = launch.handle?.deref();
					const instance = launch.instance;
					if (
						!child ||
						!instance ||
						child.pid !== launch.pid ||
						child.exitCode !== null ||
						child.signalCode !== null
					)
						return;
					const cancel = () => {
						child.off("removeListener", removed);
						child.off("close", ended);
						child.off("error", lost);
					};
					const lost = () => {
						cancel();
						if (launches.get(launch.id) !== launch) return;
						launch.routeLost = true;
						changed(launch.id);
					};
					const removed = (_name: string | symbol, listener: unknown) => {
						if (listener === ended || listener === lost) lost();
					};
					const ended = () => {
						cancel();
						if (launches.get(launch.id) !== launch) return;
						launch.exit = instance;
						changed(launch.id);
					};
					// Self-remove as a pair so pre-emptive loss differs from normal delivery.
					child.on("close", ended);
					child.on("error", lost);
					child.on("removeListener", removed);
					return cancel;
				},
			};
		},
	};
}

export function includesChildNotice(details: unknown, runId: string): boolean {
	const runs = fields(details).runs;
	return Array.isArray(runs) && runs.some((run) => fields(run).runId === runId);
}
