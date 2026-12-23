import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * The box files that are the owner's own, and the tracked examples they are
 * made from. `settings.json` holds the models the box allows and the default
 * of new chats, `models.json` the providers and models it serves; both differ
 * per machine, so the repository tracks only the examples.
 */
export const BOX_FILES = {
	'settings.json': 'settings.example.json',
	'models.json': 'models.example.json'
} as const;

/**
 * Creates the box's files from their examples when they are absent, so a
 * fresh checkout starts with a working box. An existing file is never
 * touched. Returns the names of the files it created.
 */
export function createBoxFiles(agentDir: string): string[] {
	mkdirSync(agentDir, { recursive: true });
	const created: string[] = [];
	for (const [file, example] of Object.entries(BOX_FILES)) {
		const target = path.join(agentDir, file);
		const source = path.join(agentDir, example);
		if (existsSync(target) || !existsSync(source)) continue;
		copyFileSync(source, target);
		created.push(file);
	}
	return created;
}
