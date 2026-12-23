/**
 * The artifact build.
 *
 * An artifact is a folder with `App.svelte`; this compiles it with Vite (the
 * Svelte and Tailwind plugins) into one self-contained `index.html` whose JS
 * and CSS are inlined and whose CSP is in a meta tag. The page mounts
 * `App.svelte` with the runtime aliased `$assistant`, and `$kit` resolves to the
 * shipped kit; the confinement plugin keeps every import inside the
 * artifact's folder, the kit and the allowed packages.
 *
 * The server calls two functions:
 *
 *   buildFrame({ artifactDir }): the page served in the frame, sandboxed.
 *   buildExport({ artifactDir, data?, state?, fetched? }): a standalone page
 *     with `data/`, `state/` and `public/` inlined; the runtime takes its
 *     state from `localStorage` and never reaches the network.
 *
 * Both resolve to `{ ok, html, diagnostics, durationMs }`; `html` is null
 * when the build failed, and each diagnostic names a file with a line and
 * column when the toolchain knows them.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build as viteBuild, type Rollup } from 'vite';
import {
	ARTIFACT_EXPORT_CSP,
	ARTIFACT_FRAME_CSP,
	type ArtifactExportData,
	type ArtifactFetchResponse
} from '#lib/artifacts/protocol';
import { confinement } from './confinement';

const HERE = import.meta.dirname;
/** `src/lib`, `src/lib/artifacts/kit`, `src/lib/artifacts/runtime`, and the app root. */
const LIB_DIR = path.resolve(HERE, '../../../..');
const ARTIFACTS_DIR = path.join(LIB_DIR, 'artifacts');
const KIT_DIR = path.join(ARTIFACTS_DIR, 'kit');
const RUNTIME_DIR = path.join(ARTIFACTS_DIR, 'runtime');
const APP_ROOT = path.resolve(LIB_DIR, '../..');
const APP_IMPORTER = path.join(APP_ROOT, 'package.json');
/** Scratch dirs live next to `node_modules` so Tailwind and the packages resolve from the app. */
const BUILD_CACHE = path.join(APP_ROOT, '.kemiri-artifact-build');

const MAX_DIAGNOSTICS = 50;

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
	/** Overrides for tests; the shipped kit and runtime are the defaults. */
	kitDir?: string;
	runtimeDir?: string;
}

export interface BuildExportOptions extends BuildFrameOptions {
	/** `data/<name>.json` by name; read from disk when omitted. */
	data?: Record<string, unknown>;
	/** `state/<key>.json` by key; read from disk when omitted. */
	state?: Record<string, unknown>;
	/** The host's last answer per `fetchLive` name, inlined for the standalone page. */
	fetched?: Record<string, ArtifactFetchResponse>;
}

interface GeneratedOptions {
	artifactDir: string;
	buildDir: string;
	kitDir: string;
	runtimeDir: string;
	title: string;
	payload: ArtifactExportData | undefined;
}

/** Builds the page as served in the sandboxed frame. */
export async function buildFrame(options: BuildFrameOptions): Promise<ArtifactBuildResult> {
	return runBuild({ ...options, mode: 'frame' });
}

/** Builds the standalone single-file page. */
export async function buildExport(options: BuildExportOptions): Promise<ArtifactBuildResult> {
	return runBuild({ ...options, mode: 'export' });
}

async function runBuild(
	options: (BuildFrameOptions & Partial<BuildExportOptions>) & { mode: 'frame' | 'export' }
): Promise<ArtifactBuildResult> {
	const started = Date.now();
	const diagnostics: BuildDiagnostic[] = [];
	let artifactDir: string;
	try {
		artifactDir = await realpath(options.artifactDir);
	} catch {
		return {
			ok: false,
			html: null,
			diagnostics: [error(`The artifact folder does not exist: ${options.artifactDir}`)],
			durationMs: Date.now() - started
		};
	}
	const appSvelte = path.join(artifactDir, 'App.svelte');
	if (!existsSync(appSvelte)) {
		return {
			ok: false,
			html: null,
			diagnostics: [error('App.svelte is missing from the artifact folder.', appSvelte)],
			durationMs: Date.now() - started
		};
	}

	let buildDir: string | undefined;
	try {
		const title = await readTitle(artifactDir);
		await mkdir(BUILD_CACHE, { recursive: true });
		buildDir = await realpath(await mkdtemp(path.join(BUILD_CACHE, 'build-')));
		const payload =
			options.mode === 'export'
				? await exportPayload(artifactDir, options as BuildExportOptions)
				: undefined;
		await writeGenerated({
			artifactDir,
			buildDir,
			kitDir: options.kitDir ?? KIT_DIR,
			runtimeDir: options.runtimeDir ?? RUNTIME_DIR,
			title,
			payload
		});
		const { html, diagnostics: buildDiagnostics } = await compile({
			artifactDir,
			buildDir,
			kitDir: options.kitDir ?? KIT_DIR,
			runtimeDir: options.runtimeDir ?? RUNTIME_DIR,
			artifactsDir: ARTIFACTS_DIR,
			title,
			payload
		});
		diagnostics.push(...buildDiagnostics);
		const errors = diagnostics.filter((entry) => entry.severity === 'error');
		return {
			ok: html !== null && errors.length === 0,
			html,
			diagnostics: diagnostics.slice(0, MAX_DIAGNOSTICS),
			durationMs: Date.now() - started
		};
	} catch (thrown) {
		diagnostics.push(...diagnosticsFrom(thrown));
		return {
			ok: false,
			html: null,
			diagnostics: diagnostics.slice(0, MAX_DIAGNOSTICS),
			durationMs: Date.now() - started
		};
	} finally {
		if (buildDir) await rm(buildDir, { recursive: true, force: true }).catch(() => {});
	}
}

async function readTitle(artifactDir: string): Promise<string> {
	try {
		const manifest = JSON.parse(
			await readFile(path.join(artifactDir, 'artifact.json'), 'utf8')
		) as {
			title?: unknown;
		};
		if (typeof manifest.title === 'string' && manifest.title.trim()) return manifest.title.trim();
	} catch {
		// No manifest yet: the page still builds.
	}
	return 'Artifact';
}

function toModulePath(from: string, to: string): string {
	const relative = path.relative(from, to).split(path.sep).join('/');
	return relative.startsWith('.') ? relative : `./${relative}`;
}

async function writeGenerated(options: GeneratedOptions): Promise<void> {
	const { buildDir, artifactDir, kitDir, payload } = options;
	const appImport = toModulePath(buildDir, path.join(artifactDir, 'App.svelte'));
	const entry = [
		`import { mount } from 'svelte';`,
		`import App from ${JSON.stringify(appImport)};`,
		`import { boot } from '$assistant';`,
		`import './__kemiriAssistant.css';`,
		`boot();`,
		`const target = document.getElementById('app');`,
		`if (!target) throw new Error('The artifact page has no #app element.');`,
		`mount(App, { target });`
	].join('\n');
	await writeFile(path.join(buildDir, '__kemiriAssistant_entry.ts'), entry, 'utf8');

	const theme = await readFile(path.join(kitDir, 'theme.css'), 'utf8');
	const artifactSource = toModulePath(buildDir, artifactDir).replace(/^\.\//, '');
	const kitSource = toModulePath(buildDir, kitDir).replace(/^\.\//, '');
	const css = [
		`@import 'tailwindcss' source(none);`,
		`@source ${JSON.stringify(`${artifactSource}/**/*.{svelte,js,ts,css,html}`)};`,
		`@source ${JSON.stringify(`${kitSource}/**/*.{svelte,js,ts,css}`)};`,
		theme
	].join('\n');
	await writeFile(path.join(buildDir, '__kemiriAssistant.css'), css, 'utf8');

	const csp = payload ? ARTIFACT_EXPORT_CSP : ARTIFACT_FRAME_CSP;
	const payloadScript = payload
		? `<script>window.__KEMIRI_ASSISTANT_EXPORT__=${escapeScriptBody(JSON.stringify(payload))};</script>\n`
		: '';
	await writeFile(
		path.join(buildDir, 'index.html'),
		`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}" />
<title>${escapeHtml(options.title)}</title>
</head>
<body>
${payloadScript}<div id="app"></div>
<script type="module" src="./__kemiriAssistant_entry.ts"></script>
</body>
</html>
`,
		'utf8'
	);
}

interface CompileOptions extends GeneratedOptions {
	artifactDir: string;
	kitDir: string;
	runtimeDir: string;
	artifactsDir: string;
}

async function compile(
	options: CompileOptions
): Promise<{ html: string | null; diagnostics: BuildDiagnostic[] }> {
	const diagnostics: BuildDiagnostic[] = [];
	let result: unknown;
	try {
		result = await viteBuild({
			configFile: false,
			root: options.buildDir,
			logLevel: 'silent',
			envDir: false,
			publicDir: false,
			appType: 'custom',
			esbuild: { tsconfigRaw: {} },
			resolve: {
				// `.svelte.ts`/`.svelte.js` rune modules are not in Vite's default list.
				extensions: ['.svelte.ts', '.svelte.js', '.svelte', '.ts', '.js', '.json']
			},
			plugins: [
				confinement({
					artifactDir: options.artifactDir,
					kitDir: options.kitDir,
					runtimeDir: options.runtimeDir,
					artifactsDir: options.artifactsDir,
					buildDir: options.buildDir,
					appImporter: APP_IMPORTER
				}),
				svelte({
					configFile: false,
					compilerOptions: { runes: true }
				}),
				tailwindcss()
			],
			build: {
				write: false,
				target: 'es2022',
				minify: true,
				cssCodeSplit: false,
				assetsInlineLimit: 0,
				modulePreload: false,
				rollupOptions: {
					input: path.join(options.buildDir, 'index.html'),
					output: {
						codeSplitting: false,
						entryFileNames: 'assets/[name].js',
						chunkFileNames: 'assets/[name].js',
						assetFileNames: 'assets/[name][extname]'
					},
					onwarn(warning: Rollup.RollupLog) {
						diagnostics.push(...diagnosticsFrom(warning, 'warning'));
					}
				}
			}
		});
	} catch (thrown) {
		diagnostics.push(...diagnosticsFrom(thrown));
		return { html: null, diagnostics };
	}

	const outputs: Rollup.RollupOutput[] = Array.isArray(result)
		? (result as Rollup.RollupOutput[])
		: [result as Rollup.RollupOutput];
	const output: (Rollup.OutputChunk | Rollup.OutputAsset)[] = outputs[0]?.output ?? [];
	if (output.length === 0) {
		diagnostics.push(error('The build produced no output.'));
		return { html: null, diagnostics };
	}
	const htmlAsset = output.find(
		(item) => item.type === 'asset' && item.fileName.endsWith('.html')
	) as { source: string | Uint8Array } | undefined;
	if (!htmlAsset) {
		diagnostics.push(error('The build produced no HTML.'));
		return { html: null, diagnostics };
	}
	const html = inlineAssets(String(htmlAsset.source), output);
	if (!html) {
		diagnostics.push(error('Could not inline the built scripts and styles into the page.'));
		return { html: null, diagnostics };
	}
	return { html, diagnostics };
}

function inlineAssets(
	html: string,
	output: (Rollup.OutputChunk | Rollup.OutputAsset)[]
): string | null {
	const chunks = new Map<string, string>();
	const assets = new Map<string, string>();
	for (const item of output) {
		if (item.type === 'chunk') chunks.set(item.fileName, item.code);
		else assets.set(item.fileName, String(item.source));
	}
	const lookup = (url: string): string | undefined => {
		const clean = url.replace(/^\.\//, '').replace(/^\//, '');
		return chunks.get(clean) ?? assets.get(clean);
	};

	let replaced = html.replace(
		/<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/g,
		(tag, src: string) => {
			const code = lookup(src);
			if (code === undefined) return tag;
			return `<script type="module">${escapeScriptBody(code)}</script>`;
		}
	);
	replaced = replaced.replace(/<link\b[^>]*>/g, (tag) => {
		if (!/\brel="stylesheet"/.test(tag)) return '';
		const href = tag.match(/\bhref="([^"]+)"/)?.[1];
		const css = href ? lookup(href) : undefined;
		if (css === undefined) return tag;
		return `<style>${escapeStyleBody(css)}</style>`;
	});
	if (replaced.includes('src="assets/') || replaced.includes('href="assets/')) return null;
	return replaced;
}

// ------------------------------------------------------------------ export inlining

async function exportPayload(
	artifactDir: string,
	options: BuildExportOptions
): Promise<ArtifactExportData> {
	return {
		artifact: await exportIdentity(artifactDir),
		data: options.data ?? (await readJsonDir(artifactDir, 'data')),
		state: options.state ?? (await readJsonDir(artifactDir, 'state')),
		assets: await readPublic(artifactDir),
		fetched: options.fetched
	};
}

async function exportIdentity(artifactDir: string) {
	const id = path.basename(artifactDir);
	const title = await readTitle(artifactDir);
	return { id, title };
}

async function readJsonDir(artifactDir: string, name: string): Promise<Record<string, unknown>> {
	const dir = path.join(artifactDir, name);
	const out: Record<string, unknown> = {};
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const entry of entries) {
		if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
		try {
			out[entry.name.slice(0, -'.json'.length)] = JSON.parse(
				await readFile(path.join(dir, entry.name), 'utf8')
			);
		} catch {
			// A file the page could not use either.
		}
	}
	return out;
}

const MIME: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
	'.pdf': 'application/pdf',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.json': 'application/json',
	'.txt': 'text/plain',
	'.css': 'text/css',
	'.html': 'text/html'
};

async function readPublic(artifactDir: string): Promise<Record<string, string>> {
	const root = path.join(artifactDir, 'public');
	const out: Record<string, string> = {};
	async function walk(dir: string, prefix: string) {
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
			if (entry.isDirectory()) {
				await walk(full, relative);
				continue;
			}
			if (!entry.isFile()) continue;
			try {
				const info = await stat(full);
				if (info.size > 8 * 1024 * 1024) continue; // Keep the export sane; skip a huge file.
				const body = await readFile(full);
				const mime = MIME[path.extname(entry.name).toLowerCase()] ?? 'application/octet-stream';
				out[relative] = `data:${mime};base64,${body.toString('base64')}`;
			} catch {
				// Skip what cannot be read.
			}
		}
	}
	await walk(root, '');
	return out;
}

// ------------------------------------------------------------------ diagnostics

function error(message: string, file?: string): BuildDiagnostic {
	return { severity: 'error', message, file: file ?? null, line: null, column: null };
}

function diagnosticsFrom(
	thrown: unknown,
	severity: 'error' | 'warning' = 'error'
): BuildDiagnostic[] {
	const out: BuildDiagnostic[] = [];
	const seen = new Set<unknown>();
	const visit = (value: unknown) => {
		if (!value || typeof value !== 'object' || seen.has(value)) return;
		seen.add(value);
		const record = value as Record<string, unknown>;
		if (Array.isArray(record.errors)) for (const child of record.errors) visit(child);
		if (record.cause) visit(record.cause);
		const location =
			(record.loc as Record<string, unknown> | undefined) ??
			(record.start as Record<string, unknown> | undefined) ??
			(record.location as Record<string, unknown> | undefined);
		const file = firstString(record.id, record.filename, record.file, location?.file) ?? null;
		const line = firstNumber(location?.line, record.line);
		const column = firstNumber(location?.column, record.column);
		const message = firstString(record.message) ?? String(value);
		if (message) {
			out.push({
				severity,
				message: message.startsWith('[') ? message.replace(/^\[[^\]]+\]\s*/, '') : message,
				file,
				line,
				column
			});
		}
	};
	visit(thrown);
	if (out.length === 0) out.push(error(thrown instanceof Error ? thrown.message : String(thrown)));
	return out;
}

function firstString(...values: unknown[]): string | undefined {
	for (const value of values) if (typeof value === 'string' && value) return value;
	return undefined;
}

function firstNumber(...values: unknown[]): number | null {
	for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) return value;
	return null;
}

// ------------------------------------------------------------------ html escaping

function escapeHtml(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeAttribute(value: string): string {
	return escapeHtml(value).replaceAll('"', '&quot;');
}

function escapeScriptBody(value: string): string {
	return value.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
}

function escapeStyleBody(value: string): string {
	return value.replaceAll('</style', '<\\/style');
}
