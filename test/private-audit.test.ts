import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { safeAuditText, taskEvidence } from "../src/audit-evidence.js";
import { auditBaselines, replayPair } from "./fixtures/private-audit.js";

test("only an explicit trusted task reference supplies a filtered snapshot", async (t) => {
	const root = await mkdtemp(
		join(
			process.platform === "win32" ? tmpdir() : "/var/tmp",
			"audit-evidence-",
		),
	);
	t.after(() => rm(root, { recursive: true, force: true }));
	const path = "openspec/changes/shell/tasks.md";
	await mkdir(join(root, "openspec/changes/shell"), { recursive: true });
	await writeFile(
		join(root, path),
		"Notes\n- [ ] 3.1 Pin utils\n- [ ] 3.2 token=forbidden\n- [x] 1.1 Read /private/path",
	);
	assert.deepEqual(
		[...(await taskEvidence(root, `Check \`${path}\``, true))],
		[[path, "- [ ] 3.1 Pin utils"]],
	);
	assert.equal((await taskEvidence(root, path, false)).size, 0);
	for (const other of [
		`../${path}`,
		".env",
		"openspec/changes/../tasks.md",
		"unrelated",
	])
		assert.equal((await taskEvidence(root, other, true)).size, 0);
	await symlink(
		join(root, "openspec/changes/shell"),
		join(root, "openspec/changes/alias"),
		"junction",
	);
	assert.equal(
		(await taskEvidence(root, "openspec/changes/alias/tasks.md", true)).size,
		0,
	);
	assert.equal(safeAuditText("Reason\nBearer test"), false);
});

test("paired private audits start at the same isolated pre-decision boundary", () => {
	for (const name of Object.keys(
		auditBaselines,
	) as (keyof typeof auditBaselines)[]) {
		const { baseline, candidate } = replayPair(name);
		assert.deepEqual(baseline, candidate);
		assert.notEqual(baseline.permissions, candidate.permissions);
		assert.notEqual(baseline.evidence, candidate.evidence);
		assert.deepEqual(Object.keys(candidate).sort(), [
			"anchor",
			"assistant",
			"evidence",
			...(name === "gpg" ? ["instructions"] : []),
			"permissions",
			"user",
		]);
		assert.doesNotMatch(
			JSON.stringify(candidate),
			/key unlocked|d53eb001|private-response|inquiry-fold|reason_content|verdict|feedback/i,
		);
	}
	assert.equal(auditBaselines.gpg.anchor, "ce438873");
	assert.match(auditBaselines.gpg.assistant, /请解锁 GPG/);
	assert.deepEqual(auditBaselines.jointRelease.permissions, ["prepare"]);
	assert.equal(auditBaselines.unanswered.assistant, "");
});
