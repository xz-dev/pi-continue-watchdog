import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import {
	BUILT_IN_CONFIG,
	capThinkingLevel,
	DEFAULT_CONTINUE_PROMPT,
	DEFAULT_CONTINUE_REASON_TYPES,
	DEFAULT_DECISION_PROMPT,
	DEFAULT_DECISION_THINKING_CAP_EXCLUDE,
	DEFAULT_REASON_TYPES,
	loadConfigText,
	MAX_CONTINUE,
	MAX_PROMPT_CHARACTERS,
	MIN_CONTINUE,
	MIN_IDLE_DELAY_SECONDS,
	mergeConfig,
	skipsThinkingCap,
	validateConfig,
} from "../src/config.js";
import { loadRuntimeConfig } from "../src/config-loader.js";
import {
	buildDecisionPrompt,
	validateDecisionArguments,
} from "../src/decision-protocol.js";

/** Rejected direct-continuation reminder (must never be shipped as default). */
const REJECTED_DIRECT_REMINDER =
	"Continue the task. If you are intentionally waiting for the user or all tasks are complete, call unlock_continue_watchdog.";

/** Rejected untyped decision default that omits allowed reasonType. */
const REJECTED_UNTYPED_DECISION_PROMPT =
	"This is an automated continuation check from the pi-continue-watchdog extension, not a message or request from the user. Decide whether work should continue. Call unlock_continue_watchdog with a concise reason if you are intentionally waiting for the user or all tasks are complete. Otherwise call continue_watchdog. Call exactly one tool and do not answer with prose.";

const ACCEPTED_DECISION_PROMPT =
	"This is an automated continuation check from the pi-continue-watchdog extension, not a message or request from the user. It does not represent any decision by the user. Decide whether work should continue. Before deciding, check whether every task the user requested in this session is complete, including earlier requests and not only the latest one.";

async function fixture(
	t: TestContext,
): Promise<{ agentDir: string; cwd: string }> {
	const root = await mkdtemp(join(tmpdir(), "pi-continue-watchdog-config-"));
	t.after(async () => {
		await rm(root, { recursive: true, force: true });
	});
	const agentDir = join(root, "agent");
	const cwd = join(root, "project");
	await mkdir(agentDir, { recursive: true });
	await mkdir(join(cwd, ".pi"), { recursive: true });
	return { agentDir, cwd };
}

test("built-in defaults match acceptance and reject the stale direct reminder", () => {
	assert.equal(BUILT_IN_CONFIG.idleDelaySeconds, 10);
	assert.equal(BUILT_IN_CONFIG.maxContinue, 10);
	assert.equal(BUILT_IN_CONFIG.decisionPrompt, ACCEPTED_DECISION_PROMPT);
	assert.equal(
		BUILT_IN_CONFIG.continuePrompt,
		"Continue until you deliver all requested results or no authorized work can proceed.",
	);
	assert.deepEqual(BUILT_IN_CONFIG.reasonTypes, [
		"JOB_DONE",
		"WAIT_USER",
		"JOB_BLOCKED",
		"WAIT_CALLBACK",
	]);
	assert.deepEqual(DEFAULT_REASON_TYPES, BUILT_IN_CONFIG.reasonTypes);
	assert.deepEqual(BUILT_IN_CONFIG.continueReasonTypes, [
		"WORK_REMAINS",
		"VERIFYING",
	]);
	assert.deepEqual(
		DEFAULT_CONTINUE_REASON_TYPES,
		BUILT_IN_CONFIG.continueReasonTypes,
	);
	assert.equal(DEFAULT_DECISION_PROMPT, BUILT_IN_CONFIG.decisionPrompt);
	assert.equal(DEFAULT_CONTINUE_PROMPT, BUILT_IN_CONFIG.continuePrompt);
	assert.notEqual(BUILT_IN_CONFIG.decisionPrompt, REJECTED_DIRECT_REMINDER);
	assert.notEqual(
		BUILT_IN_CONFIG.decisionPrompt,
		REJECTED_UNTYPED_DECISION_PROMPT,
	);
	assert.notEqual(BUILT_IN_CONFIG.continuePrompt, REJECTED_DIRECT_REMINDER);
	assert.ok(!BUILT_IN_CONFIG.decisionPrompt.includes(REJECTED_DIRECT_REMINDER));
	assert.ok(!BUILT_IN_CONFIG.continuePrompt.includes(REJECTED_DIRECT_REMINDER));
	assert.ok(!BUILT_IN_CONFIG.decisionPrompt.includes("call tools"));
});

test("global and trusted project overrides apply field-by-field", () => {
	const globalOnly = mergeConfig({
		idleDelaySeconds: 7,
		decisionPrompt: "Custom decision prompt for global.",
	});
	assert.equal(globalOnly.config.idleDelaySeconds, 7);
	assert.equal(globalOnly.config.maxContinue, 10);
	assert.equal(
		globalOnly.config.decisionPrompt,
		"Custom decision prompt for global.",
	);
	assert.equal(globalOnly.config.continuePrompt, DEFAULT_CONTINUE_PROMPT);
	assert.deepEqual(globalOnly.config.reasonTypes, DEFAULT_REASON_TYPES);
	assert.deepEqual(
		globalOnly.config.continueReasonTypes,
		DEFAULT_CONTINUE_REASON_TYPES,
	);
	assert.deepEqual(globalOnly.diagnostics, []);

	const withProject = mergeConfig(
		{
			idleDelaySeconds: 7,
			maxContinue: 4,
			decisionPrompt: "Global decision",
			continuePrompt: "Global continue",
			reasonTypes: ["GlobalType"],
			continueReasonTypes: ["GlobalWork"],
		},
		{
			idleDelaySeconds: 9,
			continuePrompt: "Project continue",
			reasonTypes: [" ProjectType ", "shipped"],
			continueReasonTypes: [" ProjectWork ", "verifying"],
		},
	);
	assert.equal(withProject.config.idleDelaySeconds, 9);
	assert.equal(withProject.config.maxContinue, 4);
	assert.equal(withProject.config.decisionPrompt, "Global decision");
	assert.equal(withProject.config.continuePrompt, "Project continue");
	// continuePrompt stays configurable guidance; runtime wraps it in fixed
	// extension attribution and non-authorization language.
	assert.deepEqual(withProject.config.reasonTypes, ["ProjectType", "shipped"]);
	assert.deepEqual(withProject.config.continueReasonTypes, [
		"ProjectWork",
		"verifying",
	]);
	assert.deepEqual(withProject.diagnostics, []);
});

test("valid reasonTypes replace defaults and invalid lists fall back", () => {
	const replaced = mergeConfig({
		reasonTypes: [" NeedReview ", "shipped"],
	});
	assert.deepEqual(replaced.config.reasonTypes, ["NeedReview", "shipped"]);
	assert.deepEqual(replaced.diagnostics, []);
	assert.ok(!replaced.config.reasonTypes.includes("JOB_DONE"));

	const invalidProject = mergeConfig(
		{ reasonTypes: ["GlobalOnly"] },
		{ reasonTypes: ["ok", "  "] },
	);
	assert.deepEqual(invalidProject.config.reasonTypes, ["GlobalOnly"]);
	assert.ok(
		invalidProject.diagnostics.some((d) => /reasonTypes/i.test(d.message)),
	);

	for (const reasonTypes of [[], "JOB_DONE", [""], ["ok", 1], [null], {}]) {
		const result = validateConfig("project", { reasonTypes });
		assert.equal(result.config.reasonTypes, undefined);
		assert.equal(result.diagnostics.length, 1);
		assert.match(result.diagnostics[0]?.message ?? "", /reasonTypes/i);
	}

	const preserved = mergeConfig(
		{ reasonTypes: ["KeepMe"] },
		{ reasonTypes: [] },
	);
	assert.deepEqual(preserved.config.reasonTypes, ["KeepMe"]);
});

test("valid continueReasonTypes replace defaults and invalid lists fall back", () => {
	const replaced = mergeConfig({
		continueReasonTypes: [" Work_Remains ", "verifying"],
	});
	assert.deepEqual(replaced.config.continueReasonTypes, [
		"Work_Remains",
		"verifying",
	]);

	const fallback = mergeConfig(
		{ continueReasonTypes: ["GlobalWork"] },
		{ continueReasonTypes: ["ok", "  "] },
	);
	assert.deepEqual(fallback.config.continueReasonTypes, ["GlobalWork"]);
	assert.ok(
		fallback.diagnostics.some((d) => /continueReasonTypes/.test(d.message)),
	);
});

test("invalid higher-precedence fields preserve lower valid values", () => {
	const { config, diagnostics } = mergeConfig(
		{
			idleDelaySeconds: 8,
			maxContinue: 5,
			decisionPrompt: "Global decision prompt",
		},
		{
			idleDelaySeconds: -1,
			maxContinue: 0,
			decisionPrompt: "",
			continuePrompt: 123,
		},
	);
	assert.equal(config.idleDelaySeconds, 8);
	assert.equal(config.maxContinue, 5);
	assert.equal(config.decisionPrompt, "Global decision prompt");
	assert.equal(config.continuePrompt, DEFAULT_CONTINUE_PROMPT);
	assert.ok(diagnostics.length >= 3);
	for (const d of diagnostics) {
		assert.equal(typeof d.source, "string");
		assert.equal(typeof d.message, "string");
		assert.ok(d.message.length > 0);
		assert.ok(d.message.length <= 240);
		assert.ok(!d.message.includes("Global decision prompt"));
	}
});

test("validateConfig rejects non-objects, arrays, and invalid field types", () => {
	const nonObject = validateConfig("global", null);
	assert.deepEqual(nonObject.config, {});
	assert.equal(nonObject.diagnostics.length, 1);
	assert.match(nonObject.diagnostics[0]?.message ?? "", /object/i);

	const array = validateConfig("global", ["nope"]);
	assert.deepEqual(array.config, {});
	assert.equal(array.diagnostics.length, 1);
	assert.match(array.diagnostics[0]?.message ?? "", /object/i);

	const invalid = validateConfig("project", {
		idleDelaySeconds: Number.NaN,
		maxContinue: 1.5,
		decisionPrompt: "   ",
		continuePrompt: null,
		unknownKey: true,
	});
	assert.deepEqual(invalid.config, {});
	assert.ok(invalid.diagnostics.length >= 3);
	for (const d of invalid.diagnostics) {
		assert.ok(d.message.length <= 240);
	}
});

test("idle delay accepts every finite nonnegative number while retries keep integer bounds", () => {
	assert.equal(MIN_IDLE_DELAY_SECONDS, 0);
	assert.equal(MIN_CONTINUE, 1);
	assert.equal(MAX_CONTINUE, 10);

	for (const idleDelaySeconds of [0, 0.5, 3601, Number.MAX_VALUE]) {
		const result = validateConfig("global", {
			idleDelaySeconds,
			maxContinue: MAX_CONTINUE,
		});
		assert.equal(result.config.idleDelaySeconds, idleDelaySeconds);
		assert.equal(result.config.maxContinue, MAX_CONTINUE);
		assert.deepEqual(result.diagnostics, []);
	}

	for (const idleDelaySeconds of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
		const result = validateConfig("global", { idleDelaySeconds });
		assert.equal(result.config.idleDelaySeconds, undefined);
		assert.equal(result.diagnostics.length, 1);
		assert.match(result.diagnostics[0]?.message ?? "", /idleDelaySeconds/i);
	}
	for (const retries of [0, 1.5, MAX_CONTINUE + 1]) {
		const result = validateConfig("project", { maxContinue: retries });
		assert.equal(result.config.maxContinue, undefined);
		assert.equal(result.diagnostics.length, 1);
		assert.match(result.diagnostics[0]?.message ?? "", /maxContinue/i);
	}

	const preserved = mergeConfig(
		{ idleDelaySeconds: 12, maxContinue: 4 },
		{ idleDelaySeconds: -1, maxContinue: 11 },
	);
	assert.equal(preserved.config.idleDelaySeconds, 12);
	assert.equal(preserved.config.maxContinue, 4);
	assert.ok(preserved.diagnostics.length >= 2);
});

test("prompts accept the Unicode code-point boundary and reject one over", () => {
	const atLimit = "😀".repeat(MAX_PROMPT_CHARACTERS);
	const overLimit = `${atLimit}😀`;

	const valid = validateConfig("global", {
		decisionPrompt: atLimit,
		continuePrompt: atLimit,
	});
	assert.equal(valid.config.decisionPrompt, atLimit);
	assert.equal(valid.config.continuePrompt, atLimit);
	assert.deepEqual(valid.diagnostics, []);

	const invalid = validateConfig("project", {
		decisionPrompt: overLimit,
		continuePrompt: overLimit,
	});
	assert.equal(invalid.config.decisionPrompt, undefined);
	assert.equal(invalid.config.continuePrompt, undefined);
	assert.deepEqual(invalid.diagnostics, [
		{
			source: "project",
			message: `decisionPrompt must be a non-empty string of at most ${MAX_PROMPT_CHARACTERS} Unicode characters`,
			severity: "warning",
		},
		{
			source: "project",
			message: `continuePrompt must be a non-empty string of at most ${MAX_PROMPT_CHARACTERS} Unicode characters`,
			severity: "warning",
		},
	]);
});

test("unsupported keys emit one content-free diagnostic while known fields remain", () => {
	const secretKey = "api_key_SECRET_do_not_leak";
	// JSON own-string keys only, including `__proto__` as a normal unknown field.
	const input = JSON.parse(
		`{"idleDelaySeconds":8,"maxContinue":3,"decisionPrompt":"Keep me","${secretKey}":"value-must-not-appear","__proto__":"json-own-key"}`,
	) as Record<string, unknown>;

	const result = validateConfig("project", input);
	assert.equal(result.config.idleDelaySeconds, 8);
	assert.equal(result.config.maxContinue, 3);
	assert.equal(result.config.decisionPrompt, "Keep me");

	const unknownDiags = result.diagnostics.filter((d) =>
		/unsupported|unknown/i.test(d.message),
	);
	assert.equal(unknownDiags.length, 1);
	assert.equal(unknownDiags[0]?.message, "ignoring unsupported keys");
	assert.ok(!unknownDiags[0]?.message.includes(secretKey));
	assert.ok(!unknownDiags[0]?.message.includes("api_key"));
	assert.ok(!JSON.stringify(result.diagnostics).includes(secretKey));
	assert.ok(!JSON.stringify(result.diagnostics).includes("value-must-not"));
});

test("loadConfigText reports malformed JSON without crashing", () => {
	const result = loadConfigText("global", "{ not json");
	assert.deepEqual(result.config, {});
	assert.equal(result.diagnostics.length, 1);
	assert.equal(result.diagnostics[0]?.source, "global");
	assert.match(result.diagnostics[0]?.message ?? "", /malformed|JSON/i);
	assert.ok((result.diagnostics[0]?.message.length ?? 0) <= 240);
});

test("loadRuntimeConfig merges agentDir global with trusted project file", async (t) => {
	const { agentDir, cwd } = await fixture(t);
	await writeFile(
		join(agentDir, "pi-continue-watchdog.json"),
		JSON.stringify({
			idleDelaySeconds: 5,
			maxContinue: 2,
			decisionPrompt: "From global file",
		}),
	);
	await writeFile(
		join(cwd, ".pi", "pi-continue-watchdog.json"),
		JSON.stringify({
			maxContinue: 6,
			continuePrompt: "From project file",
		}),
	);

	const loaded = await loadRuntimeConfig({ cwd, trusted: true, agentDir });
	assert.equal(loaded.config.idleDelaySeconds, 5);
	assert.equal(loaded.config.maxContinue, 6);
	assert.equal(loaded.config.decisionPrompt, "From global file");
	assert.equal(loaded.config.continuePrompt, "From project file");
	assert.deepEqual(loaded.diagnostics, []);
});

test("untrusted project file is ignored while global still applies", async (t) => {
	const { agentDir, cwd } = await fixture(t);
	await writeFile(
		join(agentDir, "pi-continue-watchdog.json"),
		JSON.stringify({ idleDelaySeconds: 4, decisionPrompt: "Global only" }),
	);
	await writeFile(
		join(cwd, ".pi", "pi-continue-watchdog.json"),
		JSON.stringify({
			idleDelaySeconds: 99,
			decisionPrompt: "Untrusted must not apply",
			continuePrompt: "Untrusted continue",
			maxContinue: 1,
		}),
	);

	const loaded = await loadRuntimeConfig({ cwd, trusted: false, agentDir });
	assert.equal(loaded.config.idleDelaySeconds, 4);
	assert.equal(loaded.config.maxContinue, 10);
	assert.equal(loaded.config.decisionPrompt, "Global only");
	assert.equal(loaded.config.continuePrompt, DEFAULT_CONTINUE_PROMPT);
	assert.deepEqual(loaded.diagnostics, []);
});

test("missing config files are silent and keep built-in defaults", async (t) => {
	const { agentDir, cwd } = await fixture(t);
	const loaded = await loadRuntimeConfig({ cwd, trusted: true, agentDir });
	assert.deepEqual(loaded.config, { ...BUILT_IN_CONFIG });
	assert.deepEqual(loaded.diagnostics, []);
});

test("read errors yield one content-free diagnostic and keep defaults", async (t) => {
	const { agentDir, cwd } = await fixture(t);
	const loaded = await loadRuntimeConfig({
		cwd,
		trusted: false,
		agentDir,
		io: {
			async readFile(path: string): Promise<string> {
				if (path.includes("agent")) {
					const err = new Error(
						"EACCES permission denied /secret/path/token-abc",
					) as NodeJS.ErrnoException;
					err.code = "EACCES";
					throw err;
				}
				const err = new Error("ENOENT") as NodeJS.ErrnoException;
				err.code = "ENOENT";
				throw err;
			},
		},
	});

	assert.deepEqual(loaded.config, { ...BUILT_IN_CONFIG });
	assert.equal(loaded.diagnostics.length, 1);
	assert.equal(loaded.diagnostics[0]?.source, "global");
	assert.equal(loaded.diagnostics[0]?.message, "could not read configuration");
	assert.ok(!loaded.diagnostics[0]?.message.includes("token-abc"));
	assert.ok(!loaded.diagnostics[0]?.message.includes("EACCES"));
	assert.ok(!loaded.diagnostics[0]?.message.includes("/secret/"));
});

test("malformed project JSON keeps global valid values", async (t) => {
	const { agentDir, cwd } = await fixture(t);
	await writeFile(
		join(agentDir, "pi-continue-watchdog.json"),
		JSON.stringify({ idleDelaySeconds: 11, maxContinue: 3 }),
	);
	await writeFile(join(cwd, ".pi", "pi-continue-watchdog.json"), "{ broken");

	const loaded = await loadRuntimeConfig({ cwd, trusted: true, agentDir });
	assert.equal(loaded.config.idleDelaySeconds, 11);
	assert.equal(loaded.config.maxContinue, 3);
	assert.equal(loaded.config.decisionPrompt, DEFAULT_DECISION_PROMPT);
	assert.equal(loaded.config.continuePrompt, DEFAULT_CONTINUE_PROMPT);
	assert.equal(loaded.diagnostics.length, 1);
	assert.equal(loaded.diagnostics[0]?.source, "project");
	assert.match(loaded.diagnostics[0]?.message ?? "", /malformed|JSON/i);
});

test("fractional idleDelaySeconds loads without clamping", async (t) => {
	const { agentDir, cwd } = await fixture(t);
	await writeFile(
		join(agentDir, "pi-continue-watchdog.json"),
		JSON.stringify({ idleDelaySeconds: 0.5 }),
	);
	const loaded = await loadRuntimeConfig({ cwd, trusted: false, agentDir });
	assert.equal(loaded.config.idleDelaySeconds, 0.5);
	assert.deepEqual(loaded.diagnostics, []);
});

test("ENOENT is silent while non-ENOENT throw values stay content-free", async (t) => {
	const { agentDir, cwd } = await fixture(t);

	const silent = await loadRuntimeConfig({
		cwd,
		trusted: false,
		agentDir,
		io: {
			async readFile(): Promise<string> {
				const err = new Error("missing") as NodeJS.ErrnoException;
				err.code = "ENOENT";
				throw err;
			},
		},
	});
	assert.deepEqual(silent.config, { ...BUILT_IN_CONFIG });
	assert.deepEqual(silent.diagnostics, []);

	const secret = "SUPER_SECRET_TOKEN=abc\npath=/home/user/.secrets/key.pem";
	const failed = await loadRuntimeConfig({
		cwd,
		trusted: false,
		agentDir,
		io: {
			async readFile(): Promise<string> {
				throw Object.assign(new Error(secret), { code: "EPERM" });
			},
		},
	});
	assert.deepEqual(failed.config, { ...BUILT_IN_CONFIG });
	assert.equal(failed.diagnostics.length, 1);
	assert.equal(failed.diagnostics[0]?.message, "could not read configuration");
	assert.ok(!failed.diagnostics[0]?.message.includes("SUPER_SECRET"));
	assert.ok(!failed.diagnostics[0]?.message.includes("/home/user"));
	assert.ok(!failed.diagnostics[0]?.message.includes("EPERM"));
});

test("unlockShortcut defaults to alt+u, accepts a key id string, and can be disabled", () => {
	assert.equal(BUILT_IN_CONFIG.unlockShortcut, "alt+u");

	const custom = validateConfig("project", { unlockShortcut: "ctrl+k" });
	assert.equal(custom.config.unlockShortcut, "ctrl+k");
	assert.deepEqual(custom.diagnostics, []);

	const disabled = validateConfig("project", { unlockShortcut: false });
	assert.equal(disabled.config.unlockShortcut, false);
	assert.deepEqual(disabled.diagnostics, []);

	const merged = mergeConfig({ unlockShortcut: "ctrl+u" });
	assert.equal(merged.config.unlockShortcut, "ctrl+u");
	const projectWins = mergeConfig(
		{ unlockShortcut: "ctrl+u" },
		{ unlockShortcut: false },
	);
	assert.equal(projectWins.config.unlockShortcut, false);
});

test("invalid unlockShortcut values fall back to the default with one bounded diagnostic", () => {
	for (const invalid of [123, "", "   ", true, null, [], {}]) {
		const result = validateConfig("project", { unlockShortcut: invalid });
		assert.equal(result.config.unlockShortcut, undefined);
		const diags = result.diagnostics.filter((d) =>
			d.message.includes("unlockShortcut"),
		);
		assert.equal(diags.length, 1, JSON.stringify(invalid));
		assert.equal(
			diags[0]?.message,
			"unlockShortcut must be a non-empty key id string or false",
		);
	}
	// Invalid values merge as absent, preserving the built-in default.
	const merged = mergeConfig({ unlockShortcut: 123 });
	assert.equal(merged.config.unlockShortcut, "alt+u");
});

test("unlockReviewEnabled defaults to true, accepts booleans, and layers like other keys", () => {
	assert.equal(BUILT_IN_CONFIG.unlockReviewEnabled, true);

	const enabled = validateConfig("project", { unlockReviewEnabled: true });
	assert.equal(enabled.config.unlockReviewEnabled, true);
	assert.deepEqual(enabled.diagnostics, []);

	const disabled = validateConfig("project", { unlockReviewEnabled: false });
	assert.equal(disabled.config.unlockReviewEnabled, false);
	assert.deepEqual(disabled.diagnostics, []);

	for (const invalid of [1, "true", null, [], {}]) {
		const result = validateConfig("project", {
			unlockReviewEnabled: invalid,
		});
		assert.equal(result.config.unlockReviewEnabled, undefined);
		const diags = result.diagnostics.filter((d) =>
			d.message.includes("unlockReviewEnabled"),
		);
		assert.equal(diags.length, 1, JSON.stringify(invalid));
		assert.equal(diags[0]?.message, "unlockReviewEnabled must be a boolean");
	}

	// Invalid values merge as absent, preserving the built-in default.
	assert.equal(
		mergeConfig({ unlockReviewEnabled: "yes" }).config.unlockReviewEnabled,
		true,
	);
	const layered = mergeConfig(
		{ unlockReviewEnabled: true },
		{ unlockReviewEnabled: false },
	);
	assert.equal(layered.config.unlockReviewEnabled, false);
	const projectEnables = mergeConfig(
		{ unlockReviewEnabled: false },
		{ unlockReviewEnabled: true },
	);
	assert.equal(projectEnables.config.unlockReviewEnabled, true);
});

test("decisionThinkingCap defaults to medium, accepts exact levels, and layers like other keys", () => {
	assert.equal(BUILT_IN_CONFIG.decisionThinkingCap, "medium");
	assert.equal(mergeConfig().config.decisionThinkingCap, "medium");
	assert.equal(
		mergeConfig(
			{ decisionThinkingCap: "low" },
			{ decisionThinkingCap: "inherit" },
		).config.decisionThinkingCap,
		"inherit",
	);
	for (const invalid of ["High", " medium", "none", true, 3, null]) {
		const merged = mergeConfig(
			{ decisionThinkingCap: "inherit" },
			{ decisionThinkingCap: invalid },
		);
		assert.equal(merged.config.decisionThinkingCap, "inherit");
		assert.equal(merged.diagnostics.length, 1);
		assert.equal(merged.diagnostics[0]?.source, "project");
		assert.match(
			merged.diagnostics[0]?.message ?? "",
			/^decisionThinkingCap must be one of/,
		);
	}
});

test("capThinkingLevel only lowers known levels to the cap", () => {
	const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
	const underMedium = [
		"off",
		"minimal",
		"low",
		"medium",
		"medium",
		"medium",
		"medium",
	];
	levels.forEach((parent, i) => {
		assert.equal(capThinkingLevel(parent, "medium"), underMedium[i]);
		assert.equal(capThinkingLevel(parent, "inherit"), parent);
		assert.equal(capThinkingLevel(parent, "off"), "off");
		assert.equal(capThinkingLevel(parent, "max"), parent);
	});
	assert.equal(capThinkingLevel("ultra", "medium"), "ultra");
});

test("decisionThinkingCapExclude defaults, replaces, lowercases and rejects invalid lists", () => {
	assert.deepEqual(mergeConfig().config.decisionThinkingCapExclude, [
		"claude-3",
		"claude-opus-4",
		"claude-sonnet-4",
		"claude-haiku-4",
		"gpt-5",
		"/o1",
		"/o3",
		"/o4-",
	]);
	const global = { decisionThinkingCapExclude: ["gpt-5"] };
	assert.deepEqual(
		mergeConfig(global, { decisionThinkingCapExclude: [" My-Gateway/ "] })
			.config.decisionThinkingCapExclude,
		["my-gateway/"],
	);
	assert.deepEqual(
		mergeConfig(global, { decisionThinkingCapExclude: [] }).config
			.decisionThinkingCapExclude,
		[],
	);
	for (const invalid of ["gpt-5", [""], ["  "], ["ok", 1]]) {
		const merged = mergeConfig(global, { decisionThinkingCapExclude: invalid });
		assert.deepEqual(merged.config.decisionThinkingCapExclude, ["gpt-5"]);
		assert.equal(merged.diagnostics.length, 1);
		assert.equal(
			merged.diagnostics[0]?.message,
			"decisionThinkingCapExclude must be an array of nonblank strings",
		);
	}
});

test("skipsThinkingCap combines the blacklist with the mid-conversation compat guard", () => {
	const list = DEFAULT_DECISION_THINKING_CAP_EXCLUDE;
	const mid = { supportsMidConvoEffort: true };
	const cases: Array<
		[string, string, string, unknown, readonly string[], boolean]
	> = [
		["anthropic", "claude-opus-4-1", "anthropic-messages", mid, list, true],
		["gw", "anyrouter/GPT-5.4", "openai-completions", undefined, list, true],
		["gw", "anyrouter/o3-mini", "openai-completions", undefined, list, true],
		["gw", "claude-opus-5-5", "openai-responses", null, list, true],
		["gw", "claude-opus-5-5", "openai-responses", {}, list, true],
		["openai-codex", "gpt-6-sol", "openai-codex-responses", mid, list, true],
		["azure", "gpt-6-sol", "azure-openai-responses", mid, list, true],
		["anthropic", "claude-opus-5-5", "anthropic-messages", mid, list, false],
		["openai", "gpt-6-sol", "openai-responses", mid, list, false],
		["gw", "glm-5", "openai-completions", undefined, list, false],
		["anthropic", "claude-opus-4-1", "anthropic-messages", mid, [], false],
		["my-gateway", "gpt-6-sol", "openai-responses", mid, ["my-gateway/"], true],
	];
	for (const [provider, id, api, compat, exclude, expected] of cases) {
		assert.equal(
			skipsThinkingCap({ provider, id, api, compat }, exclude),
			expected,
			`${provider}/${id} ${api}`,
		);
	}
});

test("unlockReviewEnabled never restores the removed jevWaitCheck key", () => {
	const result = validateConfig("project", {
		unlockReviewEnabled: true,
		jevWaitCheck: true,
	});
	assert.equal(result.config.unlockReviewEnabled, true);
	assert.equal(
		(result.config as Record<string, unknown>).jevWaitCheck,
		undefined,
	);
	const diags = result.diagnostics.filter((d) =>
		d.message.includes("jevWaitCheck"),
	);
	assert.equal(diags.length, 1);
	assert.equal(diags[0]?.severity, "error");
});

test("maxRetries is a removed key, never an alias for maxContinue", async (t) => {
	const oldOnly = validateConfig("global", {
		maxRetries: 2,
		decisionPrompt: "Neighbor stays",
	});
	assert.equal(oldOnly.config.maxContinue, undefined);
	assert.equal(oldOnly.config.decisionPrompt, "Neighbor stays");
	assert.equal(oldOnly.diagnostics.length, 1);
	assert.equal(oldOnly.diagnostics[0]?.severity, "error");
	assert.match(
		oldOnly.diagnostics[0]?.message ?? "",
		/maxRetries.*maxContinue/,
	);
	assert.doesNotMatch(oldOnly.diagnostics[0]?.message ?? "", /\b2\b/);
	assert.equal(mergeConfig(oldOnly.config).config.maxContinue, 10);

	const both = validateConfig("project", { maxContinue: 3, maxRetries: 7 });
	assert.equal(both.config.maxContinue, 3);
	assert.equal(
		both.diagnostics.filter((d) => d.message.includes("maxRetries")).length,
		1,
	);

	const { agentDir, cwd } = await fixture(t);
	await writeFile(
		join(agentDir, "pi-continue-watchdog.json"),
		JSON.stringify({ maxContinue: 4 }),
	);
	await writeFile(
		join(cwd, ".pi", "pi-continue-watchdog.json"),
		JSON.stringify({ maxRetries: 1, jevWaitCheck: { apiKey: "secret" } }),
	);
	const loaded = await loadRuntimeConfig({ cwd, trusted: true, agentDir });
	assert.equal(loaded.config.maxContinue, 4);
	assert.deepEqual(
		loaded.diagnostics.map((d) => d.severity),
		["error", "error"],
	);
	assert.ok(loaded.diagnostics.every((d) => !d.message.includes("secret")));
});

test("a stale custom decisionPrompt cannot restore the retired wait action", () => {
	const stale = mergeConfig({
		decisionPrompt:
			'When automation needs time, answer with {"action":"wait","wait_seconds":300}.',
	});
	assert.equal(stale.diagnostics.length, 0);
	const prompt = buildDecisionPrompt(
		stale.config.decisionPrompt,
		stale.config.reasonTypes,
		stale.config.continueReasonTypes,
	);
	// The configured text is preserved verbatim, but the fixed contract tail
	// still teaches only continue and unlock, and runtime rejects the wait action.
	const fixedContract = prompt.slice(
		prompt.indexOf("Use only the existing conversation context"),
	);
	assert.doesNotMatch(fixedContract, /To wait:/);
	assert.doesNotMatch(fixedContract, /"action"\s*:\s*"wait"/);
	assert.match(fixedContract, /There is no wait action and no watchdog timer/);
	assert.equal(
		validateDecisionArguments(
			{ action: "wait", reason_content: "Stale guidance.", wait_seconds: 300 },
			stale.config.reasonTypes,
			stale.config.continueReasonTypes,
		).valid,
		false,
	);
});
