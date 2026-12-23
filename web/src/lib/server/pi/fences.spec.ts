import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	DefaultResourceLoader,
	SettingsManager,
	type ModelRuntime
} from '@earendil-works/pi-coding-agent';
import type { Api, Model } from '@earendil-works/pi-ai';
import { allowedModels, BUILTIN_EXTENSIONS, boxFences } from './fences';

const model = (provider: string, id: string) => ({ provider, id, name: id }) as Model<Api>;
const available = [
	model('llama-swap', 'qwen'),
	model('llama-swap', 'gemma'),
	model('openai', 'gpt')
];
const runtime = { getAvailable: async () => available } as unknown as ModelRuntime;
const refs = (models: readonly Model<Api>[]) => models.map((m) => `${m.provider}/${m.id}`);

describe('allowedModels', () => {
	it('allows only the models enabledModels matches', async () => {
		expect(refs(await allowedModels(runtime, ['llama-swap/*']))).toEqual([
			'llama-swap/qwen',
			'llama-swap/gemma'
		]);
		expect(refs(await allowedModels(runtime, ['openai/gpt']))).toEqual(['openai/gpt']);
	});

	it('allows no model without enabledModels', async () => {
		expect(await allowedModels(runtime, [])).toEqual([]);
		expect(await allowedModels(runtime, undefined)).toEqual([]);
	});
});

describe('boxFences', () => {
	it('adds the owner’s local instructions after the box’s AGENTS.md', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-fences-'));
		try {
			writeFileSync(path.join(dir, 'AGENTS.md'), '# Box\n');
			writeFileSync(path.join(dir, 'AGENTS.local.md'), '# Mine\n');
			const loader = new DefaultResourceLoader({
				cwd: path.join(dir, 'workspace'),
				agentDir: dir,
				settingsManager: SettingsManager.create(dir, dir),
				...boxFences(dir)
			});
			await loader.reload();
			expect(loader.getAgentsFiles().agentsFiles.map((file) => file.path)).toEqual([
				path.join(dir, 'AGENTS.md'),
				path.join(dir, 'AGENTS.local.md')
			]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('runs with the box’s AGENTS.md alone when the owner has no local file', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-fences-'));
		try {
			writeFileSync(path.join(dir, 'AGENTS.md'), '# Box\n');
			// A fresh clone's box has no AGENTS.local.md, or an empty one.
			for (const local of [undefined, '\n']) {
				if (local !== undefined) writeFileSync(path.join(dir, 'AGENTS.local.md'), local);
				const loader = new DefaultResourceLoader({
					cwd: path.join(dir, 'workspace'),
					agentDir: dir,
					settingsManager: SettingsManager.create(dir, dir),
					...boxFences(dir)
				});
				await loader.reload();
				expect(loader.getAgentsFiles().agentsFiles.map((file) => file.path)).toEqual([
					path.join(dir, 'AGENTS.md')
				]);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('disables every built-in extension', () => {
		expect([...(boxFences('/box').disabledBuiltinExtensions ?? [])]).toEqual([
			...BUILTIN_EXTENSIONS
		]);
	});

	it('keeps built-ins out of a box session even when their factories are loaded', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-fences-'));
		try {
			const loader = new DefaultResourceLoader({
				cwd: dir,
				agentDir: dir,
				settingsManager: SettingsManager.create(dir, dir),
				...boxFences(dir),
				extensionFactories: [
					{ name: 'kemiri-assistant-test', factory: () => {}, hidden: true },
					// What a CLI session would have; the box must drop it.
					{ name: 'codemode', factory: () => {}, builtin: true, hidden: true }
				]
			});
			await loader.reload();
			const paths = loader.getExtensions().extensions.map((extension) => extension.path);
			expect(paths).toContain('<inline:kemiri-assistant-test>');
			expect(paths.filter((file) => file.startsWith('builtin:'))).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
