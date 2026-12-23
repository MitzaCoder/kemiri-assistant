import { describe, expect, it } from 'vitest';
import { DEFAULT_SECTIONS, loadSections, saveSections, SECTIONS_KEY } from './sections';

/** A `localStorage`-shaped store, only for the key the sections use. */
function fakeStore(initial?: string) {
	let value = initial ?? null;
	return {
		getItem: (key: string) => (key === SECTIONS_KEY ? value : null),
		setItem: (key: string, next: string) => {
			if (key === SECTIONS_KEY) value = next;
		},
		read: () => value
	};
}

describe('reminder sections', () => {
	it('starts with suggestions and upcoming open, history closed', () => {
		expect(DEFAULT_SECTIONS).toEqual({ suggested: true, upcoming: true, history: false });
		expect(loadSections(undefined)).toEqual(DEFAULT_SECTIONS);
		expect(loadSections(fakeStore())).toEqual(DEFAULT_SECTIONS);
	});

	it('keeps what the user left open and loads it back', () => {
		const store = fakeStore();
		saveSections(store, { suggested: false, upcoming: true, history: true });
		expect(loadSections(store)).toEqual({ suggested: false, upcoming: true, history: true });
	});

	it('falls back per field when the saved value is malformed or partial', () => {
		expect(loadSections(fakeStore('not json'))).toEqual(DEFAULT_SECTIONS);
		expect(loadSections(fakeStore(JSON.stringify({ history: true })))).toEqual({
			suggested: true,
			upcoming: true,
			history: true
		});
		expect(loadSections(fakeStore(JSON.stringify({ suggested: 'yes' }))).suggested).toBe(true);
	});
});
