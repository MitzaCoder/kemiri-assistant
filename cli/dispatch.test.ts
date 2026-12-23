/**
 * `scripts/kemiri-assistant` still opens pi in a terminal on the box, and now sends the
 * server subcommands to cli/kemiri-assistant.ts. Fake `bun` and `pi` on the PATH keep
 * this test from starting either for real.
 */
import { describe, expect, test } from 'bun:test';
import { readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir, writeExecutable, writeFileAt } from './testing';

const dispatcher = join(import.meta.dir, '..', 'scripts', 'kemiri-assistant');

async function setup(): Promise<{ root: string; env: Record<string, string>; logPath: string }> {
	const root = await tempDir('kemiri-assistant-dispatch-');
	await writeFileAt(join(root, 'scripts', 'kemiri-assistant'), await readFile(dispatcher, 'utf8'));
	const bin = join(root, 'bin');
	const logPath = join(root, 'calls.log');
	await writeExecutable(
		join(bin, 'bun'),
		`#!/usr/bin/env bash
{
  printf 'bun'
  printf ' %s' "$@"
  printf '\\n'
  printf 'cwd=%s\\n' "$PWD"
} >> "${logPath}"
`
	);
	await writeExecutable(
		join(bin, 'pi'),
		`#!/usr/bin/env bash
{
  printf 'pi'
  printf ' %s' "$@"
  printf '\\n'
  printf 'cwd=%s\\n' "$PWD"
  printf 'agent=%s\\n' "\${PI_CODING_AGENT_DIR-}"
} >> "${logPath}"
`
	);
	const env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH ?? ''}`,
		HOME: join(root, 'home'),
		KEMIRI_ASSISTANT_TEST_LOG: logPath
	} as Record<string, string>;
	return { root, env, logPath };
}

async function run(
	script: string,
	args: string[],
	env: Record<string, string>
): Promise<{ code: number; log: string }> {
	const bash = Bun.which('bash') ?? '/bin/bash';
	const child = Bun.spawn([bash, script, ...args], { env, stdout: 'pipe', stderr: 'pipe' });
	const code = await child.exited;
	const log = await readFile(env.KEMIRI_ASSISTANT_TEST_LOG!, 'utf8').catch(() => '');
	return { code, log };
}

describe('scripts/kemiri-assistant', () => {
	test('sends the server subcommands to the CLI', async () => {
		const { root, env } = await setup();
		const script = join(root, 'scripts', 'kemiri-assistant');
		const result = await run(script, ['serve', '--tailscale'], env);
		expect(result.code).toBe(0);
		expect(result.log).toContain(`bun ${join(root, 'cli', 'kemiri-assistant.ts')} serve --tailscale`);
	});

	test('sends help and doctor to the CLI too', async () => {
		const { root, env } = await setup();
		const script = join(root, 'scripts', 'kemiri-assistant');
		expect((await run(script, ['doctor'], env)).log).toContain(`kemiri-assistant.ts doctor`);
		expect((await run(script, ['--help'], env)).log).toContain(`kemiri-assistant.ts --help`);
	});

	test('with no argument it is still pi in the box', async () => {
		const { root, env } = await setup();
		const script = join(root, 'scripts', 'kemiri-assistant');
		const result = await run(script, [], env);
		expect(result.code).toBe(0);
		expect(result.log).toContain(`bun ${join(root, 'cli', 'isolated-pi.ts')}`);
	});

	test('a symlink on the PATH still finds the checkout', async () => {
		const { root, env } = await setup();
		const linked = join(root, 'bin', 'kemiri-assistant');
		await symlink(join(root, 'scripts', 'kemiri-assistant'), linked);
		const result = await run(linked, ['doctor'], env);
		expect(result.code).toBe(0);
		expect(result.log).toContain(`bun ${join(root, 'cli', 'kemiri-assistant.ts')} doctor`);
	});

	test('passes pi its own options, and takes `pi` explicitly', async () => {
		const { root, env } = await setup();
		const script = join(root, 'scripts', 'kemiri-assistant');
		const passed = await run(script, ['--model', 'local'], env);
		expect(passed.log).toContain(`bun ${root}/cli/isolated-pi.ts --model local`);
		const explicit = await run(script, ['pi', '--resume'], env);
		expect(explicit.log).toContain(' --resume');
	});
});
