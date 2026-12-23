import { describe, expect, it } from 'vitest';
import type { PushMessage } from '#lib/notifications';
import { ownPushesRecordedBy, recordOwnPush } from './own-pushes';

const message = (locale: string): PushMessage => ({
	title: `title ${locale}`,
	body: `body ${locale}`,
	url: '',
	tag: 'x'
});

describe('recordOwnPush', () => {
	it('remembers a push in every language it could go out in', () => {
		const seen: PushMessage[] = [];
		ownPushesRecordedBy((m) => seen.push(m));
		recordOwnPush(message, 123);
		ownPushesRecordedBy(undefined);
		expect(seen.map((m) => m.title)).toEqual(['title en', 'title ro']);
	});

	it('does nothing without a store to remember it in', () => {
		ownPushesRecordedBy(undefined);
		expect(() => recordOwnPush(message)).not.toThrow();
	});
});
