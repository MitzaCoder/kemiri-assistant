import { describe, expect, it } from 'vitest';
import { ENGINES, type CrispEngine } from '#lib/asr/engines';
import { AudioError, crispLanguage } from './transcribe';

const engine = (id: CrispEngine['id']) => ENGINES.find((e) => e.id === id) as CrispEngine;
const cohere = engine('cohere-transcribe');
const canary = engine('canary');
const parakeet = engine('parakeet');

const chunkSeconds = (id: string) => ENGINES.find((e) => e.id === id)?.chunkSeconds;

describe('chunk sizes', () => {
	it('feeds Parakeet shorter chunks, as its VRAM grows with the audio', () => {
		expect(chunkSeconds('parakeet')).toBe(60);
	});

	it('keeps the engines that stay flat on longer ones', () => {
		expect(chunkSeconds('canary')).toBe(120);
		expect(chunkSeconds('qwen3-asr')).toBe(120);
		expect(chunkSeconds('cohere-transcribe')).toBe(120);
	});
});

describe('crispLanguage', () => {
	it('defaults Cohere to the first expected language it supports', () => {
		// ASR_LANGUAGES defaults to Romanian,English; Cohere has no Romanian.
		expect(crispLanguage(cohere)).toEqual({ name: 'English', code: 'en' });
	});

	it('leaves engines that detect to detect', () => {
		expect(crispLanguage(canary)).toBeUndefined();
		expect(crispLanguage(parakeet)).toBeUndefined();
	});

	it('accepts English names and ISO codes, case-insensitively', () => {
		expect(crispLanguage(cohere, 'german')).toEqual({ name: 'German', code: 'de' });
		expect(crispLanguage(cohere, 'fr')).toEqual({ name: 'French', code: 'fr' });
		expect(crispLanguage(canary, 'Romanian')).toEqual({ name: 'Romanian', code: 'ro' });
		expect(crispLanguage(parakeet, 'RO')).toEqual({ name: 'Romanian', code: 'ro' });
	});

	it('rejects languages the engine cannot transcribe', () => {
		expect(() => crispLanguage(cohere, 'Romanian')).toThrow(AudioError);
		expect(() => crispLanguage(cohere, 'ro')).toThrow('Cohere Transcribe does not support ro');
		expect(() => crispLanguage(canary, 'Japanese')).toThrow('Canary 1B v2 does not support');
	});
});
