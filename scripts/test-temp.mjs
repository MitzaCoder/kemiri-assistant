// Bun runs all CLI tests in this process. Keep the original path private:
// a test may change TMPDIR or pass a different environment to a child.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'bun:test';

const root = mkdtempSync(join(tmpdir(), 'kemiri-cli-'));
process.env.TMPDIR = root;
if (process.env.KEEP_TEST_FILES === '1') {
	console.error('Keeping test files in', root);
} else {
	const cleanup = () => rmSync(root, { recursive: true, force: true });
	afterAll(cleanup);
	for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
		process.once(signal, () => {
			cleanup();
			process.exit(code);
		});
	}
}
