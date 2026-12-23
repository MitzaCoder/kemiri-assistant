import { closeChatBrowser } from './chat-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * `getSession` and `deleteSession` overlapping: a chat opened just as it is
 * deleted must not end up registered, or a later `getSession` hands out a
 * session whose file is gone.
 */
const h = vi.hoisted(() => {
	class MockLiveSession {
		readonly session: {
			sessionId: string;
			sessionFile: string;
			isStreaming: boolean;
			clearQueue: ReturnType<typeof vi.fn>;
			abort: ReturnType<typeof vi.fn>;
		};
		readonly id: string;
		dispose = vi.fn();
		emit = vi.fn();
		attended = false;
		locale = undefined;
		ui = { ask: vi.fn() };
		constructor(session: MockLiveSession['session']) {
			this.session = session;
			this.id = session.sessionId;
		}
	}
	const SessionManager = {
		findById: vi.fn(),
		open: vi.fn(() => ({})),
		list: vi.fn(async () => []),
		create: vi.fn(() => ({}))
	};
	return {
		MockLiveSession,
		SessionManager,
		createAgentSession: vi.fn(),
		forgetSpeech: vi.fn(async () => {})
	};
});

vi.mock('@earendil-works/pi-coding-agent', () => ({
	SessionManager: h.SessionManager,
	createAgentSession: h.createAgentSession,
	DefaultResourceLoader: class {
		reload = async () => {};
	}
}));
vi.mock('./chat-browser', () => ({ closeChatBrowser: vi.fn() }));
vi.mock('./live-session', () => ({
	LiveSession: h.MockLiveSession,
	lastViewerLocale: () => undefined
}));
vi.mock('./location', () => ({
	forgetLocation: vi.fn(async () => {}),
	locationExtension: () => {}
}));
vi.mock('./written', () => ({ writtenExtension: () => {} }));
vi.mock('./fences', () => ({ boxFences: () => ({}) }));
vi.mock('./guard', () => ({ guardExtension: () => ({}) }));
vi.mock('./subagents', () => ({
	subagentsExtension: () => () => {},
	hasRunningSubagents: () => false,
	deleteSubagents: vi.fn(async () => {}),
	SUBAGENT_TOOLS_TRUST: {},
	WORKER_BRIEFING: '',
	childGuardOptions: () => ({}),
	childToolNames: () => []
}));
vi.mock('./command-checker', () => ({ commandChecker: {} }));
vi.mock('#lib/server/push', () => ({ notifiedLocale: () => undefined }));
vi.mock('./untrusted', () => ({ UNTRUSTED_SKILLS: [] }));
vi.mock('#lib/server/apps', () => ({ apps: [], cardsShown: vi.fn(), chatDeleted: vi.fn() }));
vi.mock('#lib/server/media', () => ({
	mediaStore: () => ({ release: vi.fn(async () => {}) })
}));
vi.mock('#lib/server/speech', () => ({ forgetSpeech: h.forgetSpeech }));
vi.mock('./runtime', () => ({
	agentDir: '/tmp/agent',
	cwd: '/tmp/cwd',
	findModel: vi.fn(async () => ({})),
	getSettings: vi.fn(async () => ({ defaultModel: {} })),
	getModelRuntime: vi.fn(async () => ({})),
	settings: () => ({}),
	subagentModel: vi.fn(async () => undefined),
	toModelRef: () => ({})
}));
vi.mock('./isolated-tools', () => ({ isolatedTools: () => [] }));
vi.mock('./box', () => ({ toolRoots: {}, chatsDir: '/tmp/chats' }));
vi.mock('./tags', () => ({
	tagStore: () => ({
		forget: vi.fn(),
		all: () => new Map(),
		set: vi.fn(),
		add: vi.fn(),
		of: () => []
	})
}));
vi.mock('./text', () => ({ titleOf: () => '' }));
vi.mock('#lib/server/tasks/extension', () => ({ tasksExtension: () => {} }));
vi.mock('./widgets', () => ({ widgets: () => ({}) }));
vi.mock('#lib/server/sync/version', () => ({
	fileRevision: vi.fn(async () => ''),
	filesState: vi.fn(async () => ''),
	versionOf: vi.fn(() => 'v1')
}));

const { getSession, deleteSession } = await import('./sessions');

function fakeSession(id: string) {
	return {
		sessionId: id,
		sessionFile: `/tmp/${id}.jsonl`,
		sessionName: 'Chat',
		model: undefined,
		thinkingLevel: 'off',
		isStreaming: false,
		isCompacting: false,
		messages: [],
		sessionManager: { getSessionId: () => id },
		bindExtensions: vi.fn(async () => {}),
		dispose: vi.fn(),
		clearQueue: vi.fn(() => ({ steering: [], followUp: [] })),
		abort: vi.fn(async () => {})
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	h.SessionManager.findById.mockReturnValue('/tmp/chat-race.jsonl');
	h.SessionManager.open.mockReturnValue({});
	h.createAgentSession.mockImplementation(async () => ({ session: fakeSession('chat-race') }));
});

describe('a chat opened as it is deleted', () => {
	it('is not handed out after the delete', async () => {
		// The delete begins first and yields; the open then starts loading.
		const deleting = deleteSession('chat-race');
		expect(closeChatBrowser).toHaveBeenCalledWith('chat-race');
		const opening = getSession('chat-race');

		await expect(deleting).resolves.toBe(true);
		await expect(opening).resolves.toBeUndefined();
		// A second open finds nothing registered either.
		await expect(getSession('chat-race')).resolves.toBeUndefined();
	});
});
