import { describe, expect, it, vi } from 'vitest';

/*
 * The real `startChat` in `apps/index.ts`. A chat whose first message
 * rejects after it started must tell the app, or the check-in is left
 * `pending` on a question that will never come. The app factories open
 * their databases only when used, so this runs against a scratch box.
 */
const h = vi.hoisted(() => ({
	prompt: vi.fn(),
	createSession: vi.fn(),
	addChatTags: vi.fn(),
	getSettings: vi.fn()
}));

vi.mock('#lib/server/pi/box', async () => {
	const { mkdtempSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const path = (await import('node:path')).default;
	const root = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-apps-index-'));
	return {
		agentDir: root,
		appsDir: path.join(root, 'apps'),
		chatsDir: path.join(root, 'chats'),
		cwd: path.join(root, 'workspace')
	};
});

vi.mock('#lib/server/pi/sessions', () => ({
	createSession: h.createSession,
	addChatTags: h.addChatTags,
	listSessions: async () => []
}));

vi.mock('#lib/server/pi/runtime', () => ({ getSettings: h.getSettings }));

vi.mock('#lib/server/notes/vault', () => ({
	vault: '/nonexistent-kemiri-assistant-vault',
	vaultRoots: []
}));

const { checkins } = await import('.');

describe('startChat', () => {
	it('marks a check-in failed when its first message rejects after the chat started', async () => {
		h.getSettings.mockResolvedValue({
			uses: {
				checkins: { runs: { model: { provider: 'test', id: 'model' }, thinkingLevel: 'off' } }
			}
		});
		h.prompt.mockRejectedValue(new Error('the model went away'));
		h.createSession.mockResolvedValue({
			id: 'chat-1',
			emit: vi.fn(),
			session: { setSessionName: vi.fn(), prompt: h.prompt }
		});

		expect(await checkins.checkInNow()).toBe('chat-1');
		await vi.waitFor(() =>
			expect(checkins.store().bySession('chat-1')).toMatchObject({
				status: 'failed',
				error: 'the model went away'
			})
		);
	});
});
