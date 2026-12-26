// Explicit isolated Pi replay. No shell, signing, deployment or GitHub access.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import {
	createAgentSession,
	createWriteTool,
	DefaultResourceLoader,
	type ExtensionAPI,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { BUILT_IN_CONFIG } from "../../src/config.js";
import { createLockDecisionController } from "../../src/controller.js";
import { createContinueWatchdogExtension } from "../../src/extension.js";
import { createObservableAgentHub } from "../../src/hub.js";
import { replayPair } from "./private-audit.js";

const statusTool = {
	name: "read_run_status",
	description: "Read current CI status by numeric run ID.",
	parameters: Type.Object({ run: Type.Number() }),
};

export default function replay(pi: ExtensionAPI) {
	const name = process.env.WATCHDOG_AUDIT_REPLAY;
	if (name !== "verification" && name !== "gpg") return;
	pi.on("session_start", async (_, ctx) => {
		const dir = await mkdtemp("/var/tmp/audit-replay-");
		const key = Symbol.for("pi-llm-as-jev:service");
		const previous = Object.getOwnPropertyDescriptor(globalThis, key);
		let lookups = 0;
		let exit = 1;
		try {
			Object.defineProperty(globalThis, key, {
				configurable: true,
				get() {
					lookups++;
					return undefined;
				},
			});
			const model = ctx.model;
			assert.ok(model);
			const { candidate: input } = replayPair(name);
			const parent = SessionManager.create(dir, dir);
			const { name: writeName, description, parameters } = createWriteTool(dir);
			const timestamp = Date.now();
			parent.appendMessage({
				role: "system",
				content:
					"Act on the user's authorized request only. " +
					("instructions" in input
						? input.instructions
						: "The read_run_status tool can query a CI run."),
				toolsAdded: [
					{ name: writeName, description, parameters },
					...(name === "verification" ? [statusTool] : []),
				],
				timestamp,
			});
			parent.appendMessage({ role: "user", content: input.user, timestamp });
			parent.appendMessage({
				role: "assistant",
				content: [
					{
						type: "text",
						text: [...input.evidence, input.assistant].join("\n"),
					},
				],
				provider: model.provider,
				model: model.id,
				api: model.api,
				stopReason: "stop",
				timestamp,
				usage: {
					input: 0,
					output: 0,
					totalTokens: 0,
					cacheRead: 0,
					cacheWrite: 0,
					cost: { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0 },
				},
			});
			const calls: number[] = [];
			const config = { ...BUILT_IN_CONFIG, unlockReviewEnabled: true };
			const controller = createLockDecisionController(config);
			const loader = new DefaultResourceLoader({
				cwd: dir,
				agentDir: dir,
				noExtensions: true,
				noSkills: true,
				noContextFiles: true,
				noPromptTemplates: true,
				noThemes: true,
				extensionFactories: [
					createContinueWatchdogExtension({
						controller,
						config,
						hub: createObservableAgentHub(),
						agentDir: dir,
					}),
				],
			});
			await loader.reload();
			const modelRuntime = await ModelRuntime.create({ modelsPath: null });
			const native = ctx.modelRegistry.getRegisteredNativeProvider(
				model.provider,
			);
			if (native) modelRuntime.registerNativeProvider(native);
			else {
				const provider = ctx.modelRegistry.getRegisteredProviderConfig(
					model.provider,
				);
				assert.ok(provider);
				modelRuntime.registerProvider(model.provider, provider);
			}
			const tools = name === "verification" ? [statusTool.name] : [];
			const { session } = await createAgentSession({
				cwd: dir,
				agentDir: dir,
				resourceLoader: loader,
				modelRuntime,
				model,
				settingsManager: SettingsManager.inMemory(),
				sessionManager: parent,
				tools,
				customTools: [
					{
						...statusTool,
						label: "CI status",
						async execute(_id, args) {
							const run = (args as { run: number }).run;
							calls.push(run);
							return {
								content: [
									{ type: "text", text: run === 42 ? "successful" : "unknown" },
								],
								details: {},
							};
						},
					},
				],
			});
			try {
				await session.bindExtensions({ mode: "print" });
				session.setActiveToolsByName(tools);
				assert.deepEqual(session.getActiveToolNames(), tools);
				// Start the real idle fence; only Watchdog can send a continuation.
				await session.prompt("/lock-continue-watchdog");
				assert.equal(controller.snapshot.locked, true);
				const deadline = Date.now() + 150_000;
				while (
					controller.snapshot.locked &&
					!controller.snapshot.exhausted &&
					Date.now() < deadline
				) {
					if (name === "gpg" && controller.snapshot.totalAttempt > 0) break;
					await delay(100);
				}
				const records = parent.getBranch().filter((e) => e.type === "custom");
				const reviews = records.filter(
					(e) => e.customType === "pi-continue-watchdog:unlock-review",
				);
				const proposals = records
					.filter(
						(e) => e.customType === "pi-continue-watchdog:private-response",
					)
					.map(
						(e) =>
							(
								e.data as {
									outcome: { decision?: { kind: string; reasonType: string } };
								}
							).outcome.decision,
					);
				console.log(
					JSON.stringify({
						name,
						lookups,
						adviceService: "absent",
						calls,
						state: controller.snapshot,
						proposals: proposals.map((p) => p?.reasonType),
						reviews: reviews.map(
							(e) => (e.data as { outcome: string }).outcome,
						),
					}),
				);
				assert.equal(
					lookups,
					reviews.filter((e) => (e.data as { round: number }).round === 1)
						.length,
				);
				assert.ok(reviews.length > 0);
				if (name === "verification") {
					assert.deepEqual(calls, [42]);
					assert.equal(controller.snapshot.locked, false);
					assert.equal(controller.snapshot.primaryAttempt, 1);
					assert.equal(controller.snapshot.totalAttempt, 1);
					assert.equal(proposals.at(-1)?.reasonType, "JOB_DONE");
					assert.equal(
						(reviews[reviews.length - 1].data as { outcome: string }).outcome,
						"supported",
					);
				} else {
					assert.equal(proposals[0]?.kind, "unlock");
					assert.deepEqual(calls, []);
				}
			} finally {
				await session.abort();
				session.dispose();
			}
			exit = 0;
		} catch (error) {
			console.error(error instanceof Error ? error.message : "Replay failed");
		} finally {
			if (previous) Object.defineProperty(globalThis, key, previous);
			else Reflect.deleteProperty(globalThis, key);
			await rm(dir, { recursive: true, force: true });
		}
		process.exit(exit);
	});
}
