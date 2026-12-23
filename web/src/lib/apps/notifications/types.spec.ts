import { describe, expect, it } from 'vitest';
import { deviceWarning, type PhoneDevice, QUIET_MS } from './types';

const NOW = Date.UTC(2026, 8, 28, 12, 0);
const MIN = 60_000;

const device = (fields: Partial<PhoneDevice> = {}): PhoneDevice => ({
	id: 'pixel',
	seenAt: NOW - 5 * MIN,
	listener: 'connected',
	listenerSince: NOW - 60 * MIN,
	...fields
});

describe('deviceWarning', () => {
	it('says nothing of a phone that checks in with its listener connected', () => {
		expect(deviceWarning(device(), NOW)).toBeNull();
		expect(deviceWarning(device({ seenAt: NOW - QUIET_MS }), NOW)).toBeNull();
	});

	it('says since when a listener is disconnected or without access', () => {
		expect(deviceWarning(device({ listener: 'disconnected' }), NOW)).toEqual({
			kind: 'disconnected',
			since: NOW - 60 * MIN
		});
		expect(deviceWarning(device({ listener: 'no-access', listenerSince: null }), NOW)).toEqual({
			kind: 'no-access',
			since: NOW - 5 * MIN
		});
	});

	it(`says a phone went quiet after ${QUIET_MS / MIN} minutes without checking in`, () => {
		expect(deviceWarning(device({ seenAt: NOW - QUIET_MS - 1 }), NOW)).toEqual({
			kind: 'quiet',
			since: NOW - QUIET_MS - 1
		});
	});

	it('says nothing of a phone turned off, or too old to check in', () => {
		const long = NOW - 10 * QUIET_MS;
		expect(deviceWarning(device({ listener: 'off', seenAt: long }), NOW)).toBeNull();
		expect(deviceWarning(device({ listener: null, seenAt: long }), NOW)).toBeNull();
	});
});
