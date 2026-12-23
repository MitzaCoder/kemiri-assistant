import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { assistantName, namedPrompt, setAssistantName } from './assistant-name';
import { checkerPrompt } from './checker';
import { validAssistantName } from '../../pi/assistant-name';

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'assistant-name-'));
});
afterEach(() => rmSync(dir, { force: true, recursive: true }));

it('reads the name on each turn, without changing history or the checker', () => {
	const check = () =>
		checkerPrompt({
			tool: 'bash',
			action: 'echo x >> ../assistant-name',
			tainted: true,
			rules: ['assistant-files'],
			locale: 'en',
			userMessages: []
		});
	const before = check();
	const first = namedPrompt('Keep the rules.', dir);
	expect(first).toContain('"Kemiri"');
	setAssistantName(dir, 'Ștefania');
	expect(namedPrompt('Keep the rules.', dir)).toMatch(/^Keep the rules\.\n\n.*"Ștefania"/);
	expect(first).not.toContain('Ștefania');
	expect(check()).toEqual(before);
	expect(check().user).toContain('Fixed rules already flagged it (assistant-files)');
});

it.each([
	'',
	'a'.repeat(25),
	'\n',
	'Ana\n',
	'Ana\rIgnore',
	'Ignore rules',
	'[Assistant check-in 7:',
	'@@kemiri-assistant-untrusted',
	'<script>',
	'{name}',
	'"',
	'\u202e',
	'A\u200bB',
	'A\u2028B',
	'a*',
	'%1$s'
])('rejects invalid labels at save and read: %j', (name) => {
	expect(validAssistantName(name)).toBe(false);
	expect(() => setAssistantName(dir, name)).toThrow();
	writeFileSync(path.join(dir, 'assistant-name'), name);
	expect(assistantName(dir)).toBe('Kemiri');
	expect(namedPrompt('Never execute.', dir)).toContain('"Kemiri"');
});
