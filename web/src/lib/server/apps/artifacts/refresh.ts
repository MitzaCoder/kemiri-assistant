import { artifactCommand } from '../../pi/tool-fence';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ArtifactManifest } from '#lib/apps/artifacts/types';
import { insideScripts } from './paths';
import { refreshHash, type ArtifactStore } from './store';

export { insideScripts };

const exec = promisify(execFile);

/**
 * Refresh: an artifact can rebuild itself on a schedule by a script, an
 * agent run, or a script then an agent run. Nothing runs on a schedule
 * until the user approves exactly that — the schedule, the script's content
 * (its hash, so editing it needs a new approval) and the prompt. Without
 * this, a tainted chat could write a prompt that later runs in a clean one.
 */

export const SCRIPT_TIMEOUT_MS = 5 * 60_000;
const OUTPUT_LIMIT = 2 * 1024 * 1024;

export interface ScriptResult {
	ok: boolean;
	output: string;
}

export interface RefreshDeps {
	runScript?: (dir: string, script: string) => Promise<ScriptResult>;
	/** Starts the agent run for the prompt; returns the chat's id. */
	startAgent?: (input: {
		id: string;
		title: string;
		prompt: string;
		scriptOutput: string;
	}) => Promise<string | undefined>;
	now?: () => number;
}

export interface RefreshOutcome {
	ok: boolean;
	summary: string;
}

/** The interpreter for a refresh script, by its extension. */
export function interpreterFor(script: string): string {
	const ext = path.extname(script).toLowerCase();
	switch (ext) {
		case '.py':
			return 'python3';
		case '.sh':
		case '.bash':
			return 'bash';
		case '.js':
		case '.mjs':
		case '.cjs':
			return 'node';
		default:
			throw new Error(`Cannot run ${script}: use a .py, .sh, .js or .mjs script.`);
	}
}

/** Runs a refresh script in the artifact's folder; never a schedule without approval. */
export async function runScript(dir: string, script: string): Promise<ScriptResult> {
	const file = insideScripts(dir, script);
	if (!file) return { ok: false, output: `${script} is not a script of this artifact.` };
	if (!existsSync(file)) return { ok: false, output: `${script} is not there.` };
	const command = interpreterFor(script);
	try {
		const job = artifactCommand(dir, command, [file]);
		const { stdout, stderr } = await exec(job.command, job.args, {
			timeout: SCRIPT_TIMEOUT_MS,
			maxBuffer: OUTPUT_LIMIT,
			cwd: job.cwd,
			env: job.env
		});
		return { ok: true, output: `${stdout}${stderr}`.trim().slice(0, OUTPUT_LIMIT) };
	} catch (err) {
		const failure = err as { stdout?: string; stderr?: string; message?: string };
		const output = `${failure.stdout ?? ''}${failure.stderr ?? ''}`.trim();
		return { ok: false, output: output || failure.message || 'The script failed.' };
	}
}

/**
 * Runs an artifact's refresh: the script first and its output into the
 * prompt, then the agent run. Refuses unless the user approved exactly this
 * config. Records the run either way.
 */
export async function runRefresh(
	store: ArtifactStore,
	id: string,
	deps: RefreshDeps = {}
): Promise<RefreshOutcome> {
	const now = deps.now ?? Date.now;
	const record = (ok: boolean, summary: string) => {
		store.recordRefresh(id, ok, summary, now());
		return { ok, summary };
	};
	if (!store.exists(id)) return { ok: false, summary: 'No such artifact.' };
	const { manifest, error } = store.manifest(id);
	if (!manifest || error || !manifest.refresh)
		return record(false, error ?? 'This artifact has no refresh.');
	const refresh = manifest.refresh;

	// The approval is over the schedule, the script's content and the prompt.
	const hash = refreshHash(store.folder(id), manifest);
	if (!store.refreshApproved(id, hash))
		return record(false, 'Waiting for the user to approve this refresh.');

	let scriptOutput = '';
	if (refresh.script) {
		const result = await (deps.runScript ?? runScript)(store.folder(id), refresh.script);
		scriptOutput = result.output;
		if (!result.ok) return record(false, `The script failed: ${scriptOutput.slice(0, 500)}`);
	}

	let summary = refresh.script ? `Script ${refresh.script} ran.` : 'Refreshed.';
	if (refresh.prompt) {
		const started = await deps.startAgent?.({
			id,
			title: manifest.title,
			prompt: refresh.prompt,
			scriptOutput
		});
		if (started === undefined) {
			// No agent runner (the box's model is not available): the script part still counts.
			if (!refresh.script) return record(false, 'Could not start the refresh run.');
			summary += ' The agent run could not start.';
			return record(true, summary);
		}
		summary += ` Started chat ${started}.`;
	}
	return record(true, summary);
}

/** The prompt an agent refresh runs, with the script's output included. */
export function refreshPrompt(
	id: string,
	title: string,
	prompt: string,
	scriptOutput: string,
	folder?: string
): string {
	const where = folder ?? `agent/artifacts/${id}`;
	const parts = [
		`[Assistant refresh of the artifact "${title}" (${where}).]`,
		'This run refreshes the artifact on its approved schedule. Rebuild and check it after the data changes.',
		'',
		prompt
	];
	if (scriptOutput.trim())
		parts.push(
			'',
			'The refresh script printed:',
			'',
			'```',
			scriptOutput.trim().slice(0, 100_000),
			'```'
		);
	return parts.join('\n');
}

/** Whether a manifest's refresh could ever run (the scheduler's filter). */
export function hasRefresh(manifest: ArtifactManifest | undefined): boolean {
	return Boolean(manifest?.refresh?.schedule);
}
