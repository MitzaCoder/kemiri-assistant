import { json } from '@sveltejs/kit';
import type { RequestHandler } from '@sveltejs/kit';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { sqlite } from '#lib/server/db';
import { setupStep } from '#lib/server/db/initialize';
import { agentDir, notesFile, toolRoots, notesConfigured } from '#lib/server/pi/box';
import { assistantName, setAssistantName } from '#lib/server/pi/assistant-name';
import { DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
import { findChromium } from '#lib/server/pi/chromium';
import { executable, isolationStatus } from '#lib/server/pi/tool-fence';
import { getSettings } from '#lib/server/pi/runtime';
import { localChoices, inspectServer, saveLocalModel, writePrivate } from '#lib/server/local-model';
import { withDirectory } from '#lib/server/granted-files';
import { useVault } from '#lib/server/notes/vault';

export const GET: RequestHandler = async () => {
	const status = isolationStatus(toolRoots);
	let step = setupStep(sqlite);
	const settings = await getSettings();
	if (step === 'model' && settings.defaultModel.id) step = 'notes';
	if (step === 'notes' && (notesConfigured || existsSync(notesFile))) step = 'name';
	const name = assistantName(agentDir);
	if (step === 'name' && name !== DEFAULT_ASSISTANT_NAME) step = 'ready';
	return json(
		{
			step: step ?? 'model',
			choices: localChoices(agentDir),
			name,
			folder: toolRoots.notes,
			locked: notesConfigured,
			docker: process.env.KEMIRI_ASSISTANT_CONTAINER === 'docker',
			model: settings.defaultModel.id,
			tools: status === 'on' || status === 'off',
			isolation: status,
			go: !!executable('go'),
			python: !!executable('python3'),
			browser: !!findChromium()
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

function advance(step: string) {
	if (setupStep(sqlite)) sqlite.prepare('UPDATE setup_progress SET step=?').run(step);
	return json({ step });
}
function failure(reason: string) {
	return json({ reason }, { status: 400 });
}

export const POST: RequestHandler = async ({ request }) => {
	if (!request.headers.get('content-type')?.startsWith('application/json'))
		return failure('invalid');
	const { action, address, key, id, folder, name, context, images, replace } = await request.json();
	switch (action) {
		case 'probe':
		case 'connect': {
			try {
				if (
					typeof address !== 'string' ||
					typeof key !== 'string' ||
					(action === 'connect' && (!id || typeof id !== 'string'))
				)
					return failure('address');
				const result = await inspectServer(
					agentDir,
					address,
					key,
					action === 'probe' ? undefined : id,
					replace === true
				);
				return json(result);
			} catch (error) {
				return failure(
					error instanceof Error &&
						['public', 'stream', 'key', 'empty', 'replace'].includes(error.message)
						? error.message
						: 'address'
				);
			}
		}
		case 'edit':
		case 'remove':
		case 'default': {
			try {
				return json({ choices: saveLocalModel(agentDir, action, { id, context, images }) });
			} catch {
				return failure('model');
			}
		}
		case 'continue': {
			const settings = await getSettings();
			if (!settings.defaultModel.id) return failure('model');
			return advance(
				notesConfigured || (setupStep(sqlite) && existsSync(notesFile)) ? 'name' : 'notes'
			);
		}
		case 'notes': {
			try {
				if (!notesConfigured) {
					if (!path.isAbsolute(folder)) return failure('folder');
					const root = path.resolve(folder);
					const rel = path.relative(homedir(), root);
					if (!rel || rel.split('/').some((part) => part.startsWith('.'))) return failure('folder');
					for (const protectedDir of [agentDir, process.cwd(), path.dirname(sqlite.name)]) {
						const dir = path.resolve(protectedDir);
						if (root === dir || dir.startsWith(root + '/') || root.startsWith(dir + '/'))
							return failure('folder');
					}
					withDirectory(root, () => undefined, true);
					writePrivate(notesFile, root);
					useVault(root);
				}
				return advance('name');
			} catch {
				return failure('folder');
			}
		}
		case 'skip':
			return advance('name');
		case 'name': {
			try {
				setAssistantName(agentDir, name || DEFAULT_ASSISTANT_NAME);
				return json({});
			} catch {
				return failure('name');
			}
		}
		case 'finish': {
			if (setupStep(sqlite)) sqlite.exec('DELETE FROM setup_progress');
			return json({});
		}
		default:
			return failure('invalid');
	}
};
