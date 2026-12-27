import { createConnection } from "node:net";
import { isAbsolute } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// Native herdr:pi reports require process detection. A wrapped Pi can be invisible to it.
function resumeArgs(manager: ExtensionContext["sessionManager"]) {
	const file = manager.getSessionFile();
	for (const ref of [
		file && isAbsolute(file) ? file : undefined,
		manager.getSessionId(),
	]) {
		if (
			ref &&
			!ref.startsWith("-") &&
			!/['\p{Cc}]/u.test(ref) &&
			Buffer.byteLength(ref) + 11 <= 8192
		)
			return ["pi", "--session", ref];
	}
	return undefined;
}

let sequence = 0;
function send(
	endpoint: string,
	method: string,
	params: object,
	signal?: AbortSignal,
) {
	sequence = Math.max(sequence + 1, Date.now() * 1000);
	const id = `watchdog:${process.pid}:${sequence}`;
	const line = `${JSON.stringify({ id, method, params: { ...params, seq: sequence } })}\n`;
	return new Promise<boolean>((resolve) => {
		const socket = createConnection({ path: endpoint, signal });
		const timer = setTimeout(() => socket.destroy(), 500);
		socket.once("connect", () => socket.write(line));
		socket.once("error", () => socket.destroy());
		socket.once("close", () => {
			clearTimeout(timer);
			resolve(false);
		});
		let reply = "";
		socket.setEncoding("utf8");
		socket.on("data", (chunk) => {
			reply += chunk;
			if (reply.length > 8192) return socket.destroy();
			if (!reply.includes("\n")) return;
			try {
				const response = JSON.parse(reply);
				resolve(response.id === id && response.result != null);
			} catch {
				resolve(false);
			}
			socket.destroy();
		});
	}).catch(() => false);
}

/** Only the elected Watchdog TUI owner supplies a non-null state. */
export function registerHerdr(pi: ExtensionAPI, env: NodeJS.ProcessEnv) {
	const { HERDR_ENV, HERDR_PANE_ID: pane, HERDR_SOCKET_PATH: path } = env;
	if (HERDR_ENV !== "1" || !pane || !path || !pi.events?.on) return;
	const endpoint = process.platform === "win32" ? `\\\\.\\pipe\\${path}` : path;
	const identity = {
		pane_id: pane,
		source: "pi-continue-watchdog",
		agent: "pi",
	};
	let manager: ExtensionContext["sessionManager"] | undefined;
	let working: boolean | null = null;
	const blockers: (string | undefined)[] = [];
	const questionDepths = new Map<string, number>();
	let last: string | undefined;
	let flight: AbortController | undefined;

	function withdraw() {
		flight?.abort();
		flight = undefined;
		last = undefined;
		working = null;
	}

	// Sample after synchronous unlock/relock. Never send that intermediate idle edge.
	async function flush() {
		if (!manager || working === null || flight) return;
		const owner = new AbortController();
		flight = owner;
		try {
			await Promise.resolve();
			let previous: string | undefined;
			let attempts = 0;
			while (!owner.signal.aborted) {
				const state = blockers.length
					? "blocked"
					: working
						? "working"
						: "idle";
				const report = {
					...identity,
					state,
					message: blockers.at(-1),
					resume_argv: resumeArgs(manager),
				};
				const key = JSON.stringify(report);
				if (key === last) break;
				if (key !== previous) attempts = 0;
				if (++attempts > 2) break;
				previous = key;
				const ok = await send(
					endpoint,
					"pane.report_agent",
					report,
					owner.signal,
				);
				if (owner.signal.aborted) return;
				last = ok ? key : undefined;
			}
		} catch {
			// Reporting is optional and never controls Pi.
		} finally {
			if (flight === owner) flight = undefined;
		}
	}

	const off = pi.events.on("herdr:blocked", (data) => {
		if (
			!data ||
			typeof data !== "object" ||
			!("active" in data) ||
			typeof data.active !== "boolean"
		)
			return;
		if (data.active) {
			blockers.push(
				"label" in data && typeof data.label === "string"
					? data.label
					: undefined,
			);
		} else {
			blockers.pop();
		}
		void flush();
	});
	pi.on("tool_call", (event) => {
		if (event.toolName === "ask_user_question")
			questionDepths.set(event.toolCallId, blockers.length);
	});
	pi.on("tool_result", (event) => {
		if (event.toolName !== "ask_user_question") return;
		const depth = questionDepths.get(event.toolCallId);
		questionDepths.delete(event.toolCallId);
		// Only compensate for a missing close, never dismiss the outer prompt.
		if (depth !== undefined && blockers.length === depth + 1) {
			blockers.pop();
			void flush();
		}
	});
	pi.on("session_start", (_event, ctx) => {
		withdraw();
		manager = ctx.mode === "tui" ? ctx.sessionManager : undefined;
	});
	pi.on("session_shutdown", async (event) => {
		const release = working !== null && event.reason === "quit";
		withdraw();
		manager = undefined;
		blockers.length = 0;
		questionDepths.clear();
		off();
		if (release) await send(endpoint, "pane.release_agent", identity);
	});
	return (busy: boolean | null) => {
		if (busy === null) return withdraw();
		working = busy;
		void flush();
	};
}
