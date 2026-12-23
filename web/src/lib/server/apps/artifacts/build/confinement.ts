/**
 * The build's confinement: an artifact's sources may reach their own folder,
 * the kit, the runtime and the allowed packages, and nothing else.
 *
 * `docs/ARTIFACTS.md` ("The build") is the rule: no `?raw`/`?url`/`?inline`,
 * no CSS `@import`/`@plugin`/`@config`/`@source`, and no symlink that leaves
 * the allowed roots. `resolveId` maps the `$assistant` and `$kit` aliases and
 * rejects anything that resolves outside them; `load` re-checks the real
 * path; `transform` rejects the CSS directives in the artifact's own CSS.
 *
 * It runs `enforce: 'pre'`, before Vite's own resolver, so a bare specifier
 * never reaches a `node_modules` the artifact might have planted.
 */
import { createRequire } from 'node:module';
import { realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const require = createRequire(import.meta.url);

/** The packages a page may import; svelte's own internals come in under `svelte/`. */
export const ALLOWED_PACKAGES = ['svelte', 'esm-env', 'clsx', 'devalue', '@lucide/svelte'];

const VIRTUAL = /^(?:\0|virtual:|vite:|\/@id\/)/;
const FORBIDDEN_QUERY = /(?:^|[?&])(raw|url|inline|worker|sharedworker)(?:[=&]|$)/;
const FORBIDDEN_CSS = /@(?:import|plugin|config|source|reference)\b/;
/** Reads files at build time, outside the import graph; never in an artifact. */
const IMPORT_META_GLOB = /import\.meta\.glob(?:Eager)?\s*\(/;

/** The app's `node_modules`, resolved from this file, never the artifact's. */
function appNodeModules(): string {
	const entry = require.resolve('svelte');
	const marker = `${path.sep}node_modules${path.sep}`;
	const at = entry.lastIndexOf(marker);
	if (at === -1) throw new Error('Cannot find the app node_modules to confine the artifact build.');
	return entry.slice(0, at + marker.length - 1);
}

function packageOf(specifier: string): string {
	if (specifier.startsWith('@')) return specifier.split('/').slice(0, 2).join('/');
	return specifier.split('/')[0];
}

function isBare(specifier: string): boolean {
	return !specifier.startsWith('.') && !specifier.startsWith('/') && !path.isAbsolute(specifier);
}

function splitQuery(id: string): { file: string; query: string } {
	const at = id.indexOf('?');
	if (at === -1) return { file: id, query: '' };
	return { file: id.slice(0, at), query: id.slice(at + 1) };
}

function inside(child: string, root: string): boolean {
	return child === root || child.startsWith(root + path.sep);
}

async function realpathOrNull(file: string): Promise<string | null> {
	if (!existsSync(file)) return null;
	try {
		return await realpath(file);
	} catch {
		return null;
	}
}

export interface ConfinementOptions {
	/** The artifact's folder; the only place it may read and write. */
	artifactDir: string;
	kitDir: string;
	runtimeDir: string;
	/** `src/lib/artifacts`: holds the protocol the runtime imports. */
	artifactsDir: string;
	/** Where the generated entry, CSS and HTML live; trusted. */
	buildDir: string;
	/** A file in the app, so allowed packages resolve from the app's node_modules. */
	appImporter: string;
}

export function confinement(options: ConfinementOptions): Plugin {
	const artifactDir = path.resolve(options.artifactDir);
	const kitDir = path.resolve(options.kitDir);
	const runtimeDir = path.resolve(options.runtimeDir);
	const artifactsDir = path.resolve(options.artifactsDir);
	const buildDir = path.resolve(options.buildDir);
	const appImporter = path.resolve(options.appImporter);
	const nodeModules = appNodeModules();
	const roots = [artifactDir, artifactsDir, buildDir];

	const inAllowedPackage = (file: string): boolean => {
		if (!inside(file, nodeModules)) return false;
		const relative = path.relative(nodeModules, file);
		const [scopeOrName, name] = relative.split(path.sep);
		const pkg = scopeOrName.startsWith('@') ? `${scopeOrName}/${name}` : scopeOrName;
		return ALLOWED_PACKAGES.includes(pkg);
	};

	const allowed = (file: string): boolean =>
		roots.some((root) => inside(file, root)) || inAllowedPackage(file);

	return {
		name: 'kemiri-assistant-artifact-confinement',
		enforce: 'pre',

		async resolveId(source, importer) {
			if (VIRTUAL.test(source)) return null;
			const { file, query } = splitQuery(source);
			if (FORBIDDEN_QUERY.test(query)) {
				const message = `Import query "?${query}" is not allowed in an artifact; read the file through the runtime instead.`;
				return this.error(importer ? { message, id: importer } : message);
			}

			let target = file;
			if (target === '$assistant' || target.startsWith('$assistant/')) {
				target = path.join(
					runtimeDir,
					target === '$assistant' ? 'index.ts' : target.slice('$assistant/'.length)
				);
			} else if (target === '$kit' || target.startsWith('$kit/')) {
				target = path.join(kitDir, target === '$kit' ? 'index.ts' : target.slice('$kit/'.length));
			}

			if (target.startsWith('#')) {
				if (!importer) return this.error(`Cannot import "${target}" outside a package.`);
				const importerReal = (await realpathOrNull(splitQuery(importer).file)) ?? importer;
				if (!inAllowedPackage(importerReal)) {
					return this.error(`Cannot import "${target}": it is not in an allowed package.`);
				}
				const resolved = await this.resolve(target, importer, { skipSelf: true });
				if (!resolved) return this.error(`Cannot resolve "${target}".`);
				const real = (await realpathOrNull(splitQuery(resolved.id).file)) ?? resolved.id;
				if (!inAllowedPackage(real))
					return this.error(`"${target}" resolved outside the allowed packages.`);
				return resolved;
			}

			if (isBare(target)) {
				if (packageOf(target) === 'lucide-svelte') {
					const message = `Cannot import "${target}": icons come from "@lucide/svelte/icons/<name>" (kebab-case, default import), e.g. import Plane from '@lucide/svelte/icons/plane'.`;
					return this.error(importer ? { message, id: importer } : message);
				}
				if (!ALLOWED_PACKAGES.includes(packageOf(target))) {
					const message = `Cannot import "${target}": an artifact may only use ${ALLOWED_PACKAGES.join(', ')}.`;
					return this.error(importer ? { message, id: importer } : message);
				}
				const resolved = await this.resolve(target, appImporter, { skipSelf: true });
				if (!resolved) return this.error(`Cannot resolve the package "${target}".`);
				const real = (await realpathOrNull(splitQuery(resolved.id).file)) ?? resolved.id;
				if (!inAllowedPackage(real)) {
					return this.error(`"${target}" resolved outside the allowed packages.`);
				}
				return resolved;
			}

			const resolved = await this.resolve(
				query ? `${target}?${query}` : target,
				importer ?? appImporter,
				{ skipSelf: true }
			);
			if (!resolved) {
				if (file.startsWith('$assistant') || file.startsWith('$kit')) {
					const message = `Cannot import "${file}". Import from '$assistant' (data, persisted, fetchLive, ask, open, asset, image, connection) or '$kit' (components).`;
					return this.error(importer ? { message, id: importer } : message);
				}
				return null;
			}
			const real = await realpathOrNull(splitQuery(resolved.id).file);
			if (!real || !allowed(real)) {
				const message = `Cannot read "${source}": only the artifact's own files, the kit and the allowed packages are available.`;
				return this.error(importer ? { message, id: importer } : message);
			}
			return resolved;
		},

		async load(id) {
			if (VIRTUAL.test(id)) return null;
			const { file } = splitQuery(id);
			if (!path.isAbsolute(file)) return null;
			const real = await realpathOrNull(file);
			if (!real) return null;
			if (!allowed(real)) {
				return this.error(
					`Refusing to load "${id}": it is outside the artifact, the kit and the allowed packages.`
				);
			}
			return null;
		},

		transform(code, id) {
			const { file } = splitQuery(id);
			if (!path.isAbsolute(file) || !inside(path.resolve(file), artifactDir)) return null;
			if (!id.includes('.css')) {
				if (IMPORT_META_GLOB.test(code)) {
					return this.error(
						'import.meta.glob is not allowed in an artifact: it reads files outside the import graph.'
					);
				}
				return null;
			}
			if (FORBIDDEN_CSS.test(code)) {
				return this.error(
					"@import, @plugin, @config, @source and @reference are not allowed in an artifact's CSS."
				);
			}
			return null;
		}
	};
}
