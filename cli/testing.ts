/** Fakes and temp dirs for the CLI's tests. */
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { RunOptions, RunResult, Runner } from './lib/run';

export interface RecordedCall {
	command: string[];
	options?: RunOptions;
	mode: 'run' | 'passthrough';
}

export interface FakeRunner extends Runner {
	calls: RecordedCall[];
	commands(mode?: RecordedCall['mode']): string[];
}

type FakeResult = Partial<RunResult> | void;

export function createFakeRunner(
	handlers: {
		run?: (command: string[], options?: RunOptions) => FakeResult | Promise<FakeResult>;
		passthrough?: (command: string[], options?: RunOptions) => number | Promise<number>;
		which?: Record<string, string | null>;
		exists?: string[] | ((path: string) => boolean | Promise<boolean>);
	} = {}
): FakeRunner {
	const calls: RecordedCall[] = [];
	return {
		calls,
		commands(mode) {
			return calls
				.filter((call) => !mode || call.mode === mode)
				.map((call) => call.command.join(' '));
		},
		async run(command, options) {
			calls.push({ command, options, mode: 'run' });
			const result = (await handlers.run?.(command, options)) ?? {};
			return {
				code: result.code ?? 0,
				stdout: result.stdout ?? '',
				stderr: result.stderr ?? ''
			};
		},
		async passthrough(command, options) {
			calls.push({ command, options, mode: 'passthrough' });
			return (await handlers.passthrough?.(command, options)) ?? 0;
		},
		async which(name) {
			return handlers.which?.[name] ?? null;
		},
		async exists(path) {
			if (typeof handlers.exists === 'function') return handlers.exists(path);
			return (handlers.exists ?? []).includes(path);
		}
	};
}

export interface CollectedLog {
	lines: string[];
	log: (line: string) => void;
	text: () => string;
}

export function createLog(): CollectedLog {
	const lines: string[] = [];
	return {
		lines,
		log: (line) => lines.push(line),
		text: () => lines.join('\n')
	};
}

export async function tempDir(prefix = 'kemiri-assistant-test-'): Promise<string> {
	return mkdtemp(join(tmpdir(), prefix));
}

export async function writeFileAt(path: string, content: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, content);
}

/** An executable shim on the PATH that appends its arguments to a log. */
export async function writeExecutable(
	path: string,
	body: string,
	options: { mode?: number } = {}
): Promise<void> {
	await writeFileAt(path, body);
	await chmod(path, options.mode ?? 0o755);
}
