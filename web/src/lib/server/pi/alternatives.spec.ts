import { afterEach, expect, it, vi } from 'vitest';
import { fencedCommand, probeIsolation } from './tool-fence';

// Model Debian's intermediate links even on NixOS and in the container,
// where the runtime files are normally reached directly.
vi.mock('node:fs', async (importOriginal) => {
	const fs = await importOriginal<typeof import('node:fs')>();
	const targets: Record<string, string> = {
		awk: '/usr/bin/mawk',
		which: '/usr/bin/which.debianutils',
		'libblas.so.3-x86_64-linux-gnu': '/usr/lib/x86_64-linux-gnu/blas/libblas.so.3',
		'liblapack.so.3-aarch64-linux-gnu': '/usr/lib/aarch64-linux-gnu/lapack/liblapack.so.3',
		editor: '/usr/bin/vim',
		'libblas.so.3-other': '/home/private'
	};
	const dir = '/etc/alternatives';
	return {
		...fs,
		existsSync: (file: string) =>
			file === dir || file.startsWith(dir + '/') || file === '/test/bwrap' || fs.existsSync(file),
		readdirSync: (file: string) => (file === dir ? Object.keys(targets) : fs.readdirSync(file)),
		realpathSync: (file: string) =>
			file.startsWith(dir + '/')
				? targets[file.slice(dir.length + 1)]
				: file === '/test/bwrap'
					? file
					: fs.realpathSync(file)
	};
});
const roots = { workspace: '/tmp', skills: '', notes: '', location: '', artifacts: '', web: '' };
afterEach(() => {
	vi.unstubAllEnvs();
});
it.skipIf(process.platform !== 'linux')(
	'recreates only runtime alternatives without sharing their directory',
	() => {
		vi.stubEnv('PATH', '/test');
		const { args } = fencedCommand(roots, 'true', [], '/tmp', 'artifact');
		expect(args).not.toContain('/etc/alternatives');
		expect(args.flatMap((arg, i) => (arg === '--symlink' ? args.slice(i + 1, i + 3) : []))).toEqual(
			[
				'/usr/bin/mawk',
				'/etc/alternatives/awk',
				'/usr/bin/which.debianutils',
				'/etc/alternatives/which',
				'/usr/lib/x86_64-linux-gnu/blas/libblas.so.3',
				'/etc/alternatives/libblas.so.3-x86_64-linux-gnu',
				'/usr/lib/aarch64-linux-gnu/lapack/liblapack.so.3',
				'/etc/alternatives/liblapack.so.3-aarch64-linux-gnu'
			]
		);
	}
);
it('distinguishes a missing package from an unsupported server', () => {
	vi.stubEnv('PATH', '');
	expect(probeIsolation(roots, true, 'linux').status).toBe('missing');
	expect(probeIsolation(roots, true, 'darwin').status).toBe('unsupported');
});

it.skipIf(process.platform !== 'linux')(
	'diagnoses a failed launch, not a version number alone',
	async () => {
		const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
		const { tmpdir } = await import('node:os');
		const dir = mkdtempSync(tmpdir() + '/probe-');
		vi.stubEnv('PATH', dir);
		try {
			function simulate(version: string, exit: number) {
				writeFileSync(
					dir + '/bwrap',
					`#!/bin/sh
if [ "$1" = --version ]; then echo bubblewrap ${version}; exit 0; fi
exit ${exit}
`,
					{ mode: 0o700 }
				);
				return probeIsolation(roots).status;
			}
			expect(simulate('0.6.1', 1)).toBe('old');
			expect(simulate('0.12.0', 1)).toBe('blocked');
			expect(simulate('0.6.1', 0)).toBe('on');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
);
