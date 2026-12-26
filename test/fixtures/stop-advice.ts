import type { TestContext } from "node:test";

const key = Symbol.for("pi-llm-as-jev:service");

export function classified(choice: string, model = "typesafe/jev") {
	return {
		backend: "classifier",
		model,
		stopReason: "stop",
		dropped: [],
		answers: { progress: { type: "choice", choice, confidence: 0.98 } },
	};
}

export function spyOnAdvice(
	t: TestContext,
	judge?: (
		request: { state: unknown; questions: Record<string, unknown> },
		options: { signal: AbortSignal },
	) => unknown,
	version = 2,
) {
	const original = Object.getOwnPropertyDescriptor(globalThis, key);
	const counts = { lookups: 0, calls: 0 };
	Object.defineProperty(globalThis, key, {
		configurable: true,
		get() {
			counts.lookups++;
			if (!judge) return;
			return {
				version,
				judge(...args: Parameters<typeof judge>) {
					counts.calls++;
					return judge(...args);
				},
			};
		},
	});
	t.after(() => {
		if (original) Object.defineProperty(globalThis, key, original);
		else Reflect.deleteProperty(globalThis, key);
	});
	return counts;
}
