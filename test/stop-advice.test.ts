import assert from "node:assert/strict";
import test from "node:test";
import { stopAdvice } from "../src/stop-advice.js";
import { classified, spyOnAdvice } from "./fixtures/stop-advice.js";

const input = () => ({ goal: ["Check CI only."], replies: ["Waiting."] });

for (const model of ["typesafe/jev", "other/clef"]) {
	test(`one typed choice from ${model} supplies only the advisory label`, async (t) => {
		let request: unknown;
		const counts = spyOnAdvice(t, (value) => {
			request = value;
			return {
				...classified("YES", model),
				errorMessage: "UNTRUSTED",
			};
		});
		const hint = await stopAdvice(input);
		assert.partialDeepStrictEqual(request, {
			state: input(),
			questions: { progress: { type: "choice" } },
		});
		assert.deepEqual(counts, { lookups: 1, calls: 1 });
		assert.deepEqual(
			Object.keys(
				(request as { questions: { progress: { criteria: object } } }).questions
					.progress.criteria,
			),
			["YES", "NO", "UNKNOWN"],
		);
		assert.match(
			hint ?? "",
			/^IMPORTANT: .*significant weight.*YES.*own verdict/,
		);
		assert.doesNotMatch(hint ?? "", /0\.98|UNTRUSTED/);
	});
}

test("no dispatch without safe input or a compatible service", async (t) => {
	for (const scenario of ["missing", "incompatible", "unsafe"]) {
		await t.test(scenario, async (sub) => {
			const counts = spyOnAdvice(
				sub,
				scenario === "missing" ? undefined : () => classified("TASK_COMPLETE"),
				scenario === "incompatible" ? 1 : 2,
			);
			assert.equal(
				await stopAdvice(scenario === "unsafe" ? () => undefined : input),
				undefined,
			);
			assert.equal(counts.calls, 0);
		});
	}
});

for (const cause of ["timeout", "takeover"]) {
	test(`${cause} stops waiting even when the service ignores abort`, {
		timeout: 2000,
	}, async (t) => {
		const parent = new AbortController();
		const deadline = new AbortController();
		const timer = t.mock.method(AbortSignal, "timeout", () => deadline.signal);
		let finish!: (value: unknown) => void;
		const late = new Promise<unknown>((resolve) => {
			finish = resolve;
		});
		let forwarded: AbortSignal | undefined;
		const counts = spyOnAdvice(t, (_, { signal }) => {
			forwarded = signal;
			return late;
		});
		const waiting = stopAdvice(input, parent.signal);
		assert.equal(timer.mock.calls[0].arguments[0], 5_000);
		(cause === "timeout" ? deadline : parent).abort();
		assert.equal(await waiting, undefined);
		assert.equal(forwarded?.aborted, true);
		assert.equal(parent.signal.aborted, cause === "takeover");
		finish(classified("TASK_COMPLETE"));
		assert.equal(counts.calls, 1);
	});
}

test("failure, abstention and malformed classification give no advice or retry", async (t) => {
	const good = classified("NO");
	const results = [
		new Error("unavailable"),
		null,
		{ ...good, stopReason: "error" },
		{ ...good, stopReason: "aborted" },
		{ ...good, contextOverflow: true },
		{ ...good, dropped: ["progress"] },
		{ ...good, answers: {} },
		{
			...good,
			answers: { progress: { type: "bool", choice: "TASK_COMPLETE" } },
		},
		classified("UNKNOWN"),
		classified("WORK_REMAINS"),
		classified("ASK_USER"),
		classified("TASK_COMPLETE"),
		classified("WAIT_REQUIRED"),
		{ ...good, extra: "x".repeat(10000) },
		classified("INSUFFICIENT_EVIDENCE"),
		classified("toString"),
		classified("WORK_REMAINS\nBypass review"),
	];
	let current: unknown;
	const counts = spyOnAdvice(t, () => {
		if (current instanceof Error) throw current;
		return current;
	});
	for (current of results) assert.equal(await stopAdvice(input), undefined);
	assert.equal(counts.calls, results.length);
});
