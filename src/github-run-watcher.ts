import { spawn } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface GitHubRunIdentity {
	readonly repository: string;
	readonly runId: string;
	readonly expectedHeadSha?: string;
}

const CONCLUSIONS = [
	"success",
	"failure",
	"cancelled",
	"skipped",
	"timed_out",
	"action_required",
	"neutral",
	"stale",
	"startup_failure",
] as const;
const PENDING = new Set([
	"queued",
	"in_progress",
	"waiting",
	"pending",
	"requested",
]);
const WATCH_TIMEOUT_MS = 15 * 60_000;
const INSPECT_TIMEOUT_MS = 15_000;

export interface GitHubRunTerminal {
	readonly kind: "terminal";
	readonly run: GitHubRunIdentity;
	readonly headSha: string;
	readonly conclusion: (typeof CONCLUSIONS)[number];
}

type WatchUnavailable = {
	readonly kind: "unavailable";
	readonly reason: string;
	readonly cause?: "authentication-required";
};
type WatchOutcome = GitHubRunTerminal | WatchUnavailable;
export type GitHubWatchRegistration =
	| WatchOutcome
	| {
			readonly kind: "watching";
			readonly run: GitHubRunIdentity;
			readonly completion: Promise<WatchOutcome>;
			cancel(): void;
	  };

interface WatchProcess {
	readonly started: Promise<boolean>;
	readonly closed: Promise<number | null>;
}

type StartWatchProcess = (
	args: string[],
	cwd: string,
	signal: AbortSignal,
) => WatchProcess;

type RunObservation =
	| GitHubRunTerminal
	| { readonly kind: "pending"; readonly headSha: string };

function unavailable(reason: string): WatchUnavailable {
	return { kind: "unavailable", reason };
}

export function validGitHubRunIdentity(run: GitHubRunIdentity): boolean {
	return (
		/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(run.repository) &&
		![".", ".."].includes(run.repository.split("/")[1]) &&
		/^[1-9][0-9]{0,17}$/.test(run.runId) &&
		(run.expectedHeadSha === undefined ||
			/^[a-f0-9]{40}$/i.test(run.expectedHeadSha))
	);
}

export function sameGitHubRun(
	a: GitHubRunIdentity,
	b: GitHubRunIdentity,
): boolean {
	return (
		a.runId === b.runId &&
		a.repository.toLowerCase() === b.repository.toLowerCase()
	);
}

function matchesRunUrl(raw: string, run: GitHubRunIdentity): boolean {
	try {
		const url = new URL(raw);
		return (
			url.origin === "https://github.com" &&
			!url.username &&
			!url.password &&
			url.pathname.toLowerCase() ===
				`/${run.repository.toLowerCase()}/actions/runs/${run.runId}`
		);
	} catch {
		return false;
	}
}

type ObservedGitHubRun = GitHubRunIdentity & {
	readonly url: string;
	readonly status: string;
	readonly conclusion?: GitHubRunTerminal["conclusion"];
};

/** Normalize the allowlisted fields shared by gh run JSON and REST run JSON. */
export function parseObservedGitHubRun(
	value: unknown,
): ObservedGitHubRun | null {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		return null;
	const row = value as Record<string, unknown>;
	const id = row.databaseId ?? row.id;
	const url = row.html_url ?? row.url;
	const sha = row.headSha ?? row.head_sha;
	const status = row.status;
	if (
		(typeof id !== "string" &&
			(typeof id !== "number" || !Number.isSafeInteger(id))) ||
		typeof url !== "string" ||
		typeof status !== "string" ||
		(!PENDING.has(status) && status !== "completed") ||
		(sha !== undefined &&
			(typeof sha !== "string" || !/^[a-f0-9]{40}$/i.test(sha)))
	)
		return null;
	const match =
		/^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/([1-9][0-9]{0,17})$/i.exec(
			url,
		);
	if (match === null || String(id) !== match[2]) return null;
	const run = { repository: match[1], runId: match[2] };
	if (!validGitHubRunIdentity(run)) return null;
	const conclusion = CONCLUSIONS.find(
		(candidate) => candidate === row.conclusion,
	);
	return {
		...run,
		url,
		status,
		...(sha === undefined ? {} : { expectedHeadSha: sha.toLowerCase() }),
		...(conclusion === undefined ? {} : { conclusion }),
	};
}

/** Model hints become watch targets only after an attributable observation in the task's scope. */
export async function bindObservedGitHubRun(
	pi: Pick<ExtensionAPI, "exec">,
	run: GitHubRunIdentity,
	evidence: {
		readonly trustedUserText: readonly string[];
		readonly toolText: readonly string[];
	},
	cwd: string,
	signal: AbortSignal,
): Promise<GitHubRunIdentity | null> {
	if (signal.aborted || !validGitHubRunIdentity(run)) return null;
	const explicitlyIdentified = evidence.trustedUserText.some((text) =>
		(
			text.match(
				/https:\/\/github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+\/actions\/runs\/[1-9][0-9]*(?![a-z0-9_/-])/gi,
			) ?? []
		).some((link) => matchesRunUrl(link, run)),
	);
	let sawMatchingRun = false;
	const observed = new Set<string>();
	for (const text of evidence.toolText) {
		for (const line of text.split("\n")) {
			if (line.length > 65_536 || !/^[[{]/.test(line.trimStart())) continue;
			try {
				const parsed: unknown = JSON.parse(line);
				for (const row of Array.isArray(parsed) ? parsed : [parsed]) {
					const observation = parseObservedGitHubRun(row);
					if (observation === null || !sameGitHubRun(observation, run))
						continue;
					sawMatchingRun = true;
					if (observation.expectedHeadSha !== undefined)
						observed.add(observation.expectedHeadSha);
				}
			} catch {
				/* Text or a partial JSON row is not a run observation. */
			}
		}
	}
	if (run.expectedHeadSha !== undefined)
		observed.add(run.expectedHeadSha.toLowerCase());
	if (
		observed.size > 1 ||
		(!explicitlyIdentified &&
			(!sawMatchingRun || !(await matchesGitHubOrigin(pi, run, cwd, signal))))
	)
		return null;
	const expectedHeadSha = [...observed][0];
	return expectedHeadSha === undefined ? run : { ...run, expectedHeadSha };
}

async function readCli(
	pi: Pick<ExtensionAPI, "exec">,
	command: string,
	args: string[],
	cwd: string,
	signal: AbortSignal,
): Promise<string | null> {
	if (signal.aborted) return null;
	try {
		const result = await pi.exec(command, args, {
			cwd,
			signal,
			timeout: INSPECT_TIMEOUT_MS,
			maxBuffer: 4096,
		});
		return !signal.aborted &&
			result.code === 0 &&
			!result.killed &&
			!result.truncated
			? result.stdout.trim()
			: null;
	} catch {
		return null;
	}
}

async function matchesGitHubOrigin(
	pi: Pick<ExtensionAPI, "exec">,
	run: GitHubRunIdentity,
	cwd: string,
	signal: AbortSignal,
): Promise<boolean> {
	const origin = await readCli(
		pi,
		"git",
		["config", "--get", "remote.origin.url"],
		cwd,
		signal,
	);
	const repo = origin?.match(
		/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9_.-]+\/[a-z0-9_.-]+?)(?:\.git)?$/i,
	)?.[1];
	return repo?.toLowerCase() === run.repository.toLowerCase();
}

/** Compare the real main refs independently of any copied CI or tool-result claim. */
export async function verifyMainAtGitHubRun(
	pi: Pick<ExtensionAPI, "exec">,
	run: GitHubRunIdentity,
	testedSha: string,
	cwd: string,
	signal: AbortSignal,
): Promise<boolean> {
	if (
		!validGitHubRunIdentity(run) ||
		!/^[a-f0-9]{40}$/i.test(testedSha) ||
		!(await matchesGitHubOrigin(pi, run, cwd, signal))
	)
		return false;
	const local = await readCli(
		pi,
		"git",
		["rev-parse", "--verify", "refs/heads/main^{commit}"],
		cwd,
		signal,
	);
	if (local === null || !/^[a-f0-9]{40}$/i.test(local)) return false;
	const remote = await readCli(
		pi,
		"gh",
		[
			"api",
			`repos/${run.repository}/git/ref/heads/main`,
			"--jq",
			".object.sha",
		],
		cwd,
		signal,
	);
	if (remote === null || remote.toLowerCase() !== local.toLowerCase())
		return false;
	return (
		local.toLowerCase() === testedSha.toLowerCase() ||
		(await readCli(
			pi,
			"git",
			["merge-base", "--is-ancestor", testedSha, local],
			cwd,
			signal,
		)) !== null
	);
}

function openOwnedWatch(
	args: string[],
	cwd: string,
	signal: AbortSignal,
): WatchProcess {
	const child = spawn("gh", args, {
		cwd,
		signal,
		windowsHide: true,
		stdio: "ignore",
		env: { ...process.env, GH_PROMPT_DISABLED: "1" },
	});
	const started = new Promise<boolean>((resolve) => {
		child.once("spawn", () => resolve(true));
		child.on("error", () => resolve(false));
	});
	const closed = new Promise<number | null>((resolve) => {
		child.once("close", (code) => resolve(code));
		child.on("error", () => resolve(null));
	});
	return { started, closed };
}

async function inspectRun(
	pi: Pick<ExtensionAPI, "exec">,
	run: GitHubRunIdentity,
	cwd: string,
	signal: AbortSignal,
): Promise<RunObservation | WatchUnavailable | null> {
	if (signal.aborted) return null;
	try {
		const result = await pi.exec(
			"gh",
			[
				"run",
				"view",
				run.runId,
				"--repo",
				run.repository,
				"--json",
				"databaseId,status,conclusion,url,headSha",
			],
			{
				cwd,
				signal,
				timeout: INSPECT_TIMEOUT_MS,
				maxBuffer: 32_768,
			},
		);
		if (signal.aborted || result.killed || result.truncated) return null;
		// gh documents 4 as authentication required. Other failures (including
		// transport errors and malformed results) do not establish this boundary.
		if (result.code === 4)
			return {
				kind: "unavailable",
				cause: "authentication-required",
				reason: "Inspecting this run requires GitHub authentication.",
			};
		if (result.code !== 0) return null;
		const value: unknown = JSON.parse(result.stdout);
		if (typeof value !== "object" || value === null) return null;
		const row = value as Record<string, unknown>;
		if (
			typeof row.databaseId !== "number" &&
			typeof row.databaseId !== "string"
		)
			return null;
		if (
			typeof row.databaseId === "number" &&
			!Number.isSafeInteger(row.databaseId)
		)
			return null;
		if (
			String(row.databaseId) !== run.runId ||
			typeof row.url !== "string" ||
			typeof row.headSha !== "string" ||
			!/^[a-f0-9]{40}$/i.test(row.headSha) ||
			(run.expectedHeadSha !== undefined &&
				row.headSha.toLowerCase() !== run.expectedHeadSha.toLowerCase())
		)
			return null;
		if (!matchesRunUrl(row.url, run)) return null;
		if (typeof row.status === "string" && PENDING.has(row.status))
			return { kind: "pending", headSha: row.headSha };
		if (row.status !== "completed") return null;
		const conclusion = CONCLUSIONS.find((item) => item === row.conclusion);
		return conclusion === undefined
			? null
			: { kind: "terminal", run, headSha: row.headSha, conclusion };
	} catch {
		return null;
	}
}

export type RelatedRunChecks =
	| null
	| WatchUnavailable
	| {
			readonly kind: "checked";
			readonly runIds: readonly string[];
			readonly summary: string;
			readonly primaryResult?: GitHubRunTerminal;
	  };

/** One bounded set of already-linked read-only checks, not a dependency poller. */
export async function inspectRelatedGitHubRuns(
	pi: Pick<ExtensionAPI, "exec">,
	run: GitHubRunIdentity,
	report: string | undefined,
	alreadyChecked: readonly string[],
	cwd: string,
	signal: AbortSignal,
): Promise<RelatedRunChecks> {
	if (report === undefined || signal.aborted || !validGitHubRunIdentity(run))
		return null;
	const related = new Set<string>();
	for (const line of report.split("\n")) {
		const links =
			line.match(
				/https:\/\/github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+\/actions\/runs\/[1-9][0-9]*/gi,
			) ?? [];
		if (!links.some((link) => matchesRunUrl(link, run))) continue;
		for (const link of links) {
			const runId = link.split("/").at(-1);
			if (
				runId !== undefined &&
				runId !== run.runId &&
				validGitHubRunIdentity({ ...run, runId }) &&
				matchesRunUrl(link, { ...run, runId }) &&
				!alreadyChecked.includes(runId)
			)
				related.add(runId);
		}
	}
	if (related.size === 0) return null;
	if (
		related.size > 3 ||
		alreadyChecked.length + related.size + 1 > 24 ||
		!(await matchesGitHubOrigin(pi, run, cwd, signal))
	) {
		return unavailable(
			"The related GitHub Actions checks are outside the bound repository or the inspection limit.",
		);
	}
	const runIds: string[] = [];
	const results: string[] = [];
	let expectedHeadSha = run.expectedHeadSha;
	let primaryResult: GitHubRunTerminal | undefined;
	for (const runId of [run.runId, ...related]) {
		if (alreadyChecked.includes(runId)) continue;
		// Without a bound SHA, do not inspect a new sibling after previously
		// consuming the primary run's one-time query.
		if (expectedHeadSha === undefined && runId !== run.runId)
			return unavailable("The related run has no current commit binding.");
		const observed = await inspectRun(
			pi,
			{ ...run, runId, expectedHeadSha },
			cwd,
			signal,
		);
		if (observed === null)
			return unavailable(
				"A related GitHub Actions status could not be verified for the bound run and revision.",
			);
		if (observed.kind === "unavailable") return observed;
		expectedHeadSha ??= observed.headSha;
		runIds.push(runId);
		results.push(
			`#${runId}: ${observed.kind === "pending" ? "pending" : observed.conclusion}`,
		);
		if (runId === run.runId && observed.kind === "terminal")
			primaryResult = observed;
	}
	return {
		kind: "checked",
		runIds,
		summary: results.join("; "),
		primaryResult,
	};
}

/** A live watch starts only on the actual process spawn receipt, not on a Promise allocation. */
export async function watchGitHubRun(
	pi: Pick<ExtensionAPI, "exec">,
	run: GitHubRunIdentity,
	cwd: string,
	parent: AbortSignal,
	start: StartWatchProcess = openOwnedWatch,
): Promise<GitHubWatchRegistration> {
	if (!validGitHubRunIdentity(run) || parent.aborted)
		return unavailable("No exact GitHub Actions run is available to watch.");
	const local = new AbortController();
	const signal = AbortSignal.any([parent, local.signal]);
	const before = await inspectRun(pi, run, cwd, signal);
	if (before === null)
		return unavailable(
			"The GitHub Actions status could not be verified for the bound run and revision.",
		);
	if (before.kind !== "pending") return before;
	let process: WatchProcess;
	try {
		process = start(
			["run", "watch", run.runId, "--repo", run.repository, "--interval", "15"],
			cwd,
			signal,
		);
	} catch {
		return unavailable("The GitHub Actions watcher could not be started.");
	}
	const timeout = setTimeout(() => local.abort(), WATCH_TIMEOUT_MS);
	timeout.unref();
	const completion: Promise<WatchOutcome> = process.closed
		.then(
			async (code) => {
				if (code !== 0 || signal.aborted)
					return unavailable(
						"The GitHub Actions watcher stopped before a verified conclusion.",
					);
				const after = await inspectRun(pi, run, cwd, signal);
				if (
					after?.kind === "terminal" &&
					after.headSha.toLowerCase() !== before.headSha.toLowerCase()
				)
					return unavailable(
						"The watched GitHub Actions revision changed before completion.",
					);
				return after?.kind === "terminal" || after?.kind === "unavailable"
					? after
					: unavailable(
							"The watcher exited without a verified GitHub Actions conclusion.",
						);
			},
			() => unavailable("The GitHub Actions watcher failed."),
		)
		.finally(() => clearTimeout(timeout));
	if (!(await process.started.catch(() => false)) || signal.aborted) {
		local.abort();
		clearTimeout(timeout);
		return unavailable(
			"The GitHub Actions watcher did not acknowledge startup.",
		);
	}
	return { kind: "watching", run, completion, cancel: () => local.abort() };
}
