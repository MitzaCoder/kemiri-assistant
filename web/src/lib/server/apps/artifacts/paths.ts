import { grantedText, withDirectory } from '../../granted-files';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import type { ArtifactManifest } from '#lib/apps/artifacts/types';

/**
 * Where an artifact and the server's own files for it live. `<id>` is the
 * only thing a user or the model names directly, so every path built from
 * one goes through `isArtifactId` first: no `..`, no separators, no
 * absolute path can slip in.
 */
export const ARTIFACT_ID = /^[a-z0-9-]{1,48}$/;

export const isArtifactId = (value: unknown): value is string =>
	typeof value === 'string' && ARTIFACT_ID.test(value);

/** `agent/artifacts`, the artifacts themselves. */
export const artifactsRoot = (agentDir: string) => path.join(agentDir, 'artifacts');

/** `agent/apps/artifacts`, what the server owns (builds, database, tiles, secrets). */
export const serverDir = (agentDir: string) => path.join(agentDir, 'apps', 'artifacts');

export const artifactDir = (agentDir: string, id: string) => path.join(artifactsRoot(agentDir), id);

/** `agent/apps/artifacts/build/<id>/index.html`, the built page. */
export const buildDir = (agentDir: string, id: string) =>
	path.join(serverDir(agentDir), 'build', id);
export const builtPage = (agentDir: string, id: string) =>
	path.join(buildDir(agentDir, id), 'index.html');

/** Where a deleted artifact's folder goes. */
export const trashDir = (agentDir: string) => path.join(serverDir(agentDir), 'trash');

/** The proxy's secrets, filled by the user; neither the page nor the model sees them. */
export const secretsFile = (agentDir: string) => path.join(serverDir(agentDir), 'secrets.json');
export const proxyCacheDir = (agentDir: string) => path.join(serverDir(agentDir), 'proxy-cache');
export const tilesDir = (agentDir: string) => path.join(serverDir(agentDir), 'tiles');
export const databaseFile = (agentDir: string) => path.join(serverDir(agentDir), 'artifacts.db');

export function readManifest(dir: string): { manifest?: ArtifactManifest; error?: string } {
	let text: string;
	try {
		text = grantedText(path.join(dir, 'artifact.json'));
	} catch {
		return { error: 'artifact.json is missing.' };
	}
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return { error: 'artifact.json is not valid JSON.' };
	}
	if (typeof value !== 'object' || value === null)
		return { error: 'artifact.json is not an object.' };
	const record = value as Record<string, unknown>;
	const title = typeof record.title === 'string' ? record.title.trim() : '';
	if (!title) return { error: 'artifact.json has no title.' };
	const connect = Array.isArray(record.connect)
		? record.connect.filter((h): h is string => typeof h === 'string' && isHost(h))
		: [];
	const refresh = refreshOf(record.refresh);
	return {
		manifest: {
			title: title.slice(0, 200),
			...(typeof record.description === 'string'
				? { description: record.description.slice(0, 500) }
				: {}),
			...(typeof record.icon === 'string' ? { icon: record.icon.slice(0, 64) } : {}),
			...(connect.length ? { connect } : {}),
			...(refresh ? { refresh } : {}),
			...(typeof record.offline === 'boolean' ? { offline: record.offline } : {})
		}
	};
}

function refreshOf(value: unknown): ArtifactManifest['refresh'] {
	if (typeof value !== 'object' || value === null) return undefined;
	const record = value as Record<string, unknown>;
	const schedule = typeof record.schedule === 'string' ? record.schedule.trim() : '';
	const script = typeof record.script === 'string' ? record.script.trim() : '';
	const prompt = typeof record.prompt === 'string' ? record.prompt : '';
	if (!schedule || (!script && !prompt)) return undefined;
	return { schedule, ...(script ? { script } : {}), ...(prompt ? { prompt } : {}) };
}

/** A host allowed to be reached: a plain name or IP literal, no scheme, port or path. */
export function isHost(value: string): boolean {
	return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(
		value
	);
}

/** A data name from the page: `<name>.json`, `[A-Za-z0-9._-]`, up to 64. */
export const isDataName = (value: unknown): value is string =>
	typeof value === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(value);

/** A state key, same alphabet as a data name. */
export const isStateKey = isDataName;

const within = (dir: string, file: string) => file === dir || file.startsWith(`${dir}${path.sep}`);

/**
 * Resolves `relative` under `dir`, refusing escapes (`..`, absolute paths,
 * separators in an unexpected place). Returns undefined when it leaves.
 */
export function safeJoin(dir: string, relative: string): string | undefined {
	if (!relative || relative.includes('\0')) return undefined;
	const full = path.resolve(dir, relative);
	return within(path.resolve(dir), full) ? full : undefined;
}

/**
 * Resolves a refresh script path (relative to the artifact folder) and
 * insists its real path is inside `scripts/`: `../x`, an absolute path or a
 * symlink out is not a script of this artifact. The one place both the
 * refresh runner and the approval dialog tell a script from a path.
 */
export function insideScripts(dir: string, script: string): string | undefined {
	if (path.isAbsolute(script) || script.split(/[/\\]/).includes('..')) return undefined;
	const full = path.resolve(dir, script);
	let real: string;
	let realDir: string;
	try {
		real = realpathSync(full);
		realDir = realpathSync(dir);
	} catch {
		return undefined;
	}
	const scripts = path.join(realDir, 'scripts');
	if (real !== scripts && !real.startsWith(`${scripts}${path.sep}`)) return undefined;
	return full;
}

/** Directories that never count as a source change. */
const IGNORED_DIRS = new Set(['.git', 'state', 'build']);

/** The last change among the files under `dir` matching `test`, in ms; 0 when none. */
export function lastChange(
	dir: string,
	test: (name: string) => boolean,
	skip: ReadonlySet<string> = IGNORED_DIRS
): number {
	let newest = 0;
	let entries: Dirent[];
	try {
		entries = withDirectory(dir, (p) => readdirSync(p, { withFileTypes: true }));
	} catch {
		return 0;
	}
	for (const entry of entries) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (skip.has(entry.name)) continue;
			newest = Math.max(newest, lastChange(full, test, skip));
		} else if (entry.isFile() && test(entry.name)) {
			try {
				newest = Math.max(newest, statSync(full).mtimeMs);
			} catch {
				// A file that vanished between the walk and the stat.
			}
		}
	}
	return newest;
}

/**
 * The last change among an artifact's sources (not `data/`, `state/` or
 * `.git/`): whether a build is out of date, since `data/` is read at runtime
 * through the bridge and does not need a rebuild.
 */
export function lastSourceChange(dir: string): number {
	return lastChange(dir, () => true, new Set([...IGNORED_DIRS, 'data']));
}
