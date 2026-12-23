import { describe, expect, it } from 'vitest';
import { locationNote, placeFromNominatim } from './location-note';

describe('placeFromNominatim', () => {
	it('names the area and the town', () => {
		expect(
			placeFromNominatim({
				address: {
					road: 'Șoseaua Stejarilor',
					suburb: 'Stejari',
					town: 'Plaiul Nou',
					county: 'Ilfov'
				}
			})
		).toEqual({
			name: 'Stejari, Plaiul Nou',
			locality: 'Plaiul Nou',
			county: 'Ilfov',
			road: 'Șoseaua Stejarilor'
		});
	});

	it('takes București as its own county', () => {
		expect(
			placeFromNominatim({
				address: {
					road: 'Calea Dorobanților',
					suburb: 'Sector 1',
					city: 'București',
					state: 'București'
				}
			})
		).toMatchObject({ name: 'Sector 1, București', locality: 'București', county: undefined });
	});

	it('does not repeat a town that is its own area', () => {
		expect(
			placeFromNominatim({ address: { suburb: 'Sinaia', town: 'Sinaia', county: 'Prahova' } })
		).toMatchObject({ name: 'Sinaia', locality: 'Sinaia' });
	});

	it('gives nothing for an answer without a place', () => {
		expect(placeFromNominatim({ error: 'Unable to geocode' })).toBeUndefined();
		expect(placeFromNominatim({ address: { county: 'Prahova' } })).toBeUndefined();
	});
});

describe('locationNote', () => {
	const now = Date.parse('2026-09-27T12:00:00Z');
	const place = { name: 'Sinaia', locality: 'Sinaia', county: 'Prahova', road: 'DN1' };

	it('says where, how precise and how old', () => {
		const note = locationNote(
			{ lat: 45.35012, lon: 25.54987, accuracy: 12.4, at: '2026-09-27T11:58:00Z', place },
			now
		);
		expect(note).toContain('Sinaia (Prahova), 45.3501, 25.5499 ±12 m; 2 min old');
		expect(note).not.toContain('moving');
		expect(note).not.toContain('DN1');
	});

	it('adds the road and the heading while driving', () => {
		const note = locationNote(
			{ lat: 45.35, lon: 25.55, heading: 350, speed: 16.7, at: '2026-09-27T12:00:00Z', place },
			now
		);
		expect(note).toContain(
			'Sinaia (Prahova), on DN1, 45.3500, 25.5500; just now; moving N at 60 km/h'
		);
	});

	it('still gives the coordinates without a place name', () => {
		expect(locationNote({ lat: 44.4268, lon: 26.1025, at: '2026-09-27T12:00:00Z' }, now)).toContain(
			'at 44.4268, 26.1025; just now'
		);
	});
});
