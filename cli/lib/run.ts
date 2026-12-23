/** Running commands: one interface, so tests record instead of execute. */
import { stat } from 'node:fs/promises';

export interface RunOptions {
	cwd?: string;
	env?: Record<string, string>;
	timeoutMs?: number;
}

export interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
}

export interface Runner {
	/** Run to completion, capturing its output. */
	run(command: string[], options?: RunOptions): Promise<RunResult>;
	/** Run with this terminal attached, so prompts, QR codes and build logs stay visible. */
	passthrough(command: string[], options?: RunOptions): Promise<number>;
	which(name: string): Promise<string | null>;
	exists(path: string): Promise<boolean>;
}

const DEFAULT_TIMEOUT_MS = 120_000;

export const realRunner: Runner = {
	async run(command, options = {}) {
		const child = Bun.spawn(command, {
			cwd: options.cwd,
			env: options.env,
			stdin: 'ignore',
			stdout: 'pipe',
			stderr: 'pipe'
		});
		let timedOut = false;
		const timer = setTimeout(
			() => {
				timedOut = true;
				child.kill('SIGKILL');
			},
			options.timeoutMs ?? DEFAULT_TIMEOUT_MS
		);
		const [stdout, stderr, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited
		]);
		clearTimeout(timer);
		if (timedOut) {
			return { code: 124, stdout, stderr: `${stderr}\n${command[0]} timed out` };
		}
		return { code: code ?? 1, stdout, stderr };
	},

	async passthrough(command, options = {}) {
		const child = Bun.spawn(command, {
			cwd: options.cwd,
			env: options.env,
			stdin: 'inherit',
			stdout: 'inherit',
			stderr: 'inherit'
		});
		return (await child.exited) ?? 1;
	},

	async which(name) {
		return Bun.which(name) ?? null;
	},

	async exists(path) {
		try {
			await stat(path);
			return true;
		} catch {
			return false;
		}
	}
};
