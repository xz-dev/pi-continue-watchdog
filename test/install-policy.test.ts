import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The utils postinstall prepares the private runtime; without it loading fails with
// "Cannot find module 'private-inquiry-subagents-runtime/watchdog-runtime'".
// Pi installs Git packages with npm (allowScripts) or embedded Bun (trustedDependencies).
test("both package managers Pi uses may run the utils runtime preparation", async () => {
	const pkg = JSON.parse(
		await readFile(new URL("../package.json", import.meta.url), "utf8"),
	);
	const utils = pkg.dependencies["pi-extension-utils"];
	assert.match(
		utils,
		/^https:\/\/github\.com\/xz-dev\/pi-extension-utils\/archive\/[0-9a-f]{40}\.tar\.gz$/,
	);
	assert.deepEqual(pkg.allowScripts, { [utils]: true });
	assert.deepEqual(pkg.trustedDependencies, ["pi-extension-utils"]);
	assert.match(
		pkg.dependencies["private-inquiry-subagents-runtime"],
		/^https:\/\/github\.com\/nicobailon\/pi-subagents\/archive\/[0-9a-f]{40}\.tar\.gz$/,
	);
});
