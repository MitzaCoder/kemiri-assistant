import { describe, expect, it } from 'vitest';
import { MAX_TAG_LENGTH, MAX_TAGS, normalizeTag, normalizeTags } from './tags';

describe('normalizeTag', () => {
	it('lowercases, drops a leading #, and joins words with dashes', () => {
		expect(normalizeTag('  #Check In ')).toBe('check-in');
		expect(normalizeTag('Mașină')).toBe('mașină');
		expect(normalizeTag('work_2026')).toBe('work_2026');
	});

	it('refuses what is not a word', () => {
		for (const text of ['', '#', '-x', 'a/b', 'a.b', 'x]', '👀'])
			expect(normalizeTag(text), text).toBeUndefined();
	});

	it(`keeps at most ${MAX_TAG_LENGTH} characters`, () => {
		expect(normalizeTag('a'.repeat(50))).toHaveLength(MAX_TAG_LENGTH);
	});
});

describe('normalizeTags', () => {
	it('drops repeats and what is not a tag, and keeps at most MAX_TAGS', () => {
		expect(normalizeTags(['Work', 'work', '#work', '??', 'home'])).toEqual(['work', 'home']);
		expect(normalizeTags(Array.from({ length: 20 }, (_, i) => `t${i}`))).toHaveLength(MAX_TAGS);
	});
});
