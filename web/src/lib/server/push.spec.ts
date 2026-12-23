import { beforeEach, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import webpush, { WebPushError } from 'web-push';

import { allowedEndpoint, saveSubscription, removePhone, clearPhones, pushToAll } from './push';

vi.mock('$app/env/private', () => ({ PUSH_ORIGINS: 'https://push.home:9876' }));
vi.mock('#lib/server/fcm', () => ({ fcmPushToAll: vi.fn(), fcmClearAll: vi.fn() }));
vi.mock('#lib/server/own-pushes', () => ({ recordOwnPush: vi.fn() }));
vi.mock('#lib/server/db', () => ({
	get db() {
		return drizzle(sqlite);
	}
}));
const sqlite = new Database(':memory:');
sqlite.exec(`CREATE TABLE session(id text primary key,expires_at integer);
CREATE TABLE push_subscription(android integer default 0,session_id text REFERENCES session(id) ON DELETE CASCADE,endpoint text primary key,p256dh text,auth text,locale text,origin text,user_id text,created_at integer);
CREATE TABLE push_fcm_token(token text primary key,session_id text);
CREATE TABLE push_vapid_key(id integer primary key,public_key text,private_key text);
`);
const phone = {
	android: true,
	origin: 'https://assistant.example',
	endpoint: 'https://ntfy.sh/up1',
	keys: { auth: 'a', p256dh: 'p' },
	locale: 'en',
	userId: 'owner',
	sessionId: 's'
} as const;
const message = () => ({
	title: 'Question',
	body: 'Read?',
	tag: 'q',
	url: 'c/1',
	chat: '1',
	question: '2'
});
const send = vi.spyOn(webpush, 'sendNotification');
const rows = () => sqlite.prepare('select endpoint from push_subscription').all();
beforeEach(() => {
	sqlite.exec("delete from session; insert into session values ('s',9000000000000)");
	send.mockReset().mockResolvedValue({ statusCode: 201, body: '', headers: {} });
});
it('only calls trusted HTTPS origins, never credentials, host lookalikes or arbitrary private hosts', () => {
	for (const endpoint of [
		'http://ntfy.sh/x',
		'https://ntfy.sh@localhost/x',
		'https://ntfy.sh.evil/x',
		'https://localhost/x',
		'https://169.254.169.254/x',
		'https://push.home/x',
		'https://u@ntfy.sh/x',
		'https://ntfy.sh/x#x'
	])
		expect(() => saveSubscription({ ...phone, endpoint })).toThrow();
	expect(allowedEndpoint('https://push.home:9876/up', true)).toBe(true);
	expect(rows()).toEqual([]);
});
it('replaces a rotated endpoint, delivers questions and clears only native alerts', async () => {
	saveSubscription(phone);
	saveSubscription({ ...phone, endpoint: 'https://ntfy.sh/up2' });
	await pushToAll(message);
	expect(send).toHaveBeenCalledTimes(1);
	expect(send.mock.calls[0][1]).toBe(JSON.stringify(message()));
	saveSubscription({ ...phone, android: false });
	await clearPhones(message);
	expect(send).toHaveBeenCalledTimes(2);
	expect(send.mock.calls[1][1]).toBe(JSON.stringify({ ...message(), type: 'clear' }));
	removePhone('s');
	expect(rows()).toEqual([{ endpoint: phone.endpoint }]);
	sqlite.exec('delete from session');
	expect(rows()).toEqual([]);
});
it.each([404, 410, 503])('handles delivery status %i', async (status) => {
	saveSubscription(phone);
	send.mockRejectedValueOnce(new WebPushError('failed', status, {}, '', phone.endpoint));
	await pushToAll(message);
	expect(rows()).toHaveLength(status === 503 ? 1 : 0);
	sqlite.exec('delete from session');
	expect(rows()).toEqual([]);
});

it('stops delivery after the session expires without waiting for a sign-out', async () => {
	saveSubscription(phone);
	sqlite.exec('update session set expires_at=1');
	await pushToAll(message);
	expect(send).not.toHaveBeenCalled();
	expect(rows()).toEqual([]);
});
