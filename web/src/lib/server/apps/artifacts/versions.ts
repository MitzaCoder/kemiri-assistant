import { artifactCommand } from '../../pi/tool-fence';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/**
 * An artifact's own git repository, in `agent/artifacts/<id>/.git/`: every
 * good build commits the sources, the manifest and `data/`, so the user can
 * go back to any version. `state/` (what the user did on the page) is
 * server-owned and out of versions, so it is excluded from the repository.
 *
 * The runner never touches the repository's history, only adds commits.
 */

/**
 * Git as the server: committer identity of its own, no prompts, and nothing
 * from the folder's own config that runs a program (hooks, fsmonitor).
 */
const GIT = [
	'-c',
	'user.name=Kemiri Assistant',
	'-c',
	'user.email=kemiri-assistant@localhost',
	'-c',
	'commit.gpgsign=false',
	'-c',
	'core.hooksPath=/dev/null',
	'-c',
	'core.fsmonitor=false',
	'-c',
	'advice.detachedHead=false'
];

async function git(dir: string, args: string[]): Promise<string> {
	const job = artifactCommand(dir, 'git', [...GIT, '-C', dir, ...args]);
	const { stdout } = await exec(job.command, job.args, {
		cwd: job.cwd,
		env: job.env,
		timeout: 30_000,
		maxBuffer: 4 * 1024 * 1024,
		encoding: 'utf8'
	});
	return stdout;
}

/** Keeps the paths git must not version out of every `git add` in the folder. */
async function exclude(dir: string) {
	const job = artifactCommand(dir, 'bash', [
		'-c',
		`mkdir -p .git/info && printf '%s\\n' state/ build/ node_modules/ > .git/info/exclude`
	]);
	await exec(job.command, job.args, { cwd: job.cwd, env: job.env });
}

/** Makes the folder a repository once, without a commit yet. */
export async function initRepo(dir: string): Promise<void> {
	if (existsSync(path.join(dir, '.git'))) {
		await exclude(dir);
		return;
	}
	await git(dir, ['init', '-q']);
	await exclude(dir);
}

/** Commits the folder as it is, if anything changed; returns the new commit, or undefined. */
export async function commit(dir: string, message: string): Promise<string | undefined> {
	await initRepo(dir);
	await git(dir, ['add', '-A', '--', '.']);
	const status = await git(dir, ['status', '--porcelain']);
	if (status.trim() === '') return (await head(dir)) ?? undefined;
	await git(dir, ['commit', '-q', '-m', message, '--no-verify']);
	return (await head(dir)) ?? undefined;
}

async function head(dir: string): Promise<string | null> {
	try {
		return (await git(dir, ['rev-parse', 'HEAD'])).trim();
	} catch {
		return null;
	}
}

export interface ArtifactVersion {
	id: string;
	at: number;
	message: string;
}

/** The versions, newest first. */
export async function versions(dir: string): Promise<ArtifactVersion[]> {
	try {
		const out = await git(dir, ['log', '--format=%H%x1f%ct%x1f%s']);
		return out
			.split('\n')
			.filter(Boolean)
			.map((line) => {
				const [id, at, ...rest] = line.split('\x1f');
				return { id, at: Number(at) * 1000, message: rest.join('\x1f') };
			});
	} catch {
		return [];
	}
}

/**
 * Puts the sources, manifest and data of `version` back, as a new commit:
 * history is never rewritten. What `state/` holds is left alone.
 */
export async function restore(
	dir: string,
	version: string,
	message: string
): Promise<string | undefined> {
	await initRepo(dir);
	// The version must be one of this repository's own.
	await git(dir, ['cat-file', '-e', `${version}^{commit}`]);
	await git(dir, ['restore', '--source', version, '--worktree', '--staged', '--', '.']);
	// Files added since that version are not in it: drop them (state/ is excluded).
	await git(dir, ['clean', '-fd', '-q', '--', '.']);
	return commit(dir, message);
}

/** Whether a path is the folder's repository. */
export function repoDir(dir: string): string {
	return path.join(dir, '.git');
}
