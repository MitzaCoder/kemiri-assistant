import { it, expect } from 'vitest';
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	statSync,
	readFileSync,
	writeFileSync,
	existsSync,
	symlinkSync
} from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { accountStatus, changeAccount } from './skill-accounts';

it('keeps state private, discards tokens on replacement and removal, and refuses links', () => {
	const dir = mkdtempSync(path.join(tmpdir(), 'account-files-'));
	const roots = {
		workspace: path.join(dir, 'workspace'),
		skills: path.join(dir, 'agent', 'skills'),
		location: '',
		notes: '',
		artifacts: '',
		web: process.cwd()
	};
	const store = path.join(dir, '.agent-skill-accounts');
	const id = 'interregional';
	const file = path.join(store, id + '.json');
	const email = 'test@example.org';
	const save = () => changeAccount(roots, { id, email, secret: crypto.randomUUID() });
	const state = () => {
		const destination = path.join(store, JSON.parse(readFileSync(file, 'utf8')).generation);
		mkdirSync(destination, { mode: 0o700 });
		writeFileSync(path.join(destination, 'token.json'), '{}', { mode: 0o600 });
		return destination;
	};
	try {
		expect(save()).toBe(true);
		expect(statSync(store).mode & 0o777).toBe(0o700);
		expect(statSync(file).mode & 0o777).toBe(0o600);
		expect(accountStatus(roots).find((a) => a.id === id)).toEqual({
			id,
			label: 'Interregional',
			email: true,
			saved: true
		});
		const old = state();
		expect(save()).toBe(true);
		expect(existsSync(old)).toBe(false);
		const current = state();
		expect(changeAccount(roots, { id, remove: true })).toBe(true);
		expect(existsSync(current)).toBe(false);
		expect(existsSync(file)).toBe(false);
		symlinkSync('elsewhere', file);
		expect(save).toThrow('Unsafe credential file');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
