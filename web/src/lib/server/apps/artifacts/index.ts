import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Type } from '@earendil-works/pi-ai';
import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Cron } from 'croner';
import type { ArtifactOfflineSummary, ArtifactSummary } from '#lib/apps/artifacts/types';
import type { WidgetData } from '#lib/widgets/protocol';
import type { AssistantApp } from '#lib/server/apps/types';
import { TIME_ZONE } from '#lib/tasks/schedule';
import { versionOf } from '#lib/server/sync/version';
import { isArtifactId, secretsFile, tilesDir } from './paths';
import {
	buildErrors,
	loadBuild,
	NO_BUILD,
	type ArtifactBuildResult,
	type BuildModule
} from './build-api';
import { fetchTile, type Tile, type TileDeps } from './tiles';
import {
	proxyFetch,
	proxyImage,
	readSecrets,
	type ImageResult,
	type ProxyDeps,
	type ProxyRequest,
	type ProxyResult
} from './proxy';
import { refreshPrompt, runRefresh, type RefreshDeps, type RefreshOutcome } from './refresh';
import { reconcile, rebuild, watchArtifacts, type WatchHandle } from './rebuild';
import { renderArtifact } from './render';
import { ArtifactStore } from './store';

/**
 * The artifacts app: pages the assistant builds and the user keeps
 * (`docs/ARTIFACTS.md`). This wires the store, the build/watch loop the
 * tools use, the fetch proxy, map tiles and the offline dataset, and tells
 * the guard how to treat the tools.
 */

export interface ArtifactsDeps {
	/** The part-1 build module; loaded from `./build` when not given (tests mock it). */
	build?: BuildModule;
	secrets?: () => import('./proxy').Secrets;
	fetchImpl?: typeof fetch;
	lookupImpl?: (host: string) => Promise<string[]>;
	chatInfo?: import('./store').ArtifactStoreDeps['chatInfo'];
	startAgent?: RefreshDeps['startAgent'];
	runScript?: RefreshDeps['runScript'];
	now?: () => number;
	cacheDir?: string;
	tilesDir?: string;
}

export type ArtifactsApp = AssistantApp & {
	store: () => ArtifactStore;
	rebuild: (id: string) => Promise<ArtifactBuildResult>;
	/** Builds the standalone export page (`buildExport`); the HTML is on `result.html`. */
	exportPage: (id: string) => Promise<ArtifactBuildResult>;
	refresh: (id: string) => Promise<RefreshOutcome>;
	proxy: (id: string, request: ProxyRequest) => Promise<ProxyResult>;
	/** An approved remote image for the frame, cached and served with long headers. */
	image: (id: string, url: string) => Promise<ImageResult>;
	tile: (z: number, x: number, y: number) => Promise<Tile | undefined>;
};

const REFRESH_TICK_MS = 30_000;
const REFRESH_GRACE_MS = 5 * 60_000;
/** How often the fallback sweep looks for an artifact the watcher missed. */
const RECONCILE_MS = 60_000;

export function artifactsApp(agentDir: string, deps: ArtifactsDeps = {}): ArtifactsApp {
	const A = globalThis as typeof globalThis & {
		__kemiriAssistantArtifacts?: Record<string, { store?: ArtifactStore; watch?: WatchHandle }>;
	};
	const state = (A.__kemiriAssistantArtifacts ??= {});
	const slot = (state[agentDir] ??= {});
	// `instanceof` fails after a hot reload, which is what we want: the new class.
	const st = () => {
		if (!(slot.store instanceof ArtifactStore) || slot.store.agentDir !== agentDir)
			slot.store = new ArtifactStore(agentDir, { chatInfo: deps.chatInfo });
		return slot.store;
	};

	const buildModule = async (): Promise<BuildModule> =>
		deps.build ?? (await loadBuild()) ?? NO_BUILD;

	const proxyDeps = (): ProxyDeps => ({
		secrets: deps.secrets ?? (() => readSecrets(secretsFile(agentDir))),
		...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
		...(deps.lookupImpl ? { lookupImpl: deps.lookupImpl } : {}),
		cacheDir: deps.cacheDir ?? path.join(agentDir, 'apps', 'artifacts', 'proxy-cache'),
		...(deps.now ? { now: deps.now } : {})
	});

	const tileDeps = (): TileDeps => ({
		dir: deps.tilesDir ?? tilesDir(agentDir),
		...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
		...(deps.now ? { now: deps.now } : {})
	});

	const refreshDeps = (): RefreshDeps => ({
		...(deps.runScript ? { runScript: deps.runScript } : {}),
		startAgent: deps.startAgent ?? ((input) => startRefreshAgent(st(), input))
	});

	const app: ArtifactsApp = {
		id: 'artifacts',
		store: st,
		tools: {
			artifact_create: { contained: true },
			artifact_check: { contained: true },
			artifact_list: { readOnly: true },
			// Runs an approved script/agent config; the files it touches are the artifact's own.
			artifact_refresh: {}
		},
		// Reading an artifact's data/ or state/ taints the chat: it is often scraped,
		// and a page written under injection could have stored anything there. The
		// guard matches that by pattern at check time (`untrusted.ts`), so an
		// artifact created after the chat loaded taints too.
		offline: {
			// Includes the prefetch manifest (data, state, public), so its version
			// changes when any of them does and a device fetches again.
			version: () => versionOf(offlineSummaries(st())),
			read: () => ({ artifacts: offlineSummaries(st()) })
		},
		onCards(cards: WidgetData[], sessionId: string) {
			for (const card of cards) {
				if (card.type !== 'artifact') continue;
				if (isArtifactId(card.id)) st().recordChat(card.id, sessionId);
			}
		},
		onChatDeleted(sessionId: string) {
			st().forgetChat(sessionId);
		},
		async rebuild(id: string) {
			return rebuild(st(), id, await buildModule());
		},
		async exportPage(id: string) {
			return (await buildModule()).buildExport({ artifactDir: st().folder(id) });
		},
		async refresh(id: string) {
			return runRefresh(st(), id, refreshDeps());
		},
		async proxy(id: string, request: ProxyRequest) {
			const approved = new Set(st().approvedConnectHosts(id));
			return proxyFetch(request, approved, proxyDeps());
		},
		image: (id: string, target: string) =>
			proxyImage(target, new Set(st().approvedConnectHosts(id)), proxyDeps()),
		tile: (z, x, y) => fetchTile(z, x, y, tileDeps()),
		start() {
			// The watcher rebuilds on source changes; the refresh loop runs approved
			// schedules. Both stop when the server does, and survive HMR.
			slot.watch?.stop();
			let module: BuildModule | undefined;
			const reading = (async () => {
				module = await buildModule();
				slot.watch = watchArtifacts(st(), module, (err) =>
					console.error('Artifact watcher failed', err)
				);
				// A server that started before the artifacts root existed, or with an
				// artifact copied in while it was down, has to build what the watcher
				// never saw.
				await reconcile(st(), module, (err) => console.error('Artifact startup build failed', err));
			})();
			const timer = setInterval(() => {
				void tickRefreshes(app).catch((err) => console.error('Artifact refresh failed', err));
			}, REFRESH_TICK_MS);
			timer.unref?.();
			void tickRefreshes(app).catch(() => undefined);
			// A slow sweep covers a whole folder created after the watcher started.
			const sweep = setInterval(() => {
				if (!module) return;
				void reconcile(st(), module, (err) => console.error('Artifact sweep failed', err)).catch(
					(err) => console.error('Artifact sweep failed', err)
				);
			}, RECONCILE_MS);
			sweep.unref?.();
			return () => {
				clearInterval(timer);
				clearInterval(sweep);
				void reading.then(() => {
					slot.watch?.stop();
					slot.watch = undefined;
				});
			};
		}
	};

	// The extension is added after the object so it can close over `app`.
	(app as { extension?: AssistantApp['extension'] }).extension = artifactsExtension(app, agentDir);
	return app;
}

/**
 * The offline dataset's entries: each summary with what a device should
 * prefetch, so it can keep an artifact the user has not opened yet. The page
 * comes by `build.id`; each data file and public file by its version; the
 * state by `stateVersion`.
 */
function offlineSummaries(store: ArtifactStore): ArtifactOfflineSummary[] {
	return store.list().map((summary) => ({
		...summary,
		data: store
			.dataNames(summary.id)
			.map((name) => ({ name, version: store.dataVersionSync(summary.id, name) ?? '' })),
		stateVersion: store.readState(summary.id).version,
		public: store.publicFiles(summary.id)
	}));
}

/**
 * Files a stray relative path put under the workspace, or a nested `<id>/<id>`
 * folder: both mean the model wrote to the wrong place, and `artifact_check`
 * must say so instead of reporting "Build ok." for the untouched scaffold.
 */
export function misplacedFiles(store: ArtifactStore, cwd: string, id: string): string[] {
	const problems: string[] = [];
	const underWorkspace = path.join(cwd, 'agent', 'artifacts', id);
	if (existsSync(underWorkspace))
		problems.push(
			`Files are at ${underWorkspace} — a relative path landed under the workspace. The artifact's folder is ${store.folder(id)}; write its absolute path.`
		);
	const nested = path.join(store.folder(id), id);
	if (existsSync(nested))
		problems.push(
			`There is a nested ${nested}; the artifact's own files belong directly in ${store.folder(id)}.`
		);
	return problems;
}

function cardOf(summary: ArtifactSummary, errors = 0): WidgetData {
	return {
		type: 'artifact',
		id: summary.id,
		title: summary.title,
		...(summary.description ? { description: summary.description } : {}),
		...(summary.icon ? { icon: summary.icon } : {}),
		build: summary.build ? { id: summary.build.id, ok: summary.build.ok } : null,
		errors
	};
}

function text(content: string) {
	return { content: [{ type: 'text' as const, text: content }], details: undefined };
}

/**
 * Creates or checks an artifact and makes a card. Both are contained: they
 * write only the artifact's own folder and run the sandboxed build, no
 * command of the artifact's. `artifact_list` only reads; `artifact_refresh`
 * runs the approved config, so it asks in an untrusted chat.
 */
function artifactsExtension(app: ArtifactsApp, agentDir: string) {
	return (pi: ExtensionAPI) => {
		// pi's tools run in the workspace; every path this extension shows the model
		// is absolute, so a relative write cannot land under the workspace.
		const root = path.join(agentDir, 'artifacts');
		const sessionOf = (ctx: { sessionManager: { getSessionId(): string } }) =>
			ctx.sessionManager.getSessionId();

		pi.registerTool(
			defineTool({
				name: 'artifact_create',
				label: 'Create artifact',
				description: `Create an interactive page the user keeps, in ${root}/<id>/ (id: lowercase letters, digits and dashes). Scaffolds artifact.json and App.svelte and builds it. Then write App.svelte and the data/ files in that folder, using its absolute path.`,
				promptSnippet: 'Create an interactive artifact page',
				parameters: Type.Object({
					id: Type.String({
						description: 'Lowercase letters, digits and dashes, 1–48 characters.'
					}),
					title: Type.String(),
					description: Type.Optional(Type.String()),
					icon: Type.Optional(Type.String({ description: 'A Lucide icon name.' }))
				}),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					if (!isArtifactId(params.id))
						throw new Error('The id must be lowercase letters, digits and dashes.');
					const store = app.store();
					if (store.exists(params.id)) throw new Error(`Artifact ${params.id} already exists.`);
					store.scaffold(params.id, {
						title: params.title,
						...(params.description ? { description: params.description } : {}),
						...(params.icon ? { icon: params.icon } : {})
					});
					const result = await app.rebuild(params.id);
					const summary = store.summary(params.id)!;
					app.onCards?.([cardOf(summary, buildErrors(result).length)], sessionOf(ctx));
					const errors = result.ok
						? ''
						: `\n\nThe build failed:\n${buildErrors(result)
								.map((e) => `${e.file ?? ''}:${e.line ?? '?'} ${e.message}`)
								.join('\n')}`;
					return {
						content: [
							{
								type: 'text' as const,
								text: `Created ${store.folder(params.id)}. Write App.svelte and data/ in that absolute folder, then artifact_check.${errors}`
							}
						],
						details: { widgets: [cardOf(summary, buildErrors(result).length)] }
					};
				}
			})
		);

		pi.registerTool(
			defineTool({
				name: 'artifact_check',
				label: 'Check artifact',
				description: `Build an artifact now and report its build errors, what headless rendering found, the runtime errors its page reported, and what awaits the user’s approval. Its folder is ${root}/<id>/ (artifact_list names it for each).`,
				parameters: Type.Object({ id: Type.String() }),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					if (!isArtifactId(params.id)) throw new Error('No such artifact.');
					const store = app.store();
					if (!store.exists(params.id)) throw new Error(`No artifact ${params.id}.`);
					const result = await app.rebuild(params.id);
					const errors = buildErrors(result);
					const detail = await store.detail(params.id);
					// A page that crashes should be found here, not only when someone opens it.
					const rendered = result.ok
						? await renderArtifact(store, params.id)
						: { rendered: false, issues: [] };
					const summary = store.summary(params.id)!;
					app.onCards?.([cardOf(summary, errors.length)], sessionOf(ctx));
					const lines = [
						`Artifact folder: ${store.folder(params.id)}`,
						result.ok ? 'Build ok.' : 'The build failed:',
						...errors.map(
							(e) => `- ${e.file ?? '?'}:${e.line ?? '?'}:${e.column ?? '?'} ${e.message}`
						),
						...misplacedFiles(store, ctx.cwd, params.id).map((problem) => `- ${problem}`),
						...(rendered.issues.length
							? ['When rendered:', ...rendered.issues.map((issue) => `- ${issue.message}`)]
							: rendered.rendered
								? ['When rendered: no errors.']
								: []),
						...(detail?.runtimeErrors.length
							? [
									'Runtime errors of this build:',
									...detail.runtimeErrors.map((e) => `- ${e.message}`)
								]
							: []),
						...(detail?.pending.connect.length
							? [`Awaiting approval to reach: ${detail.pending.connect.join(', ')}`]
							: []),
						...(detail?.pending.refresh ? ['The refresh awaits approval.'] : [])
					];
					return {
						content: [{ type: 'text' as const, text: lines.join('\n') }],
						details: { widgets: [cardOf(summary, errors.length)] }
					};
				}
			})
		);

		pi.registerTool(
			defineTool({
				name: 'artifact_list',
				label: 'List artifacts',
				description:
					'List the artifacts the user keeps, with their build state and pending approvals.',
				parameters: Type.Object({}),
				async execute() {
					const summaries = app.store().list();
					if (summaries.length === 0) return text('No artifacts.');
					return text(
						summaries
							.map((summary) => {
								const state = summary.build
									? summary.build.ok
										? 'built'
										: 'build failed'
									: 'not built';
								const pending = [
									...(summary.pending.connect.length ? ['hosts'] : []),
									...(summary.pending.refresh ? ['refresh'] : [])
								];
								return `- ${summary.id}: ${summary.title} (${state}) at ${app.store().folder(summary.id)}${
									pending.length ? `, awaiting approval: ${pending.join(', ')}` : ''
								}`;
							})
							.join('\n')
					);
				}
			})
		);

		pi.registerTool(
			defineTool({
				name: 'artifact_refresh',
				label: 'Refresh artifact',
				description:
					'Run an artifact’s approved refresh now (its script, its agent run, or both). Refuses unless the user approved exactly the current schedule, script content and prompt.',
				parameters: Type.Object({ id: Type.String() }),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					if (!isArtifactId(params.id)) throw new Error('No such artifact.');
					const outcome = await app.refresh(params.id);
					if (isArtifactId(params.id) && app.store().exists(params.id))
						app.onCards?.(
							[cardOf(app.store().summary(params.id)!, app.store().buildErrors(params.id).length)],
							sessionOf(ctx)
						);
					return text(outcome.summary);
				}
			})
		);
	};
}

/** The usage line the tools' prompts can refer to; kept here for the README. */
export const ARTIFACT_TOOLS = [
	'artifact_create',
	'artifact_check',
	'artifact_list',
	'artifact_refresh'
] as const;

/** Starts the agent run an approved refresh's prompt asks for. */
async function startRefreshAgent(
	store: ArtifactStore,
	input: { id: string; title: string; prompt: string; scriptOutput: string }
): Promise<string | undefined> {
	const [{ createSession, getSession }, { getSettings }] = await Promise.all([
		import('#lib/server/pi/sessions'),
		import('#lib/server/pi/runtime')
	]);
	// Continue the artifact's newest chat when it is still there; a new chat otherwise.
	const known = store.chatsOf(input.id)[0]?.id;
	let session = known ? await getSession(known).catch(() => undefined) : undefined;
	if (!session) {
		// Reuse the tasks use until artifacts get their own in Settings → Models.
		const defaults = (await getSettings()).uses.tasks.runs;
		session = await createSession(defaults.model, defaults.thinkingLevel);
		session.session.setSessionName(`Refresh: ${input.title}`);
	}
	store.recordChat(input.id, session.id);
	session.session
		.prompt(
			refreshPrompt(input.id, input.title, input.prompt, input.scriptOutput, store.folder(input.id))
		)
		.catch((err: unknown) => console.error('Artifact refresh run failed', err));
	return session.id;
}

/** Runs the refresh schedules that came due since the last tick. */
async function tickRefreshes(app: ArtifactsApp): Promise<void> {
	const store = app.store();
	const now = Date.now();
	for (const summary of store.list()) {
		const { manifest } = store.manifest(summary.id);
		const refresh = manifest?.refresh;
		if (!refresh?.schedule) continue;
		let next: Date | null;
		try {
			// Paused: only `nextRun` is wanted, the app's own tick does the running.
			next = new Cron(refresh.schedule, { timezone: TIME_ZONE, paused: true }).nextRun();
		} catch {
			continue;
		}
		if (!next) continue;
		const due = next.getTime();
		// Only the run whose time just passed, within a grace window; the previous
		// tick would have run it, so a restart does not replay the whole day.
		if (now >= due && now - due < Math.min(REFRESH_TICK_MS + 5_000, REFRESH_GRACE_MS)) {
			await app.refresh(summary.id);
		}
	}
}

/** A content hash a route can use for a data or state ETag. */
export const hashOf = (value: unknown) =>
	createHash('sha1').update(JSON.stringify(value)).digest('base64url').slice(0, 20);
