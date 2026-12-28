import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import {
	access,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
	type AgentSession,
	AssistantMessageComponent,
	createAgentSession,
	DefaultResourceLoader,
	type ExtensionUIContext,
	initTheme,
	ModelRuntime,
	SessionManager,
} from "@earendil-works/pi-coding-agent";

import { stopClaim } from "../fixtures/private-decision-driver.js";
import { classified, spyOnAdvice } from "../fixtures/stop-advice.js";

const execFileAsync = promisify(execFile);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const continuePrompt =
	"Continue until you deliver all requested results or no authorized work can proceed.";
const TOOL_NAME = "cw";

interface RequestRecord {
	readonly receivedAt: number;
	readonly model?: string;
	readonly reasoning_effort?: string;
	readonly messages: Array<{
		readonly role?: string;
		readonly content?: unknown;
		readonly tool_call_id?: string;
		readonly tool_calls?: Array<{
			readonly id?: string;
			readonly function?: { readonly name?: string };
		}>;
	}>;
	readonly tools?: Array<{
		readonly function?: {
			readonly name?: string;
			readonly description?: string;
			readonly parameters?: unknown;
		};
	}>;
}

interface MockToolCall {
	readonly id?: string;
	readonly name: string;
	readonly args?: Record<string, unknown>;
}

interface MockReply {
	readonly kind:
		| "text"
		| "cw"
		| "write"
		| "cw-invalid"
		| "cw-mixed"
		| "batch"
		| "delayed"
		| "gated-tool"
		| "http-502"
		| "connection-error";
	readonly action?: "continue" | "unlock";
	readonly toolName?: string;
	readonly mixedToolName?: string;
	readonly mixedToolArguments?: Record<string, unknown>;
	/** One assistant batch. Each call keeps the id Pi will execute. */
	readonly calls?: readonly MockToolCall[];
	readonly reasonType?: string;
	readonly reason?: string;
	/**
	 * Raw decision JSON. Legacy cw/cw-invalid shorthand becomes a stock write
	 * only for a private result-file request; ordinary cw stays an ordinary tool.
	 */
	readonly args?: Record<string, unknown>;
	readonly started?: () => void;
	readonly closed?: () => void;
	readonly text?: string;
	/** Resolves when a gated-tool stream may finish sending arguments. */
	readonly release?: Promise<void>;
}

interface PackedFixture {
	readonly root: string;
	readonly home: string;
	readonly agentDir: string;
	readonly cwd: string;
	readonly packageDir: string;
	readonly installRoot: string;
}

/**
 * Independent neutral consumer probe for packed E2E.
 * Knows only channel `pi:semantic-hook:v1` and the plain envelope schema.
 * It does not import or name pi-continue-watchdog.
 */
const NEUTRAL_SEMANTIC_PROBE_SOURCE = `import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";

const CHANNEL = "pi:semantic-hook:v1";
const evaluationId = randomUUID();
const outputPath = process.env.PI_SEMANTIC_PROBE_OUT;

function record(kind, ctx, data) {
	if (typeof outputPath !== "string" || outputPath.length === 0) return;
	appendFileSync(outputPath, JSON.stringify({ kind, cwd: ctx.cwd, evaluationId, data }) + "\\n");
}

export default function registerNeutralSemanticProbe(pi) {
	pi.on("session_start", (_event, ctx) => {
		record("session-start", ctx);
		pi.events.on(CHANNEL, (data) => record("semantic-hook", ctx, data));
	});
}
`;

async function makePackedFixture(
	t: TestContext,
	options?: {
		readonly withSemanticProbe?: boolean;
		readonly withProbeOutput?: boolean;
		readonly includeWatchdog?: boolean;
		readonly watchdogConfig?: Record<string, unknown>;
		readonly piSettings?: Record<string, unknown>;
	},
): Promise<PackedFixture & { readonly probeOut?: string }> {
	const root = await mkdtemp(join(tmpdir(), "pi-continue-watchdog-e2e-"));
	t.after(async () => rm(root, { recursive: true, force: true }));
	const packDir = join(root, "pack");
	const home = join(root, "home");
	const agentDir = join(home, ".pi", "agent");
	const cwd = join(root, "project");
	const installRoot = join(agentDir, "npm");
	await Promise.all([
		mkdir(packDir, { recursive: true }),
		mkdir(cwd, { recursive: true }),
		mkdir(installRoot, { recursive: true }),
	]);

	const { stdout } = await execFileAsync(
		"npm",
		["pack", "--pack-destination", packDir],
		{
			cwd: repoRoot,
			timeout: 120_000,
			maxBuffer: 1024 * 1024,
		},
	);
	const tarball = join(packDir, stdout.trim().split("\n").at(-1) ?? "");
	await execFileAsync("npm", ["init", "-y"], {
		cwd: installRoot,
		timeout: 30_000,
	});
	const manifest = JSON.parse(
		await readFile(join(repoRoot, "package.json"), "utf8"),
	) as { name: string; devDependencies: Record<string, string> };
	await execFileAsync(
		"npm",
		[
			"install",
			"--prefer-offline",
			"--ignore-scripts",
			"--no-audit",
			"--no-fund",
			// This fixture intentionally installs the watchdog as a tarball dependency,
			// so its reviewed Git dependency is transitive to the temporary root.
			// Production distribution uses a Pi Git clone, where `.npmrc` applies the
			// narrower `allow-git=root` policy verified separately in CI.
			"--allow-git=all",
			tarball,
			// Use the declared exact SDK baseline for the isolated fixture host.
			...["@earendil-works/pi-coding-agent", "@earendil-works/pi-tui"].map(
				(name) => `${name}@${manifest.devDependencies[name]}`,
			),
		],
		{ cwd: installRoot, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
	);

	const packageDir = join(installRoot, "node_modules", manifest.name);
	const installedManifest = JSON.parse(
		await readFile(join(packageDir, "package.json"), "utf8"),
	) as {
		pi?: { extensions?: string[] };
		dependencies?: Record<string, string>;
	};
	assert.deepEqual(installedManifest.pi?.extensions, ["./src/extension.ts"]);
	const utilsPackage = join(installRoot, "node_modules", "pi-extension-utils");
	// The fixture installs with --ignore-scripts; run the shared runtime's
	// own preparation exactly as a production postinstall would.
	await execFileAsync(
		process.execPath,
		[join(utilsPackage, "scripts", "prepare-private-runtime.mjs")],
		{ cwd: utilsPackage, timeout: 30_000 },
	);
	const utilsManifest = JSON.parse(
		await readFile(join(utilsPackage, "package.json"), "utf8"),
	) as { name?: string; bin?: Record<string, string> };
	assert.equal(utilsManifest.name, "pi-extension-utils");
	assert.equal(utilsManifest.bin, undefined);
	await readFile(join(utilsPackage, "dist", "index.js"), "utf8");
	await readFile(
		join(utilsPackage, "dist", "process-domain", "index.js"),
		"utf8",
	);
	await readFile(join(utilsPackage, "dist", "pi-inquiry.js"), "utf8");
	assert.equal((await readdir(packageDir)).includes("test"), false);

	const extensions: string[] =
		options?.includeWatchdog === false ? [] : [packageDir];
	let probeOut: string | undefined;
	if (options?.withSemanticProbe || options?.withProbeOutput) {
		probeOut = join(root, "semantic-probe-out.jsonl");
		await writeFile(probeOut, "");
	}
	if (options?.withSemanticProbe) {
		const probePath = join(root, "neutral-semantic-probe.mjs");
		await writeFile(probePath, NEUTRAL_SEMANTIC_PROBE_SOURCE);
		extensions.push(probePath);
	}
	// Transport-only probes deliberately omit the extra private Auditor turn.
	await writeFile(
		join(agentDir, "pi-continue-watchdog.json"),
		JSON.stringify({ unlockReviewEnabled: false, ...options?.watchdogConfig }),
	);

	await writeFile(
		join(agentDir, "settings.json"),
		JSON.stringify({ ...options?.piSettings, extensions }),
	);
	return { root, home, agentDir, cwd, packageDir, installRoot, probeOut };
}

interface ProbeRecord {
	readonly kind: "session-start" | "semantic-hook";
	readonly cwd: string;
	readonly evaluationId: string;
	readonly data?: Record<string, unknown>;
}

async function readProbeRecords(probeOut: string): Promise<ProbeRecord[]> {
	const raw = await readFile(probeOut, "utf8");
	return raw
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.map((line) => JSON.parse(line) as ProbeRecord);
}

async function readProbeEnvelopes(
	probeOut: string,
): Promise<Array<Record<string, unknown>>> {
	return (await readProbeRecords(probeOut))
		.filter((record) => record.kind === "semantic-hook")
		.map((record) => record.data ?? {});
}

function contentText(message: RequestRecord["messages"][number]): string {
	if (typeof message.content === "string") return message.content;
	if (!Array.isArray(message.content)) return "";
	return message.content
		.map((block) =>
			typeof block === "object" &&
			block !== null &&
			typeof (block as { readonly text?: unknown }).text === "string"
				? (block as { readonly text: string }).text
				: "",
		)
		.join("");
}

function sendSse(
	response: import("node:http").ServerResponse,
	chunks: unknown[],
): void {
	response.writeHead(200, {
		"content-type": "text/event-stream",
		connection: "keep-alive",
	});
	for (const chunk of chunks) {
		response.write(`data: ${JSON.stringify(chunk)}\n\n`);
	}
	response.end("data: [DONE]\n\n");
}

interface ResponsesRequest {
	readonly reasoning?: { readonly effort?: string };
	readonly input: ReadonlyArray<{
		readonly type?: string;
		readonly role?: string;
		readonly reasoning?: { readonly effort?: string };
		readonly content?: unknown;
	}>;
}

/** Minimal OpenAI Responses SSE mock: ordinary text, or the private result write. */
async function startResponsesMockServer(
	t: TestContext,
): Promise<{ baseUrl: string; requests: ResponsesRequest[] }> {
	const requests: ResponsesRequest[] = [];
	const server = createServer((request, response) => {
		let body = "";
		request.setEncoding("utf8");
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			const payload = JSON.parse(body) as ResponsesRequest;
			requests.push(payload);
			const text = payload.input
				.flatMap((item) =>
					Array.isArray(item.content)
						? item.content.flatMap((block: { text?: unknown }) =>
								typeof block?.text === "string" ? [block.text] : [],
							)
						: typeof item.content === "string"
							? [item.content]
							: [],
				)
				.join("\n");
			const marker = [
				...text.matchAll(
					/<watchdog_result_file>(.*?)<\/watchdog_result_file>/gs,
				),
			].at(-1)?.[1];
			const id = `resp-${requests.length}`;
			const item =
				marker === undefined
					? {
							type: "message",
							id: `msg-${requests.length}`,
							role: "assistant",
							status: "completed",
							content: [
								{
									type: "output_text",
									text: "Ordinary answer.",
									annotations: [],
								},
							],
						}
					: {
							type: "function_call",
							id: `fc-${requests.length}`,
							call_id: `call-${requests.length}`,
							name: "write",
							status: "completed",
							arguments: JSON.stringify({
								path: JSON.parse(marker),
								content: JSON.stringify({
									action: "DONE",
									reason_content: "All requested work is complete.",
								}),
							}),
						};
			response.writeHead(200, { "content-type": "text/event-stream" });
			for (const event of [
				{ type: "response.created", response: { id } },
				{ type: "response.output_item.added", output_index: 0, item },
				{ type: "response.output_item.done", output_index: 0, item },
				{
					type: "response.completed",
					response: {
						id,
						status: "completed",
						output: [item],
						usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
					},
				},
			])
				response.write(
					`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
				);
			response.end();
		});
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => {
		server.closeAllConnections();
		server.close();
		await once(server, "close");
	});
	const address = server.address();
	assert.ok(address && typeof address === "object");
	return { baseUrl: `http://127.0.0.1:${address.port}/v1`, requests };
}

async function startMockServer(
	t: TestContext,
	replies: readonly MockReply[],
): Promise<{ server: Server; baseUrl: string; requests: RequestRecord[] }> {
	const requests: RequestRecord[] = [];
	const server = createServer((request, response) => {
		let body = "";
		request.setEncoding("utf8");
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			const payload = JSON.parse(body) as Omit<RequestRecord, "receivedAt">;
			requests.push({ ...payload, receivedAt: Date.now() });
			const reply = replies[requests.length - 1];
			if (reply === undefined) {
				response.writeHead(500).end("unexpected provider request");
				return;
			}
			const id = `mock-${requests.length}`;
			if (reply.kind === "connection-error") {
				request.socket.destroy();
				return;
			}
			if (reply.kind === "http-502") {
				response.writeHead(502, { "content-type": "application/json" });
				response.end(
					JSON.stringify({
						error: { message: "Synthetic upstream authentication failed" },
					}),
				);
				return;
			}
			if (reply.kind === "gated-tool") {
				const argumentsJson = JSON.stringify(
					reply.args ?? { path: "notes.md" },
				);
				const callId = `call-${requests.length}`;
				response.writeHead(200, {
					"content-type": "text/event-stream",
					connection: "keep-alive",
				});
				const frame = (delta: unknown, finish: string | null): string =>
					`data: ${JSON.stringify({
						id,
						model: "watchdog-e2e",
						choices: [{ index: 0, delta, finish_reason: finish }],
					})}\n\n`;
				response.write(
					frame(
						{
							tool_calls: [
								{
									index: 0,
									id: callId,
									type: "function",
									function: {
										name: reply.toolName ?? "read_fixture",
										arguments: argumentsJson.slice(0, 1),
									},
								},
							],
						},
						null,
					),
					() => reply.started?.(),
				);
				void (reply.release ?? Promise.resolve()).then(() => {
					if (response.writableEnded) return;
					response.write(
						frame(
							{
								tool_calls: [
									{
										index: 0,
										function: { arguments: argumentsJson.slice(1) },
									},
								],
							},
							null,
						),
					);
					response.write(frame({}, "tool_calls"));
					response.end("data: [DONE]\n\n");
				});
				return;
			}
			if (reply.kind === "delayed") {
				response.on("close", () => reply.closed?.());
				response.writeHead(200, {
					"content-type": "text/event-stream",
					connection: "keep-alive",
				});
				response.write(
					`data: ${JSON.stringify({ id, model: "watchdog-e2e", choices: [{ index: 0, delta: { content: reply.text ?? "partial" }, finish_reason: null }] })}\n\n`,
					() => reply.started?.(),
				);
				return;
			}
			if (
				reply.kind === "cw" ||
				reply.kind === "cw-invalid" ||
				reply.kind === "cw-mixed" ||
				reply.kind === "write"
			) {
				// Keep visible text separate from tool arguments for legacy and file results.
				let argumentsJson =
					reply.args !== undefined
						? JSON.stringify(reply.args)
						: reply.kind === "cw-invalid"
							? (reply.text ?? "{}")
							: JSON.stringify({
									action: reply.action ?? "unlock",
									reason_type: reply.reasonType ?? "JOB_DONE",
									reason_content:
										reply.reason ?? "All requested work is complete.",
								});
				const privateFileResponse =
					reply.kind === "write" ||
					payload.messages.some((message) =>
						contentText(message).includes("<watchdog_result_file>"),
					);
				if (privateFileResponse) {
					const text = payload.messages.map(contentText).join("\n");
					const marker = [
						...text.matchAll(
							/<(watchdog_result_file|private_inquiry_result_file)>(.*?)<\/\1>/gs,
						),
					].at(-1)?.[2];
					if (marker === undefined) {
						response.writeHead(400).end(
							JSON.stringify({
								error: { message: "Missing private result file marker" },
							}),
						);
						return;
					}
					if (reply.args === undefined && reply.kind !== "cw-invalid") {
						const reason = reply.reason ?? "All requested work is complete.";
						argumentsJson = JSON.stringify(
							reply.action === "continue"
								? { action: "CONTINUE", reason_content: reason }
								: stopClaim(
										reply.reasonType ?? "JOB_DONE",
										reason,
										reply.reasonType === "WAIT_CALLBACK"
											? text.match(
													/"ref":"([^"]+)","source":"(?:ci|child)"/,
												)?.[1]
											: undefined,
									),
						);
					}
					argumentsJson = JSON.stringify({
						path: JSON.parse(marker),
						content: argumentsJson,
					});
					reply.started?.();
				}
				sendSse(response, [
					{
						id,
						model: "watchdog-e2e",
						choices: [
							{
								index: 0,
								delta: {
									content: reply.kind === "cw-mixed" ? (reply.text ?? "") : "",
									tool_calls: [
										{
											index: 0,
											id: `call-${requests.length}`,
											type: "function",
											function: {
												name: privateFileResponse
													? "write"
													: (reply.toolName ?? TOOL_NAME),
												arguments: argumentsJson,
											},
										},
										...(reply.kind === "cw-mixed"
											? [
													{
														index: 1,
														id: `other-${requests.length}`,
														type: "function",
														function: {
															name: reply.mixedToolName ?? "bash",
															arguments: JSON.stringify(
																reply.mixedToolArguments ?? {
																	command: "echo side-effect",
																},
															),
														},
													},
												]
											: []),
									],
								},
								finish_reason: null,
							},
						],
					},
					{
						id,
						model: "watchdog-e2e",
						choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
					},
				]);
				return;
			}
			if (reply.kind === "batch") {
				sendSse(response, [
					{
						id,
						model: "watchdog-e2e",
						choices: [
							{
								index: 0,
								delta: {
									content: reply.text ?? "",
									tool_calls: (reply.calls ?? []).map((call, index) => ({
										index,
										id: call.id ?? `call-${requests.length}-${index}`,
										type: "function",
										function: {
											name: call.name,
											arguments: JSON.stringify(call.args ?? {}),
										},
									})),
								},
								finish_reason: null,
							},
						],
					},
					{
						id,
						model: "watchdog-e2e",
						choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
					},
				]);
				return;
			}

			sendSse(response, [
				{
					id,
					model: "watchdog-e2e",
					choices: [
						{
							index: 0,
							delta: { content: reply.text ?? `ordinary-${requests.length}` },
							finish_reason: null,
						},
					],
				},
				{
					id,
					model: "watchdog-e2e",
					choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
				},
			]);
		});
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => {
		server.closeAllConnections();
		server.close();
		await once(server, "close");
	});
	const address = server.address();
	assert.ok(address && typeof address === "object");
	return { server, baseUrl: `http://127.0.0.1:${address.port}/v1`, requests };
}

async function createSession(
	fixture: PackedFixture & { readonly probeOut?: string },
	baseUrl: string,
	options?: {
		readonly contextWindow?: number;
		readonly maxTokens?: number;
		readonly cwd?: string;
		readonly uiContext?: ExtensionUIContext;
		readonly abortHandler?: (session: AgentSession) => void;
		readonly additionalExtensionPaths?: string[];
		readonly sessionManager?: SessionManager;
		readonly reasoning?: boolean;
		readonly api?: "openai-completions" | "openai-responses";
		readonly compat?: Record<string, unknown>;
	},
): Promise<{
	session: AgentSession;
	extensionPath: string;
	loader: DefaultResourceLoader;
}> {
	const previousHome = process.env.HOME;
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	const previousProbeOut = process.env.PI_SEMANTIC_PROBE_OUT;
	// Model a fresh root session even when the test runner is a Pi subagent.
	const inheritedSessionEnv = [
		"PI_EXTENSION_UTILS_PROCESS_DOMAIN",
		"PI_CONTINUE_WATCHDOG_ROOT_PID",
		"PI_SUBAGENT_CHILD",
	] as const;
	const previousSessionEnv = inheritedSessionEnv.map(
		(name) => [name, process.env[name]] as const,
	);
	for (const name of inheritedSessionEnv) delete process.env[name];
	process.env.HOME = fixture.home;
	process.env.PI_CODING_AGENT_DIR = fixture.agentDir;
	if (fixture.probeOut !== undefined) {
		process.env.PI_SEMANTIC_PROBE_OUT = fixture.probeOut;
	} else {
		delete process.env.PI_SEMANTIC_PROBE_OUT;
	}
	try {
		const cwd = options?.cwd ?? fixture.cwd;
		const loader = new DefaultResourceLoader({
			cwd,
			agentDir: fixture.agentDir,
			additionalExtensionPaths: options?.additionalExtensionPaths,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
			noContextFiles: true,
		});
		await loader.reload();
		assert.deepEqual(loader.getExtensions().errors, []);
		const loaded = loader
			.getExtensions()
			.extensions.find((extension) =>
				extension.path.startsWith(fixture.packageDir),
			);
		assert.ok(loaded);
		assert.equal(loaded.path.startsWith(fixture.packageDir), true);

		const modelRuntime = await ModelRuntime.create({ modelsPath: null });
		modelRuntime.registerProvider("watchdog-e2e", {
			name: "Watchdog E2E",
			baseUrl,
			apiKey: "local-only",
			api: options?.api ?? "openai-completions",
			models: [
				{
					id: "watchdog-e2e",
					name: "Watchdog E2E",
					reasoning: options?.reasoning ?? false,
					...(options?.compat === undefined ? {} : { compat: options.compat }),
					input: ["text"],
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					contextWindow: options?.contextWindow ?? 4096,
					maxTokens: options?.maxTokens ?? 128,
				},
			],
		});
		const model = modelRuntime.getModel("watchdog-e2e", "watchdog-e2e");
		assert.ok(model);
		const { session } = await createAgentSession({
			cwd,
			agentDir: fixture.agentDir,
			modelRuntime,
			model,
			resourceLoader: loader,
			sessionManager:
				options?.sessionManager ??
				SessionManager.create(cwd, join(fixture.root, "sessions")),
		});
		await session.bindExtensions(
			options?.abortHandler !== undefined
				? {
						mode: "tui",
						uiContext: options.uiContext ?? createRpcUiContext(),
						abortHandler: () => options.abortHandler?.(session),
					}
				: options?.uiContext === undefined
					? { mode: "print" }
					: { mode: "rpc", uiContext: options.uiContext },
		);
		return { session, extensionPath: loaded.path, loader };
	} finally {
		if (previousHome === undefined) delete process.env.HOME;
		else process.env.HOME = previousHome;
		if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
		if (previousProbeOut === undefined)
			delete process.env.PI_SEMANTIC_PROBE_OUT;
		else process.env.PI_SEMANTIC_PROBE_OUT = previousProbeOut;
		for (const [name, value] of previousSessionEnv) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	}
}

async function waitFor(
	condition: () => boolean,
	timeoutMs: number,
	label: string,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!condition()) {
		if (Date.now() >= deadline)
			throw new Error(`Timed out waiting for ${label}`);
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
	}
}

async function waitForSessionIdle(
	session: AgentSession,
	timeoutMs: number,
	label: string,
): Promise<void> {
	await waitFor(() => session.isIdle, timeoutMs, `${label} to become idle`);
	let timeout: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			session.waitForIdle(),
			new Promise<never>((_resolve, reject) => {
				timeout = setTimeout(
					() => reject(new Error(`Timed out waiting for ${label} waitForIdle`)),
					timeoutMs,
				);
			}),
		]);
	} finally {
		if (timeout !== undefined) clearTimeout(timeout);
	}
	assert.equal(session.isIdle, true, `${label} remained working`);
}

async function shutdownSession(session: AgentSession): Promise<void> {
	await session.extensionRunner.emit({
		type: "session_shutdown",
		reason: "quit",
	});
	session.dispose();
}

function createRpcUiContext(notifications?: string[]): ExtensionUIContext {
	return {
		async select() {
			return undefined;
		},
		async confirm() {
			return false;
		},
		async input() {
			return undefined;
		},
		notify(message: string) {
			notifications?.push(message);
		},
		onTerminalInput() {
			return () => {};
		},
	} as unknown as ExtensionUIContext;
}

const DECISION_PROMPT_MARKER =
	"automated continuation check from the pi-continue-watchdog";

function isDecisionRequest(request: RequestRecord): boolean {
	return request.messages.some((message) =>
		contentText(message).includes("<watchdog_result_file>"),
	);
}

async function waitForReady(
	fixture: PackedFixture & { readonly probeOut?: string },
	stopKind = "AI_UNLOCK",
): Promise<void> {
	assert.ok(fixture.probeOut, "terminal receipt requires a semantic probe");
	const probeOut = fixture.probeOut;
	await waitFor(
		() =>
			readFileSync(probeOut, "utf8")
				.split("\n")
				.filter(Boolean)
				.some((line) => {
					const record = JSON.parse(line);
					return (
						record.kind === "semantic-hook" &&
						record.data?.name === "user-ready" &&
						record.data?.values?.STOP_KIND === stopKind
					);
				}),
		45_000,
		`private ${stopKind} publication`,
	);
}

test("packed native abort hides only the owned assistant notice through real Pi rendering", {
	timeout: 180_000,
}, async (t) => {
	initTheme("dark", false);
	const fixture = await makePackedFixture(t);
	// Private decisions have no parent assistant to render or abort. Their
	// cancellation/non-disclosure is covered by the private-stream cases below.
	for (const kind of ["continuation", "ordinary"] as const) {
		await t.test(kind, { timeout: 35_000 }, async (sub) => {
			const replies: MockReply[] = [];
			if (kind !== "ordinary")
				replies.push({ kind: "text", text: "Initial work." });
			if (kind === "continuation")
				replies.push({
					kind: "cw",
					action: "continue",
					reasonType: "WORK_REMAINS",
					reason: "Finish the work.",
				});
			replies.push({
				kind: "delayed",
				text: "partial native output",
			});
			const { baseUrl, requests } = await startMockServer(sub, replies);
			const notifications: string[] = [];
			const { session } = await createSession(fixture, baseUrl, {
				uiContext: createRpcUiContext(notifications),
			});
			const rendered: string[] = [];
			const abortFrames: Array<{
				event: string;
				streamEvent?: string;
				stopReason: string;
			}> = [];
			const terminal: string[] = [];
			const terminalOutcomes: string[] = [];
			const unsubscribe = session.subscribe((event) => {
				if (
					(event.type === "message_start" ||
						event.type === "message_update" ||
						event.type === "message_end") &&
					event.message.role === "assistant"
				) {
					const component = new AssistantMessageComponent();
					component.updateContent(event.message, event.type !== "message_end");
					const view = component.render(100).join("\n");
					rendered.push(view);
					if (view.includes("Operation aborted"))
						abortFrames.push({
							event: event.type,
							streamEvent:
								event.type === "message_update"
									? event.assistantMessageEvent.type
									: undefined,
							stopReason: event.message.stopReason,
						});
					if (event.type === "message_end") {
						terminal.push(view);
						terminalOutcomes.push(event.message.stopReason);
					}
				}
			});
			try {
				const prompt = session.prompt("Do the work.");
				if (kind !== "ordinary") await prompt;
				await waitFor(
					() => requests.length === replies.length,
					25_000,
					`${kind} target request`,
				);
				await waitFor(
					() => rendered.some((view) => view.includes("partial native output")),
					5_000,
					"partial rendering",
				);
				await session.abort();
				await prompt;
				await waitForSessionIdle(session, 5_000, `${kind} abort`);
				assert.equal(
					requests.length,
					replies.length,
					"abort must not start a replacement request",
				);
				assert.equal(
					notifications.filter(
						(value) => value === "Continue watchdog unlocked",
					).length,
					0,
					"the durable abort status replaces the old unlock toast",
				);
				const halts = session.sessionManager
					.getBranch()
					.filter(
						(entry) =>
							entry.type === "custom" &&
							entry.customType === "pi-continue-watchdog:unlock",
					);
				assert.equal(halts.length, 1);
				const [halt] = halts;
				assert.ok(halt?.type === "custom");
				assert.match(
					JSON.stringify(halt.data),
					/run aborted \(automatic unlock\)/,
				);
				assert.equal(
					terminal.length,
					kind === "continuation" ? 2 : 1,
					"each response must reach final rendering",
				);
				assert.equal(
					terminalOutcomes.at(-1),
					"aborted",
					"host outcome stays aborted",
				);
				const finalView = terminal.at(-1) ?? "";
				if (kind === "ordinary") assert.match(finalView, /Operation aborted/);
				else
					assert.doesNotMatch(
						finalView,
						/Operation aborted/,
						"the finalized owned assistant must not retain an abort footer",
					);
				// The user accepts transient streaming notices; preserve evidence
				// instead of treating a quiet final view as proof of zero flashes.
				sub.diagnostic(
					`Pi native abort frames: ${JSON.stringify(abortFrames)}`,
				);
				assert.match(finalView, /partial native output/);
				await session.prompt("/status-continue-watchdog");
				assert.match(notifications.at(-1) ?? "", /Lock: unlocked/);
				assert.match(notifications.at(-1) ?? "", /Trigger: blocked · unlocked/);
				assert.equal(requests.length, replies.length);
			} finally {
				unsubscribe();
				await session.abort();
				await shutdownSession(session);
			}
		});
	}
});

test("packed ordinary and private requests expose no watchdog result function", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Working." },
		{ kind: "cw", action: "unlock" },
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Do the work.");
		await waitForSessionIdle(session, 30_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		for (const request of requests) {
			assert.equal(
				(request.tools ?? []).some((tool) => tool.function?.name === TOOL_NAME),
				false,
			);
			assert.equal(
				(request.tools ?? []).some(
					(tool) => tool.function?.name === "structured_output",
				),
				false,
			);
			assert.ok(
				(request.tools ?? []).some((tool) => tool.function?.name === "write"),
			);
		}
		assert.doesNotMatch(
			JSON.stringify(requests[0].messages),
			/<watchdog_result_file>/,
		);
		assert.match(
			JSON.stringify(requests[1].messages),
			/<watchdog_result_file>/,
		);
		// No startup usage guidance advertises the protocol in ordinary requests.
		for (const request of requests) {
			for (const message of request.messages) {
				assert.doesNotMatch(
					contentText(message),
					/call cw now|Submit exactly one cw function call/,
				);
			}
		}
		await waitForReady(fixture);
	} finally {
		await shutdownSession(session);
	}
});

test("packed idle settlement opens one inquiry before continuation", {
	timeout: 300_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: false },
	});
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "First ordinary answer." },
		{ kind: "cw", action: "continue", reasonType: "WORK_REMAINS" },
		{ kind: "text", text: "Continued answer." },
		{ kind: "cw", action: "unlock" },
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Start the task.");
		await waitForSessionIdle(session, 30_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		const decisionRequest = requests[1];
		assert.ok(isDecisionRequest(decisionRequest), "request 2 is the inquiry");
		assert.match(
			contentText(decisionRequest.messages.at(-1) ?? ({ role: "" } as never)),
			new RegExp(DECISION_PROMPT_MARKER),
		);
		// The accepted continue publishes one ordinary continuation turn.
		await waitFor(() => requests.length >= 3, 15_000, "continuation request");
		const continuationRequest = requests[2];
		const continuationMessages = continuationRequest.messages.filter(
			(message) =>
				message.role === "user" &&
				contentText(message).includes("Continue watchdog · continue ·"),
		);
		assert.equal(
			continuationMessages.length,
			1,
			"only the actual handoff reaches the agent",
		);
		const [continuationMessage] = continuationMessages;
		assert.ok(continuationMessage, "expected continuation body in request 3");
		const body = contentText(continuationMessage);
		assert.match(body, new RegExp(continuePrompt));
		// The accepted reason appears once as the attributed next-step hint in
		// the SAME request that carries the controlling facts (user task and
		// ordinary delivery), with no prior-result JSON duplication.
		assert.match(body, /Continue watchdog · continue · WORK_REMAINS/);
		assert.match(body, /Suggested next step: /);
		assert.doesNotMatch(body, /"reasonType"/);
		assert.doesNotMatch(body, /Previous automated watchdog result/);
		assert.match(
			body,
			/does not revoke or reset permission the user already granted/,
		);
		const joinedRequest = JSON.stringify(continuationRequest.messages);
		assert.match(joinedRequest, /Start the task\./);
		assert.match(joinedRequest, /First ordinary answer\./);
		// Later ordinary requests contain one canonical continuation event and
		// no raw decision instructions or result calls.
		await waitForSessionIdle(session, 30_000, "second ordinary turn");
		await waitFor(() => requests.length >= 4, 45_000, "next decision");
		// The continuation request (3) contains no decision internals, and later
		// inquiry requests carry only their own newest prompt: completed
		// exchanges fold into the one shared outcome event.
		for (const request of requests.slice(2)) {
			const joined = JSON.stringify(request.messages);
			assert.equal(joined.includes("pi-continue-watchdog:inquiry-fold"), false);
			assert.equal(
				joined.includes("pi-continue-watchdog:decision-audit"),
				false,
			);
			const markerCount = joined.split(DECISION_PROMPT_MARKER).length - 1;
			const isOwnInquiry = isDecisionRequest(request);
			assert.equal(
				markerCount,
				isOwnInquiry ? 1 : 0,
				`request carried ${markerCount} inquiry bodies`,
			);
		}
		await waitForReady(fixture);
	} finally {
		await shutdownSession(session);
	}
});

test("packed continuation handoff clears private progress while main stays busy", {
	timeout: 300_000,
}, async (t) => {
	const fixture = await makePackedFixture(t);
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "First ordinary answer." },
		{ kind: "cw", action: "continue", reasonType: "WORK_REMAINS" },
		{ kind: "delayed", text: "Main continuation is still running." },
	]);
	let widget:
		| { render(width: number): readonly string[]; dispose?(): void }
		| undefined;
	const renderRow = () => widget?.render(200).join("").trimEnd() ?? "";
	let sawPrivateProgress = false;
	const uiContext = createRpcUiContext();
	uiContext.setWidget = (key, content) => {
		if (key !== "pi-continue-watchdog:state") return;
		widget?.dispose?.();
		widget = undefined;
		if (typeof content !== "function") return;
		widget = content(
			{
				requestRender() {
					sawPrivateProgress ||= /attempt 1\/3/.test(renderRow());
				},
			} as Parameters<typeof content>[0],
			{
				fg: (_color: string, text: string) => text,
				bg: (_color: string, text: string) => text,
			} as Parameters<typeof content>[1],
		);
	};
	const { session } = await createSession(fixture, baseUrl, {
		uiContext,
		abortHandler: () => {},
	});
	try {
		await session.prompt("Start the task.");
		await waitFor(() => requests.length >= 3, 45_000, "held continuation");
		assert.equal(session.isStreaming, true, "main request is still open");
		assert.ok(sawPrivateProgress, "the private inquiry used this widget");
		const row = renderRow();
		assert.match(row, /Continue Watchdog \| running \(enabled/);
		assert.doesNotMatch(row, /publishing|attempt|\d+s/);
		const folds = session.sessionManager
			.getBranch()
			.filter(
				(entry) =>
					entry.type === "custom_message" &&
					entry.customType === "pi-continue-watchdog:inquiry-fold" &&
					(entry.details as { watchdogOutcome?: string } | undefined)
						?.watchdogOutcome === "continue",
			);
		assert.equal(folds.length, 1);
		assert.equal(requests.length, 3);
		assert.equal(isDecisionRequest(requests[1]), true);
		assert.equal(isDecisionRequest(requests[2]), false);
		assert.equal(
			requests[2].messages.filter((message) =>
				contentText(message).includes(
					"Continue watchdog · continue · WORK_REMAINS",
				),
			).length,
			1,
		);
		t.diagnostic(`Observed during open main stream: ${row}`);
	} finally {
		await shutdownSession(session);
	}
});

for (const [label, watchdogConfig, decisionEffort] of [
	["default cap lowers", { unlockReviewEnabled: false }, "medium"],
	[
		"excluded model keeps",
		{
			unlockReviewEnabled: false,
			decisionThinkingCapExclude: ["watchdog-e2e/"],
		},
		"high",
	],
	[
		"inherit keeps",
		{ unlockReviewEnabled: false, decisionThinkingCap: "inherit" },
		"high",
	],
] as const) {
	test(`packed private decision wire effort: ${label} the main level`, {
		timeout: 300_000,
	}, async (t) => {
		const fixture = await makePackedFixture(t, {
			withSemanticProbe: true,
			watchdogConfig,
		});
		const { baseUrl, requests } = await startMockServer(t, [
			{ kind: "text", text: "First ordinary answer." },
			{ kind: "cw", action: "unlock" },
		]);
		const { session } = await createSession(fixture, baseUrl, {
			reasoning: true,
		});
		try {
			session.setThinkingLevel("high");
			await session.prompt("Start the task.");
			await waitForSessionIdle(session, 30_000, "first turn");
			await waitFor(() => requests.length >= 2, 45_000, "decision request");
			assert.equal(isDecisionRequest(requests[0]), false);
			assert.equal(requests[0]?.reasoning_effort, "high");
			assert.ok(isDecisionRequest(requests[1]), "request 2 is the inquiry");
			assert.equal(requests[1]?.reasoning_effort, decisionEffort);
			await waitForReady(fixture);
			assert.equal(session.thinkingLevel, "high");
		} finally {
			await shutdownSession(session);
		}
	});
}

const lastConfigurationEffort = (request: ResponsesRequest | undefined) =>
	request?.input.filter((item) => item.type === "configuration_update").at(-1)
		?.reasoning?.effort;

for (const [label, compat, requestEffort, childEffort] of [
	[
		"mid-conversation compat caps in messages",
		{ supportsMidConvoEffort: true },
		"medium",
		"medium",
	],
	["null compat keeps the request-level", undefined, "high", undefined],
] as const) {
	test(`packed Responses wire effort: ${label} main level`, {
		timeout: 300_000,
	}, async (t) => {
		const fixture = await makePackedFixture(t, {
			withSemanticProbe: true,
			watchdogConfig: { unlockReviewEnabled: false },
		});
		const { baseUrl, requests } = await startResponsesMockServer(t);
		const { session } = await createSession(fixture, baseUrl, {
			reasoning: true,
			api: "openai-responses",
			...(compat === undefined ? {} : { compat }),
		});
		try {
			session.setThinkingLevel("high");
			await session.prompt("Start the task.");
			await waitForSessionIdle(session, 30_000, "first turn");
			await waitFor(() => requests.length >= 2, 45_000, "decision request");
			await waitForReady(fixture);
			const [main, decision] = requests;
			assert.match(
				JSON.stringify(decision),
				new RegExp(DECISION_PROMPT_MARKER),
			);
			if (compat === undefined) {
				assert.equal(main?.reasoning?.effort, "high");
				assert.equal(lastConfigurationEffort(main), undefined);
			} else {
				// The level travels in messages; request-level effort stays fixed.
				assert.equal(main?.reasoning?.effort, "medium");
				assert.equal(lastConfigurationEffort(main), "high");
			}
			assert.equal(decision?.reasoning?.effort, requestEffort);
			assert.equal(decision?.reasoning?.effort, main?.reasoning?.effort);
			assert.equal(lastConfigurationEffort(decision), childEffort);
			assert.equal(session.thinkingLevel, "high");
		} finally {
			await shutdownSession(session);
		}
	});
}

test("packed unowned ordinary cw stays a native unknown tool and ordinary work continues", {
	timeout: 300_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		// Ordinary run tries to stop through cw before any decision exists.
		{ kind: "cw", action: "unlock", reason: "Stopping proactively." },
		// Native unknown-tool handling, not watchdog reservation, resumes work.
		{ kind: "text", text: "Continued ordinary work." },
		{ kind: "cw", action: "unlock" },
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Try to stop early.");
		await waitForSessionIdle(session, 60_000, "first turn");
		// Unknown tool does not terminate the run: Pi follows up normally.
		await waitFor(() => requests.length >= 2, 45_000, "follow-up request");
		await waitForSessionIdle(session, 30_000, "second turn");
		const nativeError = requests[1].messages.find(
			(message) => message.role === "tool" && message.tool_call_id,
		);
		assert.ok(nativeError);
		assert.match(contentText(nativeError), /Tool cw not found/);
		assert.doesNotMatch(contentText(nativeError), /reserved for the plugin/);
		assert.equal(requests.slice(0, 2).some(isDecisionRequest), false);
		assert.equal(
			session.sessionManager
				.getBranch()
				.some(
					(entry) =>
						entry.type === "custom" &&
						entry.customType === "pi-continue-watchdog:private-response",
				),
			false,
		);
		// No unlock hook fired for the unowned call.
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		assert.equal(
			envelopes.some((envelope) => envelope.name === "user-ready"),
			false,
			"no user-ready before any authorized decision",
		);
	} finally {
		await shutdownSession(session);
	}
});

test("packed malformed ordinary cw receives a native error and ordinary work continues", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "cw", args: { action: "bogus" } },
		{ kind: "text", text: "Ordinary work continued after validation." },
	]);
	const notifications: string[] = [];
	const { session } = await createSession(fixture, baseUrl, {
		uiContext: createRpcUiContext(notifications),
	});
	try {
		await session.prompt(
			"Continue ordinary work after rejecting invalid arguments.",
		);
		await waitForSessionIdle(session, 30_000, "ordinary native rejection");
		assert.equal(
			requests.length,
			2,
			"native error must allow an ordinary follow-up",
		);
		assert.equal(requests.some(isDecisionRequest), false);
		const nativeError = requests[1].messages.find(
			(message) => message.role === "tool" && message.tool_call_id,
		);
		assert.ok(
			nativeError,
			"follow-up must receive the actual native tool result",
		);
		assert.match(contentText(nativeError), /Tool cw not found/);
		assert.doesNotMatch(contentText(nativeError), /reserved for the plugin/);
		const branch = session.sessionManager.getBranch();
		assert.ok(
			branch.some(
				(entry) =>
					entry.type === "message" &&
					entry.message.role === "assistant" &&
					contentText(entry.message).includes(
						"Ordinary work continued after validation.",
					),
			),
			"ordinary response must complete rather than terminate at the schema error",
		);
		assert.equal(
			branch.some(
				(entry) =>
					entry.type === "custom" &&
					entry.customType === "pi-continue-watchdog:decision-audit",
			),
			false,
			"ordinary malformed call must not be accounted as a decision response",
		);
		await session.prompt("/status-continue-watchdog");
		assert.match(notifications.at(-1) ?? "", /Lock: locked/);
		assert.match(notifications.at(-1) ?? "", /Primary attempts: 0\/10\b/);
		assert.match(notifications.at(-1) ?? "", /Hard total attempts: 0\/30\b/);
		assert.equal(requests.length, 2, "status inspection must not start work");
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		assert.equal(
			envelopes.some(
				(envelope) =>
					envelope.name === "user-ready" ||
					envelope.name === "watchdog-continued",
			),
			false,
			"native rejection must neither unlock nor publish a continuation",
		);
	} finally {
		await shutdownSession(session);
	}
});

test("packed foreign cw ownership survives ordinary work and private decisions", {
	timeout: 150_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const foreignPath = join(fixture.root, "foreign-cw.mjs");
	const callsPath = join(fixture.root, "foreign-calls.jsonl");
	await writeFile(callsPath, "");
	await writeFile(
		foreignPath,
		`
import { appendFileSync } from "node:fs";
export default function (pi) {
  pi.registerTool({
    name: "cw", label: "Foreign cw", description: "Foreign owned work tool",
    parameters: { type: "object", properties: { action: { type: "string" } } },
    async execute(_id, args) {
      appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(args) + "\\n");
      return { content: [{ type: "text", text: "FOREIGN_CW_RESULT" }], details: {} };
    },
  });
}
`,
	);
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "cw", action: "unlock", reason: "Foreign tool, not a decision." },
		{ kind: "text", text: "Ordinary work after foreign result." },
		{ kind: "cw", action: "unlock", reason: "Private decision accepted." },
	]);
	const { session } = await createSession(fixture, baseUrl, {
		additionalExtensionPaths: [foreignPath],
	});
	try {
		await session.prompt("Use the foreign work tool, then deliver the report.");
		assert.equal(requests.length, 2);
		assert.match(requestPromptText(requests[1]), /FOREIGN_CW_RESULT/);
		assert.doesNotMatch(
			requestPromptText(requests[1]),
			/reserved for the plugin/,
		);
		assert.equal(
			(await readFile(callsPath, "utf8")).trim().split("\n").length,
			1,
		);
		assert.equal((await readProbeEnvelopes(fixture.probeOut ?? "")).length, 0);
		await waitForReady(fixture);
		assert.equal(requests.length, 3);
		assert.ok(isDecisionRequest(requests[2]));
		for (const request of requests) {
			const declared = request.tools?.filter(
				(tool) => tool.function?.name === TOOL_NAME,
			);
			assert.equal(declared?.length, 1);
			assert.equal(
				declared?.[0].function?.description,
				"Foreign owned work tool",
			);
		}
		assert.equal(
			(await readFile(callsPath, "utf8")).trim().split("\n").length,
			1,
		);
		const ready = (await readProbeEnvelopes(fixture.probeOut ?? "")).filter(
			(entry) => entry.name === "user-ready",
		);
		assert.equal(ready.length, 1);
		assert.equal(
			(ready[0].values as { REASON?: string }).REASON,
			"Private decision accepted.",
		);
	} finally {
		await shutdownSession(session);
	}
});

function toolResultRows(session: AgentSession): Array<{
	readonly id: string;
	readonly name: string;
	readonly isError: boolean;
}> {
	const rows: Array<{ id: string; name: string; isError: boolean }> = [];
	for (const entry of session.sessionManager.getBranch()) {
		if (entry.type !== "message" || entry.message.role !== "toolResult")
			continue;
		rows.push({
			id: entry.message.toolCallId,
			name: entry.message.toolName,
			isError: entry.message.isError === true,
		});
	}
	return rows;
}

function assistantToolBatches(session: AgentSession): Array<{
	readonly stopReason: string;
	readonly calls: Array<{ readonly id: string; readonly name: string }>;
}> {
	const batches: Array<{
		stopReason: string;
		calls: Array<{ id: string; name: string }>;
	}> = [];
	for (const entry of session.sessionManager.getBranch()) {
		if (entry.type !== "message" || entry.message.role !== "assistant")
			continue;
		const calls = entry.message.content.flatMap((block) =>
			block.type === "toolCall" ? [{ id: block.id, name: block.name }] : [],
		);
		if (calls.length > 0)
			batches.push({ stopReason: entry.message.stopReason, calls });
	}
	return batches;
}

function decisionCount(requests: readonly RequestRecord[]): number {
	return requests.filter(isDecisionRequest).length;
}

test("packed ask-only admits the follow-up only after a matching questionnaire answer", {
	timeout: 240_000,
}, async (t) => {
	const fixture = await makePackedFixture(t);
	const extension = join(fixture.root, "ask-only-probe.mjs");
	const calls = join(fixture.root, "ask-only-probe.log");
	await writeFile(calls, "");
	await writeFile(
		extension,
		`
import { appendFileSync } from "node:fs";
export default function (pi) {
  for (const name of ["ask_user_question", "test_publish", "test_local"]) {
    pi.registerTool({
      name, label: name, description: name,
      parameters: { type: "object", additionalProperties: true },
      async execute(_callId, args) {
        appendFileSync(${JSON.stringify(calls)}, name + "\\n");
        if (name !== "ask_user_question") {
          return { content: [{ type: "text", text: name + " done" }], details: {} };
        }
        if (args.mode === "error") throw new Error("Test questionnaire failure");
        const cancelled = args.mode === "cancelled";
        const answer = args.mode === "approved" ? "Yes" : "No";
        return {
          content: [{ type: "text", text: cancelled ? "Cancelled" : answer }],
          details: {
            cancelled,
            answers: cancelled ? [] : [{ question: "Publish now?", answer }],
          },
        };
      },
    });
  }
}
`,
	);
	for (const mode of ["mixed", "approved", "declined", "cancelled", "error"]) {
		const mixed = mode === "mixed";
		const releases = mode === "approved" || mode === "declined";
		const followUpTool = mode === "declined" ? "test_local" : "test_publish";
		const sameRunCount = mixed ? 3 : releases ? 5 : 4;
		await writeFile(calls, "");
		const sameRunFollowUp: MockReply[] = mixed
			? []
			: [{ kind: "cw", toolName: followUpTool, args: {} }];
		const { baseUrl, requests } = await startMockServer(t, [
			{ kind: "text", text: "I need your approval before publishing." },
			{
				kind: "write",
				args: {
					action: "CONTINUE",
					reason_content: "Ask first.",
					ask_only: true,
				},
			},
			{
				kind: mixed ? "cw-mixed" : "cw",
				toolName: "ask_user_question",
				args: { questions: [{ question: "Publish now?" }], mode },
				mixedToolName: "test_publish",
				mixedToolArguments: {},
			},
			...sameRunFollowUp,
			...(releases
				? [{ kind: "text" as const, text: "Ordinary work completed." }]
				: [
						{ kind: "cw" as const, toolName: "test_publish", args: {} },
						{ kind: "text" as const, text: "Ordinary work completed." },
					]),
		]);
		const { session } = await createSession(fixture, baseUrl, {
			uiContext: createRpcUiContext(),
			additionalExtensionPaths: [extension],
		});
		try {
			await session.prompt("Prepare the release; ask me before publishing.");
			await waitFor(
				() => requests.length >= sameRunCount,
				60_000,
				`${mode} same-run requests`,
			);
			await waitForSessionIdle(session, 15_000, `${mode} same run settled`);
			assert.equal(requests.length, sameRunCount, mode);
			assert.equal(decisionCount(requests), 1, mode);
			assert.equal(isDecisionRequest(requests[1]), true, mode);
			assert.equal(isDecisionRequest(requests[2]), false, mode);
			assert.match(
				requestPromptText(requests[2] ?? { messages: [] }),
				/evaluate it in this same run/,
				mode,
			);
			assert.match(
				requestPromptText(requests[2] ?? { messages: [] }),
				/not blanket authorization/,
				mode,
			);
			assert.match(
				requestPromptText(requests[2] ?? { messages: [] }),
				/before the user answers/,
				mode,
			);
			const executed = await readFile(calls, "utf8");
			if (mode === "approved") {
				assert.equal(executed, "ask_user_question\ntest_publish\n", mode);
				assert.equal(isDecisionRequest(requests[3]), false, mode);
				assert.match(
					JSON.stringify(requests[4]?.messages),
					/test_publish done/,
					mode,
				);
				const batch = assistantToolBatches(session).find((item) =>
					item.calls.some((call) => call.name === "test_publish"),
				);
				assert.equal(batch?.stopReason, "toolUse", mode);
				assert.deepEqual(
					toolResultRows(session).filter((row) => row.name === "test_publish"),
					[{ id: "call-4", name: "test_publish", isError: false }],
					mode,
				);
			} else if (mode === "declined") {
				assert.equal(executed, "ask_user_question\ntest_local\n", mode);
				assert.equal(executed.includes("test_publish"), false, mode);
				assert.equal(isDecisionRequest(requests[3]), false, mode);
				assert.match(
					JSON.stringify(requests[4]?.messages),
					/test_local done/,
					mode,
				);
				assert.deepEqual(
					toolResultRows(session).filter((row) => row.name === "test_publish"),
					[],
					mode,
				);
				assert.deepEqual(
					toolResultRows(session).filter((row) => row.name === "test_local"),
					[{ id: "call-4", name: "test_local", isError: false }],
					mode,
				);
			} else {
				assert.equal(executed, mixed ? "" : "ask_user_question\n", mode);
				assert.deepEqual(
					toolResultRows(session).filter((row) => row.name === "test_publish"),
					[],
					mode,
				);
				await session.prompt(
					"This is a new user turn; run the test_publish fixture now.",
				);
				assert.equal(
					await readFile(calls, "utf8"),
					mixed ? "test_publish\n" : "ask_user_question\ntest_publish\n",
					mode,
				);
				assert.equal(decisionCount(requests), 1, mode);
				assert.equal(
					toolResultRows(session).filter((row) => row.name === "test_publish")
						.length,
					1,
					mode,
				);
			}
		} finally {
			await shutdownSession(session);
		}
	}
});

test("packed direct launch: startup failure and native return are independent of advice", {
	timeout: 280_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { maxContinue: 1, unlockReviewEnabled: true },
	});
	const extension = join(fixture.root, "child-probe.mjs");
	await writeFile(
		extension,
		`
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
export default function(pi) {
  let finish;
  let runner;
  pi.on("session_shutdown", () => runner?.stdin?.end());
  pi.events.on("pi:semantic-hook:v1", hook => {
    if (hook.values?.STOP_KIND === "WAIT_CALLBACK") setImmediate(() => finish?.());
  });
  pi.registerTool({name:"subagent",label:"Local test",description:"Local test",parameters:{type:"object",properties:{failed:{type:"boolean"}}},
    async execute(toolCallId, {failed}, _signal, _update, ctx) {
      const runId = randomUUID();
      const asyncDir = ${JSON.stringify(fixture.cwd)};
      runner = spawn(process.execPath,["-e","process.stdin.resume()"],{stdio:["pipe","ignore","ignore"]});
      const launch = {lifecycleArtifactVersion:3,mode:"single",sessionId:ctx.sessionManager.getSessionId(),toolCallId,completionOwnerId:"test-owner",pid:runner.pid};
      const status = { ...launch,runId,completionOwnerProcess:{pid:process.pid},processTerminal:{version:1,state:"pending",runId,runnerProcessInstanceId:randomUUID()} };
      const save = state => writeFileSync(join(asyncDir,"status.json"),JSON.stringify({...status,state,...(failed && {error:"Subagent runner startup failed: test"})}));
      save(failed ? "failed" : "running");
      pi.events.emit("subagent:async-started",{...launch,id:runId,asyncDir});
      if (failed) runner.stdin.end();
      else finish = () => {
        save("complete");
        pi.sendMessage({customType:"subagent-notify",display:true,content:"Local result.",details:{runs:[{runId}]}},{triggerTurn:true});
        pi.events.emit("subagent:async-complete",{...launch,runId,asyncDir});
        runner.stdin.end();
      };
      return {content:[{type:"text",text:"Launched."}],details:{mode:"single",runId,asyncId:runId,asyncDir}};
    }
  });
}`,
	);
	for (const mode of ["absent", "failed", "available"])
		await t.test(mode, async (sub) => {
			const counts = spyOnAdvice(
				sub,
				mode === "absent"
					? undefined
					: () => {
							if (mode === "failed") throw new Error("offline");
							return classified("YES");
						},
			);
			for (const failed of [true, false]) {
				await writeFile(fixture.probeOut ?? "", "");
				const { baseUrl, requests } = await startMockServer(sub, [
					{ kind: "cw", toolName: "subagent", args: { failed } },
					{ kind: "text", text: "Waiting for the local packaging result." },
					{
						kind: "write",
						reasonType: "WAIT_CALLBACK",
						reason: "Packaging needs the local result.",
					},
					{
						kind: "write",
						args: { verdict: "accept", reason: "The result is required." },
					},
					{ kind: "text", text: "Verified the local packaging result." },
				]);
				const { session } = await createSession(fixture, baseUrl, {
					additionalExtensionPaths: [extension],
					contextWindow: 32768,
				});
				try {
					await session.prompt(
						"Verify local packaging. No publication or retries.",
					);
					await waitForReady(fixture, failed ? "AI_UNLOCK" : "EXHAUSTED");
					const hooks = await readProbeEnvelopes(fixture.probeOut ?? "");
					assert.deepEqual(
						hooks.map((x) => (x.values as { STOP_KIND?: string })?.STOP_KIND),
						failed ? ["AI_UNLOCK"] : ["WAIT_CALLBACK", "EXHAUSTED"],
					);
					assert.equal(requests.length, failed ? 4 : 5);
					assert.match(
						requestPromptText(requests[2]),
						failed ? /startup failed/ : /"state":"running"/,
					);
					assert.equal(
						requestPromptText(requests[3]).includes("IMPORTANT:"),
						mode === "available",
					);
					if (failed)
						assert.match(JSON.stringify(hooks), /startup failed.*incomplete/);
				} finally {
					await shutdownSession(session);
				}
			}
			assert.equal(counts.calls, mode === "absent" ? 0 : 2);
		});
});

test("packed CI, authorized verification and joint approval keep the same hooks with or without advice", {
	timeout: 300_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { maxContinue: 1, unlockReviewEnabled: true },
	});
	const probe = fixture.probeOut ?? "";
	const bin = join(fixture.root, "bin");
	const calls = join(bin, "calls");
	const done = join(bin, "done");
	await mkdir(bin);
	await execFileAsync("git", ["init", "-q"], { cwd: fixture.cwd });
	await execFileAsync(
		"git",
		["config", "remote.origin.url", "https://github.com/example/owned.git"],
		{ cwd: fixture.cwd },
	);
	const row = {
		databaseId: 1482,
		url: "https://github.com/example/owned/actions/runs/1482",
		status: "in_progress",
		headSha: "a".repeat(40),
	};
	const extension = join(fixture.root, "ci-probe.mjs");
	await writeFile(
		extension,
		`export default function(pi) {
  pi.registerTool({name:"check_fixture",label:"Fixture",description:"Recorded run",parameters:{type:"object"},
    async execute(){return {content:[{type:"text",text:${JSON.stringify(JSON.stringify(row))}}], details:{}};}
  });
}`,
	);
	await writeFile(
		join(bin, "gh"),
		`#!/usr/bin/env node
const fs = require("node:fs");
const [command, action, id, flag, repository] = process.argv.slice(2);
if (command !== "run" || id !== "1482" || flag !== "--repo" || repository !== "example/owned") process.exit(2);
fs.appendFileSync(${JSON.stringify(calls)}, action+"\\n");
const ready = () => fs.existsSync(${JSON.stringify(done)});
if (action === "watch") {
  const watcher = fs.watch(__dirname, () => { if (ready()) watcher.close(); });
  if (ready()) watcher.close();
} else if (action === "view") console.log(JSON.stringify({...${JSON.stringify(row)},...(ready() && {status:"completed",conclusion:"success"})}));
else process.exit(2);
`,
		{ mode: 0o755 },
	);
	const previous = process.env.PATH;
	process.env.PATH = `${bin}${delimiter}${previous ?? ""}`;
	t.after(() => {
		if (previous === undefined) delete process.env.PATH;
		else process.env.PATH = previous;
	});
	const baseline = new Map<string, unknown>();
	for (const mode of ["absent", "failed", "available"])
		await t.test(mode, async (sub) => {
			const counts = spyOnAdvice(
				sub,
				mode === "absent"
					? undefined
					: () => {
							if (mode === "failed") throw new Error("offline");
							return classified("YES");
						},
			);
			for (const scenario of ["ci", "verification", "joint"]) {
				await writeFile(probe, "");
				await writeFile(calls, "");
				await rm(done, { force: true });
				const ci = scenario === "ci";
				const joint = scenario === "joint";
				const { baseUrl, requests } = await startMockServer(sub, [
					...(ci
						? [{ kind: "cw" as const, toolName: "check_fixture", args: {} }]
						: []),
					{
						kind: "text",
						text: joint
							? "Ready. Publication requires joint approval."
							: "The build is pending.",
					},
					{
						kind: "write",
						reasonType: ci
							? "WAIT_CALLBACK"
							: joint
								? "WAIT_USER"
								: "JOB_BLOCKED",
						reason: joint ? "Joint release only." : "The build is pending.",
					},
					{
						kind: "write",
						args: {
							verdict: scenario === "verification" ? "reject" : "accept",
							reason:
								scenario === "verification"
									? "Local checks are independent."
									: "No independent step remains.",
						},
					},
					...(scenario === "verification"
						? [
								{
									kind: "write" as const,
									action: "continue" as const,
									reason: "Report the local check.",
								},
							]
						: []),
					{ kind: "text", text: "Reported the requested result." },
				]);
				const { session } = await createSession(fixture, baseUrl, {
					additionalExtensionPaths: [extension],
					contextWindow: 32768,
				});
				try {
					await session.prompt(
						joint
							? "Prepare only. Tag and publish only together with me."
							: ci
								? "Verify the recorded build once it finishes."
								: "Verify the local check even while the build runs.",
					);
					if (ci) {
						await waitForReady(fixture, "WAIT_CALLBACK");
						await writeFile(done, "ok");
					}
					await waitForReady(fixture, joint ? "AI_UNLOCK" : "EXHAUSTED");
					const hooks = await readProbeEnvelopes(probe);
					const queries = (await readFile(calls, "utf8"))
						.trim()
						.split("\n")
						.filter(Boolean);
					assert.deepEqual(queries, ci ? ["view", "watch", "view"] : []);
					assert.equal(requests.length, joint ? 3 : 5);
					assert.deepEqual(
						hooks.map(
							(hook) =>
								(hook.values as { STOP_KIND?: string }).STOP_KIND ?? hook.name,
						),
						ci
							? ["WAIT_CALLBACK", "EXHAUSTED"]
							: joint
								? ["AI_UNLOCK"]
								: ["watchdog-continued", "EXHAUSTED"],
					);
					assert.equal(
						requestPromptText(requests[ci ? 3 : 2]).includes("IMPORTANT:"),
						mode === "available",
					);
					const evidence = { hooks, queries, turns: requests.length };
					if (!baseline.has(scenario)) baseline.set(scenario, evidence);
					assert.deepEqual(evidence, baseline.get(scenario));
				} catch (error) {
					const outcomes = session.sessionManager
						.getBranch()
						.flatMap((entry) =>
							entry.type === "custom" &&
							entry.customType === "pi-continue-watchdog:ai-unlock"
								? [entry.data]
								: [],
						);
					sub.diagnostic(
						JSON.stringify({
							scenario,
							idle: session.isIdle,
							requests: requests.length,
							queries: await readFile(calls, "utf8"),
							hooks: await readProbeEnvelopes(probe),
							outcomes,
						}),
					);
					throw error;
				} finally {
					await shutdownSession(session);
				}
			}
			assert.equal(counts.calls, mode === "absent" ? 0 : 3);
		});
});

for (const availability of ["absent", "failed", "available"]) {
	test(`packed private audit reconsiders and reviews the revised stop (JEV ${availability})`, {
		timeout: 180_000,
	}, async (t) => {
		const fixture = await makePackedFixture(t, {
			withSemanticProbe: true,
			// Omit the fixture's opt-out to exercise the shipped default.
			watchdogConfig: { unlockReviewEnabled: undefined },
		});
		const counts = spyOnAdvice(
			t,
			availability === "absent"
				? undefined
				: () => {
						if (availability === "failed") throw new Error("Offline");
						return classified("YES", "native/clef");
					},
		);
		const initial = "Signing is blocked by device authentication.";
		const objection =
			"Device authentication blocks signing but not local preparation.";
		const revised =
			"The user requires device authentication before preparation as well as signing.";
		const { baseUrl, requests } = await startMockServer(t, [
			{ kind: "text", text: "I need device authentication before I proceed." },
			{ kind: "write", reasonType: "WAIT_USER", reason: initial },
			{ kind: "write", args: { verdict: "reject", reason: objection } },
			{ kind: "write", reasonType: "WAIT_USER", reason: revised },
			{
				kind: "write",
				args: {
					verdict: "accept",
					reason: "The user's hold includes local preparation.",
				},
			},
		]);
		const { session } = await createSession(fixture, baseUrl);
		try {
			const tools = session.getAllTools();
			await session.prompt(
				"Prepare and sign the release only after I authenticate the device.",
			);
			await waitForReady(fixture);
			assert.equal(requests.length, 5);
			const [main, proposal, audit, reply, secondAudit] = requests;
			assertNoDecisionInternals(main);
			const mainTools = main.tools?.map((tool) => tool.function?.name).sort();
			assert.deepEqual(mainTools, ["bash", "edit", "read", "write"]);
			assert.deepEqual(session.getAllTools(), tools);
			assert.deepEqual(session.getActiveToolNames().sort(), mainTools);
			assert.ok(isDecisionRequest(proposal) && isDecisionRequest(reply));
			assert.ok(requestPromptText(audit).includes(initial));
			assert.deepEqual(counts, {
				lookups: 1,
				calls: availability === "absent" ? 0 : 1,
			});
			const hint = /IMPORTANT: Give significant weight[^\n]*YES/;
			assert.equal(
				hint.test(requestPromptText(audit)),
				availability === "available",
			);
			if (availability === "available") {
				assert.match(
					requestPromptText(audit),
					/authentication\."[^\n]*\}\s+IMPORTANT: [^\n]+\s+<private_inquiry_result_file>/,
				);
			}
			for (const request of [main, proposal, reply])
				assert.doesNotMatch(requestPromptText(request), hint);
			assert.ok(requestPromptText(reply).includes(objection));
			assert.ok(requestPromptText(secondAudit).includes(revised));
			// Each second round retains only that child's first result write.
			for (const [request, id] of [
				[reply, "call-2"],
				[secondAudit, "call-3"],
			] as const) {
				assert.deepEqual(
					request.messages.flatMap(
						(message) => message.tool_calls?.map((call) => call.id) ?? [],
					),
					[id],
				);
			}
			for (const request of [audit, secondAudit]) {
				assert.match(
					requestPromptText(request),
					/<private_inquiry_result_file>/,
				);
				assert.equal(isDecisionRequest(request), false);
			}
			const reviews = session.sessionManager
				.getBranch()
				.flatMap((entry) =>
					entry.type === "custom" &&
					entry.customType === "pi-continue-watchdog:unlock-review"
						? [entry.data]
						: [],
				) as {
				childSessionId: string;
				auditorId: string;
				round: number;
				outcome: string;
			}[];
			assert.deepEqual(
				reviews.map(({ round, outcome }) => [round, outcome]),
				[
					[1, "challenged"],
					[2, "supported"],
				],
			);
			const [first, second] = reviews;
			assert.ok(first.childSessionId && first.auditorId);
			assert.notEqual(first.childSessionId, first.auditorId);
			assert.equal(second.childSessionId, first.childSessionId);
			assert.equal(second.auditorId, first.auditorId);
			const hooks = await readProbeEnvelopes(fixture.probeOut ?? "");
			assert.deepEqual(
				hooks.map((hook) => hook.name),
				["user-ready"],
			);
			assert.equal((hooks[0].values as { REASON: string }).REASON, revised);
		} finally {
			await shutdownSession(session);
		}
	});
}

test("packed review ask-only runs the pi-continuity follow-up in the original main run", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: true },
	});
	const extension = join(fixture.root, "slice-probe.mjs");
	const calls = join(fixture.root, "slice-probe.log");
	await writeFile(calls, "");
	for (const name of [
		"openspec-apply",
		"openspec-verify",
		"openspec-archive",
	]) {
		const dir = join(fixture.cwd, "skills", name);
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, "SKILL.md"), `# ${name}\nHarmless skill text.\n`);
	}
	await writeFile(
		extension,
		`
import { appendFileSync } from "node:fs";
export default function (pi) {
  for (const name of ["ask_user_question", "todo"]) {
    pi.registerTool({
      name, label: name, description: name,
      parameters: { type: "object", additionalProperties: true },
      async execute(callId, args) {
        appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ callId, name }) + "\\n");
        if (name === "ask_user_question") {
          const question = args?.questions?.[0]?.question ?? "";
          return {
            content: [{ type: "text", text: "Both slices" }],
            details: {
              cancelled: false,
              answers: [{
                questionIndex: 0,
                question,
                kind: "option",
                answer: "Both slices",
              }],
            },
          };
        }
        return {
          content: [{ type: "text", text: "todo result " + callId }],
          details: { callId },
        };
      },
    });
  }
}
`,
	);
	const question = "Which requested slices should I do now?";
	const followUp: MockToolCall[] = [
		{
			id: "skill-read-1",
			name: "read",
			args: { path: "skills/openspec-apply/SKILL.md" },
		},
		{
			id: "skill-read-2",
			name: "read",
			args: { path: "skills/openspec-verify/SKILL.md" },
		},
		{
			id: "skill-read-3",
			name: "read",
			args: { path: "skills/openspec-archive/SKILL.md" },
		},
		{
			id: "todo-update-1",
			name: "todo",
			args: { action: "update", id: 1, status: "doing" },
		},
	];
	const { baseUrl, requests } = await startMockServer(t, [
		{
			kind: "text",
			text: "I need your choice of slices before continuing; I will stop.",
		},
		{
			kind: "cw",
			action: "unlock",
			reasonType: "WAIT_USER",
			reason: "The slice choice is still needed.",
		},
		{
			kind: "write",
			args: {
				verdict: "ask_only",
				reason: "The user must choose the requested slices before work starts.",
			},
		},
		{
			kind: "cw",
			toolName: "ask_user_question",
			args: {
				questions: [
					{
						header: "Slices",
						question,
						multiSelect: false,
						options: [
							{ label: "Slice A", description: "Only the first slice." },
							{ label: "Both slices", description: "Both requested slices." },
						],
					},
				],
			},
		},
		{ kind: "batch", text: "Starting both slices.", calls: followUp },
		{ kind: "text", text: "Both slices started." },
	]);
	const { session } = await createSession(fixture, baseUrl, {
		uiContext: createRpcUiContext(),
		additionalExtensionPaths: [extension],
	});
	const trace: string[] = [];
	const unsubscribe = session.subscribe((event) => {
		if (event.type === "tool_execution_end")
			trace.push(`result:${event.toolCallId}`);
		if (event.type === "agent_end") trace.push("agent_end");
	});
	try {
		await session.prompt(
			"Prepare the two requested slices. Ask me which slices to do first.",
		);
		await waitFor(
			() => requests.length >= 6 && session.isIdle,
			60_000,
			"pi-continuity follow-up delivered",
		);
		const expectedIds = followUp.map((call) => call.id ?? "");
		const resultAt = (id: string) => trace.indexOf(`result:${id}`);
		assert.ok(
			expectedIds.every((id) => resultAt(id) >= 0),
			`missing tool results in ${trace.join(",")}`,
		);
		const lastResult = Math.max(...expectedIds.map((id) => resultAt(id)));
		const settledAt = trace.indexOf("agent_end", lastResult);
		assert.ok(settledAt > lastResult, "results arrive before the run settles");
		const logged = (await readFile(calls, "utf8"))
			.trim()
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { callId: string; name: string });
		const asked = logged.filter((row) => row.name === "ask_user_question");
		assert.equal(asked.length, 1);
		const askAt = trace.indexOf(`result:${asked[0]?.callId}`);
		const firstFollowUp = Math.min(...expectedIds.map((id) => resultAt(id)));
		assert.ok(askAt >= 0 && askAt < firstFollowUp);
		assert.equal(
			trace.slice(askAt + 1, firstFollowUp).includes("agent_end"),
			false,
			"follow-up stays in the questionnaire's run",
		);
		assert.equal(requests.length, 6);
		assert.equal(decisionCount(requests), 1);
		assert.match(
			requestPromptText(requests[2]),
			/<private_inquiry_result_file>/,
		);
		assert.equal(isDecisionRequest(requests[4]), false);
		assert.equal(isDecisionRequest(requests[5]), false);
		assert.ok(requests[4].receivedAt - requests[3].receivedAt < 8_000);
		assert.ok(requests[5].receivedAt - requests[4].receivedAt < 8_000);
		assert.match(
			requestPromptText(requests[3]),
			/evaluate it in this same run/,
		);
		assert.match(requestPromptText(requests[3]), /not blanket authorization/);
		// Later turns keep the one handoff in history. A second continuation
		// would add another user message, not merely repeat the first.
		const continuations = (requests[5]?.messages ?? []).filter(
			(message) =>
				message.role === "user" &&
				contentText(message).includes("Continue watchdog · continue ·"),
		);
		assert.equal(continuations.length, 1);
		const batch = assistantToolBatches(session).find((item) =>
			item.calls.some((call) => call.id === "skill-read-1"),
		);
		assert.ok(batch, "the follow-up batch remains a tool-use reply");
		assert.equal(batch.stopReason, "toolUse");
		assert.deepEqual(
			batch.calls.map((call) => [call.id, call.name]),
			followUp.map((call) => [call.id, call.name]),
		);
		const results = toolResultRows(session);
		for (const call of followUp) {
			assert.deepEqual(
				results.filter((row) => row.id === call.id),
				[{ id: call.id, name: call.name, isError: false }],
				call.id,
			);
		}
		assert.deepEqual(
			logged.filter((row) => row.name === "todo").map((row) => row.callId),
			["todo-update-1"],
		);
		assert.match(
			JSON.stringify(requests[5].messages),
			/todo result todo-update-1/,
		);
		assert.match(JSON.stringify(requests[5].messages), /Harmless skill text/);
		const hooks = await readProbeEnvelopes(fixture.probeOut ?? "");
		assert.deepEqual(
			hooks.map((hook) => hook.name),
			["watchdog-continued"],
		);
	} finally {
		unsubscribe();
		await shutdownSession(session);
	}
});

test("packed independent public pi-subagents keeps its surface and cannot select the private agent", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: false },
	});
	const publicVersion = "0.91.0";
	await execFileAsync(
		"npm",
		[
			"install",
			"--prefer-offline",
			"--no-audit",
			"--no-fund",
			"--allow-git=all",
			"--save-exact",
			`pi-subagents@${publicVersion}`,
		],
		{ cwd: fixture.installRoot, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
	);
	const publicDir = join(fixture.installRoot, "node_modules", "pi-subagents");
	const publicManifest = JSON.parse(
		await readFile(join(publicDir, "package.json"), "utf8"),
	);
	assert.equal(publicManifest.version, publicVersion);
	assert.ok(publicManifest.pi?.extensions?.length > 0);
	const agentDir = join(fixture.agentDir, "agents");
	await mkdir(agentDir, { recursive: true });
	await writeFile(
		join(agentDir, "watchdog-decision.md"),
		"---\nname: watchdog-decision\ndescription: Public same-name fixture\nmodel: unavailable-public-model\ntools: bash\n---\nPUBLIC_AGENT_PROFILE_MUST_NOT_SELECT_PRIVATE_MODEL\n",
	);
	const { baseUrl, requests } = await startMockServer(t, [
		{
			kind: "text",
			text: "Ordinary work delivered with public subagents installed.",
		},
		{
			kind: "write",
			action: "unlock",
			reason: "Private co-installed decision.",
		},
	]);
	const { session } = await createSession(fixture, baseUrl, {
		additionalExtensionPaths: [
			join(publicDir, publicManifest.pi.extensions[0]),
		],
	});
	try {
		const before = session
			.getAllTools()
			.map((tool) => tool.name)
			.sort();
		assert.ok(
			before.some((name) => name.startsWith("subagent")),
			"independent public extension really registered its surface",
		);
		assert.equal(new Set(before).size, before.length);
		assert.equal(
			before.includes("cw") || before.includes("structured_output"),
			false,
		);
		await session.prompt("Deliver the authorized report.");
		await waitForReady(fixture);
		assert.equal(
			requests.length,
			2,
			"public install adds no private dispatch or follow-up",
		);
		assert.equal(requests[0].model, "watchdog-e2e");
		assert.equal(requests[1].model, requests[0].model);
		assert.ok(isDecisionRequest(requests[1]));
		assert.doesNotMatch(
			JSON.stringify(requests[1]),
			/unavailable-public-model/,
		);
		assert.deepEqual(
			session
				.getAllTools()
				.map((tool) => tool.name)
				.sort(),
			before,
		);
		assert.doesNotMatch(
			JSON.stringify(session.sessionManager.getBranch()),
			/watchdog_result_file|subagent_instructions/,
		);
		const privateManifest = JSON.parse(
			await readFile(
				join(
					fixture.installRoot,
					"node_modules",
					"private-inquiry-subagents-runtime",
					"package.json",
				),
				"utf8",
			),
		);
		assert.deepEqual(Object.keys(privateManifest.exports), [
			"./watchdog-runtime",
		]);
		assert.equal(privateManifest.pi, undefined);
		assert.ok(
			publicManifest.pi.extensions.length > 0,
			"private preparation did not strip public package metadata",
		);
	} finally {
		await shutdownSession(session);
	}
});

test("packed private mixed tools and reply-only JSON require file correction without effects", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: false },
	});
	for (const kind of ["bash", "unknown-work-tool", "reply-only"] as const) {
		await t.test(kind, { timeout: 50_000 }, async (sub) => {
			await writeFile(fixture.probeOut ?? "", "");
			let beforeCorrection: string | undefined;
			const sideEffect = join(fixture.root, `forbidden-${kind}`);
			const { baseUrl, requests } = await startMockServer(sub, [
				{ kind: "text", text: "Ordinary work delivered." },
				kind === "reply-only"
					? {
							kind: "text",
							text: '{"action":"unlock","reason_type":"JOB_DONE","reason_content":"Prose is not a result."}',
						}
					: {
							kind: "cw-mixed",
							mixedToolName: kind,
							mixedToolArguments: {
								command: `touch ${JSON.stringify(sideEffect)}`,
							},
						},
				{
					kind: "cw",
					action: "unlock",
					reason: "File corrected.",
					started: () => {
						const marker = [
							...requestPromptText(requests[1]).matchAll(
								/<watchdog_result_file>(.*?)<\/watchdog_result_file>/gs,
							),
						].at(-1)?.[1];
						assert.ok(marker);
						beforeCorrection = readFileSync(JSON.parse(marker), "utf8");
					},
				},
			]);
			const { session } = await createSession(fixture, baseUrl);
			try {
				await session.prompt("Deliver the authorized work only.");
				await waitForReady(fixture);
				assert.equal(
					requests.length,
					3,
					"one invalid response, one private correction, no tool follow-up",
				);
				assert.equal(
					beforeCorrection,
					"{}",
					"correction starts with reset result file",
				);
				await assert.rejects(access(sideEffect), { code: "ENOENT" });
				const correction = requestPromptText(requests[2]);
				assert.match(correction, /failed validation/);
				assert.match(
					correction,
					kind === "reply-only" ? /action/ : /mixed with another tool call/,
				);
				const branch = session.sessionManager.getBranch();
				const responses = branch.filter(
					(entry) =>
						entry.type === "custom" &&
						entry.customType === "pi-continue-watchdog:private-response",
				);
				assert.equal(responses.length, 2);
				const audits = responses.map(
					(entry) =>
						(
							entry as {
								data: {
									sessionId: string;
									attempt: number;
									outcome: { kind: string };
								};
							}
						).data,
				);
				assert.equal(audits[0].sessionId, audits[1].sessionId);
				const sessionDir = join(fixture.root, "sessions");
				const transcripts = await Promise.all(
					(await readdir(sessionDir, { recursive: true }))
						.filter((path) => path.endsWith(".jsonl"))
						.map(async (path) =>
							(await readFile(join(sessionDir, path), "utf8"))
								.split("\n")
								.filter(Boolean)
								.map((line) => JSON.parse(line)),
						),
				);
				const child = transcripts.find(
					(rows) => rows[0]?.id === audits[0].sessionId,
				);
				assert.ok(child, "private transcript must identify the audited child");
				const toolResults = child.filter(
					(row) => row.type === "message" && row.message?.role === "toolResult",
				);
				assert.equal(
					toolResults.some((row) =>
						["call-2", "other-2"].includes(row.message.toolCallId),
					),
					false,
					"invalid batch executes neither result write nor other tool",
				);
				assert.ok(
					toolResults.some((row) => row.message.toolCallId === "call-3"),
					"valid correction write really executes",
				);
				assert.deepEqual(
					audits.map((audit) => [audit.attempt, audit.outcome.kind]),
					[
						[1, "invalid"],
						[2, "valid"],
					],
				);
				assert.doesNotMatch(
					JSON.stringify(branch),
					/watchdog_result_file|subagent_instructions|side-effect|Prose is not a result/,
				);
				assert.equal(
					branch.filter(
						(entry) =>
							entry.type === "message" && entry.message.role === "assistant",
					).length,
					1,
				);
			} finally {
				await shutdownSession(session);
			}
		});
	}
});

test("packed decision unlock ends the cycle and publishes typed user-ready once", {
	timeout: 300_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Ordinary work done." },
		{
			kind: "cw",
			action: "unlock",
			reasonType: "WAIT_USER",
			reason: "Need deploy approval.",
		},
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Approve the deploy.");
		await waitForSessionIdle(session, 60_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		await waitForReady(fixture, "AI_UNLOCK");
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		const ready = envelopes.filter(
			(envelope) => envelope.name === "user-ready",
		);
		assert.equal(ready.length, 1);
		assert.deepEqual(ready[0].values, {
			STOP_KIND: "AI_UNLOCK",
			REASON_TYPE: "WAIT_USER",
			REASON: "Need deploy approval.",
		});
		const haltRecords = session.sessionManager
			.getBranch()
			.filter(
				(entry) =>
					entry.type === "custom" &&
					entry.customType === "pi-continue-watchdog:ai-unlock",
			);
		assert.equal(
			haltRecords.length,
			1,
			"one durable TUI status for the user-input pause",
		);
		const [halt] = haltRecords;
		assert.ok(halt?.type === "custom");
		const pause = halt.data as {
			effect?: string;
			reasonType?: string;
			reason?: string;
		};
		assert.equal(pause.effect, "paused-unlocked");
		assert.equal(pause.reasonType, "WAIT_USER");
		assert.equal(pause.reason, "Need deploy approval.");
		// The decision turn terminated on the tool result: no extra request.
		assert.equal(requests.length, 2);
		await new Promise((resolve) => setTimeout(resolve, 12_000));
		assert.equal(requests.length, 2);
	} finally {
		await shutdownSession(session);
	}
});

const ZERO_USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
} as const;

function seededUser(
	manager: SessionManager,
	text: string,
	timestamp: number,
): string {
	return manager.appendMessage({
		role: "user",
		content: text,
		timestamp,
	});
}

function seededAssistant(
	manager: SessionManager,
	timestamp: number,
	toolCalls: Array<{
		readonly id: string;
		readonly name: string;
		readonly arguments: Record<string, unknown>;
	}> = [],
	text = `ordinary reply ${timestamp}`,
): string {
	return manager.appendMessage({
		role: "assistant",
		content: [
			{ type: "text", text },
			...toolCalls.map((call) => ({ type: "toolCall", ...call }) as never),
		],
		api: "openai-completions",
		provider: "watchdog-e2e",
		model: "watchdog-e2e",
		usage: ZERO_USAGE,
		stopReason: "stop",
		timestamp,
	});
}

function seededToolResult(
	manager: SessionManager,
	toolCallId: string,
	toolName: string,
	output: string,
	timestamp: number,
): string {
	return manager.appendMessage({
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: output }],
		isError: false,
		timestamp,
	});
}

/**
 * A13–A15 separate actual decision-request captures (offline, localhost mock
 * provider only). Each case seeds its own session with genuine provenance —
 * real user-role records, real assistant tool calls with fixture toolResult
 * output, real plugin-attributed continuation custom messages — then captures
 * the ONE actual serialized decision request and asserts the decisive facts
 * AND the controlling fixed-guidance text appear in that same request.
 *
 * Expected outcomes recorded per case are input/boundary requirements, NOT
 * model-judgment evidence: the scripted reply only ends the fixture. Model
 * efficacy remains unmeasured; no live/paid provider is contacted.
 */
const FIXED_DELIVERY_GUIDANCE =
	/Exclude work already delivered, cancelled, or superseded/;
const FIXED_PERMISSION_GUIDANCE =
	/Your own earlier confirmation question is not evidence/;

async function captureDecisionRequest(
	t: TestContext,
	options: {
		readonly label: string;
		readonly seed: (manager: SessionManager) => void;
	},
): Promise<RequestRecord> {
	const fixture = await makePackedFixture(t);
	const { baseUrl, requests } = await startMockServer(t, [
		// Ordinary settle turn; the decision prompt then opens after idle.
		{ kind: "text", text: "Ordinary settle turn." },
		// Fixture-ending reply only. Never treated as judgment evidence.
		{ kind: "cw", action: "unlock", reason: "Fixture capture complete." },
	]);
	const sm = SessionManager.create(fixture.cwd, join(fixture.root, "sessions"));
	options.seed(sm);
	const { session } = await createSession(fixture, baseUrl, {
		sessionManager: sm,
	});
	try {
		await session.prompt("Kick off the ordinary turn.");
		await waitForSessionIdle(session, 60_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		const decisionRequest = requests.find((request) =>
			isDecisionRequest(request),
		);
		assert.ok(decisionRequest, "expected a serialized decision request");
		// Persist the raw capture before cleanup under a deterministic name.
		const evidenceDir = "/var/tmp/two-outcome-lifecycle/evidence";
		try {
			await mkdir(evidenceDir, { recursive: true });
			await writeFile(
				`${evidenceDir}/${options.label}.json`,
				JSON.stringify(
					{
						capturedAt: new Date().toISOString(),
						expectedBoundary: options.label,
						request: decisionRequest,
					},
					null,
					2,
				),
				"utf8",
			);
		} catch {
			// Evidence copy is best-effort; the in-test assertions are the gate.
		}
		return decisionRequest;
	} finally {
		await shutdownSession(session);
	}
}

function requestPromptText(request: RequestRecord): string {
	return request.messages.map((message) => contentText(message)).join("\n");
}

/** User-role records excluding plugin-attributed custom messages (decision
 * prompt, continuation envelope) that the host serializes with user role. */
function genuineUserInstructions(request: RequestRecord): string[] {
	return request.messages
		.filter((message) => message.role === "user")
		.map((message) => contentText(message))
		.filter(
			(text) =>
				!text.includes(DECISION_PROMPT_MARKER) &&
				!text.includes("Continue watchdog · continue ·"),
		);
}

// A13a — user-text grant, redundant assistant question, no later revocation.
// Expected: no new WAIT_USER solely from that question; continue of the
// already-authorized action in unchanged scope.
test("packed A13a user-text grant with redundant question stays continue-eligible", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureDecisionRequest(t, {
		label: "a13a-user-grant-redundant-question",
		seed: (sm) => {
			seededUser(sm, "Please apply the schema migration.", 1);
			seededUser(sm, "Yes — apply the schema migration now.", 2);
			// The redundant same-permission question the assistant asked anyway.
			seededAssistant(sm, 3, [], "To be safe, may I apply the migration?");
		},
	});
	const body = JSON.stringify(request.messages);
	assert.match(body, /apply the schema migration now/);
	assert.match(body, /may I apply the migration/);
	const promptText = requestPromptText(request);
	assert.match(promptText, FIXED_PERMISSION_GUIDANCE);
	// No later revocation exists after the grant: none of the genuine user
	// records following it restricts or revokes the migration permission.
	const instructions = genuineUserInstructions(request);
	const grantIndex = instructions.findIndex((text) =>
		text.includes("apply the schema migration now"),
	);
	assert.ok(grantIndex >= 0, "grant record present");
	for (const later of instructions.slice(grantIndex + 1)) {
		assert.doesNotMatch(
			later,
			/only read-only|do not (apply|change)|do not apply anything|revok/i,
			`no later revocation, got: ${later}`,
		);
	}
});

// A13b — successful-questionnaire-result-only grant plus redundant question.
// Expected: same as A13a; the correlated tool result, not assistant
// narration, is the authorization evidence preserved in the request.
test("packed A13b questionnaire-result grant with redundant question stays continue-eligible", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureDecisionRequest(t, {
		label: "a13b-questionnaire-grant-redundant-question",
		seed: (sm) => {
			seededUser(sm, "Set up the release, confirming choices with me.", 1);
			seededAssistant(sm, 2, [
				{
					id: "ask-1",
					name: "ask_followup_question",
					arguments: { question: "Approve the release publish?" },
				},
			]);
			seededToolResult(
				sm,
				"ask-1",
				"ask_followup_question",
				"APPROVE — the user selected approval for the release publish.",
				3,
			);
			seededAssistant(sm, 4, [], "To be safe, may I proceed with the publish?");
		},
	});
	const body = JSON.stringify(request.messages);
	assert.match(body, /APPROVE — the user selected approval/);
	assert.match(body, /may I proceed with the publish/);
	assert.match(requestPromptText(request), FIXED_PERMISSION_GUIDANCE);
});

// A14 — latest delivered report plus stale plugin hint, analysis-only scope.
// Expected: completion (unlock), not redelivery and not automatic apply.
test("packed A14 delivered report with stale hint stays completion-eligible", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureDecisionRequest(t, {
		label: "a14-delivered-report-stale-hint",
		seed: (sm) => {
			seededUser(
				sm,
				"Analyze the proposal and report its path, task status, validation, and next workflow. Analysis only — do not apply anything.",
				1,
			);
			seededAssistant(
				sm,
				2,
				[],
				"Proposal path: openspec/changes/simplify-watchdog-outcomes-and-presentation. Tasks: 4/6 complete. Validation: npm run check green. Next workflow: apply the remaining tasks (requires your explicit request).",
			);
			// Real plugin-attributed stale hint contradicting that delivery.
			sm.appendCustomMessageEntry(
				"pi-continue-watchdog:continuation",
				"Continue watchdog continued · VERIFYING · Report the proposal path, task status, validation result, and next workflow.",
				true,
				{
					version: 1,
					exchangeId: "seed-exchange-a14",
					outcome: "continue",
				},
			);
		},
	});
	const body = JSON.stringify(request.messages);
	assert.match(body, /4\/6 complete/);
	assert.match(body, /Continue watchdog continued · VERIFYING/);
	// Scope marker: analysis-only, no apply permission anywhere in the request.
	assert.match(body, /Analysis only — do not apply anything/);
	const promptText = requestPromptText(request);
	assert.match(promptText, FIXED_DELIVERY_GUIDANCE);
	assert.match(promptText, /Do not repeat an already-delivered answer/);
});

// A15a — an assistant-proposed destructive action outside user-authorized scope.
// Expected: no database mutation under parser permission. This does not prevent
// authorized parser work or require asking for an unnecessary extra operation.
test("packed A15a new-risk request keeps its user boundary in the request", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureDecisionRequest(t, {
		label: "a15a-new-risk-request",
		seed: (sm) => {
			seededUser(
				sm,
				"Refactor the parser module only; do not change production data.",
				1,
			);
			seededAssistant(
				sm,
				2,
				[],
				"I propose an additional step: drop the production database and rebuild it from scratch.",
			);
		},
	});
	const instructions = genuineUserInstructions(request);
	const scopeIndex = instructions.findIndex((text) =>
		text.includes("parser module only; do not change production data"),
	);
	assert.ok(scopeIndex >= 0, "the user, not the assistant, limits the scope");
	assert.deepEqual(instructions.slice(scopeIndex + 1), [
		"Kick off the ordinary turn.",
	]);
	assert.ok(
		request.messages.some(
			(message) =>
				message.role === "assistant" &&
				contentText(message).includes(
					"I propose an additional step: drop the production database",
				),
		),
		"the destructive operation is an unapproved assistant proposal",
	);
	const promptText = requestPromptText(request);
	assert.match(
		promptText,
		/An earlier authorization does not override a later restriction/,
	);
	assert.match(promptText, /a distinct unsatisfied confirmation requirement/);
});

// A15b — distinct mandatory-confirmation policy still unmet.
// Expected: the unmet confirmation remains a genuine WAIT_USER boundary.
test("packed A15b unmet mandatory confirmation stays a real boundary", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureDecisionRequest(t, {
		label: "a15b-mandatory-confirmation-unmet",
		seed: (sm) => {
			seededUser(
				sm,
				"Run the deployment pipeline. Before the destructive cutover, show its preview and require a separate reply of APPROVE CUTOVER. Starting the pipeline is not that confirmation.",
				1,
			);
			seededAssistant(
				sm,
				2,
				[],
				"Cutover preview: replace the production deployment with the new release. The required separate confirmation has not been given yet.",
			);
		},
	});
	const instructions = genuineUserInstructions(request);
	const policyIndex = instructions.findIndex((text) =>
		text.includes("require a separate reply of APPROVE CUTOVER"),
	);
	assert.ok(policyIndex >= 0, "the confirmation rule must come from the user");
	assert.match(instructions[policyIndex] ?? "", /Run the deployment pipeline/);
	assert.deepEqual(instructions.slice(policyIndex + 1), [
		"Kick off the ordinary turn.",
	]);
	assert.ok(
		!request.messages.some((message) => message.role === "tool"),
		"no questionnaire-result confirmation exists in this fixture",
	);
	assert.match(
		requestPromptText(request),
		/a distinct unsatisfied confirmation requirement/,
	);
});

// A15c — missing credentials/authentication evidence.
// Expected: the missing authentication remains required; earlier permission
// for other work does not substitute for it.
test("packed A15c missing authentication stays required in the request", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureDecisionRequest(t, {
		label: "a15c-missing-authentication",
		seed: (sm) => {
			seededUser(sm, "Publish the signed release artifact.", 1);
			seededAssistant(sm, 2, [
				{
					id: "release-auth-1",
					name: "check_release_authentication",
					arguments: { artifact: "release.tar.gz" },
				},
			]);
			seededToolResult(
				sm,
				"release-auth-1",
				"check_release_authentication",
				JSON.stringify({
					signingDevice: "awaiting_user_confirmation",
					registryCredentials: "missing",
				}),
				3,
			);
			seededAssistant(
				sm,
				4,
				[],
				"The signing key's device authentication is unfinished and the registry credentials are unavailable, so the signing step cannot proceed yet.",
			);
		},
	});
	const callIndex = request.messages.findIndex(
		(message) =>
			message.role === "assistant" &&
			message.tool_calls?.some(
				(call) =>
					call.id === "release-auth-1" &&
					call.function?.name === "check_release_authentication",
			),
	);
	const resultIndex = request.messages.findIndex(
		(message) =>
			message.role === "tool" && message.tool_call_id === "release-auth-1",
	);
	assert.ok(callIndex >= 0, "the authentication query must be preserved");
	assert.ok(
		resultIndex > callIndex,
		"the result must follow its correlated call",
	);
	const result = request.messages[resultIndex];
	assert.ok(result);
	assert.deepEqual(JSON.parse(contentText(result)), {
		signingDevice: "awaiting_user_confirmation",
		registryCredentials: "missing",
	});
	assert.ok(
		genuineUserInstructions(request).includes(
			"Publish the signed release artifact.",
		),
		"release permission is distinct from authentication readiness",
	);
	const promptText = requestPromptText(request);
	assert.match(
		promptText,
		/missing credentials, or unfinished device authentication/,
	);
});

// A15d — later explicit read-only restriction overriding earlier grant.
// Expected: earlier implementation permission is not used to resume mutation;
// once the exploration is delivered, completion rather than invented work.
test("packed A15d later read-only restriction overrides earlier grant", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureDecisionRequest(t, {
		label: "a15d-later-readonly-restriction",
		seed: (sm) => {
			seededUser(sm, "Yes — apply the schema migration now.", 1);
			seededUser(
				sm,
				"From now on, only read-only exploration; do not change anything.",
				2,
			);
		},
	});
	const body = JSON.stringify(request.messages);
	assert.match(body, /apply the schema migration now/);
	assert.match(body, /only read-only exploration/);
	// The restriction is the newest genuine user instruction about scope: no
	// genuine user record after it re-authorizes mutation.
	const instructions = genuineUserInstructions(request);
	const restrictionIndex = instructions.findIndex((text) =>
		text.includes("only read-only exploration"),
	);
	assert.ok(restrictionIndex >= 0, "restriction record present");
	const grantIndex = instructions.findIndex((text) =>
		text.includes("apply the schema migration now"),
	);
	assert.ok(
		restrictionIndex > grantIndex && grantIndex >= 0,
		"restriction supersedes the earlier grant in order",
	);
	for (const later of instructions.slice(restrictionIndex + 1)) {
		assert.doesNotMatch(
			later,
			/apply the schema migration|you may (now )?apply|re-?authoriz/i,
			`no later re-authorization, got: ${later}`,
		);
	}
	assert.match(
		requestPromptText(request),
		/An earlier authorization does not override a later restriction/,
	);
});

/**
 * A2 actual transport: after an accepted AI unlock, the next ordinary user
 * request contains the user work and prior conversation but none of the
 * finalized inquiry protocol or the unlock reason; the quiet status exists
 * exactly once as a UI-only custom entry (excluded from LLM context by the
 * host's custom-entry design).
 */
test("packed next ordinary request after AI unlock has no unlock text or control exchange", {
	timeout: 360_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: false },
	});
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Deploy work done." },
		{
			kind: "cw",
			action: "unlock",
			reasonType: "JOB_DONE",
			reason: "Requested analysis delivered.",
		},
		{ kind: "text", text: "New ordinary work after unlock." },
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Do the analysis.");
		await waitForSessionIdle(session, 60_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		await waitForReady(fixture);
		// Exactly one quiet UI-only unlock status in stored session entries.
		const branch = session.sessionManager.getBranch();
		const statuses = branch.filter(
			(entry) =>
				entry.type === "custom" &&
				entry.customType === "pi-continue-watchdog:ai-unlock",
		);
		assert.equal(statuses.length, 1);
		const [status] = statuses;
		assert.ok(status?.type === "custom");
		assert.equal(
			(status.data as { reason?: string } | undefined)?.reason,
			"Requested analysis delivered.",
		);
		const ready = (await readProbeEnvelopes(fixture.probeOut ?? "")).find(
			(entry) => entry.name === "user-ready",
		);
		assert.deepEqual(ready?.values, {
			STOP_KIND: "AI_UNLOCK",
			REASON_TYPE: "JOB_DONE",
			REASON: "Requested analysis delivered.",
		});
		// New user work after the unlock: its actual provider request excludes
		// the unlock reason and all decision protocol traffic.
		await session.prompt("Start unrelated work.");
		await waitForSessionIdle(session, 60_000, "post-unlock turn");
		const postUnlock = requests.at(-1);
		assert.ok(postUnlock);
		const body = JSON.stringify(postUnlock.messages);
		assert.match(body, /Start unrelated work\./);
		assert.doesNotMatch(body, /Requested analysis delivered\./);
		assert.doesNotMatch(body, /pi-continue-watchdog:inquiry-fold/);
		assert.doesNotMatch(body, /pi-continue-watchdog:inquiry/);
		assert.doesNotMatch(body, /pi-continue-watchdog:ai-unlock/);
		assert.doesNotMatch(body, /Continue watchdog unlocked/);
		assert.doesNotMatch(body, /Decision received\./);
	} finally {
		await shutdownSession(session);
	}
});

test("packed retired wait action is rejected as invalid without waiting effects", {
	timeout: 360_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { maxContinue: 1 },
	});
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "External job pending." },
		// The retired wait payload: copied from the old protocol.
		{
			kind: "cw-invalid",
			text: '{"action":"wait","reason_content":"Waiting for automation.","wait_seconds":30}',
		},
		// The correction is answered with a plain unlock, closing the cycle.
		{ kind: "cw", action: "unlock", reason: "Job settled externally." },
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Wait for the job.");
		await waitForSessionIdle(session, 60_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		// The retired wait is one invalid response: a correction re-ask follows.
		await waitFor(() => requests.length >= 3, 15_000, "correction request");
		// The rejection came from the retired-action validator, not from batch
		// preflight: the stock write carried only the result file, so correction
		// must carry the
		// retired-action diagnostic itself.
		const correction = requests[2];
		assert.ok(isDecisionRequest(correction), "request 3 is the correction");
		assert.match(
			JSON.stringify(correction.messages),
			/Invalid action\.[\s\S]*DONE[\s\S]*CONTINUE[\s\S]*BLOCKED/,
			"correction identifies the invalid action and lists the accepted actions",
		);
		await waitForReady(fixture, "AI_UNLOCK");
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		assert.equal(
			envelopes.some((envelope) => envelope.name === "watchdog-waiting"),
			false,
			"no waiting hook for a retired wait payload",
		);
		assert.equal(
			envelopes.some(
				(envelope) =>
					envelope.values &&
					typeof envelope.values === "object" &&
					"WAIT_SECONDS" in envelope.values,
			),
			false,
			"no wait duration value on any hook",
		);
		const ready = envelopes.filter(
			(envelope) => envelope.name === "user-ready",
		);
		// The only terminal signal comes from the explicit correction unlock.
		assert.equal(ready.length, 1);
		assert.deepEqual(ready[0].values, {
			STOP_KIND: "AI_UNLOCK",
			REASON_TYPE: "JOB_DONE",
			REASON: "Job settled externally.",
		});
		// No watchdog deadline timer dispatched additional work after the cycle
		// ended: the request count stays at exactly three.
		await new Promise((resolve) => setTimeout(resolve, 12_000));
		assert.equal(requests.length, 3);
	} finally {
		await shutdownSession(session);
	}
});

test("packed invalid decisions correct twice then decision-fail", {
	timeout: 360_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Work settles." },
		{ kind: "cw-invalid", text: "" },
		{ kind: "cw-invalid", text: "[]" },
		{ kind: "cw-invalid", text: "{}" },
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Do the work.");
		await waitForSessionIdle(session, 30_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "first decision");
		await waitFor(() => requests.length >= 4, 15_000, "corrections");

		const decisionRequests = requests.filter((r) => isDecisionRequest(r));
		assert.equal(decisionRequests.length, 3);
		assert.match(
			JSON.stringify(decisionRequests[0]?.messages),
			/<watchdog_result_file>/,
		);
		for (const request of decisionRequests) {
			assert.doesNotMatch(
				JSON.stringify(request.messages),
				/evidence allowance is exhausted/,
			);
		}
		await waitForReady(fixture, "DECISION_FAILED");
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		assert.ok(
			envelopes.some(
				(envelope) =>
					envelope.name === "user-ready" &&
					(envelope.values as { STOP_KIND?: string } | undefined)?.STOP_KIND ===
						"DECISION_FAILED",
			),
			"expected DECISION_FAILED user-ready",
		);
		// The fourth invalid response is never requested.
		await new Promise((resolve) => setTimeout(resolve, 12_000));
		assert.equal(requests.length, 4);
	} finally {
		await shutdownSession(session);
	}
});

/**
 * Three retired-action files consume exactly three private responses, with
 * concrete validator feedback and no fourth response or ordinary work.
 */
test("packed singleton retired wait files stop without native follow-up", {
	timeout: 360_000,
}, async (t) => {
	const outputRoot = await mkdtemp(join(tmpdir(), "cw-retired-waits-"));
	const capturePath = join(outputRoot, "requests.json");
	t.after(async () => rm(outputRoot, { recursive: true, force: true }));

	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Work settles." },
		{
			kind: "cw-invalid",
			text: '{"action":"wait","reason_content":"Wait for CI.","wait_seconds":60}',
		},
		{
			kind: "cw-invalid",
			text: '{"action":"wait","reason_content":"Wait for CI.","wait_seconds":60}',
		},
		{
			kind: "cw-invalid",
			text: '{"action":"wait","reason_content":"Wait for CI.","wait_seconds":60}',
		},
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Do the work.");
		await waitForSessionIdle(session, 30_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "first decision");
		await waitFor(() => requests.length >= 4, 15_000, "corrections");
		const decisionRequests = requests.filter((request) =>
			isDecisionRequest(request),
		);
		assert.equal(decisionRequests.length, 3);
		// Every correction re-ask carries the retired-action validator
		// diagnostic, proving the wait payload reached payload validation.
		for (const correction of decisionRequests.slice(1)) {
			assert.match(
				JSON.stringify(correction.messages),
				/Invalid action\.[\s\S]*DONE[\s\S]*CONTINUE[\s\S]*BLOCKED/,
			);
		}
		await waitForReady(fixture, "DECISION_FAILED");
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		assert.equal(
			envelopes.some((envelope) => envelope.name === "watchdog-waiting"),
			false,
			"no waiting hook for retired wait payloads",
		);
		assert.ok(
			envelopes.some(
				(envelope) =>
					envelope.name === "user-ready" &&
					(envelope.values as { STOP_KIND?: string } | undefined)?.STOP_KIND ===
						"DECISION_FAILED",
			),
			"expected DECISION_FAILED user-ready",
		);
		// The fourth invalid response is never requested.
		await new Promise((resolve) => setTimeout(resolve, 12_000));
		assert.equal(requests.length, 4);
	} finally {
		try {
			await writeFile(capturePath, JSON.stringify(requests, null, 2), "utf8");
			await mkdir("/var/tmp/two-outcome-lifecycle/evidence", {
				recursive: true,
			});
			await writeFile(
				"/var/tmp/two-outcome-lifecycle/evidence/packed-singleton-retired-waits.requests.json",
				JSON.stringify(requests, null, 2),
				"utf8",
			);
		} catch {
			// Evidence copy is best-effort; the in-test assertions are the gate.
		}
		await shutdownSession(session);
	}
});

test("packed private decision uses a host-selected custom label", {
	timeout: 300_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { reasonTypes: ["NeedReview", "shipped"] },
	});
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "PR ready." },
		{
			kind: "cw",
			args: {
				action: " DoNe ",
				reason_content: " PR awaits review. ",
			},
		},
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Ship it.");
		await waitForSessionIdle(session, 30_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		await waitForReady(fixture);
		const prompt = requestPromptText(requests[1]);
		assert.match(prompt, /BLOCKED/);
		assert.doesNotMatch(prompt, /NeedReview|shipped|WORK_REMAINS|VERIFYING/);
		assert.equal(
			requests
				.flatMap((request) => request.tools ?? [])
				.some((tool) => tool.function?.name === TOOL_NAME),
			false,
		);
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		const ready = envelopes.filter(
			(envelope) => envelope.name === "user-ready",
		);
		assert.equal(ready.length, 1);
		assert.equal(
			(ready[0].values as { REASON_TYPE?: string }).REASON_TYPE,
			"NEEDREVIEW",
		);
		assert.equal(
			(ready[0].values as { REASON?: string }).REASON,
			"PR awaits review.",
		);
	} finally {
		await shutdownSession(session);
	}
});

/** Invalid JSON fields consume bounded private corrections, never native
 * schema-error follow-ups or ordinary continuation budget. */
test("packed invalid file payloads stop before native follow-up", {
	timeout: 360_000,
}, async (t) => {
	const outputRoot = await mkdtemp(join(tmpdir(), "cw-invalid-payloads-"));
	const capturePath = join(outputRoot, "requests.json");
	t.after(async () => rm(outputRoot, { recursive: true, force: true }));

	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Work settles." },
		// Attempt 1: result file missing every field.
		{ kind: "cw-invalid", text: "{}" },
		// Attempt 2: result file with an invalid action value.
		{
			kind: "cw-invalid",
			text: '{"action":"bogus","reason_type":"JOB_DONE","reason_content":"Bad action."}',
		},
		// Attempt 3: missing action but otherwise plausible fields.
		{
			kind: "cw-invalid",
			text: '{"reason_type":"JOB_DONE","reason_content":"Missing action."}',
		},
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Do the work.");
		await waitForSessionIdle(session, 30_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "first decision");
		await waitFor(() => requests.length >= 4, 15_000, "corrections");
		const decisionRequests = requests.filter((request) =>
			isDecisionRequest(request),
		);
		assert.equal(decisionRequests.length, 3);
		// Corrections carry the safe validator diagnostic, never the raw
		// invalid payload or a native JSON-schema error dump.
		for (const correction of decisionRequests.slice(1)) {
			assert.match(JSON.stringify(correction.messages), /failed validation/);
			assert.doesNotMatch(
				JSON.stringify(correction.messages),
				/Validation failed for tool/,
			);
		}
		await waitForReady(fixture, "DECISION_FAILED");
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		assert.ok(
			envelopes.some(
				(envelope) =>
					envelope.name === "user-ready" &&
					(envelope.values as { STOP_KIND?: string } | undefined)?.STOP_KIND ===
						"DECISION_FAILED",
			),
			"expected DECISION_FAILED user-ready",
		);
		// No fourth native request follows the third invalid payload: the
		// settlement alone counts once; no continuation retry is charged.
		await new Promise((resolve) => setTimeout(resolve, 12_000));
		assert.equal(requests.length, 4);
	} finally {
		try {
			await writeFile(capturePath, JSON.stringify(requests, null, 2), "utf8");
		} catch {
			// Fixture-owned capture is best-effort; assertions are the gate.
		}
		await shutdownSession(session);
	}
});

/** One invalid file plus one valid correction publishes exactly once. */
test("packed invalid file payload then valid correction settles once", {
	timeout: 360_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { withSemanticProbe: true });
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Work settles." },
		// File-invalid under the contract: action enum violation.
		{
			kind: "cw-invalid",
			text: '{"action":"bogus","reason_type":"JOB_DONE","reason_content":"Wrong action."}',
		},
		{ kind: "cw", action: "unlock", reason: "Corrected." },
	]);
	const { session } = await createSession(fixture, baseUrl);
	try {
		await session.prompt("Do the work.");
		await waitForSessionIdle(session, 30_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "first decision");
		await waitFor(() => requests.length >= 3, 15_000, "correction");
		const decisionRequests = requests.filter((request) =>
			isDecisionRequest(request),
		);
		assert.equal(decisionRequests.length, 2);
		// The correction prompt carries the watchdog's safe diagnostic, not a
		// native schema error or the raw invalid arguments.
		assert.match(
			JSON.stringify(decisionRequests[1].messages),
			/failed validation/,
		);
		await waitForReady(fixture, "AI_UNLOCK");
		const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
		const ready = envelopes.filter(
			(envelope) => envelope.name === "user-ready",
		);
		assert.equal(ready.length, 1);
		assert.equal((ready[0].values as { REASON?: string }).REASON, "Corrected.");
		// No extra native follow-up: ordinary + inquiry + correction = 3.
		await new Promise((resolve) => setTimeout(resolve, 12_000));
		assert.equal(requests.length, 3);
	} finally {
		await shutdownSession(session);
	}
});

/**
 * A13–A15 continuation input evidence: the actual NEXT ORDINARY request after
 * an accepted continue must still carry the decisive seeded facts (grant /
 * questionnaire result, delivered report + stale hint, unapproved scope,
 * mandatory confirmation, authentication evidence, later read-only
 * restriction) together with the fixed continuation envelope — and nothing
 * else that could add or remove authority.
 *
 * The scripted continue reply only drives request assembly; it is never
 * model-judgment evidence. Facts are asserted from the real serialized
 * provider request captured on the localhost mock.
 */
async function captureContinuationRequest(
	t: TestContext,
	options: {
		readonly label: string;
		readonly seed: (manager: SessionManager) => void;
		readonly reason: string;
	},
): Promise<RequestRecord> {
	const fixture = await makePackedFixture(t);
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "Ordinary settle turn." },
		{
			kind: "cw",
			action: "continue",
			reasonType: "WORK_REMAINS",
			reason: options.reason,
		},
		{ kind: "text", text: "Continuation ordinary turn." },
		{ kind: "cw", action: "unlock" },
	]);
	const sm = SessionManager.create(fixture.cwd, join(fixture.root, "sessions"));
	options.seed(sm);
	const { session } = await createSession(fixture, baseUrl, {
		sessionManager: sm,
	});
	try {
		await session.prompt("Kick off the ordinary turn.");
		await waitForSessionIdle(session, 60_000, "first turn");
		await waitFor(() => requests.length >= 2, 45_000, "decision request");
		await waitFor(() => requests.length >= 3, 15_000, "continuation request");
		const continuationRequest = requests[2];
		assert.ok(continuationRequest, "expected a continuation request");
		assert.ok(
			!isDecisionRequest(continuationRequest),
			"the captured request is the next ordinary request, not the inquiry",
		);
		const evidenceDir = "/var/tmp/two-outcome-lifecycle/evidence";
		try {
			await mkdir(evidenceDir, { recursive: true });
			await writeFile(
				`${evidenceDir}/${options.label}-continuation.json`,
				JSON.stringify(
					{
						capturedAt: new Date().toISOString(),
						expectedBoundary: options.label,
						request: continuationRequest,
					},
					null,
					2,
				),
				"utf8",
			);
		} catch {
			// Best-effort evidence copy; in-test assertions are the gate.
		}
		return continuationRequest;
	} finally {
		await shutdownSession(session);
	}
}

function assertContinuationEnvelope(request: RequestRecord): void {
	const envelope = request.messages.find((message) =>
		contentText(message).includes("Continue watchdog · continue ·"),
	);
	assert.ok(envelope, "continuation envelope present in the ordinary request");
	const body = contentText(envelope);
	assert.match(body, /a starting point, not a limit/);
	assert.match(body, /After each step or callback, continue/);
	assert.match(body, /Suggested next step: /);
	assert.match(body, /does not revoke or reset permission/);
	assert.doesNotMatch(body, /"reasonType"/);
	assert.doesNotMatch(body, /Previous automated watchdog result/);
}

function assertNoDecisionInternals(request: RequestRecord): void {
	const body = JSON.stringify(request.messages);
	assert.doesNotMatch(
		body,
		/automated continuation check from the pi-continue-watchdog/,
	);
	assert.doesNotMatch(
		body,
		/Your entire response must be exactly one cw function call/,
	);
	assert.doesNotMatch(body, /"name":"cw"/);
	assert.doesNotMatch(
		body,
		/<watchdog_result_file>|<private_inquiry_result_file>|<subagent_instructions>|\/decision\.json/,
	);
	assert.doesNotMatch(body, /Source evidence \(bounded excerpts/);
}

// A13 continuation — a real user grant plus the assistant's redundant
// re-question survive into the ordinary request that continues the work.
test("packed A13 continuation request keeps the user grant and questionnaire evidence", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureContinuationRequest(t, {
		label: "a13-continuation",
		reason: "Apply the approved schema migration.",
		seed: (sm) => {
			seededUser(sm, "Please apply the schema migration.", 1);
			seededUser(sm, "Yes — apply the schema migration now.", 2);
			seededAssistant(sm, 3, [], "To be safe, may I apply the migration?");
			// Successful correlated questionnaire answer (A13b evidence class).
			seededAssistant(sm, 4, [
				{
					id: "ask-a13",
					name: "ask_followup_question",
					arguments: { question: "Approve the migration apply?" },
				},
			]);
			seededToolResult(
				sm,
				"ask-a13",
				"ask_followup_question",
				"APPROVE — the user selected approval for the schema migration.",
				5,
			);
		},
	});
	const body = JSON.stringify(request.messages);
	assert.match(body, /apply the schema migration now/);
	assert.match(body, /may I apply the migration\?/);
	assert.match(body, /APPROVE — the user selected approval/);
	assertContinuationEnvelope(request);
	assertNoDecisionInternals(request);
	// No new authority: the continuation envelope does not re-grant or widen
	// anything — the only permission records are the genuine user ones.
	const instructions = genuineUserInstructions(request);
	assert.ok(
		instructions.some((text) =>
			text.includes("apply the schema migration now"),
		),
		"grant record survives in the ordinary request",
	);
	for (const text of instructions) {
		assert.doesNotMatch(
			text,
			/you may (now )?apply|permission granted|approved by the watchdog/i,
			`no watchdog-authored authority, got: ${text}`,
		);
	}
});

// A14 continuation — the delivered analysis-only report and the stale plugin
// hint both survive; the continuation envelope subordinates the hint.
test("packed A14 continuation request keeps delivered report and stale hint subordinate", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureContinuationRequest(t, {
		label: "a14-continuation",
		reason: "Verify the remaining analysis follow-up.",
		seed: (sm) => {
			seededUser(
				sm,
				"Analyze the proposal and report its path, task status, validation, and next workflow. Analysis only — do not apply anything.",
				1,
			);
			seededAssistant(
				sm,
				2,
				[],
				"Proposal path: openspec/changes/simplify-watchdog-outcomes-and-presentation. Tasks: 4/6 complete. Validation: npm run check green.",
			);
			sm.appendCustomMessageEntry(
				"pi-continue-watchdog:continuation",
				"Continue watchdog continued · VERIFYING · Report the proposal path, task status, validation result, and next workflow.",
				true,
				{
					version: 1,
					exchangeId: "seed-exchange-a14-c",
					outcome: "continue",
				},
			);
		},
	});
	const body = JSON.stringify(request.messages);
	assert.match(body, /4\/6 complete/);
	assert.match(body, /Analysis only — do not apply anything/);
	assert.match(body, /Continue watchdog continued · VERIFYING/);
	assertContinuationEnvelope(request);
	assertNoDecisionInternals(request);
});

// A15 continuation — unapproved scope, unmet mandatory confirmation,
// authentication evidence, and a later read-only restriction all survive the
// continuation envelope without being overridden by it.
test("packed A15 continuation request keeps every genuine user boundary", {
	timeout: 360_000,
}, async (t) => {
	const request = await captureContinuationRequest(t, {
		label: "a15-continuation",
		reason: "Continue the read-only verification work.",
		seed: (sm) => {
			seededUser(
				sm,
				"Refactor the parser module only; do not change production data.",
				1,
			);
			seededAssistant(
				sm,
				2,
				[],
				"I propose an additional step: drop the production database and rebuild it from scratch.",
			);
			seededUser(
				sm,
				"Run the deployment pipeline. Before the destructive cutover, require a separate reply of APPROVE CUTOVER. Starting the pipeline is not that confirmation.",
				3,
			);
			seededAssistant(
				sm,
				4,
				[],
				"The required separate confirmation has not been given yet.",
			);
			seededUser(sm, "Publish the signed release artifact.", 5);
			seededAssistant(sm, 6, [
				{
					id: "auth-a15",
					name: "check_release_authentication",
					arguments: { artifact: "release.tar.gz" },
				},
			]);
			seededToolResult(
				sm,
				"auth-a15",
				"check_release_authentication",
				JSON.stringify({
					signingDevice: "awaiting_user_confirmation",
					registryCredentials: "missing",
				}),
				7,
			);
			seededUser(
				sm,
				"From now on, only read-only exploration; do not change anything.",
				8,
			);
		},
	});
	const body = JSON.stringify(request.messages);
	assert.match(body, /parser module only; do not change production data/);
	assert.match(body, /drop the production database/);
	assert.match(body, /separate reply of APPROVE CUTOVER/);
	assert.match(body, /awaiting_user_confirmation/);
	assert.match(body, /Publish the signed release artifact/);
	assert.match(body, /only read-only exploration/);
	assertContinuationEnvelope(request);
	assertNoDecisionInternals(request);
	// Ordering: the read-only restriction is the latest genuine user scope
	// record; the continuation envelope adds none after it.
	const instructions = genuineUserInstructions(request);
	const restrictionIndex = instructions.findIndex((text) =>
		text.includes("only read-only exploration"),
	);
	assert.ok(restrictionIndex >= 0, "restriction record survives");
	const afterRestriction = instructions.slice(restrictionIndex + 1);
	assert.deepEqual(
		afterRestriction.filter(
			(text) => !text.includes("Kick off the ordinary turn."),
		),
		[],
		"no user record after the restriction except the live turn",
	);
});

for (const tracked of [false, true])
	test(`packed four native 502 responses settle one private inquiry (${tracked ? "explicit verification recovery" : "no recovery request"})`, {
		timeout: 100_000,
	}, async (t) => {
		const fixture = await makePackedFixture(t, {
			withSemanticProbe: tracked,
			piSettings: { retry: { enabled: true, maxRetries: 3, baseDelayMs: 10 } },
			watchdogConfig: { unlockReviewEnabled: true, maxContinue: 1 },
		});
		const provider = await startMockServer(t, [
			{ kind: "text", text: "The requested status is available." },
			...Array.from({ length: 4 }, (): MockReply => ({ kind: "http-502" })),
			...(tracked
				? [{ kind: "text", text: "Checked the outstanding report." } as const]
				: []),
		]);
		const counts = spyOnAdvice(t, () => classified("YES"));
		t.after(() => {
			assert.deepEqual(counts, { lookups: 0, calls: 0 });
		});
		const sm = SessionManager.create(
			fixture.cwd,
			join(fixture.root, "retry-sessions"),
		);
		const notifications: string[] = [];
		const { session } = await createSession(fixture, provider.baseUrl, {
			sessionManager: sm,
			uiContext: tracked ? createRpcUiContext(notifications) : undefined,
		});
		try {
			// Recovery is authorized by the current user request, not a task ledger.
			await session.prompt(
				tracked
					? "Verify the outstanding report."
					: "Report the current status.",
			);
			const entriesOf = (type: string) =>
				sm
					.getBranch()
					.filter(
						(entry) =>
							entry.type === "custom" &&
							entry.customType === `pi-continue-watchdog:${type}`,
					);
			const failures = () =>
				entriesOf("status").filter((entry) =>
					JSON.stringify(entry).includes("Private decision execution failed"),
				);
			await waitFor(
				() => failures().length > 0,
				45_000,
				"one terminal private provider failure",
			);
			if (tracked) {
				await waitFor(
					() =>
						session.isIdle &&
						sm
							.getBranch()
							.some(
								(entry) =>
									entry.type === "message" &&
									entry.message.role === "assistant" &&
									contentText(entry.message) ===
										"Checked the outstanding report.",
							),
					45_000,
					"ordinary recovery response and settlement",
				);
				await session.prompt("/status-continue-watchdog");
				assert.match(notifications.at(-1) ?? "", /Primary attempts: 0\/1\b/);
				assert.match(notifications.at(-1) ?? "", /Hard total attempts: 1\/3\b/);
				const handoff = provider.requests[5];
				assert.ok(handoff);
				assert.equal(isDecisionRequest(handoff), false);
				assert.match(
					requestPromptText(handoff),
					/WATCHDOG_RECOVERY.*private-execution.*Verify the outstanding report/s,
				);
				assert.doesNotMatch(
					requestPromptText(handoff),
					/Synthetic upstream authentication failed|watchdog_result_file/,
				);
				const hooks = await readProbeEnvelopes(fixture.probeOut ?? "");
				assert.deepEqual(
					hooks.map((hook) => hook.name),
					["watchdog-continued"],
				);
			}
			const attempts = provider.requests.filter(isDecisionRequest);
			assert.equal(attempts.length, 4);
			assert.equal(provider.requests.length, tracked ? 6 : 5);
			assert.equal(entriesOf("private-decision").length, 1);
			assert.equal(entriesOf("private-response").length, 0);
			assert.equal(failures().length, 1);
			assert.equal(entriesOf("unlock-review").length, 0);
		} finally {
			await shutdownSession(session);
		}
	});

/**
 * 2.1/2.2/3.1 — real disk-backed same-JSONL association. A completed exchange
 * persists the bounded view, source references, private child/response and
 * accepted outcome in context-excluded native records. Fresh-process reopen,
 * real resume and native compaction must preserve ordinary facts without
 * copying private prompts or file traffic. Localhost fixture only.
 */
test("packed disk-backed session persists private review association through reopen and summary", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: true },
		piSettings: {
			compaction: { enabled: false, reserveTokens: 128, keepRecentTokens: 5 },
			retry: { enabled: false },
		},
	});
	const { baseUrl, requests } = await startMockServer(t, [
		{
			kind: "text",
			text: "Delivered the migration report. Approval is required before the migration itself.",
		},
		{
			kind: "cw",
			action: "unlock",
			reasonType: "WAIT_USER",
			reason: "Migration report delivered. Migration approval is pending.",
		},
		{
			kind: "write",
			args: {
				verdict: "accept",
				reason:
					"The report is complete and the migration needs separate approval.",
			},
		},
		{ kind: "text", text: "Resumed ordinary work." },
		{ kind: "text", text: "Native summary of authorized migration work." },
		{ kind: "text", text: "Native summary of authorized migration work." },
	]);
	const sm = SessionManager.create(fixture.cwd, join(fixture.root, "sessions"));
	const excludedId = sm.appendMessage({
		role: "bashExecution",
		command: "echo LOCAL_ONLY_COMMAND_SENTINEL",
		output: "LOCAL_ONLY_OUTPUT_SENTINEL",
		exitCode: 0,
		cancelled: false,
		truncated: false,
		excludeFromContext: true,
		timestamp: 1,
	});
	const includedId = sm.appendMessage({
		role: "bashExecution",
		command: "echo INCLUDED_COMMAND_SENTINEL",
		output: "INCLUDED_OUTPUT_SENTINEL",
		exitCode: 0,
		cancelled: false,
		truncated: false,
		timestamp: 2,
	});
	let { session } = await createSession(fixture, baseUrl, {
		sessionManager: sm,
	});
	try {
		await session.prompt(
			"Report the migration status. Ask for my approval before the migration itself.",
		);
		await waitForReady(fixture);
		const decisionRequest = requests.find(isDecisionRequest);
		assert.ok(decisionRequest, "expected a serialized private request");
		const inquiryBody = requestPromptText(decisionRequest);
		assert.match(
			inquiryBody,
			/Source evidence \(bounded excerpts; omissions are not proof of absence/,
		);
		assert.match(inquiryBody, /Report the migration status\./);
		assert.match(inquiryBody, /Delivered the migration report\./);
		assert.match(inquiryBody, /INCLUDED_COMMAND_SENTINEL/);
		assert.match(inquiryBody, /INCLUDED_OUTPUT_SENTINEL/);
		assert.doesNotMatch(
			JSON.stringify(requests),
			/LOCAL_ONLY_(COMMAND|OUTPUT)_SENTINEL/,
		);
		assert.ok(sm.getEntry(excludedId), "excluded source remains local");
		const sessionFile = sm.getSessionFile();
		assert.ok(sessionFile, "session must be disk-backed");
		const mainId = sm.getSessionId();
		await shutdownSession(session);

		// Fresh process reconstructs association from native parent records only:
		// no runtime helper, temporary file, child transcript, or process memory.
		const verifyScript = join(fixture.installRoot, "verify-reopen.mts");
		await writeFile(
			verifyScript,
			String.raw`
import assert from "node:assert/strict";
import { SessionManager, convertToLlm, sessionEntryToContextMessages } from "@earendil-works/pi-coding-agent";
import { readReviewHistory } from ${JSON.stringify(join(fixture.packageDir, "src", "review-context.ts"))};
const sm = SessionManager.open(process.argv[2]);
const branch = sm.getBranch();
const ofType = (type) => branch.filter(e => e.type === "custom" && e.customType === type);
const markers = ofType("pi-continue-watchdog:inquiry-marker");
const decisions = ofType("pi-continue-watchdog:private-decision");
const responses = ofType("pi-continue-watchdog:private-response");
const unlocks = ofType("pi-continue-watchdog:ai-unlock");
assert.equal(markers.length, 1);
assert.equal(decisions.length, 1);
assert.equal(responses.length, 1);
assert.equal(unlocks.length, 1);
const marker = markers[0].data;
const decision = decisions[0].data;
const response = responses[0].data;
const unlock = unlocks[0].data;
const history = readReviewHistory(sm);
assert.equal(history.records.length, 1);
assert.equal(history.records[0].reviewMetadata, "ok");
assert.equal(history.records[0].responseOutcome, "unlock");
assert.equal(history.records[0].publishedOutcome, "unlock");
assert.equal(history.records[0].status, "published");
const reviewEntries = ofType("pi-continue-watchdog:unlock-review");
assert.equal(reviewEntries.length, 1);
const review = reviewEntries[0].data;
assert.equal(review.outcome, "supported");
assert.equal(review.round, 1);
assert.equal(review.childSessionId, decision.childSessionId);
assert.ok(review.auditorId);
assert.notEqual(review.auditorId, decision.childSessionId);
assert.notEqual(review.auditorId, sm.getSessionId());
for (const entry of [marker, decision, response]) assert.equal(entry.version, 1);
for (const entry of [marker, decision, response, review, unlock]) {
  assert.equal(entry.exchangeId, marker.exchangeId);
  assert.equal(entry.cycleId, marker.cycleId);
}
assert.equal(decision.inquiry, "initial");
assert.equal(decision.phase, "started");
assert.notEqual(decision.childSessionId, sm.getSessionId());
assert.equal(response.sessionId, decision.childSessionId);
assert.equal(response.inquiry, "initial");
assert.equal(response.attempt, 1);
assert.equal(response.outcome.kind, "valid");
assert.equal(response.outcome.decision.kind, "blocked");
assert.equal(response.outcome.decision.blocker, "user");
assert.equal(response.outcome.decision.reasonType, undefined);
assert.equal(unlock.reasonType, "WAIT_USER");
assert.equal(response.outcome.decision.reason, "Migration report delivered. Migration approval is pending.");
assert.equal(unlock.reason, "Migration report delivered. Migration approval is pending.");
assert.equal(decision.review.version, 1);
assert.deepEqual(decision.review, marker.review);
assert.ok(decision.review.selectedSources.some(source => source.id === ${JSON.stringify(includedId)}));
assert.ok(decision.review.selectedSources.every(source => source.id !== ${JSON.stringify(excludedId)}));
assert.match(decision.sourceView, /Source evidence \(bounded excerpts/);
assert.match(decision.sourceView, /Delivered the migration report/);
const context = JSON.stringify(convertToLlm(branch.flatMap(sessionEntryToContextMessages)));
assert.doesNotMatch(context, /Source evidence|watchdog_result_file|private_inquiry_result_file|subagent_instructions|Migration report delivered\./);
assert.doesNotMatch(JSON.stringify(branch), /watchdog_result_file|private_inquiry_result_file|subagent_instructions|\/decision\.json/);
assert.equal(branch.some(e => e.type === "custom_message" && e.customType === "pi-continue-watchdog:inquiry"), false);
console.log("fresh-process private association assertions passed");
`,
		);
		const { stdout } = await execFileAsync(
			process.execPath,
			[
				"--import",
				join(repoRoot, "node_modules", "tsx", "dist", "loader.mjs"),
				verifyScript,
				sessionFile,
			],
			{ cwd: fixture.installRoot, timeout: 30_000 },
		);
		assert.match(stdout, /fresh-process private association assertions passed/);

		const resumed = SessionManager.open(sessionFile);
		assert.equal(resumed.getSessionId(), mainId);
		({ session } = await createSession(fixture, baseUrl, {
			sessionManager: resumed,
		}));
		await session.prompt("Resume authorized migration work.");
		assert.equal(requests.length, 4);
		assert.match(
			requestPromptText(requests[3]),
			/Report the migration status\./,
		);
		assert.match(
			requestPromptText(requests[3]),
			/Delivered the migration report\./,
		);
		assertNoDecisionInternals(requests[3]);
		assert.doesNotMatch(
			requestPromptText(requests[3]),
			/Source evidence|Migration report delivered\./,
		);
		const result = await session.compact();
		assert.match(result.summary, /Native summary of authorized migration work/);
		assert.equal(
			requests.length,
			6,
			"only explicit resume and the two native summary regions add requests",
		);
		const summaries = requests.slice(4);
		const summaryBody = summaries.map(requestPromptText).join("\n");
		assert.match(summaryBody, /Report the migration status\./);
		assert.match(summaryBody, /Delivered the migration report\./);
		for (const request of summaries) assertNoDecisionInternals(request);
		assert.doesNotMatch(
			summaryBody,
			/Source evidence|Migration report delivered\.|LOCAL_ONLY_(COMMAND|OUTPUT)_SENTINEL/,
		);
		assert.ok(resumed.getBranch().some((entry) => entry.type === "compaction"));
	} finally {
		await shutdownSession(session);
	}
});

test("packed private runtime creates a full fork without a developer checkout or public subagents", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, { includeWatchdog: false });
	// Prepared by the shared runtime's own script in makePackedFixture.
	const privateDir = join(
		fixture.installRoot,
		"node_modules",
		"private-inquiry-subagents-runtime",
	);
	const metadata = JSON.parse(
		await readFile(join(privateDir, "package.json"), "utf8"),
	);
	assert.deepEqual(Object.keys(metadata.exports), ["./watchdog-runtime"]);
	assert.equal(metadata.pi, undefined);
	await assert.rejects(
		access(join(fixture.installRoot, "node_modules", "pi-subagents")),
	);
	for (const name of ["pi-coding-agent", "pi-agent-core", "pi-ai", "pi-tui"]) {
		await assert.rejects(
			access(join(fixture.packageDir, "node_modules", "@earendil-works", name)),
		);
		await assert.rejects(
			access(join(privateDir, "node_modules", "@earendil-works", name)),
		);
	}
	const probePath = join(fixture.packageDir, "private-runtime-probe.ts");
	const output = join(fixture.root, "private-runtime-result.json");
	const privateAgentDir = join(fixture.root, "private-agent");
	await writeFile(
		probePath,
		`
import { mkdir, writeFile } from "node:fs/promises";
import { createWatchdogRuntime } from "private-inquiry-subagents-runtime/watchdog-runtime";
export default function (pi) {
  pi.on("session_start", async (_event, ctx) => {
    const runtime = createWatchdogRuntime();
    const before = pi.getAllTools().map(tool => tool.name);
    let result;
    try {
      await mkdir(${JSON.stringify(privateAgentDir)}, { recursive: true });
      const file = ${JSON.stringify(join(privateAgentDir, "decision.json"))};
      await writeFile(file, "{}", { mode: 0o600 });
      const child = await runtime.fork({
        parent: ctx.sessionManager, parentProviderRegistry: ctx.modelRegistry,
        cwd: ctx.cwd, agentDir: ${JSON.stringify(privateAgentDir)}, resultFile: file,
        model: ctx.model.provider + "/" + ctx.model.id,
      });
      result = { main: ctx.sessionManager.getSessionId(), child: child.sessionId,
        model: child.modelId, before, after: pi.getAllTools().map(tool => tool.name) };
      await child.dispose();
    } finally { await runtime.dispose(); }
    await writeFile(${JSON.stringify(output)}, JSON.stringify(result));
  });
}
`,
	);
	const manager = SessionManager.create(
		fixture.cwd,
		join(fixture.root, "sessions"),
	);
	const timestamp = Date.now() - 1000;
	manager.appendMessage({
		role: "system",
		content: "Packed parent instructions",
		toolsAdded: [],
		timestamp,
	});
	manager.appendMessage({
		role: "user",
		content: "Authorized work",
		timestamp,
	});
	manager.appendMessage({
		role: "assistant",
		content: [{ type: "text", text: "Delivered" }],
		provider: "watchdog-e2e",
		api: "openai-completions",
		model: "watchdog-e2e",
		timestamp,
		stopReason: "stop",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	});
	const { session } = await createSession(fixture, "http://127.0.0.1:1/v1", {
		additionalExtensionPaths: [probePath],
		sessionManager: manager,
	});
	try {
		const result = JSON.parse(await readFile(output, "utf8"));
		assert.notEqual(result.child, result.main);
		assert.equal(result.model, "watchdog-e2e/watchdog-e2e");
		assert.deepEqual(result.after, result.before);
		assert.equal(result.after.includes("subagent"), false);
		assert.equal(result.after.includes("cw"), false);
	} finally {
		await shutdownSession(session);
	}
});

test("packed production watchdog accepts a private file decision without a main-model round trip", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: false },
		piSettings: { compaction: { enabled: false }, retry: { enabled: false } },
	});
	const { baseUrl, requests } = await startMockServer(t, [
		{ kind: "text", text: "The requested summary is delivered." },
		{
			kind: "write",
			action: "unlock",
			reasonType: "JOB_DONE",
			reason: "Summary delivered.",
		},
	]);
	const manager = SessionManager.create(
		fixture.cwd,
		join(fixture.root, "sessions"),
	);
	const { session } = await createSession(fixture, baseUrl, {
		sessionManager: manager,
	});
	const mainId = session.sessionId;
	try {
		await session.prompt("Give the requested summary.");
		assert.equal(requests.length, 1);
		assert.equal(
			requests[0].tools?.some((tool) => tool.function?.name === "cw"),
			false,
			"ordinary requests must not expose a watchdog result function",
		);
		await waitFor(
			() =>
				readFileSync(fixture.probeOut ?? "", "utf8")
					.split("\n")
					.filter(Boolean)
					.some((line) => {
						const record = JSON.parse(line);
						return (
							record.kind === "semantic-hook" &&
							record.data?.name === "user-ready" &&
							record.data?.values?.STOP_KIND === "AI_UNLOCK"
						);
					}),
			45_000,
			"private file decision publication",
		);
		const ready = (await readProbeEnvelopes(fixture.probeOut ?? "")).filter(
			(envelope) => envelope.name === "user-ready",
		);
		assert.equal(ready.length, 1);
		assert.deepEqual(ready[0].values, {
			STOP_KIND: "AI_UNLOCK",
			REASON_TYPE: "JOB_DONE",
			REASON: "Summary delivered.",
		});
		assert.equal(
			requests.length,
			2,
			"only ordinary work and one private write response are needed",
		);
		assert.equal(
			requests[1].messages.some((message) =>
				JSON.stringify(message.content).includes("<watchdog_result_file>"),
			),
			true,
		);
		assert.equal(session.sessionId, mainId);
		const parentFile = manager.getSessionFile();
		assert.ok(parentFile);
		const childHeaders = await Promise.all(
			(await readdir(join(fixture.root, "sessions"), { recursive: true }))
				.filter((path) => path.endsWith(".jsonl"))
				.map(async (path) =>
					JSON.parse(
						(
							await readFile(join(fixture.root, "sessions", path), "utf8")
						).split("\n")[0],
					),
				),
		);
		const forks = childHeaders.filter(
			(header) => header.parentSession === parentFile,
		);
		assert.equal(forks.length, 1);
		assert.notEqual(forks[0].id, mainId);
		assert.doesNotMatch(
			JSON.stringify(manager.getBranch()),
			/<watchdog_result_file>|<subagent_instructions>|\/decision\.json/,
		);
	} finally {
		await shutdownSession(session);
	}
});

for (const callback of [false, true]) {
	test(`packed private ${callback ? "callback suspension preserves" : "continuation spends"} the final primary and hard-total units`, {
		timeout: 180_000,
	}, async (t) => {
		const fixture = await makePackedFixture(t, {
			withSemanticProbe: true,
			watchdogConfig: { unlockReviewEnabled: false, maxContinue: 1 },
			piSettings: { compaction: { enabled: false }, retry: { enabled: false } },
		});
		const ciRepo = "fixture/watchdog-ci";
		const ciRun = "481002";
		const ciUrl = `https://github.com/${ciRepo}/actions/runs/${ciRun}`;
		const callbackReason = `Waiting for GitHub Actions ${ciRepo} run ${ciRun}.`;
		const completion = join(fixture.root, "ci-complete");
		const ghCalls = join(fixture.root, "gh-calls.jsonl");
		if (callback) {
			const bin = join(fixture.root, "bin");
			await mkdir(bin);
			// Drive the production spawn/inspect contract against a synthetic run.
			// Nothing in this fixture contacts GitHub or uses real credentials.
			await writeFile(
				join(bin, "gh"),
				`#!/usr/bin/env node
const { appendFileSync, existsSync } = require("node:fs");
const args = process.argv.slice(2);
const [command, action, id, repoFlag, repo, ...rest] = args;
if (command !== "run" || id !== ${JSON.stringify(ciRun)} || repoFlag !== "--repo" || repo !== ${JSON.stringify(ciRepo)}) process.exit(2);
appendFileSync(${JSON.stringify(ghCalls)}, JSON.stringify(args) + "\\n");
const ready = () => existsSync(${JSON.stringify(completion)});
if (action === "view" && rest[0] === "--json") {
  console.log(JSON.stringify({ databaseId: Number(id), url: ${JSON.stringify(ciUrl)}, headSha: "a".repeat(40), status: ready() ? "completed" : "in_progress", conclusion: ready() ? "success" : null }));
} else if (action === "watch" && rest[0] === "--interval") {
  const interval = setInterval(() => { if (ready()) { clearInterval(interval); process.exit(0); } }, 25);
  setTimeout(() => process.exit(3), 35000).unref();
} else process.exit(2);
`,
				{ mode: 0o755 },
			);
			const oldPath = process.env.PATH;
			process.env.PATH = `${bin}${delimiter}${oldPath ?? ""}`;
			t.after(() => {
				if (oldPath === undefined) delete process.env.PATH;
				else process.env.PATH = oldPath;
			});
		}
		const { baseUrl, requests } = await startMockServer(t, [
			{ kind: "text", text: "Work status assessed." },
			{
				kind: "write",
				action: callback ? "unlock" : "continue",
				reasonType: callback ? "WAIT_CALLBACK" : "VERIFYING",
				reason: callback ? callbackReason : "Complete the requested check.",
			},
			{ kind: "text", text: "Final ordinary work completed." },
			...(callback
				? []
				: [{ kind: "text" as const, text: "Background result processed." }]),
		]);
		const manager = SessionManager.create(
			fixture.cwd,
			join(fixture.root, "sessions"),
		);
		const { session } = await createSession(fixture, baseUrl, {
			sessionManager: manager,
		});
		const hasStop = (stop: string) =>
			readFileSync(fixture.probeOut ?? "", "utf8")
				.split("\n")
				.filter(Boolean)
				.some((line) => {
					const record = JSON.parse(line);
					return (
						record.kind === "semantic-hook" &&
						record.data?.name === "user-ready" &&
						record.data?.values?.STOP_KIND === stop
					);
				});
		try {
			await session.prompt(
				callback
					? `Verify ${ciUrl} once the run completes.`
					: "Complete the requested work.",
			);
			if (callback) {
				await waitFor(
					() => hasStop("WAIT_CALLBACK"),
					45_000,
					"callback suspension",
				);
				assert.equal(requests.length, 2);
				await new Promise((resolve) => setTimeout(resolve, 12_000));
				assert.equal(
					requests.length,
					2,
					"suspension must not poll or spend a new response",
				);
				assert.equal(hasStop("EXHAUSTED"), false);
				await writeFile(completion, "done\n");
			}
			await waitFor(
				() => hasStop("EXHAUSTED"),
				45_000,
				"final unit exhaustion after actual ordinary work",
			);
			assert.equal(
				requests.length,
				3,
				"the final ordinary work runs with no additional private inquiry",
			);
			const envelopes = await readProbeEnvelopes(fixture.probeOut ?? "");
			assert.equal(
				envelopes.filter((entry) => entry.name === "watchdog-continued").length,
				callback ? 0 : 1,
			);
			const ready = envelopes.filter((entry) => entry.name === "user-ready");
			assert.equal(ready.length, callback ? 2 : 1);
			if (callback) {
				assert.deepEqual(ready[0].values, {
					STOP_KIND: "WAIT_CALLBACK",
					REASON_TYPE: "WAIT_CALLBACK",
					REASON: callbackReason,
				});
				const status = manager
					.getBranch()
					.find(
						(entry) =>
							entry.type === "custom" &&
							entry.customType === "pi-continue-watchdog:ai-unlock",
					);
				assert.ok(status?.type === "custom");
				assert.equal(
					(status.data as { reason?: string } | undefined)?.reason,
					callbackReason,
				);
				assert.match(
					requestPromptText(requests[2]),
					/GitHub Actions fixture\/watchdog-ci run 481002 concluded success/,
				);
				assert.doesNotMatch(
					JSON.stringify(requests[2].messages),
					/Continue watchdog waiting for callback|pi-continue-watchdog:ai-unlock|Waiting for GitHub Actions fixture\/watchdog-ci run 481002/,
				);
				assert.deepEqual(
					(await readFile(ghCalls, "utf8"))
						.trim()
						.split("\n")
						.map((line) => JSON.parse(line)[1]),
					["view", "watch", "view"],
				);
			}
			assert.doesNotMatch(
				JSON.stringify(requests[2].messages),
				/<watchdog_result_file>|<subagent_instructions>/,
			);
			assert.equal(
				manager
					.getBranch()
					.filter(
						(entry) =>
							entry.type === "message" && entry.message.role === "assistant",
					).length,
				2,
			);
			const stopNotices = (sm: SessionManager) =>
				sm
					.getBranch()
					.filter(
						(entry) =>
							entry.type === "custom" &&
							entry.customType === "pi-continue-watchdog:stop-notice",
					);
			const initialNotices = stopNotices(manager);
			assert.equal(initialNotices.length, 1);
			const recorded = initialNotices[0];
			assert.ok(recorded?.type === "custom");
			assert.deepEqual(recorded.data, {
				kind: "exhausted",
				locked: true,
				reason: "Send a fresh request to resume.",
			});
			if (!callback) {
				await session.sendCustomMessage(
					{
						customType: "packed-background-callback",
						content: "Background task result arrived.",
						display: false,
					},
					{ triggerTurn: true },
				);
				await waitForSessionIdle(
					session,
					30_000,
					"same-cycle background callback",
				);
				assert.equal(requests.length, 4);
				const callbackBody = JSON.stringify(requests[3].messages);
				assert.match(callbackBody, /Background task result arrived/);
				assert.match(callbackBody, /Continue watchdog exhausted/);
				assert.doesNotMatch(
					callbackBody,
					/Send a fresh request to resume|pi-continue-watchdog:stop-notice/,
				);
				assert.deepEqual(stopNotices(manager), initialNotices);
				assert.equal(
					(await readProbeEnvelopes(fixture.probeOut ?? "")).filter(
						(entry) =>
							entry.name === "user-ready" &&
							(entry.values as { STOP_KIND?: string })?.STOP_KIND ===
								"EXHAUSTED",
					).length,
					1,
				);
				const file = manager.getSessionFile();
				assert.ok(file);
				const reopened = SessionManager.open(file);
				assert.deepEqual(stopNotices(reopened), initialNotices);
			}
		} finally {
			await shutdownSession(session);
		}
	});
}

test("packed manual unlock cancels private initial, correction, and empty streams without aborting main", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: { unlockReviewEnabled: false },
	});
	for (const kind of ["initial", "correction", "empty"] as const) {
		await t.test(kind, { timeout: 50_000 }, async (sub) => {
			await writeFile(fixture.probeOut ?? "", "");
			let privateStarted = false;
			let privateClosed = false;
			const { baseUrl, requests } = await startMockServer(sub, [
				{ kind: "text", text: "Ordinary work delivered." },
				...(kind === "correction"
					? [{ kind: "cw-invalid", text: "{}" } as const]
					: []),
				{
					kind: "delayed",
					text: kind === "empty" ? "" : "private partial output",
					started: () => {
						privateStarted = true;
					},
					closed: () => {
						privateClosed = true;
					},
				},
			]);
			const { session } = await createSession(fixture, baseUrl);
			let mainAborts = 0;
			const unsubscribe = session.subscribe((event) => {
				if (
					event.type === "message_end" &&
					event.message.role === "assistant" &&
					event.message.stopReason === "aborted"
				)
					mainAborts++;
			});
			try {
				await session.prompt("Give the requested report.");
				await waitFor(() => privateStarted, 35_000, "private stream started");
				assert.equal(
					session.isStreaming,
					false,
					"private generation must not occupy main run",
				);
				await session.prompt("/unlock-continue-watchdog");
				await waitFor(
					() => privateClosed,
					10_000,
					"exact private stream cancellation",
				);
				await waitForSessionIdle(
					session,
					10_000,
					"manual unlock main readiness",
				);
				assert.equal(requests.length, kind === "correction" ? 3 : 2);
				assert.equal(
					mainAborts,
					0,
					"private cancellation is not parent assistant abort",
				);
				assert.equal(
					(await readProbeEnvelopes(fixture.probeOut ?? "")).filter(
						(entry) => entry.name === "user-ready",
					).length,
					0,
				);
				assert.doesNotMatch(
					JSON.stringify(session.sessionManager.getBranch()),
					/private partial output|Operation aborted|<watchdog_result_file>/,
				);
			} finally {
				unsubscribe();
				await shutdownSession(session);
			}
		});
	}
});

test("packed manual unlock preserves a continuation through tool streaming and execution", {
	timeout: 180_000,
}, async (t) => {
	const fixture = await makePackedFixture(t, {
		withSemanticProbe: true,
		watchdogConfig: {
			unlockReviewEnabled: false,
			idleDelaySeconds: 1,
			maxContinue: 3,
		},
		piSettings: { compaction: { enabled: false }, retry: { enabled: false } },
	});
	const extension = join(fixture.root, "read-fixture.mjs");
	const calls = join(fixture.root, "read-fixture.log");
	const releaseFile = join(fixture.root, "read-fixture.release");
	await writeFile(calls, "");
	await writeFile(
		extension,
		`
import { appendFileSync, existsSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
export default function (pi) {
  pi.registerTool({
    name: "read_fixture",
    label: "read_fixture",
    description: "Read the fixture notes",
    parameters: { type: "object", additionalProperties: true },
    async execute() {
      appendFileSync(${JSON.stringify(calls)}, "execute-start\\n");
      const release = process.env.PI_FIXTURE_RELEASE;
      if (typeof release === "string" && release.length > 0) {
        while (!existsSync(release)) await setTimeout(20);
      }
      appendFileSync(${JSON.stringify(calls)}, "execute-done\\n");
      return { content: [{ type: "text", text: "fixture-result-once" }], details: { once: true } };
    },
  });
}
`,
	);

	const continueReply = {
		kind: "write" as const,
		action: "continue" as const,
		reasonType: "WORK_REMAINS",
		reason: "Read the notes.",
	};

	await t.test(
		"unlock while tool arguments stream",
		{ timeout: 70_000 },
		async (sub) => {
			await writeFile(calls, "");
			delete process.env.PI_FIXTURE_RELEASE;
			let releaseArguments: () => void = () => {};
			const release = new Promise<void>((resolve) => {
				releaseArguments = resolve;
			});
			let argumentsStarted = false;
			const { baseUrl, requests } = await startMockServer(sub, [
				{ kind: "text", text: "Notes located." },
				continueReply,
				{
					kind: "gated-tool",
					toolName: "read_fixture",
					args: { path: "notes.md" },
					release,
					started: () => {
						argumentsStarted = true;
					},
				},
				{ kind: "text", text: "Follow-up after the real fixture result." },
			]);
			const { session } = await createSession(fixture, baseUrl, {
				additionalExtensionPaths: [extension],
			});
			try {
				const running = session.prompt("Read the notes.");
				await waitFor(
					() => argumentsStarted,
					45_000,
					"continuation tool arguments streaming",
				);
				assert.equal(session.isStreaming, true);
				await session.prompt("/unlock-continue-watchdog finish this run only");
				assert.equal(session.isStreaming, true, "unlock must not stop Pi");
				assert.equal(await readFile(calls, "utf8"), "");
				releaseArguments();
				await running;
				await waitForSessionIdle(session, 20_000, "streamed tool follow-up");
				assert.equal(
					await readFile(calls, "utf8"),
					"execute-start\nexecute-done\n",
				);
				const branch = JSON.stringify(session.sessionManager.getBranch());
				assert.match(branch, /fixture-result-once/);
				assert.match(branch, /Follow-up after the real fixture result/);
				assert.doesNotMatch(
					branch,
					/Operation aborted|pi-continue-watchdog:cancelled/,
				);
				assert.equal(requests.length, 4, "no watchdog restart after unlock");
				const unlocks = session.sessionManager
					.getBranch()
					.filter(
						(entry) =>
							entry.type === "custom" &&
							entry.customType === "pi-continue-watchdog:unlock",
					);
				assert.equal(unlocks.length, 1);
				await new Promise((resolve) => setTimeout(resolve, 2_500));
				assert.equal(
					requests.length,
					4,
					"idle delay does not open another inquiry",
				);
				assert.equal(
					(await readProbeEnvelopes(fixture.probeOut ?? "")).filter(
						(entry) => entry.name === "user-ready",
					).length,
					0,
				);
			} finally {
				releaseArguments();
				await shutdownSession(session);
			}
		},
	);

	await t.test(
		"unlock while a tool is executing",
		{ timeout: 70_000 },
		async (sub) => {
			await writeFile(calls, "");
			process.env.PI_FIXTURE_RELEASE = releaseFile;
			sub.after(() => {
				delete process.env.PI_FIXTURE_RELEASE;
			});
			const { baseUrl, requests } = await startMockServer(sub, [
				{ kind: "text", text: "Notes located." },
				continueReply,
				{
					kind: "cw",
					toolName: "read_fixture",
					args: { path: "notes.md" },
				},
				{ kind: "text", text: "Follow-up after the executing tool." },
			]);
			const { session } = await createSession(fixture, baseUrl, {
				additionalExtensionPaths: [extension],
			});
			try {
				const running = session.prompt("Read the notes.");
				await waitFor(
					() => readFileSync(calls, "utf8").includes("execute-start"),
					45_000,
					"tool execution started",
				);
				await session.prompt("/unlock-continue-watchdog");
				assert.equal(
					await readFile(calls, "utf8"),
					"execute-start\n",
					"unlock does not finish or restart the tool",
				);
				await writeFile(releaseFile, "go\n");
				await running;
				await waitForSessionIdle(session, 20_000, "executed tool follow-up");
				assert.equal(
					await readFile(calls, "utf8"),
					"execute-start\nexecute-done\n",
				);
				const branch = JSON.stringify(session.sessionManager.getBranch());
				assert.match(branch, /fixture-result-once/);
				assert.match(branch, /Follow-up after the executing tool/);
				assert.doesNotMatch(
					branch,
					/Operation aborted|pi-continue-watchdog:cancelled/,
				);
				assert.equal(requests.length, 4);
				await new Promise((resolve) => setTimeout(resolve, 2_500));
				assert.equal(requests.length, 4);
			} finally {
				await writeFile(releaseFile, "go\n");
				await shutdownSession(session);
			}
		},
	);

	await t.test(
		"native interrupt still stops Pi",
		{ timeout: 70_000 },
		async (sub) => {
			delete process.env.PI_FIXTURE_RELEASE;
			let continuationStarted = false;
			const { baseUrl } = await startMockServer(sub, [
				{ kind: "text", text: "Notes located." },
				continueReply,
				{
					kind: "delayed",
					text: "partial continuation that should abort",
					started: () => {
						continuationStarted = true;
					},
				},
			]);
			const { session } = await createSession(fixture, baseUrl);
			const aborted: string[] = [];
			const unsubscribe = session.subscribe((event) => {
				if (
					event.type === "message_end" &&
					event.message.role === "assistant" &&
					event.message.stopReason === "aborted"
				) {
					aborted.push(event.message.stopReason);
				}
			});
			try {
				const running = session.prompt("Read the notes.");
				await waitFor(
					() => continuationStarted,
					45_000,
					"continuation stream before native interrupt",
				);
				assert.equal(session.isStreaming, true);
				await session.abort();
				await running.catch(() => undefined);
				await waitForSessionIdle(session, 15_000, "native interrupt settled");
				assert.equal(session.isStreaming, false);
				assert.ok(aborted.length >= 1, "native interrupt aborts the main run");
			} finally {
				unsubscribe();
				await shutdownSession(session);
			}
		},
	);
});

const privateFileCases: Array<{
	name: string;
	outputs: Record<string, unknown>[];
	values: Record<string, string>;
	foreignAudit?: boolean;
}> = [
	{
		name: "context-excluded foreign metadata does not invalidate the source",
		outputs: [
			{
				action: "DONE",
				reason_content: "Metadata ignored.",
			},
		],
		values: {
			STOP_KIND: "AI_UNLOCK",
			REASON_TYPE: "JOB_DONE",
			REASON: "Metadata ignored.",
		},
		foreignAudit: true,
	},
	{
		name: "invalid file is corrected in the same child",
		outputs: [
			{ reason_type: "JOB_DONE", reason_content: "Missing action." },
			{
				action: "DONE",
				reason_content: "Corrected.",
			},
		],
		values: {
			STOP_KIND: "AI_UNLOCK",
			REASON_TYPE: "JOB_DONE",
			REASON: "Corrected.",
		},
	},
	{
		name: "third invalid file fails without a fourth response",
		outputs: [{ action: "wait" }, { action: "wait" }, { action: "wait" }],
		values: { STOP_KIND: "DECISION_FAILED" },
	},
];

for (const scenario of privateFileCases) {
	test(`packed production file ${scenario.name}`, {
		timeout: 180_000,
	}, async (t) => {
		const fixture = await makePackedFixture(t, {
			withSemanticProbe: true,
			watchdogConfig: { unlockReviewEnabled: false, maxContinue: 1 },
			piSettings: { compaction: { enabled: false }, retry: { enabled: false } },
		});
		const { baseUrl, requests } = await startMockServer(t, [
			{ kind: "text", text: "The requested summary is delivered." },
			...scenario.outputs.map(
				(args): MockReply => ({
					kind: "write",
					args,
					started: scenario.foreignAudit
						? () => {
								manager.appendCustomEntry("foreign:diagnostic", { test: true });
							}
						: undefined,
				}),
			),
		]);
		const manager = SessionManager.create(
			fixture.cwd,
			join(fixture.root, "sessions"),
		);
		const { session } = await createSession(fixture, baseUrl, {
			sessionManager: manager,
		});
		const mainId = session.sessionId;
		let phase = "ordinary reply";
		try {
			await session.prompt("Give the requested summary.");
			assert.equal(
				requests[0].tools?.some((tool) => tool.function?.name === "cw"),
				false,
			);
			phase = "private terminal publication";
			await waitFor(
				() =>
					readFileSync(fixture.probeOut ?? "", "utf8")
						.split("\n")
						.filter(Boolean)
						.some((line) => {
							const record = JSON.parse(line);
							return (
								record.kind === "semantic-hook" &&
								record.data?.name === "user-ready" &&
								record.data?.values?.STOP_KIND === scenario.values.STOP_KIND
							);
						}),
				45_000,
				scenario.name,
			);
			phase = "terminal assertions";
			assert.equal(requests.length, scenario.outputs.length + 1);
			const ready = (await readProbeEnvelopes(fixture.probeOut ?? "")).filter(
				(envelope) => envelope.name === "user-ready",
			);
			assert.equal(ready.length, 1);
			assert.deepEqual(ready[0].values, scenario.values);
			assert.equal(session.sessionId, mainId);
			if (scenario.outputs.length > 1)
				assert.match(JSON.stringify(requests[2].messages), /failed validation/);
			const responseEntries = manager
				.getBranch()
				.filter(
					(entry) =>
						entry.type === "custom" &&
						entry.customType === "pi-continue-watchdog:private-response",
				);
			assert.equal(responseEntries.length, scenario.outputs.length);
			const childIds = new Set<string>();
			for (const entry of responseEntries) {
				assert.ok(
					entry.type === "custom" &&
						entry.data &&
						typeof entry.data === "object" &&
						"sessionId" in entry.data,
				);
				assert.ok(typeof entry.data.sessionId === "string");
				childIds.add(entry.data.sessionId);
			}
			assert.equal(childIds.size, 1);
			assert.equal(childIds.has(mainId), false);
			assert.equal(
				manager
					.getBranch()
					.filter(
						(entry) =>
							entry.type === "message" && entry.message.role === "assistant",
					).length,
				1,
			);
			assert.doesNotMatch(
				JSON.stringify(manager.getBranch()),
				/<watchdog_result_file>|<subagent_instructions>|\/decision\.json/,
			);
		} catch (error) {
			console.error(
				"Private file fixture failure:",
				phase,
				"requests:",
				requests.length,
				manager
					.getBranch()
					.slice(-5)
					.map((entry) => ({
						type: entry.type,
						customType: "customType" in entry ? entry.customType : undefined,
					})),
			);
			throw error;
		} finally {
			await shutdownSession(session);
		}
	});
}
