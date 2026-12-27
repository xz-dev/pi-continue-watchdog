import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	bindObservedGitHubRun,
	inspectRelatedGitHubRuns,
	watchGitHubRun,
} from "../src/github-run-watcher.js";

const run = { repository: "example/owned", runId: "1482" };
const cwd = process.cwd();
const headSha = "a".repeat(40);

function result(status: string, conclusion: string = "", fields: object = {}) {
	return {
		code: 0,
		killed: false,
		truncated: false,
		stderr: "",
		stdout: JSON.stringify({
			databaseId: 1482,
			url: "https://github.com/example/owned/actions/runs/1482",
			headSha,
			status,
			conclusion,
			...fields,
		}),
	};
}

function fixture(...responses: ReturnType<typeof result>[]) {
	const calls: Array<{
		command: string;
		args: string[];
		signal?: AbortSignal;
	}> = [];
	const pi: Pick<ExtensionAPI, "exec"> = {
		async exec(command, args, options) {
			calls.push({ command, args, signal: options?.signal });
			const response = responses.shift();
			assert.ok(response, "unexpected inspection");
			return response;
		},
	};
	return { pi, calls };
}

const doNotStart = (): never => assert.fail("no watcher should start");

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

test("a model-proposed run needs an attributable exact observation in the task's repo", async () => {
	const { pi, calls } = fixture({
		...result("queued"),
		stdout: "git@github.com:example/owned.git\n",
	});
	const signal = new AbortController().signal;
	assert.equal(
		await bindObservedGitHubRun(
			pi,
			run,
			{ trustedUserText: [], toolText: ["run 1482 is pending"] },
			cwd,
			signal,
		),
		null,
	);
	assert.equal(calls.length, 0);
	assert.deepEqual(
		await bindObservedGitHubRun(
			pi,
			run,
			{ trustedUserText: [], toolText: [result("queued").stdout] },
			cwd,
			signal,
		),
		{ ...run, expectedHeadSha: headSha },
	);
	assert.deepEqual(calls[0].args, ["config", "--get", "remote.origin.url"]);
	const unrelated = fixture({
		...result("queued"),
		stdout: "https://github.com/other/repo.git\n",
	});
	assert.equal(
		await bindObservedGitHubRun(
			unrelated.pi,
			run,
			{ trustedUserText: [], toolText: [result("queued").stdout] },
			cwd,
			signal,
		),
		null,
	);
	assert.deepEqual(
		await bindObservedGitHubRun(
			unrelated.pi,
			run,
			{
				trustedUserText: [
					"Watch https://github.com/example/owned/actions/runs/1482",
				],
				toolText: [],
			},
			cwd,
			signal,
		),
		run,
	);
	assert.equal(unrelated.calls.length, 1);
});

test("REST run observations bind only the exact repo, ID and known revision", async () => {
	const rest = {
		id: Number(run.runId),
		html_url: `https://github.com/${run.repository}/actions/runs/${run.runId}`,
		head_sha: headSha.toUpperCase(),
		status: "in_progress",
		conclusion: null,
	};
	const origin = {
		...result("queued"),
		stdout: `git@github.com:${run.repository}.git`,
	};
	const signal = new AbortController().signal;
	const { pi, calls } = fixture(origin);
	const bind = (
		row: object,
		target: Parameters<typeof bindObservedGitHubRun>[1] = run,
	) =>
		bindObservedGitHubRun(
			pi,
			target,
			{
				trustedUserText: [],
				toolText: [JSON.stringify(row)],
			},
			cwd,
			signal,
		);
	assert.equal(await bind({ ...rest, id: 42 }), null);
	assert.equal(
		await bind({
			...rest,
			html_url: rest.html_url.replace(run.repository, "wrong/repo"),
		}),
		null,
	);
	assert.equal(
		await bind(rest, { ...run, expectedHeadSha: "b".repeat(40) }),
		null,
	);
	assert.equal(calls.length, 0);
	assert.deepEqual(await bind(rest), { ...run, expectedHeadSha: headSha });
	assert.equal(calls.length, 1);
});

test("an exact prior run with no listed SHA is still reverified by the primary CLI path", async () => {
	const { pi, calls } = fixture(
		{ ...result("queued"), stdout: "git@github.com:example/owned.git\n" },
		result("completed", "success"),
	);
	const signal = new AbortController().signal;
	const listed = JSON.stringify([
		{
			databaseId: 1482,
			status: "in_progress",
			url: "https://github.com/example/owned/actions/runs/1482",
		},
	]);
	const bound = await bindObservedGitHubRun(
		pi,
		run,
		{ trustedUserText: [], toolText: [listed] },
		cwd,
		signal,
	);
	assert.deepEqual(bound, run);
	assert.ok(bound);
	assert.deepEqual(await watchGitHubRun(pi, bound, cwd, signal, doNotStart), {
		kind: "terminal",
		run,
		conclusion: "success",
		headSha,
	});
	assert.deepEqual(
		calls.map(({ command }) => command),
		["git", "gh"],
	);
});

test("a run identifier that now advertises a different commit cannot arm a watch", async () => {
	const { pi } = fixture(result("queued", "", { headSha: "b".repeat(40) }));
	const reply = await watchGitHubRun(
		pi,
		{ ...run, expectedHeadSha: headSha },
		cwd,
		new AbortController().signal,
		doNotStart,
	);
	assert.equal(reply.kind, "unavailable");
});

test("related checks are commit-bound and do not repeat after their durable IDs are supplied", async () => {
	const root = "https://github.com/example/owned/actions/runs";
	const report = `[Retry](${root}/1482) and [Environments](${root}/1500); [unrelated](https://github.com/other/repo/actions/runs/9999).`;
	const origin = {
		...result("queued"),
		stdout: "git@github.com:example/owned.git",
	};
	const related = result("queued", "", {
		databaseId: 1500,
		url: `${root}/1500`,
	});
	const { pi, calls } = fixture(origin, result("queued"), related);
	const signal = new AbortController().signal;
	const inspected = await inspectRelatedGitHubRuns(
		pi,
		run,
		report,
		[],
		cwd,
		signal,
	);
	assert.equal(inspected?.kind, "checked");
	assert.deepEqual(inspected?.kind === "checked" && inspected.runIds, [
		"1482",
		"1500",
	]);
	assert.equal(
		await inspectRelatedGitHubRuns(
			pi,
			run,
			report,
			["1482", "1500"],
			cwd,
			signal,
		),
		null,
	);
	assert.deepEqual(
		calls.filter((call) => call.command === "gh").map(({ args }) => args[2]),
		["1482", "1500"],
	);
	const skew = fixture(
		origin,
		result("queued"),
		result("queued", "", {
			databaseId: 1500,
			url: `${root}/1500`,
			headSha: "b".repeat(40),
		}),
	);
	assert.equal(
		(await inspectRelatedGitHubRuns(skew.pi, run, report, [], cwd, signal))
			?.kind,
		"unavailable",
	);
});

test("invalid identities and off-repository results cannot create ownership", async () => {
	const { pi, calls } = fixture(
		result("queued", "", {
			url: "https://github.com/wrong/owned/actions/runs/1482",
		}),
	);
	const signal = new AbortController().signal;
	assert.equal(
		(
			await watchGitHubRun(
				pi,
				{ ...run, runId: "--help" },
				cwd,
				signal,
				doNotStart,
			)
		).kind,
		"unavailable",
	);
	assert.equal(calls.length, 0);
	assert.equal(
		(await watchGitHubRun(pi, run, cwd, signal, doNotStart)).kind,
		"unavailable",
	);
	assert.equal(calls.length, 1);
});

for (const conclusion of ["success", "failure", "cancelled"] as const) {
	test(`a verified already-terminal ${conclusion} has no process to claim`, async () => {
		const { pi, calls } = fixture(result("completed", conclusion));
		assert.deepEqual(
			await watchGitHubRun(
				pi,
				run,
				cwd,
				new AbortController().signal,
				doNotStart,
			),
			{ kind: "terminal", run, headSha, conclusion },
		);
		assert.equal(calls.length, 1);
	});
}

test("the first verified head pins a URL-only wait across completion", async () => {
	const { pi } = fixture(
		result("in_progress"),
		result("completed", "success", { headSha: "b".repeat(40) }),
	);
	const watcher = await watchGitHubRun(
		pi,
		run,
		cwd,
		new AbortController().signal,
		() => ({ started: Promise.resolve(true), closed: Promise.resolve(0) }),
	);
	assert.equal(watcher.kind, "watching");
	assert.equal((await watcher.completion).kind, "unavailable");
});

test("watch waits for a spawn receipt, then re-reads the bound run's real conclusion", async () => {
	const { pi, calls } = fixture(
		result("in_progress"),
		result("completed", "failure"),
	);
	const boot = deferred<boolean>();
	const close = deferred<number | null>();
	const registration = watchGitHubRun(
		pi,
		run,
		cwd,
		new AbortController().signal,
		(args, receivedCwd) => {
			assert.deepEqual(args, [
				"run",
				"watch",
				"1482",
				"--repo",
				"example/owned",
				"--interval",
				"15",
			]);
			assert.equal(receivedCwd, cwd);
			return { started: boot.promise, closed: close.promise };
		},
	);
	let registered = false;
	void registration.then(() => {
		registered = true;
	});
	await new Promise<void>((resolve) => setImmediate(resolve));
	assert.equal(registered, false);
	boot.resolve(true);
	const watcher = await registration;
	assert.equal(watcher.kind, "watching");
	close.resolve(0);
	assert.equal(
		watcher.kind === "watching" && (await watcher.completion).kind,
		"terminal",
	);
	if (watcher.kind === "watching")
		assert.deepEqual(await watcher.completion, {
			kind: "terminal",
			run,
			headSha,
			conclusion: "failure",
		});
	assert.equal(calls.length, 2);
	assert.deepEqual(calls[0].args, calls[1].args);
	assert.ok(
		calls.every((call) => call.command === "gh" && call.args[3] === "--repo"),
	);
});

test("the native process port emits a real spawn and close, without network", {
	skip: process.platform === "win32",
}, async (t) => {
	const directory = await mkdtemp(join("/var/tmp", "ci-watch-fixture-"));
	t.after(() => rm(directory, { recursive: true, force: true }));
	await writeFile(
		join(directory, "gh"),
		'#!/bin/sh\n[ "$1" = run ] && [ "$2" = watch ] && [ "$3" = 1482 ]\n',
		{ mode: 0o700 },
	);
	const oldPath = process.env.PATH;
	process.env.PATH = `${directory}:${oldPath ?? ""}`;
	t.after(() => {
		if (oldPath === undefined) delete process.env.PATH;
		else process.env.PATH = oldPath;
	});
	const { pi } = fixture(result("queued"), result("completed", "success"));
	const registered = await watchGitHubRun(
		pi,
		run,
		cwd,
		new AbortController().signal,
	);
	assert.equal(registered.kind, "watching");
	if (registered.kind === "watching")
		assert.deepEqual(await registered.completion, {
			kind: "terminal",
			run,
			headSha,
			conclusion: "success",
		});
});

test("auth failure returns an incomplete result without fallback or provider detail", async () => {
	const raw = {
		...result("waiting"),
		code: 1,
		stderr: "private provider failure",
	};
	const { pi, calls } = fixture(raw);
	const response = await watchGitHubRun(
		pi,
		run,
		cwd,
		new AbortController().signal,
		doNotStart,
	);
	assert.equal(response.kind, "unavailable");
	assert.doesNotMatch(JSON.stringify(response), /private provider failure/);
	assert.equal(calls.length, 1);
});

test("watch cancellation, startup failure and nonterminal reinspection are not release conclusions", async () => {
	const auth = new AbortController();
	const initial = fixture(result("queued"));
	const close = deferred<number | null>();
	const watcher = await watchGitHubRun(
		initial.pi,
		run,
		cwd,
		auth.signal,
		(_args, _cwd, signal) => {
			signal.addEventListener("abort", () => close.resolve(null), {
				once: true,
			});
			return { started: Promise.resolve(true), closed: close.promise };
		},
	);
	assert.equal(watcher.kind, "watching");
	auth.abort();
	assert.equal(
		watcher.kind === "watching" && (await watcher.completion).kind,
		"unavailable",
	);
	assert.equal(initial.calls.length, 1);
	const setup = fixture(result("queued"));
	assert.equal(
		(
			await watchGitHubRun(
				setup.pi,
				run,
				cwd,
				new AbortController().signal,
				() => ({
					started: Promise.resolve(false),
					closed: Promise.resolve(null),
				}),
			)
		).kind,
		"unavailable",
	);
	const wrong = fixture(result("queued"), result("queued"));
	const noCompletion = await watchGitHubRun(
		wrong.pi,
		run,
		cwd,
		new AbortController().signal,
		() => ({ started: Promise.resolve(true), closed: Promise.resolve(0) }),
	);
	assert.equal(
		noCompletion.kind === "watching" && (await noCompletion.completion).kind,
		"unavailable",
	);
});
