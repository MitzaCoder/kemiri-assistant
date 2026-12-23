import { expect, test } from 'bun:test';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '../..');

test('each server, development and CLI setting has one explained example', async () => {
	const keys = new Set<string>();
	const schema = await Bun.file(resolve(root, 'web/src/env.ts')).text();
	for (const [, key] of schema.matchAll(/^\s*([A-Z][A-Z_0-9]+):/gm)) keys.add(key!);
	expect(keys.has('DATABASE_URL')).toBe(true);

	// Exclude host environment and variables assigned internally by the box.
	const internal = new Set([
		// Host terminal and values set on child environments by the launcher.
		'TERM',
		'CURL_CA_BUNDLE',
		'REQUESTS_CA_BUNDLE',
		'SSL_CERT_FILE',
		'TMPDIR',
		'NODE_ENV',
		'HOME',
		'PATH',
		'USER',
		'VITEST',
		'PI_CODING_AGENT_DIR',
		'KEMIRI_ASSISTANT_LOCATION_DIR',
		'KEMIRI_ASSISTANT_BROWSER',
		'KEMIRI_ASSISTANT_WIDGETS',
		'KEMIRI_ASSISTANT_UNTRUSTED'
	]);
	for (const pattern of ['cli/**/*.ts', 'web/*.ts', 'web/scripts/**/*.ts', 'web/src/**/*.ts']) {
		for await (const path of new Bun.Glob(pattern).scan({ cwd: root })) {
			if (/\.(test|spec)\.ts$|\/paraglide\//.test(path)) continue;
			const code = await Bun.file(resolve(root, path)).text();
			for (const [, key] of code.matchAll(
				/\b(?:env\.|env\[['"]|envNumber\(env,\s*['"])([A-Z][A-Z_0-9]+)\b/g
			)) {
				if (!internal.has(key!)) keys.add(key!);
			}
		}
	}
	const example = await Bun.file(resolve(root, 'web/.env.example')).text();
	const documented = [...example.matchAll(/^# .+\n#?([A-Z][A-Z_0-9]+)=/gm)].map(([, key]) => key);
	expect(documented.sort()).toEqual([...keys].sort());
});
