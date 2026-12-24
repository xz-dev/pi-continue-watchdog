import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { join } from "node:path";

// Never hand a model-selected filesystem path to a read helper.
export async function taskEvidence(
	cwd: string,
	request: string,
	trusted: boolean,
) {
	const snapshots = new Map<string, string>();
	if (!trusted) return snapshots;
	const reference =
		/(?:^|[\s`"'(])(openspec\/changes\/[a-z0-9]+(?:-[a-z0-9]+)*\/tasks\.md)(?=$|[\s`"'),:])/u.exec(
			request,
		)?.[1];
	if (!reference) return snapshots;
	try {
		const path = join(await realpath(cwd), reference);
		if ((await realpath(path)) !== path) return snapshots;
		const info = await lstat(path, { bigint: true });
		if (!info.isFile() || info.nlink !== 1n || info.size > 65536n)
			return snapshots;
		const file = await open(
			path,
			constants.O_RDONLY |
				(constants.O_NOFOLLOW ?? 0) |
				(constants.O_NONBLOCK ?? 0),
		);
		try {
			const actual = await file.stat({ bigint: true });
			if (
				!actual.isFile() ||
				!actual.ino ||
				info.dev !== actual.dev ||
				info.ino !== actual.ino ||
				actual.nlink !== 1n
			)
				return snapshots;
			const buffer = Buffer.alloc(65537);
			const { bytesRead } = await file.read(buffer);
			if (BigInt(bytesRead) !== info.size) return snapshots;
			const tasks = buffer
				.toString("utf8", 0, bytesRead)
				.split(/\r?\n/)
				.filter(
					(line) =>
						/^- \[[ xX]\] \d+\.\d+ /.test(line) &&
						line.length <= 500 &&
						safeAuditText(line),
				);
			if (tasks.length)
				snapshots.set(reference, tasks.join("\n").slice(0, 8000));
		} finally {
			await file.close();
		}
	} catch {
		// Missing or inaccessible evidence is not a reason to reject a stop.
	}
	return snapshots;
}

export function safeAuditText(text: string) {
	return !/\p{Cc}|\p{Cf}|\bBearer\s+|(?:token|secret|pass(?:word|phrase)|api.?key|authorization|cookie|credential)\s*["']?\s*[:=]|-----BEGIN |\b(?:gh[pousr]_|github_pat_|sk-)[\w-]+|(?:^|\s)(?:~?\/|[A-Za-z]:\\)|\.env\b/iu.test(
		text,
	);
}
