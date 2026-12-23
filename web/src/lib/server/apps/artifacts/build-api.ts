import { artifactCommand } from '../../pi/tool-fence';
import { spawn } from 'node:child_process';
import { createHash, type Hash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ArtifactBuildError } from '#lib/apps/artifacts/types';

/**
 * The build: `agent/artifacts/<id>/` sources become one self-contained
 * `index.html` (Vite, Svelte and Tailwind; JS and CSS inlined, CSP in a meta
 * tag). The implementation lives in `./build/`.
 *
 * It runs in a child `node` process, never in the server's module graph: Vite
 * and `@tailwindcss/oxide` must not join the dev server's SSR graph, and a
 * pathological build cannot hang the server (a timeout and one build at a
 * time). The worker is found by walking up from this module (in `src/lib` in
 * dev, in `build/server/chunks` in the built server) to the checkout that has
 * it, so the server may run from any working directory; the child runs in that
 * checkout too, which is where its `#lib` imports resolve from.
 */
export interface BuildDiagnostic {
	severity: 'error' | 'warning';
	message: string;
	file: string | null;
	line: number | null;
	column: number | null;
}

export interface ArtifactBuildResult {
	ok: boolean;
	/** The single inlined HTML page, or null when the build failed. */
	html: string | null;
	diagnostics: BuildDiagnostic[];
	durationMs: number;
}

export interface BuildFrameOptions {
	/** Absolute path to `agent/artifacts/<id>/`. */
	artifactDir: string;
	kitDir?: string;
	runtimeDir?: string;
}

export interface BuildExportOptions extends BuildFrameOptions {
	data?: Record<string, unknown>;
	state?: Record<string, unknown>;
	fetched?: Record<string, unknown>;
}

/** What `./build/index.ts` exports; the server's only handle on building. */
export interface BuildModule {
	buildFrame(options: BuildFrameOptions): Promise<ArtifactBuildResult>;
	buildExport(options: BuildExportOptions): Promise<ArtifactBuildResult>;
}

/** The source errors of a build, warnings left out. */
export function buildErrors(result: ArtifactBuildResult): ArtifactBuildError[] {
	return result.diagnostics
		.filter((diagnostic) => diagnostic.severity === 'error')
		.map((diagnostic) => ({
			file: diagnostic.file,
			line: diagnostic.line,
			column: diagnostic.column,
			message: diagnostic.message
		}));
}

export const BUILD_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/** The worker prints its result after this marker, so stray output is ignored. */
const BUILD_MARKER = '@@kemiri-assistant-build@@';

/**
 * The app root: the nearest ancestor of this module (or of the process's cwd)
 * holding the worker's sources. This module is in `src/lib/...` in dev and in
 * `build/server/chunks` in the built server; walking up from either finds the
 * checkout that holds `src/`, so the worker resolves whatever directory the
 * server was started from (a service starts it from `/`).
 */
function findAppRoot(): string | undefined {
	const marker = path.join('src', 'lib', 'server', 'apps', 'artifacts', 'worker', 'main.ts');
	for (const start of [import.meta.dirname, process.cwd()]) {
		let dir = path.resolve(start);
		for (;;) {
			if (existsSync(path.join(dir, marker))) return dir;
			const parent = path.dirname(dir);
			if (parent === dir) break;
			dir = parent;
		}
	}
	return undefined;
}

/** Directories whose contents can never shape a build. */
const PIPELINE_SKIP_DIRS = new Set(['node_modules', '.git', '.svelte-kit', 'build']);

/** Adds `dir`'s files (path and content, sorted) to `hash`; test files are left out. */
function hashSourceTree(hash: Hash, dir: string, prefix: string): void {
	let entries: import('node:fs').Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	for (const entry of entries) {
		const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (!PIPELINE_SKIP_DIRS.has(entry.name)) hashSourceTree(hash, full, relative);
		} else if (entry.isFile()) {
			if (/\.(spec|test)\.[cm]?[jt]sx?$/.test(entry.name)) continue;
			hash.update(relative);
			hash.update('\0');
			hash.update(readFileSync(full));
			hash.update('\0');
		}
	}
}

/** A content revision of the files under `dirs`, so a changed file changes it. */
export function revisionOfDirs(dirs: string[]): string {
	const hash = createHash('sha1');
	for (const dir of dirs) hashSourceTree(hash, dir, '');
	return hash.digest('base64url').slice(0, 20);
}

/**
 * The revision of the sources that shape every page: the runtime, the kit and
 * the build pipeline itself (the Vite config, the confinement plugin and the
 * worker). `rebuild` stores it with each build, so `reconcile` rebuilds an
 * artifact whose page came from an older one even when its own sources did not
 * change. Constant when the checkout has no sources (a built server without
 * them), so it never forces a rebuild there.
 */
export function pipelineRevision(): string {
	const root = findAppRoot();
	if (!root) return 'no-sources';
	const artifacts = path.join(root, 'src', 'lib', 'server', 'apps', 'artifacts');
	return revisionOfDirs([
		path.join(root, 'src', 'lib', 'artifacts'),
		path.join(artifacts, 'build'),
		path.join(artifacts, 'worker')
	]);
}

/** The worker and its resolver under the app root; undefined when the build is not installed. */
function workerPaths(): { worker: string; register: string; root: string } | undefined {
	const root = findAppRoot();
	if (!root) return undefined;
	const dir = path.join(root, 'src', 'lib', 'server', 'apps', 'artifacts');
	const worker = path.join(dir, 'worker', 'main.ts');
	const register = path.join(dir, 'worker', 'register.mjs');
	if (
		!existsSync(worker) ||
		!existsSync(register) ||
		!existsSync(path.join(dir, 'build', 'index.ts'))
	)
		return undefined;
	return { worker, register, root };
}

// One build at a time: a build is expensive and a queue keeps them from piling up.
let queue: Promise<unknown> = Promise.resolve();

function runJob(
	exportMode: boolean,
	options: BuildFrameOptions | BuildExportOptions
): Promise<ArtifactBuildResult> {
	const run = () => spawnJob(exportMode, options);
	// `run` on both sides so one failed build does not stall the queue.
	const current = queue.then(run, run);
	queue = current.then(
		() => undefined,
		() => undefined
	);
	return current;
}

function spawnJob(
	exportMode: boolean,
	options: BuildFrameOptions | BuildExportOptions
): Promise<ArtifactBuildResult> {
	const paths = workerPaths();
	if (!paths) return Promise.resolve(failure('The artifact build worker is not installed.'));
	const job = JSON.stringify({ export: exportMode, options });
	return new Promise((resolve) => {
		let jobCommand;
		try {
			jobCommand = artifactCommand(
				options.artifactDir,
				'node',
				['--import', paths.register, paths.worker, job],
				paths.root
			);
		} catch (error) {
			resolve(failure(String(error)));
			return;
		}
		const child = spawn(jobCommand.command, jobCommand.args, {
			stdio: ['ignore', 'pipe', 'pipe'],
			cwd: jobCommand.cwd,
			env: jobCommand.env
		});
		const out: Buffer[] = [];
		let err = '';
		let bytes = 0;
		let settled = false;
		const finish = (result: ArtifactBuildResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const timer = setTimeout(() => {
			child.kill('SIGKILL');
			finish(
				failure(
					`The build did not finish within ${Math.round(BUILD_TIMEOUT_MS / 1000)} s and was stopped.`
				)
			);
		}, BUILD_TIMEOUT_MS);
		timer.unref?.();
		child.stdout.on('data', (chunk: Buffer) => {
			bytes += chunk.length;
			if (bytes > MAX_OUTPUT_BYTES) {
				child.kill('SIGKILL');
				finish(failure('The build produced more than 64 MB of output.'));
				return;
			}
			out.push(chunk);
		});
		child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
		child.on('error', (error) => finish(failure(`Could not start the build: ${error.message}`)));
		child.on('close', (code) => {
			if (settled) return;
			if (code !== 0)
				return finish(failure(err.trim() || `The build process exited with code ${code}.`));
			const text = Buffer.concat(out).toString('utf8');
			const at = text.lastIndexOf(BUILD_MARKER);
			if (at === -1)
				return finish(failure(`The build returned nothing readable. ${err.trim().slice(0, 500)}`));
			try {
				finish(JSON.parse(text.slice(at + BUILD_MARKER.length)) as ArtifactBuildResult);
			} catch {
				finish(failure(`The build returned something unreadable. ${err.trim().slice(0, 500)}`));
			}
		});
	});
}

/** The child-process build, or undefined when its worker is not there. */
export async function loadBuild(): Promise<BuildModule | undefined> {
	if (!workerPaths()) return undefined;
	return {
		buildFrame: (options) => runJob(false, options),
		buildExport: (options) => runJob(true, options)
	};
}

/** The result of a build that is not there yet, so callers need no special case. */
export const NO_BUILD: BuildModule = {
	async buildFrame(options) {
		return failure(`The artifact build is not installed (${options.artifactDir}).`);
	},
	async buildExport(options) {
		return failure(`The artifact build is not installed (${options.artifactDir}).`);
	}
};

function failure(message: string): ArtifactBuildResult {
	return {
		ok: false,
		html: null,
		diagnostics: [{ severity: 'error', message, file: null, line: null, column: null }],
		durationMs: 0
	};
}
