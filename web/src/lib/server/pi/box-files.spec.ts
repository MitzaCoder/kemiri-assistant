import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBoxFiles } from './box-files';

const example = (file: string) => JSON.stringify({ from: file });

function box() {
	return mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-box-'));
}

describe('createBoxFiles', () => {
	it('makes settings.json and models.json from their examples', () => {
		const dir = box();
		writeFileSync(path.join(dir, 'settings.example.json'), example('settings'));
		writeFileSync(path.join(dir, 'models.example.json'), example('models'));

		expect(createBoxFiles(dir)).toEqual(['settings.json', 'models.json']);
		expect(readFileSync(path.join(dir, 'settings.json'), 'utf8')).toBe(example('settings'));
		expect(readFileSync(path.join(dir, 'models.json'), 'utf8')).toBe(example('models'));
	});

	it('never touches a file that is already there', () => {
		const dir = box();
		writeFileSync(path.join(dir, 'settings.example.json'), example('example'));
		writeFileSync(path.join(dir, 'settings.json'), example('mine'));

		expect(createBoxFiles(dir)).toEqual([]);
		expect(readFileSync(path.join(dir, 'settings.json'), 'utf8')).toBe(example('mine'));
	});

	it('creates nothing without an example, and makes the agent dir', () => {
		const dir = path.join(box(), 'missing');
		expect(createBoxFiles(dir)).toEqual([]);
		expect(existsSync(dir)).toBe(true);
		expect(existsSync(path.join(dir, 'settings.json'))).toBe(false);
	});
});
