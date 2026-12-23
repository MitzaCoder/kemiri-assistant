import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Env } from './env';

/** Keep one signing key beside the database, outside the agent's roots. */
export function prepareServer(root: string, env: Env, port: number, tailscale = false) {
	env.DATABASE_URL ||= 'local.db';
	if (!tailscale) env.KEMIRI_ASSISTANT_PUBLIC_URLS ||= `http://127.0.0.1:${port}`;
	if (env.BETTER_AUTH_SECRET?.trim()) return;
	const file = resolve(root, 'web', env.DATABASE_URL) + '.secret';
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	try {
		writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
	}
	const key = readFileSync(file, 'utf8').trim();
	if (key.length < 32)
		throw new Error(`Incomplete signing key at ${file}. Restore it from backup.`);
	env.BETTER_AUTH_SECRET = key;
}
