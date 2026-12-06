// Load explicitly with Pi and an authenticated provider; never run from npm test.

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createWatchdogRuntime } from "private-inquiry-subagents-runtime/watchdog-runtime";
import { BUILT_IN_CONFIG } from "../../src/config.js";
import { foldDecisionContext } from "../../src/context-fold.js";
import {
	buildDecisionFilePrompt,
	buildDecisionFileReaskPrompt,
} from "../../src/decision-protocol.js";
import { runPrivateDecision } from "../../src/private-decision.js";
import { buildReviewSourceView } from "../../src/review-context.js";
import {
	blockedContinuationHistory,
	replayModes,
} from "./blocked-continuation.js";

export default function replay(pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		if (!ctx.model) throw new Error("Select a model for the replay.");
		const model = `${ctx.model.provider}/${ctx.model.id}:${pi.getThinkingLevel()}`;
		const { reasonTypes, continueReasonTypes, decisionPrompt } =
			BUILT_IN_CONFIG;
		const temp = await mkdtemp(join("/var/tmp", "watchdog-blocked-replay-"));
		let exit = 0;
		try {
			console.log(JSON.stringify({ model, retryPolicy: "disabled" }));
			const modes = process.env.WATCHDOG_REPLAY_CONTROLS
				? replayModes.slice(2)
				: replayModes.slice(0, 2);
			for (const mode of modes) {
				const { parent } = blockedContinuationHistory(mode, ctx.cwd, temp);
				const { text } = buildReviewSourceView(parent.buildContextEntries());
				const result = await runPrivateDecision({
					runtime: createWatchdogRuntime(),
					fork: {
						parent,
						parentProviderRegistry: ctx.modelRegistry,
						cwd: ctx.cwd,
						retryPolicy: "disabled",
						model,
						projectContext: foldDecisionContext,
					},
					reasonTypes,
					continueReasonTypes,
					isCurrent: () => true,
					prompt: (file) =>
						`${buildDecisionFilePrompt(decisionPrompt, reasonTypes, continueReasonTypes, file, true)}\n\n${text}`,
					correction: (error, file, rejection) =>
						buildDecisionFileReaskPrompt(
							decisionPrompt,
							reasonTypes,
							continueReasonTypes,
							file,
							error,
							rejection,
							true,
						),
					onResponse: (observation) =>
						console.log(JSON.stringify({ mode, ...observation })),
				});
				if (result.kind !== "decision") {
					console.log(JSON.stringify({ mode, result }));
					exit = 1;
					break;
				}
			}
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
		// Run only the two private inquiries, not the CLI's parent prompt.
		process.exit(exit);
	});
}
