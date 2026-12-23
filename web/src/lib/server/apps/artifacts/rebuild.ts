import { createHash } from 'node:crypto';
import { mkdirSync, watch, type FSWatcher } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
	buildErrors,
	pipelineRevision,
	type ArtifactBuildResult,
	type BuildModule
} from './build-api';
import { builtPage, isArtifactId, lastSourceChange } from './paths';
import type { ArtifactStore } from './store';
import { commit } from './versions';

/**
 * Building and watching: a change in the folder (not `data/`, `state/` or
 * `.git/`) rebuilds it, debounced. A good build is written to
 * `agent/apps/artifacts/build/<id>/index.html`, committed to the folder's
 * git, and announced to the open pages, which reload. Errors carry file,
 * line and column, for `artifact_check` and the viewer.
 *
 * `reconcile` is the startup/sweep pass: it builds every artifact that has
 * never been built, whose sources changed since its last build, or whose last
 * build used an older runtime/kit/build-pipeline. It builds one at a time, so
 * a pipeline fix reaches every page without a rebuild storm.
 */

const DEBOUNCE_MS = 600;

/** The build id: it changes with the output, so it is the frame's ETag. */
export function buildIdOf(html: string): string {
	return createHash('sha1').update(html).digest('base64url').slice(0, 12);
}

/** Rebuilds one artifact now, with the part-1 build module (`build-api.ts`). */
export async function rebuild(
	store: ArtifactStore,
	id: string,
	build: BuildModule,
	pipeline: string = pipelineRevision()
): Promise<ArtifactBuildResult> {
	if (!store.exists(id)) return failure('No such artifact.');
	const dir = store.folder(id);
	const outFile = builtPage(store.agentDir, id);
	await mkdir(path.dirname(outFile), { recursive: true });
	let result: ArtifactBuildResult;
	try {
		result = await build.buildFrame({ artifactDir: dir });
	} catch (err) {
		result = failure(err instanceof Error ? err.message : String(err));
	}
	const errors = buildErrors(result);
	let buildId: string | null;
	if (result.ok && result.html !== null) {
		buildId = buildIdOf(result.html);
		// Write where the frame route serves it from, atomically.
		const temp = `${outFile}.${process.pid}.tmp`;
		await writeFile(temp, result.html);
		await rename(temp, outFile);
	} else {
		// The build failed: keep the last good page (and its id) being served, with
		// `build.ok` false and the errors on the detail, so a working artifact is not
		// blanked by a transient error. The frame error page is for one never built.
		buildId = store.build(id)?.id ?? null;
	}
	store.setBuild(id, { id: buildId, ok: result.ok, errors, pipeline });
	store.events.emit('build', { artifact: id, id: result.ok ? buildId : null, ok: result.ok });
	if (result.ok) {
		// A good build is a version the user can go back to; data is versioned with it.
		await commit(dir, `Build ${buildId ?? ''}`).catch(() => undefined);
	}
	return result;
}

/**
 * Whether an artifact needs a build: it has never been built, a source changed
 * after its last build, or its last build used another runtime/kit/build
 * pipeline. `data/` does not count (a page reads it at runtime through the
 * bridge), so a data-only change does not rebuild.
 */
export function needsBuild(
	store: ArtifactStore,
	id: string,
	pipeline: string = pipelineRevision()
): boolean {
	const last = store.build(id);
	if (!last) return true;
	if (lastSourceChange(store.folder(id)) > last.at) return true;
	return store.buildPipeline(id) !== pipeline;
}

/**
 * Builds every artifact that needs it, one at a time. The startup pass (an
 * artifact copied in while the server was down is built) and a slow sweep
 * (a folder created after the watcher started). The runtime/kit/build-pipeline
 * revision is read once here, so its files are not walked per artifact.
 */
export async function reconcile(
	store: ArtifactStore,
	build: BuildModule,
	onError: (err: unknown) => void = () => {}
): Promise<string[]> {
	const built: string[] = [];
	const pipeline = pipelineRevision();
	for (const summary of store.list()) {
		try {
			if (!needsBuild(store, summary.id, pipeline)) continue;
			await rebuild(store, summary.id, build, pipeline);
			built.push(summary.id);
		} catch (err) {
			onError(err);
		}
	}
	return built;
}

function failure(message: string): ArtifactBuildResult {
	return {
		ok: false,
		html: null,
		diagnostics: [{ severity: 'error', message, file: null, line: null, column: null }],
		durationMs: 0
	};
}

export type ArtifactChange =
	| { kind: 'data'; name: string }
	| { kind: 'state'; key: string }
	| { kind: 'manifest' }
	| { kind: 'build' };

/**
 * Whether a path the watcher saw is one the build ignores. Only the version
 * history: an artifact may have its own `build/` or `state/` sources, and
 * those are handled by `classify`.
 */
export function ignored(relative: string): boolean {
	return relative.split(path.sep).includes('.git');
}

/**
 * A path the watcher must not act on: the version history, and the files
 * under `data/`/`state/` that are not the JSON the API reads (an atomic
 * write's temporary file). `classify` returns undefined for them, and the
 * watcher must not mistake that for a new folder: building writes
 * `.git/info/exclude` every time, so a rebuild for that path would be a
 * loop that keeps announcing builds with the same id.
 */
export function silent(relative: string): boolean {
	if (ignored(relative)) return true;
	const rest = relative.split(path.sep);
	return rest.length >= 2 && (rest[1] === 'data' || rest[1] === 'state');
}

/** The artifact id and what kind of change a watched path is, or undefined. */
export function classify(relative: string): { id: string; change: ArtifactChange } | undefined {
	if (ignored(relative)) return undefined;
	const [id, ...rest] = relative.split(path.sep);
	if (!id || rest.length === 0) return undefined;
	// Nothing under these ever triggers a build: only the recognised files emit
	// events, so an atomic-write temp file (`state/x.json.tmp-…`) is silent.
	if (rest[0] === 'data') {
		if (rest.length === 2 && rest[1].endsWith('.json'))
			return { id, change: { kind: 'data', name: rest[1].slice(0, -'.json'.length) } };
		return undefined;
	}
	if (rest[0] === 'state') {
		if (rest.length === 2 && rest[1].endsWith('.json')) {
			const key = rest[1].slice(0, -'.json'.length);
			if (/^[A-Za-z0-9._-]{1,64}$/.test(key)) return { id, change: { kind: 'state', key } };
		}
		return undefined;
	}
	if (rest[0] === 'scripts' || rest[0] === 'public') return undefined;
	if (rest[0] === 'artifact.json') return { id, change: { kind: 'manifest' } };
	return { id, change: { kind: 'build' } };
}

/**
 * Deals with one path the watcher saw: announce a data or state change,
 * announce a manifest change, or schedule a rebuild. A path the watcher must
 * not act on (`.git`, an atomic write under `data/`/`state/`) is left alone,
 * so the build does not schedule the next build through its own git writes.
 */
export function handleChange(
	store: ArtifactStore,
	relative: string,
	schedule: (id: string) => void
): void {
	const seen = classify(relative);
	if (!seen) {
		if (silent(relative)) return;
		// A new top-level folder: its own event can arrive before its files do.
		// Anything deeper that `classify` passes over (`scripts/`, `public/`)
		// needs no build; the slow sweep catches what the events miss.
		const parts = relative.split(path.sep);
		if (parts.length !== 1) return;
		const id = parts[0];
		if (isArtifactId(id) && store.exists(id)) schedule(id);
		return;
	}
	if (seen.change.kind === 'data') {
		store.events.emit('data', { artifact: seen.id, name: seen.change.name });
		return;
	}
	if (seen.change.kind === 'state') {
		// the assistant editing state with its tools: tell open pages, unless it was
		// the server's own PUT, which already announced itself.
		store.externalStateChange(seen.id, seen.change.key);
		return;
	}
	if (seen.change.kind === 'manifest') store.events.emit('manifest', { artifact: seen.id });
	schedule(seen.id);
}

export interface WatchHandle {
	stop: () => void;
}

/**
 * Watches every artifact folder under `root` and rebuilds what changed,
 * debounced per artifact. Data and manifest changes are announced without a
 * build; source changes rebuild. The root is created if it is missing, so a
 * server that started before the first artifact watches it from the start.
 */
export function watchArtifacts(
	store: ArtifactStore,
	build: BuildModule,
	onError: (err: unknown) => void = () => {}
): WatchHandle {
	// The root must exist before `watch`, or there is nothing to watch.
	mkdirSync(store.root, { recursive: true });
	const pending = new Map<string, ReturnType<typeof setTimeout>>();
	const building = new Map<string, Promise<void>>();

	const schedule = (id: string) => {
		const existing = pending.get(id);
		if (existing) clearTimeout(existing);
		pending.set(
			id,
			setTimeout(() => {
				pending.delete(id);
				const previous = building.get(id) ?? Promise.resolve();
				const run = previous
					.then(() => rebuild(store, id, build))
					.then(
						() => undefined,
						(err) => onError(err)
					);
				building.set(id, run.finally(() => building.delete(id)) as Promise<void>);
			}, DEBOUNCE_MS)
		);
	};

	const watcher: FSWatcher = watch(store.root, { recursive: true }, (_event, filename) => {
		if (!filename) return;
		handleChange(store, filename.toString(), schedule);
	});
	watcher.on('error', onError);
	return {
		stop: () => {
			for (const timer of pending.values()) clearTimeout(timer);
			pending.clear();
			watcher.close();
		}
	};
}
